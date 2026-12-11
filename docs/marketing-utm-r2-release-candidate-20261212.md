# Marketing Initiative R2 production release candidate — 2026-12-12 JST

Preparation only. Production DB writes, Migration execution, Registry push, Deploy, Traffic, IAM/Secret changes, and Merge remain unauthorized. Staff Security Gate remains **NO-GO**.

## Fixed identities

- Draft PR: #170
- R2 input base: `1859a0177a04b3d2dab02780a252e4c6737c2bd3`
- Handoff ZIP SHA-256: `985b0c9388437338ed5d9cef9a1e50c76fa91bd4f39c08a89cd88a5f54870dc5`
- `verify-candidate.cjs`: `9492d902a839699abba8fe1719b3ef519e90659222dc652d490c0ef79f95b855`
- Offline fixed-HEAD/source-blob/SHA verification: PASS; `production_execution_authorized=false`
- Current Staff serving base rechecked: revision `sales-tools-secumie-staff-a700eab`, digest `sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936`.

## DB-specific numbered candidates

| Database | Candidate | SHA-256 | Existing runner |
| --- | --- | --- | --- |
| `sales_tools` | `039_marketing_initiative_service_keys.sql` | `b55abf891a6417aede1ea909ccd5af94f0c776b8eabd5f417c08a2624f6fb7b2` | `src/db/migrate.ts` |
| `sales_tools` | `040_business_kaizen_anonymous_kpi_daily.sql` | `4214b017779c4721a5616abff19c67709d42b72d180a4e1743275a809e69b01b` | `src/db/migrate.ts` |
| `secumie_general` | `007_general_lead_utm_prod.sql` | `71a689a0bb5bdb682076edbaa87d8e9333860ce273bef76a556d22159819398d` | `src/db/migrate.ts` |
| `secumie_general_staging` | `007_general_lead_utm_staging.sql` | `dec872eaa72d038d1e5c5cb7fda447b5d4587d5981c329fdff5397120f973a99` | `src/db/migrate.ts` |

The numbered SQL is stored only under `release/marketing-utm-r2/migrations/<database>/`. Do not place it in the generic `migrations/` directory: that directory contains the separate SECU:MIE Insight 037–041 sequence. Existing applied SQL and manifests are unchanged.

Allowlist candidates:

- `migration-allowlists/production-marketing-utm-r2-sales-tools-039-040.json`
- `migration-allowlists/production-marketing-utm-r2-secumie-general-007.json`
- `migration-allowlists/staging-marketing-utm-r2-secumie-general-007.json`

Each allowlist permits artifact inspection only and explicitly keeps Migration execution false. Artifact assembly must reuse the established allowlist image layout and `src/db/migrate.ts`; copy only that database's listed files into `/app/migrations`. No new Migration Runner is introduced.

## Production read-only baseline

Both databases were re-read through their dedicated migration roles inside `BEGIN READ ONLY` on 2026-12-12 JST.

- Sales Tools: PostgreSQL 16.16; every Production ledger filename through `038_paid_assessment_preparation_selection.sql` is present once; 039/040 absent. `marketing_initiative` remains owned by `sales_tools_migration`; observed application ACL is unchanged.
- SECU:MIE General: PostgreSQL 16.16; exact ledger 001–006 once each; 007 absent. Ledger and all five service tables remain owned by `secumie_general_migration_prod`. Migration/writer/staff roles retain limits 1/4/40, no privilege elevation, and no writer/staff membership in the migration role.

## Isolated PostgreSQL 16 acceptance

The existing runner applied the exact candidate bytes to fresh local-only databases on the existing isolated VM. The test injected a failure after DDL and verified rollback of both DDL and ledger insertion, then applied the real file and verified:

- Sales 039 then 040 ordering and exact seven-entry focused ledger;
- existing Marketing Initiative row preservation;
- four service keys and duplicate-safe existing constraint preservation;
- anonymous KPI table/index creation;
- application SELECT/INSERT/UPDATE and DELETE denial;
- SECU:MIE exact 001–007 ledger;
- existing Lead preservation;
- writer INSERT-only and staff SELECT-only UTM column ACL;
- writer/staff UTM UPDATE denial.

Result: 1/1 PASS. The disposable fixture was removed. Historical R1 suites were not rerun.

## Corporate connection candidate

The existing E2c implementation is reused without changing its source:

- repository/PR: `yoshihisahagisaka/atlib-corporate-site` Draft PR #80;
- fixed source: `431e05e3dd31f47ded5a7a04db93048cc9b76fb6`;
- inherited Browser evidence: 8/8 PASS;
- formal URL: `https://service.atlib.jp/business-web/self-check/`;
- formal Origin: `https://service.atlib.jp`;
- Sales Tools endpoint candidate: `https://sales.atlib.jp/api/public/business-kaizen/anonymous-events`;
- Turnstile actions: `diagnosis_start`, `diagnosis_complete`.

