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

Read-only inventory on 2026-12-06 confirmed project `msp-zabbix`, the existing `sales-tools` and `sales-tools-staging` Cloud Run services in `asia-northeast1`, and no Assessment-specific bucket or service account. The approval candidates are therefore `msp-zabbix-assessment-originals-an1` and `msp-zabbix-assessment-deliverables-an1` in `asia-northeast1`, plus `assessment-runtime@msp-zabbix.iam.gserviceaccount.com` and `assessment-scanner@msp-zabbix.iam.gserviceaccount.com`. Names remain availability and approval candidates; none was created.

Existing Secure Send knowledge is reusable: `ppap-virus-scan` runs ClamAV with 2 GiB and service-to-service authentication. Its current deployed image is fixed at `asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/ppap-virus-scan@sha256:01074b8516ecbe0e7821a9d19c1cbd6bc301be0759ccb51316831b97da8d1d67`. It is not approved for direct Assessment reuse because it uses the Compute default service account and PPAP-specific data/notification behavior. The candidate is a separately built Assessment scanner using the proven ClamAV pattern, zero minimum instances, a dedicated identity, a newly scanned and signed digest, and recorded signature database version. The existing digest is evidence of a working pattern, not the proposed production artifact.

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

## Retention, legal hold and release

Apply the approved policy tracked by git_KAIZEN #204: drafts are retained for one year after case closure; approved artifacts and their binding review/audit records are retained for seven years; an active legal hold prevails over both periods. The earlier 90-day quarantine suggestion is withdrawn and must not shorten either approved class. Until a lifecycle review and two-person physical-deletion procedure are approved, no automatic deletion is enabled. Do not lock a bucket retention policy until the exact periods, closure event and legal-hold exception process are approved because a lock is operationally irreversible.

Legal hold is an explicit authorized operation, separately audited, and unavailable to ordinary runtime actors. Customer-release authority is a separate role and state transition that remains unimplemented and denied until approved.

## Cost and operational estimate

Planning assumptions are 10 GiB Standard regional storage, 100 uploads/scans and 100 internal downloads per month, a zero-minimum-instance scanner using 1 vCPU/2 GiB for 30 seconds per scan, and no Internet egress. At current list-price order of magnitude, storage is about USD 0.25/month and scanner compute about USD 0.07/month before free tier; operations are below USD 0.01. At JPY 150/USD this is roughly JPY 50/month, excluding logs, Artifact Registry, vulnerability scanning, build minutes, egress and support. Reserve JPY 3,000/month until actual scan duration and retained volume are measured. A continuously warm 2 GiB scanner is explicitly excluded because it changes the cost by orders of magnitude. Provisioning work is estimated at 2-3 engineer-days for bucket/IAM/scanner wiring plus 1-2 engineer-days for isolated acceptance; this is a planning estimate, not an approved purchase price. Recalculate with the Google Cloud Pricing Calculator immediately before approval.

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
