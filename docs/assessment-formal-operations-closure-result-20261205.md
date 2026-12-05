# Assessment formal operations closure result — 2026-12-05

## Fixed input

- PR: #168 (Draft)
- R6 checkpoint starting commit: `2968c2a4cf51a32ab051d2ffd21b71801d73b0e1`
- R6 checkpoint starting tree: `42fa616f0830a68e102bc53ec0a470bbc8fdef47`
- Core candidate inspected: `d2ef290a4a186423fba85d5b7e06e7ff2ecec273`
- Owner decision: git_KAIZEN #204 / `cc5008208803bcc08c27848cb52e621cd56f9b75`

The starting commit/tree matched exactly. This result is a candidate implementation only; it grants no production authority and does not change the Security Gate NO-GO decision.

## Completed independent lanes

### Case operation authority

- Preserved verified Google issuer/subject identity and the transaction-bound, non-serializable operation capability.
- Preserved exact initial/final authority re-resolution on the same PostgreSQL client.
- Added distinct `DELIVERABLE_RESERVE` and `DELIVERABLE_RECONCILE` operations. Generation, read, return, internal approval and supersede remain separate.
- No email, browser flag, request body role, legacy session or broad staff fallback is accepted as authority.

### Immutable artifact reservation and reconciliation

- Added a reservation repository that commits the case/artifact/version/format, source hashes, expected byte SHA256, expected size and server principal before upload.
- Upload remains outside the database transaction and is never retried blindly.
- Ambiguous outcomes are append-only `RECONCILIATION_REQUIRED` events.
- Reconciliation requires a fresh transaction and separate permission, uses a namespaced transaction advisory lock, verifies the exact key/generation/size/SHA through the private store, and appends `UPLOAD_CONFIRMED`.
- Artifact, storage association, initial `GENERATED` review event and terminal `FINALIZED` reservation event are then persisted on the same authorized PostgreSQL client and transaction. The original reservation actor remains the artifact author when a different reconciler performs finalization.
- Mismatches fail before storage IO. No delete, overwrite, public URL or client-selected actor/time is introduced.

### R6 candidate SQL

- Added immutable reservation and reservation-event candidates with serialized contiguous event validation.
- Added FORCE RLS candidates for artifacts, review events, storage associations, reservations and reservation events.
- Policies use `NULLIF(current_setting(...,true),'')` before UUID casts and bind case, principal and operation.
- No runtime role name, GRANT, Migration number, principal assignment or production data is included.
- The policies assume a restricted server role that cannot issue arbitrary SQL or set trusted context. GUCs alone are not claimed as an authorization boundary.

### Isolated PostgreSQL 16 acceptance

- Reused the existing `atlib-test-runner` VM and disposable containers only. No shared or production database was touched.
- Fixed image: `postgres@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d`.
- Created separate `NOSUPERUSER NOBYPASSRLS` Migration Owner and Runtime roles in a disposable database and applied the candidate SQL in dependency order.
- Verified FORCE RLS hides rows without a transaction-bound case context and permits only the exact RESERVE or RECONCILE operation after live assignment resolution.
- Verified reservation, upload confirmation, artifact, storage association, `GENERATED` and `FINALIZED` persist consistently; direct Runtime UPDATE, DELETE and TRUNCATE are denied.
- Verified two concurrent connections attempting the same reservation sequence serialize on the advisory lock: exactly one commits and the stale sequence is rejected.
- Revoked the case assignment and verified subsequent access resolution returns no authority.
- Every disposable PostgreSQL container was removed by the verification trap after evidence collection.

### Evidence and approval

- REVIEW and APPROVAL are separate resolver purposes.
- Approval obtains a new request/decision, rechecks the exact scope and typed reference set, and rejects changed FACT statement text.
- The prior review resolution hash is retained only as an audit binding and is never authority.
- UNKNOWN, Evidence and Observation remain typed and cannot become verified FACT.

## Core Fit / Gap and STOP