Production readback still serves the pre-E2c bytes (`index` SHA-256 `4b717a...`, JS `fb363a...`). PR #80 candidate bytes are `b84053...` and `4676e6...`; therefore the sender is not live. Existing CSP already permits `https://sales.atlib.jp`. The PR #80 code remains default-off until a valid dedicated site key, exact endpoint, and allowed Origin are all present. The exact cross-repository record is `release/marketing-utm-r2/corporate-pr80-candidate.json`.

No Corporate source changed in R2, so the existing 8/8 Browser suite was inherited rather than repeated. Before activation, read back the existing Production Turnstile widget hostname/actions/Invisible mode and execute one non-public coordinated E2E. Missing or mismatched existing configuration is a STOP; do not create or rotate a Secret without separate approval.

## WEB / Insight public Runtime delta acceptance

Focused synthetic acceptance exercised the actual Express public routes with notification and diagnosis stubs:

- WEB and Insight `/api/start`: valid UTM5 normalization, no UTM, malformed/overlong tuple discard;
- WEB diagnosis completion and consultation;
- Insight initial completion, answer revision, and consultation;
- intake UTM remained fixed and was not accepted from completion/consultation/revision payloads.

Result: 2/2 PASS in the existing isolated VM. No customer data, hosted Staging/Production DB, SMTP, public submission, or Production traffic was used. Existing diagnosis engines were not broadly retested.

## Staff integration Overlay candidate

`release/marketing-utm-r2/staff-overlay/` contains a single minimal source candidate:

- pins the actual serving `a700eab...` digest as the only base;
- inherits the already-approved WSC files from that immutable base instead of copying or redesigning them;
- builds the R1 source and copies only the nine affected compiled modules plus four Staff admin assets;
- adds `marketingUtmFilter.js`, the file missing from the serving image lineage;
- statically verifies service-specific KPI wiring, UTM persistence, admin service keys, and absence of Common KPI/CRM wiring.

Source verification: PASS. The Overlay was not built, pushed, scanned, deployed, or given traffic. Its manifest remains `CANDIDATE_NOT_BUILT_SECURITY_GATE_NO_GO`. The governing gate is exclusively `docs/wsc-staff-commercial-security-gate-plan-20261211.md`; no UTM-specific Security lane or expired exception is introduced.

## Production execution sequence after a single explicit approval

1. Reconfirm PR HEAD, clean tree, exact allowlists, both Production ledgers, current serving revisions/digests, backups/PITR, and Security Gate decision.
2. Build two dedicated migration artifacts using the existing migration image layout: Sales Tools 039/040 only, and SECU:MIE General 007 only. Inspect manifests and immutable digests before any push.
3. After Registry-push approval, push the two migration artifacts and application candidates by immutable digest. No mutable tag may be release identity.
4. Execute the Sales Tools migration Job once with task 1, parallelism 1, retries 0, existing migration SA/role/Secret/socket, then run read-only post-verification. Unknown status is resolved from Job history and ledger; never retry speculatively.
5. Execute the SECU:MIE General 007 Job once with the existing dedicated runner/role, then verify exact ledger, columns/index, owner, column ACL, and preserved row counts read-only.
6. Build and scan WEB, Insight, and Staff candidates. Staff must pass the existing commercial Security Gate for its exact digest. Keep every candidate at 0% traffic.
7. Run authenticated Staff service-specific KPI/drill-down acceptance and non-public WEB/Insight UTM/complete/consultation/revision acceptance against migrated schemas.
8. Deploy the Corporate PR #80 candidate at 0%/non-public scope and run the coordinated Turnstile/CSP/Origin sender E2E. Keep both readiness flags false until this passes.
9. With explicit traffic approval, promote WEB/Insight/Staff using their recorded rollback revisions. Enable Sales Tools `BUSINESS_KAIZEN_ANONYMOUS_KPI_PUBLIC_READY=true` and Corporate measurement only as one coordinated change after both sides are ready.
10. Verify service-specific counts and UNKNOWN/ERROR behavior, then record final revisions, digests, traffic and read-only ledgers. Merge remains a separate decision.

There is no automatic down Migration. A failed in-transaction SQL file rolls back its DDL and ledger row. After a committed additive Migration, application rollback uses the pinned prior revision; DB recovery/PITR is a separate owner decision.

## Single approval package — currently pending

The production batch requires named approval for:

1. Migration owner acceptance of Sales Tools 039/040 and SECU:MIE General 007 exact hashes and allowlists.
2. Two migration artifact builds/pushes and one-time Production Job executions.
3. WEB, Insight, Staff, and Corporate candidate builds/pushes; exact-digest scans and the existing Security decisions.
4. 0%-traffic Deploys and synthetic authenticated/non-public acceptance.
5. Coordinated Corporate/Sales readiness flags and final Traffic changes with pinned rollback revisions.
6. Post-release read-only verification and the later, separate Merge decision.

Until those approvals and the Staff Security Gate are complete, the release decision remains **NO-GO**.
