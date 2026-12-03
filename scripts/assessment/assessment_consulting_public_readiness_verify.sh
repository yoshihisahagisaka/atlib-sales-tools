#!/usr/bin/env bash
set -Eeuo pipefail

EXPECTED_COMMIT="${1:-}"
if [[ -z "$EXPECTED_COMMIT" ]]; then
  echo "usage: $0 <expected-commit>" >&2
  exit 64
fi

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"
ACTUAL_COMMIT="$(git rev-parse HEAD)"
[[ "$ACTUAL_COMMIT" == "$EXPECTED_COMMIT" ]] || { echo "commit mismatch: $ACTUAL_COMMIT" >&2; exit 65; }
[[ "$(node -p 'process.versions.node.split(`.`)[0]')" == "24" ]] || { echo "Node.js 24 required" >&2; exit 66; }

EVIDENCE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/assessment-public-readiness.XXXXXX")"
LOG="$EVIDENCE_DIR/verification.log"
finish() {
  local status=$?
  {
    echo "VERIFY_EXIT=$status"
    echo "SOURCE_COMMIT=$ACTUAL_COMMIT"
    echo "SOURCE_TREE=$(git rev-parse HEAD^{tree})"
    git status --short
  } >>"$LOG" 2>&1 || true
  tar -C "$(dirname "$EVIDENCE_DIR")" -czf "$ROOT/assessment-public-readiness-evidence-${ACTUAL_COMMIT:0:12}.tar.gz" "$(basename "$EVIDENCE_DIR")" || true
  if command -v sha256sum >/dev/null; then sha256sum "$ROOT/assessment-public-readiness-evidence-${ACTUAL_COMMIT:0:12}.tar.gz" || true; fi
  echo "EVIDENCE_DIR=$EVIDENCE_DIR"
  exit "$status"
}
trap finish EXIT

exec > >(tee -a "$LOG") 2>&1
echo "ASSESSMENT_PUBLIC_READINESS_VERIFY_BEGIN"
echo "SOURCE_COMMIT=$ACTUAL_COMMIT"
echo "SOURCE_TREE=$(git rev-parse HEAD^{tree})"
git diff --check
npm ci
npm run build
mapfile -t TESTS < <(find test -maxdepth 1 -type f \( -name 'assessment*.test.ts' -o -name 'paidAssessment*.test.ts' \) -print | sort)
node -r ts-node/register --test "${TESTS[@]}"
node --test test/businessWebTimeRexUrl.test.cjs

# Fail closed if public routes or bearer bypasses are introduced for the work tool.
! grep -RInE "app\.use\('/api/(public|it-management-kaizen)/.*(assessment-work|workspace)" src/server.ts
! grep -RInE "Authorization.*Bearer|req\.headers\.authorization" src/routes/adminAssessmentWorkspace.ts
grep -q "adminAuthGate" src/server.ts
grep -q "customerReleaseAllowed(_artifact:DeliverableArtifact):false" src/domain/paidAssessmentDeliverableReview.ts

sha256sum prototypes/paid-assessment-work-tool/*.sql >"$EVIDENCE_DIR/prototype-sql.sha256"
git diff --check
echo "ASSESSMENT_PUBLIC_READINESS_VERIFY_PASS"
