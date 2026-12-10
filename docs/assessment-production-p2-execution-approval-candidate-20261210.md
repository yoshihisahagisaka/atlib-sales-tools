# Assessment production P2 individual execution approval candidate — 2026-12-10 JST

Status: **NOT EXECUTION APPROVED / Security Gate NO-GO**. This ticket does not authorize production Migration, role, Grant, Secret, route mount, deployment, traffic, customer delivery, or backup creation. FACTACT remains Phase 2.

## Fixed measured baseline

- Production `sales_tools`, PostgreSQL 16.16, ledger contains the exact 38 filenames through 036 once; 037/038 and all `paid_assessment_*` objects are absent.
- Evidence SHA256: `500845f4e5d83f91635e27e8d083e5935745f060b5ec03f3b7d48f6eb32f76a7`.
- Existing `sales_tools_app`, its inherited privileges, public-schema capability, default ACL, shared pool and shared objects remain unchanged.
- A1/A2/B1/P1 and previously accepted isolated tests are not rerun by this package.

## P2a approval unit — exact 037/038 foundation

Use `migration-allowlists/production-assessment-foundation-037-038.candidate.json` and the existing runner only. The immutable order is 037 then 038. Original Git blobs and SHA256 must match the manifest; no SQL rewrite or wrapper is allowed. Expected ledger transition is exactly 38→40, one row per filename. A retry must report both files skipped.

Execution preconditions: same approved immutable migration image; verified backup/PITR and restore point metadata; current ledger still 38; target tables absent; migration role owns DDL and has schema/ledger capability; advisory lock and bounded lock/statement timeouts; no concurrent migration. Abort on any drift.

Postconditions: both tables and append-only triggers owned by `sales_tools_migration`; `sales_tools_app` has SELECT/INSERT and lacks UPDATE/DELETE/TRUNCATE only on the two new tables; legacy object ACL, role attributes and default ACL are unchanged. No business rows or route mount.

Rollback: before execution, stop on drift. During execution, the existing per-file DDL+ledger transaction rolls back the failing file. After a committed production file, do not DROP or erase ledger/history; stop traffic activation and create a reviewed forward correction.

## P2b approval unit — dedicated formal boundary

Candidate order and exact hashes are in `migration-allowlists/production-assessment-formal-boundary.candidate.json`. The first 12 files are existing unnumbered SQL originals; item 13 is the explicit ACL/RLS overlay. Migration numbering is deliberately unreserved.

Provisioning candidate, to be executed only by the approved Cloud SQL role-administration path:

```sql
CREATE ROLE sales_tools_assessment_runtime LOGIN
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS INHERIT;
```

The role must have no membership in `sales_tools_app` or `cloudsqlsuperuser`, no schema CREATE, no ownership, and no direct access to authority binding/assignment tables. The Core resolver remains unexposed. Only `resolve_local_paid_assessment_case_access` receives EXECUTE. Formal operational tables receive named SELECT/INSERT only; existing source tables receive named SELECT only; Workspace formal read is FORCE RLS and case-context bound. Budget writes and master writes are not granted.

Connection candidate: separate approved credential and Secret, `createAssessmentPool`, max 1 connection per instance, application name `sales-tools-assessment`, no fallback to `DB_USER`/legacy credentials. The existing pool remains max 5 and unchanged. Before approval, determine current and maximum overlapping Cloud Run revisions/instances and keep the aggregate below the 22 non-reserved connections with operational headroom; no tier change is implied.

Route cut-over must be atomic with the formal ACL because direct legacy grants on formal tables are removed. If the dedicated connection, assignment data, RLS verification, private artifact store, converter, scanner, or evidence verifier is unavailable, customer and formal routes remain unmounted/fail-closed. A privileged co-located legacy app is not claimed to be compromise-isolated by this database role.

## Required isolated and approval evidence

- P2a: production-shaped role/default ACL/schema_migrations owner delta; induced ledger failure proves DDL+ledger rollback; 38→40; no-op retry; unchanged legacy privileges.
- P2b: exact 13-file bytes/order; PG16 role membership/effective privilege readback; FORCE RLS same-case/cross-case/revocation; append-only mutation rejection; security-definer owner and fixed `search_path`; spoofed GUC/direct SQL rejection.
- Customer delivery: actual restricted-Runtime generation of customer DOCX/PDF/Evidence Book, actual `insertCandidate`, `approve`, `authorizeRelease`, independently verified receipt bytes, idempotent `recordDeliveryOutcome`, metadata mismatch negatives, and no external send.

## Individual approvals still required

1. P2a migration execution (target, image digest, backup metadata, timeouts and operator).
2. Role creation route and exact role attributes.
3. Formal SQL numbering and 13-file execution.
4. Dedicated Secret and deployment binding, bounded instance/revision count.
5. Atomic formal Router cut-over and rollback window.
6. Security Gate resolution. Customer delivery remains separately disabled until all applicable approvals pass.

## Supervisor review — 2026-12-10 JST
Verified 111857f154f4608abfb068ed5712fc9741459ae7 / 5172b7ac4e8b882559edf128fd129a91a7a38900 and #7576591310. Accept reported P2a and real customer command chain in their measured fixture scope, no repeat. Actual formal overlay originally allowed workspace SELECT only WORK_READ, but existing readAuthorizedSnapshot explicitly permits EVIDENCE_REVIEW, DELIVERABLE_GENERATE, DELIVERABLE_APPROVE_INTERNAL, DELIVERABLE_RECONCILE and LOCAL DELIVERABLE_RELEASE. Extend only existing LOCAL case-scoped SELECT to these exact existing operations; no WRITE grant. Pin revised overlay SHA and add source assertion. This change has not been run in chat. Prior chain used real converter and actual repositories; receipt verifier independently supplies candidate/recipient but echoes method and SHA set from command input; production receipt adapter remains disabled until trusted evidence source. Verify only overlay read compatibility under restricted Runtime with actual 13-file overlay and exact operation/cross-case/no context/WRITE denial. No rerun of previously accepted unrelated tests. Existing workspace/master/budget save and rebind APIs currently use shared pool; do not enable legacy routes into new formal tables once legacy grants removed; actual authorized editing/assignment onboarding composition must be ready before service-in, not claim read-only workspace as full business acceptance. No broad grants. Custom GUC policy assumes trusted authorized repository path, not independent SQL privilege barrier; no arbitrary SQL exposure. Formal 12 creation SQLs inherit existing default ACL, so applying all 13 as separate commits creates transient legacy access. Formal schema + overlay + exact numbered ledger entries must be committed atomically under existing advisory-lock protocol, or use verified equivalent per-file deny-before-commit; no temporary broad grants, no global default ACL rewrite. Separate approved role provisioning prior to group. P2a remains independent: 037/038 original bytes and prior isolated atomicity/no-op evidence accepted. Exact actual backup/restore, immutable migration execution image security evidence and current revision/ledger drift precheck still required before P2a execution. No formal numbering, production writes or approval issued. Security NO-GO.
