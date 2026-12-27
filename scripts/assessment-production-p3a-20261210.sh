#!/usr/bin/env bash
set -Eeuo pipefail
set +x
umask 077
export CLOUDSDK_CORE_DISABLE_PROMPTS=1

PROJECT=msp-zabbix
NUMBER=135863453696
REGION=asia-northeast1
SERVICE=sales-tools
PRIOR="$HOME/assessment-production-readonly.yjDvpTOJ"
RUNTIME_SA=sales-tools-sa@msp-zabbix.iam.gserviceaccount.com
INSTANCE=msp-customer-portal-db
SCANNER_ID=assessment-scanner-production
SCANNER_SA="${SCANNER_ID}@${PROJECT}.iam.gserviceaccount.com"
BUCKETS=(msp-zabbix-assessment-production-originals-an1 msp-zabbix-assessment-production-deliverables-an1)
PHASE=PRECHECK
ATTEMPTED=none
CREATED=()
shopt -s nullglob
for existing in "$HOME"/assessment-production-p3a.*; do
  printf 'STOP: Previous P3a evidence exists: %s\n' "$existing" >&2
  exit 2
done
WORK=$(mktemp -d "$HOME/assessment-production-p3a.XXXXXXXX")
cleanup() {
  local rc=$?
  trap - EXIT
  printf 'EVIDENCE=%s\nSECURITY_GATE=NO_GO\n' "$WORK"
  if (( rc != 0 )); then
    printf '\nP3A_STOP phase=%s last_attempt=%s exit=%s\n' "$PHASE" "$ATTEMPTED" "$rc" >&2
    printf 'Confirmed create responses: %s\n' "${CREATED[*]:-none}" >&2
    printf '%s\n' 'No automatic retry, deletion or rollback. Inspect exact resources before any further execution.' >&2
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
stop(){ printf 'STOP: %s\n' "$*" >&2; exit 2; }
for cmd in gcloud jq curl timeout sha256sum diff; do command -v "$cmd" >/dev/null || stop "Missing $cmd"; done
[[ $(gcloud config get-value auth/impersonate_service_account 2>/dev/null) =~ ^(\(unset\))?$ ]] || stop 'Unexpected impersonation setting'
ACCOUNT=$(gcloud auth list --filter='status:ACTIVE' --format='value(account)')
[[ -n "$ACCOUNT" && "$ACCOUNT" != *$'\n'* ]] || stop 'Exactly one active account required'
gc(){ timeout 90s gcloud "$@" --project="$PROJECT" --account="$ACCOUNT" --quiet; }
printf '=== P3a approved scope: 2 buckets + 1 scanner SA ===\nOperator: %s\n' "$ACCOUNT"
[[ $(gc projects describe "$PROJECT" --format='value(projectNumber)') == "$NUMBER" ]] || stop 'Project number mismatch'
[[ $(gc projects describe "$PROJECT" --format='value(lifecycleState)') == ACTIVE ]] || stop 'Project not ACTIVE'
[[ -s "$PRIOR/service.json" && -s "$PRIOR/sql.json" && -s "$PRIOR/db-preflight.json" ]] || stop 'Accepted P1 evidence missing'
printf '%s  %s\n' '500845f4e5d83f91635e27e8d083e5935745f060b5ec03f3b7d48f6eb32f76a7' "$PRIOR/db-preflight.json" | sha256sum -c - || stop 'P1 evidence hash mismatch'
REVISION=$(jq -er '.status.latestReadyRevisionName' "$PRIOR/service.json")
[[ "$REVISION" == sales-tools-* ]] || stop 'P1 ready revision mismatch'
gc run services describe "$SERVICE" --region="$REGION" --format=json > "$WORK/service.json"
# Compare the previously observed serving revision and traffic only, no new DB probe.
diff <(jq -cS '{revision:.status.latestReadyRevisionName,traffic:.status.traffic,sa:.spec.template.spec.serviceAccountName,sql:.spec.template.metadata.annotations["run.googleapis.com/cloudsql-instances"]}' "$PRIOR/service.json") <(jq -cS '{revision:.status.latestReadyRevisionName,traffic:.status.traffic,sa:.spec.template.spec.serviceAccountName,sql:.spec.template.metadata.annotations["run.googleapis.com/cloudsql-instances"]}' "$WORK/service.json") || stop 'Production serving revision/traffic/identity changed since P1'
jq -e --arg rev "$REVISION" --arg sa "$RUNTIME_SA" --arg sql "$PROJECT:$REGION:$INSTANCE" '
 .status.latestReadyRevisionName==$rev and .spec.template.spec.serviceAccountName==$sa and
 ((.spec.template.metadata.annotations["run.googleapis.com/cloudsql-instances"] // "")|split(",")|index($sql)!=null)
' "$WORK/service.json" >/dev/null || stop 'Production revision/SA/Cloud SQL attachment mismatch'
gc run revisions describe "$REVISION" --region="$REGION" --format=json > "$WORK/revision.json"
jq -e --arg sa "$RUNTIME_SA" --arg svc "$SERVICE" '
 .spec.serviceAccountName==$sa and .metadata.labels["serving.knative.dev/service"]==$svc and
 any(.status.conditions[]?; .type=="Ready" and .status=="True")
' "$WORK/revision.json" >/dev/null || stop 'Ready revision mismatch'
gc sql instances describe "$INSTANCE" --format=json > "$WORK/sql.json"
jq -e --arg name "$INSTANCE" --arg region "$REGION" --arg tier "$(jq -er '.settings.tier' "$PRIOR/sql.json")" '
 .name==$name and .region==$region and .state=="RUNNABLE" and .databaseVersion=="POSTGRES_16" and .settings.tier==$tier
' "$WORK/sql.json" >/dev/null || stop 'Production Cloud SQL configuration mismatch'
printf 'PREFLIGHT_ENVIRONMENT_PASS project=%s revision=%s db=%s\n' "$NUMBER" "$REVISION" "$INSTANCE"

# Exact read-only GET, no redirect or retry. HTTP 403, transport errors and
# other ambiguous responses are not treated as missing. Token never printed.
api_get(){
  local url=$1 out=$2 token
  token=$(gc auth print-access-token) || return 1
  [[ -n "$token" ]] || return 1
  printf 'Authorization: Bearer %s\n' "$token" | curl -q --silent --show-error --proto '=https' \
    --connect-timeout 10 --max-time 30 --retry 0 --header @- --output "$out" --write-out '%{http_code}' "$url"
}
require_absent(){
  local label=$1 url=$2 code
  code=$(api_get "$url" "$WORK/lookup.json") || stop "Read-only lookup failed: $label"
  [[ "$code" == 404 ]] && jq -e '.error.code==404' "$WORK/lookup.json" >/dev/null || stop "Not confirmed absent: $label HTTP=$code"
  printf 'ABSENT_CONFIRMED %s\n' "$label"
}
for b in "${BUCKETS[@]}"; do
  require_absent "$b" "https://storage.googleapis.com/storage/v1/b/$b"
done
SA_URL="https://iam.googleapis.com/v1/projects/$PROJECT/serviceAccounts/$SCANNER_SA"
require_absent "$SCANNER_SA" "$SA_URL"
printf 'PREFLIGHT_ABSENCE_PASS\n'

# All read-only preflight checks must pass before the first create.
PHASE=CREATE
for b in "${BUCKETS[@]}"; do
  ATTEMPTED="$b"
  gc storage buckets create "gs://$b" --location="$REGION" --default-storage-class=STANDARD \
    --uniform-bucket-level-access --public-access-prevention
  CREATED+=("$b")
done
ATTEMPTED="$SCANNER_SA"
gc iam service-accounts create "$SCANNER_ID" --display-name='Assessment scanner production'
CREATED+=("$SCANNER_SA")

PHASE=VERIFY
for b in "${BUCKETS[@]}"; do
  ATTEMPTED="$b"
  code=$(api_get "https://storage.googleapis.com/storage/v1/b/$b" "$WORK/bucket-$b.json") || stop 'Bucket verification transport failed'
  [[ "$code" == 200 ]] || stop "Bucket verification HTTP=$code"
  jq -e --arg name "$b" --arg number "$NUMBER" --arg region "$REGION" '
    .name==$name and (.projectNumber|tostring)==$number and (.location|ascii_downcase)==$region and
    .storageClass=="STANDARD" and .iamConfiguration.publicAccessPrevention=="enforced" and
    .iamConfiguration.uniformBucketLevelAccess.enabled==true and ((.lifecycle.rule // [])|length)==0 and
    (.retentionPolicy==null)
  ' "$WORK/bucket-$b.json" >/dev/null || stop 'Bucket settings mismatch'
  jq '{name,projectNumber,location,storageClass,publicAccessPrevention:.iamConfiguration.publicAccessPrevention,uniformBucketLevelAccess:.iamConfiguration.uniformBucketLevelAccess.enabled,lifecycleRuleCount:((.lifecycle.rule // [])|length),retentionPolicy,softDeletePolicy}' "$WORK/bucket-$b.json"
done
ATTEMPTED="$SCANNER_SA"
code=$(api_get "$SA_URL" "$WORK/sa.json") || stop 'SA verification transport failed'
[[ "$code" == 200 ]] || stop "SA verification HTTP=$code"
jq -e --arg email "$SCANNER_SA" --arg project "$PROJECT" '.email==$email and .projectId==$project and (.disabled // false)==false' "$WORK/sa.json" >/dev/null || stop 'Scanner SA mismatch'
jq '{email,projectId,uniqueId,disabled:(.disabled // false)}' "$WORK/sa.json"
gc iam service-accounts keys list --iam-account="$SCANNER_SA" --managed-by=user --format=json > "$WORK/keys.json"
jq -e 'type=="array" and length==0' "$WORK/keys.json" >/dev/null || stop 'Unexpected user-managed SA keys'
printf '%s\n' 'SCANNER_USER_MANAGED_KEYS=0' 'P3A_PASS: two private buckets and one scanner SA verified' \
 'No explicit IAM binding, key creation, migration, deployment or object upload performed.' \
 'Inherited IAM effectiveness is not yet assessed (P3b).' 'SECURITY_GATE=NO_GO'
