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
3. `deliverable-review.sql` — immutable artifact and review event ledger; creates shared prevent_assessment_deliverable_history_mutation trigger function REQUIRED before the sources and later candidates. Requires existing Preparation table.
4. `local-text-source.sql`; `local-document-source.sql`; `local-evidence.sql` — case access and shared deliverable trigger required. Text and document originals remain separate from confirmed evidence. Relative NEXT offsets are illustrative only; allocate consecutive numbers only after live ledger and approval.
5. `NEXT+7 standalone-review.sql` — requires case access and the existing Preparation/Workspace contracts.
6. `NEXT+8 deliverable-storage.sql` — requires case access and deliverable review.
7. `NEXT+9 standalone-artifact-command.sql` — requires case access, standalone review, reservation and storage; records `INTERNAL` versus `CUSTOMER_CANDIDATE` purpose and disclosure hash at creation.
8. `NEXT+10 customer-delivery.sql` — requires case access, standalone review, deliverable artifact/storage and artifact-command provenance.

`master-revisions.sql` is not a customer-delivery dependency. It is excluded unless the actual live repository inspection proves it is absent and required by the mounted UI path. The exact file SHA256, Git blob, byte count and chosen numbers must be generated only after the live ledger output is attached to the approval ticket.

## Runtime minimum privilege candidate

- No ownership, schema CREATE, BYPASSRLS, TRUNCATE, DELETE, UPDATE, ALTER, function ownership or trigger disablement.
- `SELECT` only on case-scoped tables needed by the mounted operation.
- Recipient resolution reuses `it_management_diagnosis_case_v2.contact_id` joined to the same `company` and `contact`. Runtime therefore needs the existing narrow `SELECT` path on those three shared tables; no new recipient registry, broad contact search or email-based identity matching is introduced. Secure transfer is available only when that exact bound Contact has an email; in-person remains explicit.
- `INSERT` only on append-only candidate, manifest, command, reservation/storage and event tables used by the corresponding repository method.
- `EXECUTE` only on explicitly named SECURITY DEFINER validation functions. Each function must be owned by the migration owner, have fixed `search_path=pg_catalog`, be revoked from PUBLIC and be tested through the Runtime role with FORCE RLS.
- Capability and case assignment are resolved per transaction. Revocation must fail on the next transaction. There is no blanket case UPDATE grant.

## Fixed read-only checkpoint

Reuse the previously successful existing Cloud Run Job `sales-tools-staging-migration-ledger-verifier` (2026-11-27 execution `sales-tools-staging-migration-ledger-verifier-zh96t`, fixed image digest `sha256:3ff57c394171733900a412161fe6abc1b910a929198c88ea8d1b432b53719748`). Verify its current identity/image/command/args, one task/no retry, exact DB_NAME/DB_USER/DB_SOCKET_PATH/DB_PASSWORD Secret reference and Cloud SQL attachment; do not read the password. Run the fixed metadata-only script `scripts/migration/preflightAssessmentStagingBReadOnly.cjs` via `node -e` execution args override once, no Job or IAM change. This is a new query payload on the proven connection path, not a previously accepted B execution. If current Job differs or override authorization fails, STOP without adding rights or retrying. Retrieve execution-specific logs and compare immutable Job spec before/after. The old ledger result (through 023, 037/038 absent on 2026-11-27) is historical, not current; check actual baseline before planning any numbers.

The script opens `BEGIN READ ONLY`, captures database/principal/version, the entire current migration ledger, exact role flags, table ACL/RLS/FORCE RLS and Assessment function owner/SECURITY DEFINER/search-path/ACL, then rolls back. Separately attach the already permitted read-only Cloud SQL backup description. Any unexpected database, principal, missing ledger, role flag, owner, ACL or pre-existing object is a STOP.

## Apply and rollback proposal after individual B approval

1. Produce the immutable allowlist from the approved commit and live `NEXT`; include path, Git blob, SHA256, bytes, dependency and expected prior ledger row for every file.
2. Verify HEAD/tree/allowlist and backup/PITR status with the existing Runner pattern. Abort before SQL on mismatch.
3. Apply one migration per transaction as Migration Owner. Verify the new ledger row and object fingerprint before continuing.
4. Rehearse through `sales_tools_runtime`: same-case allowed operations, cross-case/organization denial, revoked assignment denial, append-only mutation denial, concurrent request idempotency, and customer-package purpose/disclosure enforcement.
5. Rollback by disable-mount/revoke only approved new grants and preserve schema/history. No DROP or destructive rollback authorized, including empty tables. Any physical removal requires separate explicit approval with dependency and data/backup verification.

## Remaining STOPs

