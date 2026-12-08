# Assessment staging B execution approval candidate — 2026-12-08

Status: **NOT EXECUTION-APPROVED**. A1 and A2 were not rerun. Security Gate remains **NO-GO**. This document authorizes no migration number, database write, grant, backup, registry publication or deployment.

## Read-only facts

- Project `msp-zabbix`; Cloud SQL `sales-tools-staging-db`, PostgreSQL 16, `asia-northeast1`, RUNNABLE, zonal `db-f1-micro`, 10 GB SSD with auto-resize.
- Cloud Run staging currently names database `sales_tools_staging_f4`, runtime user `sales_tools_runtime`, and service account `sales-tools-staging-sa`.
- Database users `sales_tools_migration` and `sales_tools_runtime` exist. Backups are enabled with 30 retained backups; PITR is enabled with seven days of transaction logs. The latest observed backup completed successfully on 2026-12-08.
- No authorized SQL route was available to this worker: the fixed test VM has no active principal, the instance has no authorized network for this host, and secret access/impersonation was not approved. Therefore the live migration ledger, object ACL and FORCE RLS values are deliberately **not inferred** from historical evidence.

## Candidate dependency order

The allocation below is relative only (`NEXT+n`); it is not a reservation. `NEXT` must be calculated from the live ledger by the approved operator.

1. `NEXT+0 case-access.sql` — requires existing `it_management_diagnosis_case_v2`.
2. `NEXT+1 workspace-drafts.sql` and `NEXT+2 budget-drafts.sql` only if the live repository route selected for staging still lacks their existing tables. They are not dependencies of customer delivery itself.
3. `NEXT+3 local-text-source.sql`; `NEXT+4 local-document-source.sql`; `NEXT+5 local-evidence.sql` — each requires case access. Text and document originals remain separate from confirmed evidence.
4. `NEXT+6 deliverable-review.sql` — immutable artifact and review event ledger.
5. `NEXT+7 standalone-review.sql` — requires case access and the existing Preparation/Workspace contracts.
6. `NEXT+8 deliverable-storage.sql` — requires case access and deliverable review.
7. `NEXT+9 standalone-artifact-command.sql` — requires case access, standalone review, reservation and storage; records `INTERNAL` versus `CUSTOMER_CANDIDATE` purpose and disclosure hash at creation.
8. `NEXT+10 customer-delivery.sql` — requires case access, standalone review, deliverable artifact/storage and artifact-command provenance.

`master-revisions.sql` is not a customer-delivery dependency. It is excluded unless the actual live repository inspection proves it is absent and required by the mounted UI path. The exact file SHA256, Git blob, byte count and chosen numbers must be generated only after the live ledger output is attached to the approval ticket.

## Runtime minimum privilege candidate

- No ownership, schema CREATE, BYPASSRLS, TRUNCATE, DELETE, UPDATE, ALTER, function ownership or trigger disablement.
- `SELECT` only on case-scoped tables needed by the mounted operation.
- `INSERT` only on append-only candidate, manifest, command, reservation/storage and event tables used by the corresponding repository method.
- `EXECUTE` only on explicitly named SECURITY DEFINER validation functions. Each function must be owned by the migration owner, have fixed `search_path=pg_catalog`, be revoked from PUBLIC and be tested through the Runtime role with FORCE RLS.
- Capability and case assignment are resolved per transaction. Revocation must fail on the next transaction. There is no blanket case UPDATE grant.

## Fixed read-only checkpoint

Run the following from the existing approved migration Runner with its normal secret injection; do not print the URL and do not substitute the Runtime identity:

```powershell
node scripts/migration/preflightAssessmentStagingBReadOnly.cjs > assessment-staging-b-db-preflight.json
Get-FileHash assessment-staging-b-db-preflight.json -Algorithm SHA256
```

The script opens `BEGIN READ ONLY`, captures database/principal/version, the entire current migration ledger, exact role flags, table ACL/RLS/FORCE RLS and Assessment function owner/SECURITY DEFINER/search-path/ACL, then rolls back. Separately attach the already permitted read-only Cloud SQL backup description. Any unexpected database, principal, missing ledger, role flag, owner, ACL or pre-existing object is a STOP.

## Apply and rollback proposal after individual B approval

1. Produce the immutable allowlist from the approved commit and live `NEXT`; include path, Git blob, SHA256, bytes, dependency and expected prior ledger row for every file.
2. Verify HEAD/tree/allowlist and backup/PITR status with the existing Runner pattern. Abort before SQL on mismatch.
3. Apply one migration per transaction as Migration Owner. Verify the new ledger row and object fingerprint before continuing.
4. Rehearse through `sales_tools_runtime`: same-case allowed operations, cross-case/organization denial, revoked assignment denial, append-only mutation denial, concurrent request idempotency, and customer-package purpose/disclosure enforcement.
5. Rollback before traffic uses the new objects may drop only the newly created leaf objects in reverse order (`customer-delivery`, command, storage, review, evidence/source, case access) after confirming no rows. Once immutable business records exist, rollback is forward-fix/disable-mount only; history is never deleted.

## Remaining STOPs

- Live ledger/ACL/FORCE RLS output and an individually approved migration number are absent.
- The approved recipient Registry contract is absent; release remains fail-closed when no real case-scoped resolver is injected.
- Customer-specific rendering already exists, but the formal reservation/storage workflow still lacks its dedicated command path. Candidate insertion now rejects artifacts without persisted `CUSTOMER_CANDIDATE` purpose and exact review/disclosure binding, so internal artifacts cannot be relabelled. This safe failure must remain until that workflow is connected and accepted.
- No transmission is performed. `DELIVERY_RECORDED` requires a separately verified secure-transfer receipt or in-person acknowledgement hash; uncertain results are recorded as `DELIVERY_OUTCOME_UNKNOWN` and must not cause blind resend.
- Security Gate remains NO-GO; staging mount/deploy is outside this approval candidate.
