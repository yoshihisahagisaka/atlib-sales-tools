# Assessment standalone service infrastructure proposal

Date: 2026-12-06

Status: approval candidate; not provisioned

## Recommended composition

Use the existing Assessment application and PostgreSQL boundary, with one private regional object bucket and one isolated malware-scanning execution boundary. Do not introduce another evidence, FACT, approval, or history system.

- Store each immutable artifact or uploaded original under a server-generated case-scoped object name. Create with a generation precondition and never overwrite it.
- Bind the stored generation, actual byte length and server-computed SHA256 to the existing immutable database record. A client-provided digest is never authoritative.
- Keep public access prevention and uniform bucket-level access enabled. Do not expose object URLs to the browser. Authorized downloads stream the exact generation through the Assessment server after a fresh case/operation check.
- Give the runtime a custom bucket role containing only `storage.objects.create` and `storage.objects.get`. Do not grant list, update, delete, retention-policy, IAM, or bucket-administration permissions.
- Run malware inspection under a distinct identity with read access only to the exact quarantined generation. Record scanner image digest, signature version, verdict time and inspected SHA256. The application accepts only a clean, matching verdict no older than 24 hours.
- Keep customer release fail-closed. Internal approval authorizes neither customer delivery nor public access.

The bucket region should match the approved application and database region. `asia-northeast1` is the candidate only if it matches the existing deployment decision; the final region is an approval item, not an implementation default.

## Roles and database rollout

Use separate Migration Owner and Runtime roles. Runtime remains `NOSUPERUSER`, `NOBYPASSRLS`, subject to `FORCE ROW LEVEL SECURITY`, and receives only the existing operation-scoped functions and the minimum `SELECT`/`INSERT` grants required by the approved repositories. It receives no `UPDATE`, `DELETE`, `TRUNCATE`, DDL, role-management, or policy-management privilege.

Candidate operation assignments are:

| Actor | Required operations | Explicit exclusions |
| --- | --- | --- |
| Assessment author | work read/write, evidence record/confirm/review, deliverable generate/reserve/reconcile/read | internal approval, customer release |
| Internal approver | work read, evidence review, deliverable read/approve-internal/return where the approved state machine permits it | generation by the same actor, customer release |
| Internal downloader | deliverable read for assigned cases | generation, approval, release |
| Migration Owner | approved migration transaction only | application traffic |

Apply the existing unnumbered candidates in dependency order after migration numbers are assigned from the shared ledger: case access and assignments; local text/document source; evidence; Preparation/Workspace persistence; standalone review; deliverable review; deliverable storage; standalone artifact command. Validate and commit each migration atomically. A rollback revokes assignments and application routing but preserves immutable records and append-only audit history; destructive rollback is not proposed.

## Retention, legal hold and release

Recommend seven years for internally approved customer deliverables and their binding review/audit records, subject to legal and contract approval. Recommend 90 days for unaccepted quarantined uploads and abandoned reservations, with deletion performed only by an approved lifecycle identity after confirming no legal hold or referenced immutable record. Do not lock a bucket retention policy until the period and exception process are approved because a lock is operationally irreversible.

Legal hold is an explicit authorized operation, separately audited, and unavailable to ordinary runtime actors. Customer-release authority is a separate role and state transition that remains unimplemented and denied until approved.

## Cost and operational estimate

For planning, reserve a monthly ceiling of JPY 3,000 for a low-volume isolated candidate (up to 10 GiB retained data, 100 uploads/scans and 100 authorized downloads). Storage and request charges should be materially below that ceiling at this volume; scanner CPU/memory and security tooling are the variable components. Before provisioning, the owner must produce a current Google Cloud Pricing Calculator estimate for the approved region, storage class, retention, scan duration and download volume. Network egress, long retention, repeated scans and security-product licensing are excluded from the ceiling and require a revised estimate.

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