- Live ledger/ACL/FORCE RLS output and an individually approved migration number are absent.
- Recipient resolution and customer generation are now connected without new infrastructure: the exact existing Case Contact is resolved in the authorized transaction, and the existing formal generation route accepts customer DOCX/PDF/Evidence Book commands. The immutable command persists purpose, exact disclosure selection/hash and derivative receipt; approval reconstructs the disclosure and derivative before accepting the bytes. Candidate insertion rejects internal artifacts and mismatched parent generation, converter, review or disclosure.
- No transmission is performed. `DELIVERY_RECORDED` requires a separately verified secure-transfer receipt or in-person acknowledgement hash; uncertain results are recorded as `DELIVERY_OUTCOME_UNKNOWN` and must not cause blind resend.
- Security Gate remains NO-GO; staging mount/deploy is outside this approval candidate.

## Regression classification

The established non-browser Node runner was used rather than mixing Playwright files into `node --test`: 692 tests, 678 PASS, 4 FAIL and 10 SKIP. The four failures are the same pre-existing baseline categories recorded before this delta: two Current Design v1 golden expectations, Sales Activity attribution fixture state, and a source-text wiring assertion. The ten skips are explicit external PostgreSQL/AI opt-ins. Customer-delivery and artifact delta tests pass 12/12, including actual repository append/idempotent retry, TypeScript build passes, and no new failure is attributable to this change.

## Delta review 2026-12-08
The submitted 705 mixed-run result is not a comparable non-browser regression. Use the existing split test entry points and list the exact additional failures; retain four baseline failures as unresolved launch impact until classified. No new UI render layout change needed. Formal customer command path and actual recipient selection remain STOP; reuse existing Sales Tools `company` / `contact` / case/primary-contact identities, with explicit case-scoped authorized recipient/method decision, not a new enterprise recipient registry, no automatic authorization based on contact existence. Review existing approval contract and implement only required case-scoped binding, no cross-case or email fallback. Customer DOCX/PDF/Book command must persist exact purpose/disclosure selection and source/derivation in the existing reservation workflow, no duplicate storage, prove correct parent and approved exact bytes at release. Release cannot read command provenance without operation-scoped policy; narrow local DELIVERABLE_RELEASE read only added to candidate SQL. No actual grant/mount or migration numbering. Fix and verify actual restricted PG16 repository integration and SQL delta before approval. No re-run of A1/A2.

## Integration review and final preflight boundary
HEAD da75c6128ac29ba76850552de6d5925cce668bd2 / f73c8c1ac8b21b020515d279fb059b4841610ce0 verified, 12 focused pass and 692 split-run result reported. Current receipt/idempotency repository test uses a mocked PoolClient, not restricted real PostgreSQL. Existing real-source/browser/live PDF evidence stays accepted for its prior scope; customer generation and package/release/outcome actual restricted-PG16 acceptance still required before grant/mount. Current formal routes support generate/individual internal approval; package approval/release/outcome operator/UI composition is not yet mounted. Do not claim full customer workflow acceptance.
- PostgreSQL 16 locking SELECT requires UPDATE privilege (https://www.postgresql.org/docs/16/sql-select.html). Recipient query's FOR KEY SHARE was inconsistent with SELECT-only contract and does not block non-key changes. Reuse existing authorized local case resolver: RELEASE-only exact company/contact FOR SHARE under definer, after existing case lock, and plain scoped SELECT in repository. Verify real owner lock privilege, no runtime UPDATE expansion, missing/cross-case recipient denial and concurrent email/contact mutation. No new role or registry. New SQL candidate only; not applied or tested in chat.
- Delivery trigger checks exact method-to-evidence kind, nonempty ID, non-null SHA and true deliveryRecorded; this closes SQL three-valued NULL acceptance in the previous predicate. Actual receipt bytes/evidence provenance must be resolved or independently human-verified and bound to the authorized package before recording a completed outcome; mere format-valid ID/SHA is not proof of delivery. Reuse approved manual evidence path, no automatic transmission. Add negative SQL tests for missing/null/wrong kind/hash and verify through restricted Runtime, not only mock.
- Prior Cloud Run connection success is confirmed by archived execution sales-tools-staging-migration-ledger-verifier-9f88v (2026-09-21 UTC); prior cited 2026-11-27 zh96t not independently confirmed in retrieved evidence. Exact current Job still must pass preflight. Preflight payload blob b77fbdf11836e53d8ef650dd90a0d5fd1daa745e is unchanged from 5dea7add; previous fixed command remains usable. No need to repeat an already successful execution; recover logs if executed. B live ledger/ACL remains pending. No migration number, DB change, grant, backup, deploy, merge or actual customer release. Security NO-GO.
