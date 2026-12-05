# Assessment formal operations closure result — 2026-12-05

## Fixed input

- PR: #168 (Draft)
- Starting commit: `02b21dd60be998e0b8c58a7292fda64fc383017f`
- Starting tree: `9e8802e36ca858e2800a4896c540d821f6b0c1f6`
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
- Reconciliation requires a fresh transaction and separate permission, locks the reservation, verifies the exact key/generation/size/SHA through the private store, and appends `RECONCILED`.
- Mismatches fail before storage IO. No delete, overwrite, public URL or client-selected actor/time is introduced.

### R6 candidate SQL

- Added immutable reservation and reservation-event candidates with serialized contiguous event validation.
- Added FORCE RLS candidates for artifacts, review events, storage associations, reservations and reservation events.
- Policies use `NULLIF(current_setting(...,true),'')` before UUID casts and bind case, principal and operation.
- No runtime role name, GRANT, Migration number, principal assignment or production data is included.
- The policies assume a restricted server role that cannot issue arbitrary SQL or set trusted context. GUCs alone are not claimed as an authorization boundary.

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
- PDF: no approved verified DOCX-to-PDF converter/runtime is present. HTML rerendering was not substituted for the approved Word master.
- Evidence Book: no approved Core projection is available, so no synthetic or private-note-derived Evidence Book was generated.
- Storage: no approved bucket, IAM, retention/legal-hold enforcement, Artifact Registry distribution or customer download role exists.
- R6: candidate policies require isolated PostgreSQL 16 execution using actual Migration Owner and restricted Runtime roles before approval.
- Security: PR #167 remains NO-GO; no exception, scan waiver or digest inheritance is made here.

## Verification record

- Node.js: v24.18.0
- TypeScript build: PASS
- Targeted authorization/artifact/evidence/review tests: 16 PASS / 0 FAIL / 0 SKIP
- Full non-browser regression: 664 total / 651 PASS / 4 baseline FAIL / 9 opt-in SKIP
- Baseline failures: `currentDesignV1.golden.test.ts` (2) and `freeDiagnosisRuleBasedV1VerticalSlice.integration.test.ts` (2)
- `git diff --check`: required before commit

No PostgreSQL 16 service, approved bucket, Microsoft Office automation session or authenticated PC/mobile formal route was available locally. Those lanes are reported as NOT RUN, never PASS.

## Prohibited actions not performed

No numbered migration, shared/production database change, principal assignment, bucket/IAM change, feature flag, route enablement, registry push, merge, deployment, customer release or Security Gate override was performed.
