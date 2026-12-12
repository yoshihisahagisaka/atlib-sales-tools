# Assessment standalone service infrastructure proposal

Date: 2026-12-06

Status: approval candidate; not provisioned

## Recommended composition

Use the existing Assessment application and PostgreSQL boundary, with two private regional storage namespaces and one isolated malware-scanning execution boundary. Separate buckets are recommended so that quarantined originals and approved deliverables cannot acquire the same lifecycle or IAM policy. Do not introduce another evidence, FACT, approval, or history system.

- Store each immutable artifact or uploaded original under a server-generated case-scoped object name. Create with a generation precondition and never overwrite it.
- Bind the stored generation, actual byte length and server-computed SHA256 to the existing immutable database record. A client-provided digest is never authoritative.
- Keep public access prevention and uniform bucket-level access enabled. Do not expose object URLs to the browser. Authorized downloads stream the exact generation through the Assessment server after a fresh case/operation check.
- Give the runtime a custom bucket role containing only `storage.objects.create` and `storage.objects.get`. Do not grant list, update, delete, retention-policy, IAM, or bucket-administration permissions.
- Run malware inspection under a distinct identity with prefix-limited read access to quarantine objects. GCS IAM does not by itself express one object generation: the command and verdict must bind bucket, object name and generation, and the application must reject any different generation. Record scanner image digest, signature version, verdict time and inspected SHA256. The application accepts only a clean, matching verdict no older than 24 hours.
- Keep customer release fail-closed. Internal approval authorizes neither customer delivery nor public access.

Read-only inventory on 2026-12-06 confirmed project `msp-zabbix`, the existing `sales-tools` and `sales-tools-staging` Cloud Run services in `asia-northeast1`, and no Assessment-specific bucket or service account. Use four environment-separated bucket candidates: `msp-zabbix-assessment-staging-originals-an1`, `msp-zabbix-assessment-staging-deliverables-an1`, `msp-zabbix-assessment-prod-originals-an1` and `msp-zabbix-assessment-prod-deliverables-an1`. Names remain global-availability and approval candidates; none was created.

Do not replace each Cloud Run service's single application identity merely for Assessment. Bind bucket-specific custom roles to the existing `sales-tools-staging-sa@msp-zabbix.iam.gserviceaccount.com` in staging and `sales-tools-sa@msp-zabbix.iam.gserviceaccount.com` in production. Each identity is denied access to the other environment's buckets. Use separate scanner candidates `assessment-scanner-staging@msp-zabbix.iam.gserviceaccount.com` and `assessment-scanner-prod@msp-zabbix.iam.gserviceaccount.com`; scanner identities receive `storage.objects.get` on their own originals bucket only and no deliverables access. Runtime receives create/get on its own originals and deliverables buckets, without list/update/delete. Environment-specific binding, not a broad project role, is the isolation boundary.

Existing Secure Send knowledge is reusable: `ppap-virus-scan` runs ClamAV with 2 GiB and service-to-service authentication. Its current deployed image is fixed at `asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/ppap-virus-scan@sha256:01074b8516ecbe0e7821a9d19c1cbd6bc301be0759ccb51316831b97da8d1d67`. It is not approved for direct Assessment reuse because it uses the Compute default service account and PPAP-specific data/notification behavior. The candidate is a separately built Assessment scanner using the proven ClamAV pattern, zero minimum instances, a dedicated identity, a newly scanned and signed digest, and recorded signature database version. The existing digest is evidence of a working pattern, not the proposed production artifact.

Scanner release requires a build that runs `freshclam` without ignoring failure, records `main.cvd`/`daily.cvd`/`bytecode.cvd` versions and hashes in the image attestation, passes the container Security Gate, is signed, and is referenced by registry digest. A scheduled rebuild checks for definitions at least daily; staging promotes the exact scanned digest to production only after clean/EICAR/stale-definition acceptance. Runtime network egress is denied except for explicitly approved telemetry; definitions are not silently refreshed during a scan. A verdict older than 24 hours or produced by a different image/signature manifest fails closed.

The isolated PDF converter technical run used local image ID `sha256:d70f1077d70a973786fe2bf50f3095317e5d463e6ac8050d8fe9a997c3e8668c`, LibreOffice `26.8.3.1`, and font manifest SHA256 `4cbadac22501aa927a77a65f48e07e7dfc5bde8d8a9a11b51924f51b96ad87d9`. It ran nonroot with no network, read-only root, dropped capabilities, no-new-privileges and bounded CPU/memory/PIDs. This local ID is not a registry digest and the recorded Critical/High findings keep it NO-GO; publication or production use requires a newly scanned and signed digest.

## Roles and database rollout

Use separate Migration Owner and Runtime roles. Runtime remains `NOSUPERUSER`, `NOBYPASSRLS`, subject to `FORCE ROW LEVEL SECURITY`, and receives only the existing operation-scoped functions and the minimum `SELECT`/`INSERT` grants required by the approved repositories. It receives no `UPDATE`, `DELETE`, `TRUNCATE`, DDL, role-management, or policy-management privilege.

Candidate operation assignments are:

| Actor | Required operations | Explicit exclusions |
| --- | --- | --- |
| Assessment author | work read/write, evidence record/confirm/review, deliverable generate/reserve/reconcile/read | internal approval, customer release |
| Internal approver | work read, evidence review, deliverable read/approve-internal/return where the approved state machine permits it | generation by the same actor, customer release |
| Internal downloader | deliverable read for assigned cases | generation, approval, release |
| Migration Owner | approved migration transaction only | application traffic |

