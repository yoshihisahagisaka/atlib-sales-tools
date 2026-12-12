# Marketing Initiative minimal UTM production release decision — 2026-12-12 JST

## Decision

The implementation and candidate images are fixed. No additional build or scan is required or authorized by this record.

- Staff candidate: `sales-tools@sha256:f455197eefbc93c173336e601b7905bcc9057f1300c459181ae6137cbdcc45e6`
- Staff scan: `projects/msp-zabbix/locations/asia/scans/6047fc18-a71a-4925-b419-e5678f7ae2b2`
- SECU:MIE WEB/Insight candidate: `secumie-general@sha256:287c738355e1de8f73a5de1fecf20a173a98e2a5393378fa6c04258e43466415`
- SECU:MIE scan: `projects/msp-zabbix/locations/asia/scans/e937a9f9-de66-4e4c-8ae5-194f6a61cbf0`
- migrations in scope: Sales Tools 039 and SECU:MIE General 007 only
- explicitly excluded: migration 040, anonymous KPI, Common KPI/CRM, Corporate PR #80, new Turnstile and runtime redesign

SECU:MIE 007 and the fixed WEB/Insight candidate are independently releasable before Staff. This starts UTM capture without changing the Staff Cloud Run service. The current Staff screen will not gain the new UTM display/filter until the Staff candidate is separately released. Staff remains production NO-GO until the exact-digest security decision and startup contract gates below are approved.

## Staff residual-risk decision packet

The exact Staff scan is complete and identity-verified: Critical 0 / High 10 / Unknown 3. CVE-2026-59972 is absent after the fixed unzipper 0.12.5 overlay. The remaining findings are:

| Group | Findings | Existing PR #169 evidence reuse | Decision |
| --- | ---: | --- | --- |
| Expat | High 5 | authenticated Staff access, bounded inputs/timeouts, escaped WSC HTML and blocked PDF HTTP(S) reduce exposure; Chromium/native XML reachability was not excluded | unresolved STOP |
| Pango | Unknown 2 | fixed fonts and bounded PDF input reduce exposure; native font-layout reachability and memory-corruption conditions were not excluded | unresolved STOP |
| ACL | High 2 | nonroot; no application ACL/xattr command path found | conditional low reachability, not acceptance |
| attr | High 1 | nonroot; no application ACL/xattr command path found | conditional low reachability, not acceptance |
| CUPS | High 1 | no CUPS printing path or daemon use found | conditional low reachability, not acceptance |
| Perl | High 1 | no untrusted Perl archive/YAML execution path found | conditional low reachability, not acceptance |
| libfontenc | Unknown 1 | no writable font-encoding input or X server path found | conditional low reachability, not acceptance |

PR #169's source/image/browser evidence and Staff Staging acceptance are reusable for the unchanged WSC behavior: single report, three-column CSV, four-column CSV, Japanese PDF and 1 GiB OOM acceptance passed. The new Staff candidate preserves that WSC runtime and changes only the already-accepted minimal UTM overlay plus unzipper 0.12.5. This reuse is functional evidence only. It is not a vulnerability exception and does not transfer the old digest's acceptance.

Under the recorded common policy, High must be zero and Unknown must be resolved or pass an existing formal exception gate. Therefore the current exact digest remains:

- `STAFF_SECURITY_GATE=NO_GO`
- `STAFF_PRODUCTION=NO_GO`
- `RISK_ACCEPTANCE=NOT_ESTABLISHED`

For the frozen image, the only release path without another build/scan is a new, explicit, exact-digest formal exception covering all 13 findings. It must preserve scanner severities and the seven unresolved Expat/Pango findings, name the risk owner, define review and immediate reassessment triggers, and be confirmed as permitted by the common policy. The PR #169 exception and any expired exception are not inherited.

## Staff startup-contract reconciliation

PR #169 production candidates `sales-tools-wsc169-8b26504` and `-r2` failed before port bind. The SQL proxy connection test passed; the application failed because `src/server.ts` unconditionally creates the existing PIRA administration pool and `loadSecumieAdminDatabaseConfig()` requires the legacy dedicated `SECUMIE_DB_*` contract. Changing the command to `node dist/server.js` did not change the failure.

Read-only production inspection on 2026-12-12 confirmed:

- current serving Staff remains `sales-tools-secumie-staff-a700eab` at 100%; the failed PR #169 candidate remains 0% and not Ready;
- existing business `DB_*`, authentication, service account and current traffic must remain unchanged;
- dedicated Cloud SQL instance `secumie-sg-shared-prod-db` already contains `secumie_insight` and `secumie_general`;
- existing Secrets `secumie-prod-db-admin-password:1` and `secumie-general-prod-db-staff-password:1` are enabled; no value was read;
- `sales-tools-sa@msp-zabbix.iam.gserviceaccount.com` already has Cloud SQL Client;
- the General Staff Secret already grants that service account resource-scoped Secret Accessor;
- the PIRA admin Secret does not currently grant that service account Secret Accessor.