The inspected Core implementation has active Operator, Tenant, Service, Contract Profile, Service Recipient and scoped Grant checks for Registry and Support. Its advisory/row locking precedent is reusable.

It does **not** provide an approved Assessment-specific, independently authenticated server-to-server Evidence/FACT/UNKNOWN/Observation projection with:

- an approved Sales Tools service principal;
- a verified Assessment case to tenant/service/contract-profile/recipient mapping;
- typed object IDs and exact statement/version/hash projection;
- purpose-specific REVIEW/APPROVAL decisions;
- bounded validity and revocation semantics covering the cross-system commit race.

Therefore no endpoint, credential, wildcard grant or production resolver was invented. Formal evidence-backed review and approval remain fail-closed. The existing `AssessmentEvidenceResolver` is deliberately not mounted.

## Other retained STOP conditions

- Formal route wiring: existing workspace/handoff/budget repositories open their own connections. They cannot be called from the formal transaction wrapper without client-bound repository variants. Legacy preview/draft routes remain legacy and are not relabeled as formal operations.
- Customer release: no approved distinct release authority, storage/provisioning or delivery contract. `customerReleaseAllowed` remains false.
- PDF: technical inspection found no `libreoffice`/`soffice`, Japanese Office fonts or pinned converter image on the existing verification VM. No unpinned package was installed and HTML rerendering was not substituted for the approved Word master. Converter selection and rendered DOCX/PDF visual acceptance remain NOT RUN.
- Evidence Book: no approved Core projection is available, so no synthetic or private-note-derived Evidence Book was generated.
- Storage: no approved bucket, IAM, retention/legal-hold enforcement, Artifact Registry distribution or customer download role exists.
- R6 remaining boundary: the isolated candidate passed database-level role/RLS tests, but actual production role provisioning, trusted server-only context setting, numbered migration allocation and application-route acceptance remain approval/provisioning gates.
- Security: PR #167 remains NO-GO; no exception, scan waiver or digest inheritance is made here.

## Verification record

- Node.js: v24.18.0
- TypeScript build: PASS
- Targeted changed-area tests: 12 PASS / 0 FAIL / 0 SKIP
- Full non-browser regression: 664 total / 651 PASS / 4 baseline FAIL / 9 opt-in SKIP
- Baseline failures: `currentDesignV1.golden.test.ts` (2) and `freeDiagnosisRuleBasedV1VerticalSlice.integration.test.ts` (2)
- Isolated PostgreSQL 16 R6 candidate: PASS
- Production dependency audit: 0 vulnerabilities (`npm audit --omit=dev`)
- `git diff --check`: PASS

No approved bucket, Microsoft Office automation session, authenticated PC/mobile formal route or approved FACTACT server-to-server projection was available. Those lanes are reported as NOT RUN, never PASS.

## Prohibited actions not performed

No numbered migration, shared/production database change, principal assignment, bucket/IAM change, feature flag, route enablement, registry push, merge, deployment, customer release or Security Gate override was performed.

## Formal integration checkpoint update — 2026-12-05

### Same-client source consistency

- `PaidAssessmentPreparationSelectionRepo.withLockedLatest` now acquires the case lock before reading handoff, current eligibility, Design v2 report and preparation selection.
- `PaidAssessmentSourceHandoffRepo` and `FreeDiagnosisDesignV2PersistenceRepo` expose explicit client-bound read variants that reuse their existing decoders and integrity/hash checks.
- Workspace continues through the existing preparation callback on that same PostgreSQL client. No second source model or legacy authority bypass was added.
- Formal routes remain unmounted; this change is a connection candidate, not production authorization.

### Additional isolated PostgreSQL 16 acceptance

The fixed PG16 image and restricted roles from the prior checkpoint were reused. In addition to the previous acceptance, the following passed:

- `APPROVED_INTERNAL` by a distinct reviewer while reservation rows are intentionally invisible to that operation;
- `SUPERSEDED` after internal approval;
- a `FINALIZED` event with a different object generation is rejected even when SHA and size match;
- an artifact with a mismatching preparation source hash is rejected by RLS;
- `FINALIZED` is rejected until artifact, storage association and `GENERATED` event are complete;
- rejected attempts roll back without advancing the append-only event sequence.

### Fixed DOCX-to-PDF technical candidate

- Added a non-production converter candidate based on official Debian 13 slim digest `sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0`.
- The version-pinned candidate rebuilt successfully with local image ID `sha256:982d6d93accfe875cf61c2340bee1a2cefb9962b8a6440b360acb41df14d61c1`; this is not a published registry digest.
- Direct packages are pinned: LibreOffice Writer `26.8.3.1`, `fonts-noto-cjk` `20240730`, fontconfig `2.15.0`, Poppler `25.03.0`.
- The model-case DOCX SHA256 was `adb173e699cf0206f217fda029a491e2f2c86068274081d321389d3ae6ca09f0`; isolated conversion produced PDF SHA256 `02a45fd7b39ab3d521f81524d22a136abf311cfca8a9387936690cfdd940a023`.
- Conversion ran as UID 65532 with no network, read-only root, dropped capabilities, no-new-privileges, bounded CPU/memory/PIDs and a fresh profile.
- Result: 20 A4 pages, PDF 1.7, Noto Sans CJK JP Regular/Bold embedded with Unicode mapping. The rendered cover was visually inspected with no missing Japanese text or overlap.
- Microsoft Office manual acceptance remains NOT RUN. The candidate is not approved for registry publication or production execution.
- Trivy 0.76.2 found 1 Critical and 86 High vulnerabilities. Critical: `CVE-2026-6653` in `libxml2` with no fixed Debian package reported. Therefore this converter does not clear the Security Gate.

### PC/mobile isolated acceptance

- Reused fixed Japanese Playwright image ID `sha256:568bbd9b1157b896d29b23a452ef425e0543aa5dcd5859b59cd07725fdcabef1` and the fixed PG16 image.
- Desktop 1440x1000 and mobile 390x844 exercised the real rebind page and API against disposable PostgreSQL.
- Stale draft visibility, explicit unlinked disposition, detached note visibility, append-only rebind history and server actor recording passed: 1 test / 0 failures.
- This is synthetic isolated acceptance only; formal production routes remain disabled.

### FACTACT typed projection Fit/Gap

Inspected Core candidate `d2ef290a4a186423fba85d5b7e06e7ff2ecec273` paths:

- `apps/web/src/server/persistence/scoped-access-reader.ts`
- `apps/web/src/server/persistence/registry-review-reader.ts`
- `docs/adr/0002-identity-session-authority.md`
- `docs/factact-scoped-support-authority-commit-lock-20261107.md`
- `supabase/migrations/20261107000400_scoped_authority_commit_lock.sql`

Fit: active actor, tenant, service, contract profile, organization recipient, effective scoped grant and transaction lock patterns exist. These can support scope resolution and final authority recheck.

Gap: there is no approved independently authenticated Assessment service principal, no Assessment case-to-contract-profile/recipient mapping authority, and no purpose-specific typed FACT/UNKNOWN/Evidence/Observation projection or REVIEW/APPROVAL decision receipt. Existing REGISTRY or SUPPORT grants do not grant evidence read authority. Cross-system revocation between resolution and Assessment commit is not contracted.

Required Core-side approval candidate remains minimal: authenticate a distinct service identity; accept bounded typed `kind/id/version/hash` references plus mapped tenant/service/contract/recipient and purpose; return current typed state, exact version/hash, permitted FACT statement, decision ID, expiry and audit correlation; fail closed on mismatch, revocation, missing mapping, timeout or connection failure. No endpoint, object, grant or credential was invented in Sales Tools. Evidence-backed formal review/approval and Evidence Book remain disabled until this contract is approved and implemented in Core.