Apply the existing unnumbered candidates only after the shared base, Preparation and Workspace migrations already required by the application. After numbers are assigned from the shared ledger, the Assessment-specific dependency order is: case access and assignments; deliverable review; local text source; local document source; local evidence; standalone review; deliverable storage; standalone artifact command. `deliverable-review.sql` must precede sources/review because their authority and artifact bindings reference its contracts. Validate and commit each migration atomically. A rollback revokes assignments and application routing but preserves immutable records and append-only audit history; destructive rollback is not proposed.

Staging construction order after explicit approval is: create PAP/UBLA buckets without lifecycle deletion; create scanner staging identity; create bucket-scoped custom-role bindings; build, scan and sign the scanner/converter candidates; apply assigned migrations as Migration Owner; grant the documented Runtime ACL; add case assignments; mount the formal router only in staging; then run PG16, object generation/readback, scanner, reconciliation and PC/mobile acceptance. Rollback first unmounts the router and revokes runtime/scanner bindings, then disables new assignments. It does not drop tables, delete object generations or rewrite append-only history. Production repeats this sequence only with the already accepted digests and separate production bindings.

## Retention, legal hold and release

Apply the approved policy tracked by git_KAIZEN #204: drafts are retained for one year after case closure; approved artifacts and their binding review/audit records are retained for seven years; an active legal hold prevails over both periods. The earlier 90-day quarantine suggestion is withdrawn and must not shorten either approved class. Until a lifecycle review and two-person physical-deletion procedure are approved, no automatic deletion is enabled. Do not lock a bucket retention policy until the exact periods, closure event and legal-hold exception process are approved because a lock is operationally irreversible.

Legal hold is an explicit authorized operation, separately audited, and unavailable to ordinary runtime actors. Customer-release authority is a separate role and state transition. Its unnumbered fail-closed candidate is implemented, but remains unmounted and receives no runtime table grant until the individual staging execution steps are approved and accepted.

## Cost and operational estimate

Planning assumptions are 10 GiB Standard regional storage, 100 uploads/scans, 100 PDF conversions and 100 internal downloads per month, zero minimum instances, 1 vCPU/2 GiB and 30 seconds for each scanner or converter invocation, and no Internet egress. The 2026-12-06 Google list prices used are regional Standard storage USD 0.000027397/GiB-hour (about USD 0.20 for 10 GiB over 730 hours), Class A USD 0.005/1,000, Class B USD 0.0004/1,000, Cloud Run CPU USD 0.000018/vCPU-second and memory USD 0.000002/GiB-second. Scanner plus converter execution is `2 * 100 * 30 * (0.000018 + 2 * 0.000002) = USD 0.132`; this includes billed cold-start execution time within the 30-second assumption, but the assumption must be replaced by staging measurements. Object operations remain below USD 0.001.

The bounded monthly planning total is JPY 1,500 before tax at JPY 150/USD: storage and object/runtime operations about JPY 50; up to 2.5 GiB of scanner/converter images about JPY 30 after the Artifact Registry 0.5 GiB allowance; daily scanner signature rebuilds at five e2-standard-2 minutes each have a gross Cloud Build value of USD 0.90 (JPY 135), although the documented 2,500-minute billing-account free allowance may reduce the invoice; 30 freshly built scanner-image vulnerability scans at USD 0.26 each are USD 7.80 (JPY 1,170); and JPY 115 is reserved for bounded logs/attestations and rounding. A converter is scanned on each promoted release, not rebuilt daily; an additional release scan consumes USD 0.26. The JPY 3,000/month approval ceiling therefore retains roughly 50 percent headroom for longer cold starts, image growth and logging. It is not an authorization or a statement that the bill will equal JPY 1,500. A continuously warm 2 GiB scanner is explicitly excluded because it changes the cost by orders of magnitude. Provisioning work is estimated at 2-3 engineer-days for bucket/IAM/scanner wiring plus 1-2 engineer-days for isolated acceptance; this is a planning estimate, not an approved purchase price. Recalculate with the Google Cloud Pricing Calculator and confirm billing-account free-tier consumption immediately before approval.

Pricing sources checked on 2026-12-06: `https://cloud.google.com/build/pricing`, `https://cloud.google.com/artifact-registry/pricing`, `https://cloud.google.com/artifact-analysis/pricing`, and `https://cloud.google.com/storage/pricing`.

## Risks and controls

- Scanner false negatives or stale signatures: fail closed on missing/stale/nonmatching verdicts, pin the scanner image, and alert on signature update failure.
- Unknown upload outcome: discover the committed reservation/command first, reconcile the exact object generation, and never retry a create blindly.
- Orphan objects: retain quarantine metadata and reconcile by immutable request ID; do not delete automatically while outcome is unknown.
- Cross-case disclosure: resolve authenticated principal, assignment and operation on every read; retain FORCE RLS and prohibit object listing.
- Retention lock mistakes: require a separate approval and dry-run lifecycle report before locking.
- Cost growth: budget alert at 50/80/100 percent and object-count/storage metrics; no automatic public egress.

## Approval and execution checklist

Approval is required for the exact project/environment, bucket name and region; service identities and custom IAM roles; migration numbers and execution roles; scanner product, pinned digest, signature/update policy and network boundary; retention periods and whether/when to lock them; legal-hold operators; download and customer-release roles; and the final cost estimate.

After approval, provision only in an isolated environment first, run restricted-role PostgreSQL 16 tests, real scanner tests with benign and controlled test samples, object-generation/readback/SHA verification, PC/mobile authorized download tests, and recovery/idempotency tests. Production provisioning, shared migration, IAM assignment, registry publication, deployment, customer release and Security Gate changes remain separate controlled actions.