The existing approved contract, without redesign or credential fallback, is:

| Pool | Required candidate settings | Existing asset / boundary |
| --- | --- | --- |
| Sales Tools business | preserve all existing `DB_*` and Secret references | do not replace or broaden |
| PIRA administration, max 2 | `SECUMIE_DB_NAME=secumie_insight`; `SECUMIE_DB_ADMIN_USER=secumie_admin_prod`; password from `secumie-prod-db-admin-password:1`; host `127.0.0.1`; port `5432` through the existing private SQL proxy | add only the missing env/Secret reference and resource-scoped Secret Accessor for the existing Sales Tools SA |
| SECU:MIE General Staff, max 1 | `SECUMIE_GENERAL_ADMIN_ENABLED=true`; DB `secumie_general`; user `secumie_general_staff_prod`; password from `secumie-general-prod-db-staff-password:1`; host `127.0.0.1`; port `5432` | reuse the already-present env/Secret reference and existing minimum permission |

Do not use Sales Tools business credentials as a fallback, do not share OTP/PIRA writer/migration/maintenance credentials, and do not grant project-wide Secret Accessor. The candidate definition must retain the existing service account, auth, 1 GiB memory, concurrency/timeout, private network, pinned SQL proxy and rollback revision. A new DB, role, Secret, service account or runner is unnecessary.

## SECU:MIE independent release fit

Migration 007 is additive on the separate `secumie_general` database: five nullable columns, a bounded-value check, column-level INSERT/SELECT grants to the existing writer/staff roles, and a partial index excluding test data. It does not modify the Sales Tools database, Staff service definition, authentication or traffic. Existing rows remain valid because the columns are nullable.

The WEB and Insight services use separate Cloud Run services and service accounts from Staff. Their fixed candidate has an exact identity-gated scan with Critical 0 / High 0 / Unknown 0. Current read-back shows WEB and Insight traffic remain on their previous revisions. Therefore the safe independent order is:

1. approve and execute only SECU:MIE General migration 007 with the existing runner/allowlist after the required ledger/target/ACL preflight;
2. create WEB and Insight 0% candidates from the fixed digest while preserving each service's existing configuration, Secret references, SQL proxy, IAM, ingress and rollback target;
3. perform only the bounded production-candidate checks required for the changed UTM path, then approve traffic separately for WEB and Insight;
4. leave Staff unchanged until its independent gates pass.

This independent release enables UTM storage for new WEB/Insight receipts. It does not by itself expose Staff-side UTM search/aggregation.

## Sales Tools migration and release order

Sales Tools migration 039 only extends the existing Marketing Initiative service-key constraint. Migration 040 is excluded. After exact ledger/target preflight, 039 may be approved independently, but the new service-key UI/API behavior becomes available only with the Staff candidate.

The Staff order after Security approval is: apply 039 using the existing 039-only allowlist; authorize the narrowly scoped existing PIRA admin Secret reference/IAM addition and complete candidate definition; create an exact-digest 0% revision; confirm Ready and the two dedicated pools without displaying credentials; reuse PR #169 WSC Staging PASS and run only bounded Staff UTM/startup acceptance; then obtain a separate traffic approval.

## Consolidated approvals still required

1. SECU:MIE General 007 production migration execution approval; 040 remains excluded.
2. WEB and Insight fixed-digest 0% deployment approval, followed by separate bounded acceptance and traffic approvals.
3. Staff exact-digest formal Security exception for all 13 findings, if permitted by the common policy; otherwise Staff remains NO-GO.
4. Sales Tools 039 production migration execution approval using the 039-only allowlist.
5. Resource-scoped `roles/secretmanager.secretAccessor` for the existing Sales Tools service account on `secumie-prod-db-admin-password` only, plus approval to add the existing `SECUMIE_DB_*` references to the candidate revision. No Secret value or new Secret is required.
6. Staff exact-digest 0% candidate deployment approval with existing 1 GiB/auth/DB/network/rollback settings, then bounded startup and UTM acceptance.
7. Separate Staff traffic-change approval after Ready, acceptance and rollback preflight.
8. Draft PR #170 merge approval only after the selected production lanes are accepted and evidence is updated.

No production migration, deployment, traffic, IAM/Secret mutation or merge was performed by this decision record.
