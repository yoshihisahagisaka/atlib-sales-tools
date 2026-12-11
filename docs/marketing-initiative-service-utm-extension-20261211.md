# Marketing Initiative service UTM extension — 2026-12-11

## Canonical base

- Implementation base: `c217a8de9e8027b3acfd6c6e5a02103f3369f3bf`, the latest approved WSC branch containing Staff source `2ce0c325bb003f6462f1a48f0e4a1bda29962621` and WEB approved source `8f5ed74533e629cda65e8cc1be6ae0638fa181d0`.
- Business anonymous KPI is inherited from PR #100 commits `55a1b7203103c1a8c9e12306b49f725aff8c2b91` and `15122dcb0e65fb6d929e1428078de931d2c1017d`; no redesign of its event-time classification was made.
- Insight production revision `secumie-insight-general-prod-notify-03e48d9` maps to source `03e48d93817d9c97e29af8afa6c5de4125ebdeef` and public image `sha256:4baf0622413b8d671d2d66c6f606ddfc313dfeb7ee417d9a964a35f04f97c9c8` in the existing release evidence.
- `main` is not the base because it does not reproduce the serving Staff/SECU:MIE source.

## Minimal delta

- Extend the initiative service-key constraint and API enum to `IT_KAIZEN`, `BUSINESS_WEB`, `SECUMIE_WEB`, and `SECUMIE_INSIGHT` without changing Migration 034.
- Preserve IT KPI SQL and response fields unchanged.
- Reuse Business anonymous daily buckets. `REGISTERED` is fixed at event receipt; `OTHER` is not retrospectively reconstructed. Consultation leads remain dynamically matched, with the existing inactive timestamp boundary.
- Capture SECU:MIE UTM5 only in `/api/start`. UTM5 is part of the immutable idempotency payload hash and is never accepted by completion, consultation, or Insight revision routes.
- Query the Sales Tools and SECU:MIE databases through their existing separate pools. No cross-database SQL, FDW, shared role, or broad grant is introduced.
- Return `serviceKpi.status=UNKNOWN` when a service adapter is unavailable and `ERROR` when its read fails; absence/failure is not converted to zero.

## Migration boundary

All new SQL remains unnumbered. Production ledger read-only verification must precede number assignment. The SECU:MIE candidate grants only writer INSERT and staff SELECT for the five new columns. No Production SQL was executed.

## Verification evidence

- TypeScript build: PASS.
- Focused existing/delta suite: 23 PASS, covering PR #100 anonymous KPI, current SECU:MIE runtime/admin boundaries, and unchanged Marketing Initiative behavior.
- New delta contract: 3 PASS, covering four service keys, immutable/nullable SECU:MIE UTM intake, kind separation, test exclusion, exact NULL-safe UTM matching, and inactive history cutoff.
- Existing broader PASS evidence was reused and not rerun.

## Release STOPs

- Assign migration numbers only after both Sales Tools and SECU:MIE Production ledgers are read read-only and ownership/ACL deltas are approved.
- Corporate Business Self Check still needs the already-designed event sender/widget/CSP release; backend availability alone does not produce events.
- Staff image Security Gate remains NO-GO after the expired exception and invalid substituted scan. A new release must use the corrected scan-identity gate and approved Staff Security Gate lane.
- Production image build/push, migrations, deploy, traffic, and merge require separate approval.

## R1 delta acceptance — 2026-12-11 JST

- Handoff ZIP SHA-256: `af7ee60e230d368e1d2b733810061f5a3c42be57e663e94ca4c0918beb543707`; packaged `apply-r1.cjs` SHA-256: `4e94df0fbc8c78d7936688a356669571d92a86737da24c46a556a54a79d59f5a`, matching `SHA256SUMS.txt`.
- Applied by the packaged transformer to clean fixed HEAD `42f2ae8c6a42a9279852906c757e8bc59981e484`. Source delta commit: `73bb38bf28229a5a866aa3821dc2fbbf3db06851`.
- `git diff --check` PASS and TypeScript build PASS. Packaged tests: Unit 9/9 PASS, Chromium Browser 1/1 PASS, disposable local-only PostgreSQL 16 delta 1/1 PASS. The PG fixture used loopback port 55439 and the existing synthetic roles, then was removed.
- Affected existing acceptance only: Marketing Initiative / PR #100 anonymous KPI / SECU:MIE runtime-admin 23/23 PASS; existing service-UTM delta 3/3 PASS with `TS_NODE_FILES=true`. Historical unrelated suites were not rerun.
- Browser acceptance covered the packaged management UI and drill-down. Public WEB/Insight `/api/start` tuple/absent/malformed intake and unchanged completion/consultation/revision flows remain a release-candidate E2E gate; no Production submission was made.

## Production read-only ledger / owner / ACL evidence — 2026-12-11 JST

- Sales Tools was queried with `sales_tools_migration` inside `BEGIN READ ONLY`; PostgreSQL `16.16`, database `sales_tools`, `transaction_read_only=on`. Every ledger entry is present once through `038_paid_assessment_preparation_selection.sql`; `034_marketing_initiative_v1.sql` is present once. `marketing_initiative` owner is `sales_tools_migration`; the observed ACL is unchanged (`sales_tools_app=arwd`, owner full privileges).
- The old 036 verifier correctly stopped with `UNEXPECTED_MIGRATION` because 037 and 038 now exist; it is stale evidence, not a database failure. The full read-only ledger resolves the next Sales Tools candidates as 039 and 040 for the two currently unnumbered, independently reviewed SQL files. Exact assignment/order still requires migration-owner approval and refreshed manifests/runbooks; no file was renamed in this PR.
- SECU:MIE General was queried with `secumie_general_migration_prod` inside `BEGIN READ ONLY`; PostgreSQL `16.16`, database `secumie_general`, `transaction_read_only=on`. Ledger 001–006 is exact, once each; `schema_migrations` and all five application tables are owned by `secumie_general_migration_prod`. Migration/writer/staff roles remain non-superuser, non-createdb, non-createrole, non-replication, non-bypass-RLS with limits 1/4/40 and no writer/staff membership in the migration role. The next candidate is 007; the SQL remains unnumbered pending approval.
- No Production DDL, DML, migration, role, grant, IAM, Secret, service, traffic, registry, or deployment change was made.

## Runtime assembly and remaining release gates

- Current Staff is `sales-tools-secumie-staff-a700eab`, serving 100% at digest `sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936`.
- The checked-in `release/secumie-general-staff-wsc-overlay/` is a four-WSC-file overlay over the earlier phase-3 image and does not copy the R1 server/routes/repositories/admin assets. Therefore `src/server.ts` typecheck is not sufficient release evidence. A future approved Staff candidate must assemble the R1 files on the actual `a700eab...` lineage while preserving the WSC overlay, dedicated pools, configuration, and rollback identity; this PR does not build or push that candidate.
- Business anonymous backend remains default-off for Production until the already-designed Corporate sender/widget, Turnstile, CSP, `BUSINESS_KAIZEN_ANONYMOUS_KPI_PUBLIC_READY=true`, end-to-end evidence, and explicit release approval are complete. Consultation counts remain independent.
- Staff Security Gate remains NO-GO: the existing image has unresolved observed findings and no valid reusable exception. A new digest requires the approved scan-identity/security lane and explicit owner decision. Public WEB/Insight image/security gates remain separate.

R2 numbered candidates, isolated delta evidence, Corporate PR #80 pin, public Runtime acceptance, Staff Overlay source candidate, and the single production approval package are recorded in `docs/marketing-utm-r2-release-candidate-20261212.md`. This does not change the NO-GO or authorize any production operation.
