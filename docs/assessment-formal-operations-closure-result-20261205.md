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

## Formal customer acceptance checkpoint - 2026-12-06

### Fixed input and candidate boundary

- Starting commit `89199a060d9e09be73d1d7ff86419c725dcf0969` and tree `ee1bf03eeeb941df5ec96dde34b4252853e1212e` matched exactly.
- Added an unmounted formal source router factory. It requires explicit Pool, Preparation reader, Workspace reader and exact expected Origin injection; `server.ts` is intentionally unchanged.
- The route accepts only a verified server session identity, exact same-origin POST context and a fixed command header. Browser body, email, broad staff status and prior review hashes cannot grant authority.
- Explicit standalone case authorization, current Preparation selection and the exact Workspace version/hash are evaluated through one transaction-bound local operation capability and the same PostgreSQL client. Null Core identifiers are required; the Core resolver is not used as a fallback. The response remains internal-only with `customerReleaseAllowed:false`.
- Unit/API acceptance covers no-session and invalid request-context denial before Pool I/O, transaction capability identity, exact selection/workspace revision/hash, malformed hash rejection, and forged/escaped/wrong-operation capability denial.

The router is not production wiring. It grants no Core authority, customer release, role, storage access or migration permission.

### Verification results

- Node.js: `v24.18.0`.
- TypeScript build: PASS.
- Formal source and approved-operations focused tests: 7 PASS / 0 FAIL / 0 SKIP.
- Latest standalone-head focused authorization/evidence/formal tests: 15 PASS / 0 FAIL / 0 SKIP.
- Full non-browser Node regression: 671 total / 658 PASS / 4 baseline FAIL / 9 opt-in or external-environment SKIP.
- The four failures are the recorded baseline failures: two in `currentDesignV1.golden.test.ts` and two in `freeDiagnosisRuleBasedV1VerticalSlice.integration.test.ts`. No new failure is attributable to this checkpoint.
- Production dependency audit: 0 vulnerabilities (`npm audit --omit=dev`). This does not clear the container Security Gate.
- `git diff --check`: PASS before commit.

### PostgreSQL 16 and formal PC/mobile acceptance

The existing `atlib-test-runner` VM could not be reached because the local gcloud credential required interactive reauthentication and the unattended command could not prompt. Local Docker was unavailable. Consequently, the new formal source route was **not** claimed as restricted-role PG16 or PC/mobile acceptance. The previous isolated R6 and rebind results remain historical baseline evidence only; they are not substituted for this new route.

Required rerun after operator reauthentication: use the existing fixed PG16 and browser images, actual restricted Migration Owner/Runtime roles, an isolated synthetic case, real session/case assignment, exact Origin/command context, current Preparation/Workspace read on one client, stale selection/hash denial, revocation, cross-case denial, immutable review input, reservation/readback/finalization, and desktop/mobile formal-route traversal. No ACL broadening is permitted merely to pass the case row lock.

### Microsoft Office and PDF acceptance

- The synthetic reviewed DOCX SHA256 is `adb173e699cf0206f217fda029a491e2f2c86068274081d321389d3ae6ca09f0`.
- Microsoft Word opened the actual DOCX and reported 18 pages. This differs from the prior LibreOffice candidate's 20 pages, so converter pagination cannot be treated as Office equivalence.
- Microsoft Word/Adobe PDFMaker produced an 18-page PDF candidate with SHA256 `0e9d9101736c0931e7b3cc5f1075e2e416814f475ec387cc5d4bb4246e847096`. It is an acceptance artifact only and is not customer-approved or release-authorized.
- Microsoft PowerPoint opened the actual 19-slide PPTX (SHA256 `b3fc1c2f33fa65e618dd5b7900f2b63fbf377ef4172f0c5000283312db864c68`). Although the accessibility tree retained Japanese text, the rendered cover and thumbnails displayed widespread missing-glyph boxes. Therefore PowerPoint visual acceptance is FAIL, not PASS.
- Because the PowerPoint failure is material and an all-page PDF visual inspection was not completed, the Word/PowerPoint/PDF package is not accepted for customer delivery. No claim is made from file existence, page count or machine-readable text alone.

### Remaining STOP and release decision

- Standalone Assessment is not blocked by FACTACT. FACTACT integration remains the deferred Phase 2 lane under git_KAIZEN #206; no Core API, FACT, Evidence, Observation, grant or production credential was invented here.
- Restricted-role PG16 and formal desktop/mobile execution require gcloud reauthentication and an isolated VM rerun.
- The PPTX Japanese font/rendering defect requires correction and regeneration from the approved renderer, followed by actual Microsoft Office inspection of all slides and all PDF pages.
- The converter image still has the recorded Critical/High vulnerabilities. Security Gate remains NO-GO; no exception or waiver was applied.
- Customer release, shared/production migration, migration numbering, IAM, registry publication, deploy, merge and customer submission remain prohibited and were not performed.

## Standalone Office/source checkpoint - 2026-12-06

### Fixed input and implemented correction

- Starting commit `65765c97408950eb66ea0df94d2aba9383f968d7` and tree `67d806549ccc37dd444f199b01081486b8255718` matched exactly.
- The PowerPoint defect was caused by a font-family identity mismatch, not missing Japanese text or missing `ja-JP` run metadata. The generated PPTX requested `Noto Sans CJK JP`, while the actual Office workstation registers `C:\Windows\Fonts\NotoSansJP-VF.ttf` as `Noto Sans JP`; PowerPoint did not reliably substitute the Linux package family name.
- The PPTX renderer and its structural assertions now use the installed Office family `Noto Sans JP`. Existing explicit Latin/East Asian/complex-script run fonts, Japanese language tags and theme fonts remain enforced. The DOCX renderer was not changed.
- The local-text-source repository test now proves blank input and UTF-8 payloads over 64 KiB are rejected before `INSERT`, including a multibyte string that passes the schema's UTF-16 length guard.

### Microsoft Office acceptance evidence

- Regenerated PPTX SHA256: `A0D06C3A045F3A4C6F24DAFAA739C4B79C3E038A88616B7E7BE1A180E56ED104`.
- Microsoft PowerPoint was used to inspect all 19 slides. Japanese text rendered without missing-glyph boxes; no clipping or overlap was observed. All nine improvement options, all three scenarios and all three multi-year plans remained present. The scenario totals were 3,215,000 yen, 5,635,000 yen and 7,195,000 yen.
- PowerPoint exported all 19 slides to PDF. The exported PDF SHA256 is `F61003E6DA263217E6BBD9010C0157933D3F4DC049C4875D8270E82CC20C2FDF`.
- Regenerated DOCX SHA256: `52D283252EDD4942E7535D77B52B12C372EBCF55923FD3C15FD158B4BF6E8F63`.
- Microsoft Word reported 18 pages. The document was traversed through page 18 in Office; Japanese text, tables, option/scenario amounts and evidence references remained readable without observed overlap or table breakage. This is internal acceptance evidence only, not customer approval or release authorization.

### Isolated PostgreSQL 16 acceptance

- Restored IAP access to the existing `atlib-test-runner` VM and used fixed PostgreSQL image `postgres@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d`.
- A disposable database proved separate NOSUPERUSER/NOBYPASSRLS owner and runtime roles, the existing deliverable-review/case-access/local-text SQL, exact case authority resolution, exact UTF-8 bytes and server SHA, FORCE RLS cross-case invisibility, invalid-digest rollback without a partial row, assignment-revocation fail-closed behavior, and stale transaction-context clearing.
- The run completed with `ASSESSMENT_LOCAL_TEXT_PG16_ACCEPTANCE_PASS`; the disposable container was removed. This validates the local text-source persistence boundary, not an unmounted formal browser route.

### Verification and remaining gates

- Node.js: `v24.18.0`.
- TypeScript build: PASS.
- Focused source/evidence/model/Office/workspace tests: 36 PASS / 0 FAIL / 0 SKIP.
- Full non-browser regression: 673 total / 660 PASS / 4 baseline FAIL / 9 opt-in or external-environment SKIP. The four pre-existing failures remain two `currentDesignV1.golden.test.ts` and two `freeDiagnosisRuleBasedV1VerticalSlice.integration.test.ts` failures; no new failure is attributable to this checkpoint.
- Production dependency audit: 0 vulnerabilities (`npm audit --omit=dev`). This does not clear the container Security Gate.
- The formal standalone router remains intentionally unmounted. Therefore a new production-like PC/mobile end-to-end route, formal internal approval and customer delivery are not claimed as accepted.
- Security Gate remains NO-GO. FACTACT remains deferred under git_KAIZEN #206. No shared/production database change, migration numbering, IAM change, registry publication, deployment, merge or customer submission was performed.

## Standalone final integration checkpoint - 2026-12-06

### Fixed input and artifact binding

- Starting commit `58606df8e2d84d3bbd899cf1c00ccbeb037fc749` and tree `76efc1347dd21bbb3e56271a49d2449db6001605` matched exactly.
- The new standalone review repository and unnumbered SQL candidate built successfully before integration changes.
- Added a server-only artifact binding boundary. It derives the immutable artifact SHA256 from actual bytes and copies Preparation selection ID/version/hash, Workspace version/hash, evidence-review hash and option/scenario-review hash only from the current re-resolved stored review.
- Added a separate authority builder for internal return/approval/supersede. It rejects stale review bindings and cannot express customer-release authority. The existing deliverable review still verifies actual stored bytes, current source bindings, authenticated actor, event order and author/approver separation.
- Tests prove exact binding, internal approval, changed-byte rejection, stale-review rejection, same-person approval rejection and rejection of an invented customer-release flag.

### Isolated PostgreSQL 16 review acceptance

- Reused fixed PostgreSQL image `postgres@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d` on `atlib-test-runner` through IAP.
- Applied the unnumbered standalone-review candidate after the existing case-access and deliverable-review candidates in a disposable database.
- A NOSUPERUSER/NOBYPASSRLS Runtime role proved exact `EVIDENCE_REVIEW` insert, exact `DELIVERABLE_GENERATE` read, FORCE RLS cross-case invisibility, and denial of UPDATE and TRUNCATE while the immutable row remained present.
- Result: `ASSESSMENT_STANDALONE_REVIEW_PG16_ACCEPTANCE_PASS`. The disposable container was removed. No shared database or numbered migration was changed.

### Remaining standalone service gates

- Node.js `v24.18.0` TypeScript build: PASS. Standalone/artifact focused suite: 12 PASS / 0 FAIL / 0 SKIP.
- Full non-browser regression: 677 total / 664 PASS / 4 baseline FAIL / 9 opt-in or external-environment SKIP. The unchanged failures remain two `currentDesignV1.golden.test.ts` and two `freeDiagnosisRuleBasedV1VerticalSlice.integration.test.ts`; no new failure is attributable to this checkpoint.

- The private original-object adapter and actual Excel/PDF ingest remain unapproved/unimplemented; only bounded immutable text originals are accepted. No browser URL or user-provided digest is treated as evidence.
- The formal router remains intentionally unmounted. Therefore existing consultant UI to review, artifact reservation/finalization, approval and download is not yet an accepted production-like PC/mobile E2E.
- DOCX and PPTX rendering remain the accepted existing renderers. A separately stored DOCX-derived customer PDF and Evidence Book still require an approved fixed converter/storage composition and all-page acceptance; PowerPoint PDF export is not substituted for that contract.
- Actual private bucket/IAM, migration numbering and runtime provisioning, real assignment, retention/legal hold, customer-submission authority and Security Gate approval remain mandatory service gates. Security remains NO-GO.
- FACTACT remains the deferred Phase 2 lane under git_KAIZEN #206 and does not block the standalone implementation. No Core authority or reference was invented.

## Private originals and service integration checkpoint - 2026-12-06

### Fixed input and implemented controls

- Starting commit `25ded09e814b2b767e6cc6784a7f437949e2d25e` and tree `778c80362fbc1296b387fcc85d201516d909d26d` matched exactly.
- Added a bounded document inspector that requires an independently configured malware scanner; scanner absence, dirty/nonconforming verdicts, SHA mismatch and verdicts older than 24 hours fail closed.
- PDF inspection rejects missing page/xref/EOF structure, encryption, JavaScript, launch actions, embedded files, open actions and additional actions.
- XLSX inspection parses the central directory without extracting or launching content. It rejects encryption, unsupported compression, traversal/duplicate paths, excessive entries or expansion, macros, external links, embeddings and OLE content, and requires the core workbook/worksheet parts.
- Added real structured synthetic PDF and XLSX fixtures; acceptance is not based on magic bytes alone.
- Added transaction-serialized request idempotency to document reservation. The same authenticated request and exact bytes return the original server-generated source ID; changed bytes, format or actor fail closed without another reservation.

### Isolated PostgreSQL 16 evidence

- Reused fixed PostgreSQL image `postgres@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d` on `atlib-test-runner` through IAP.
- Result: `ASSESSMENT_DOCUMENT_PG16_ACCEPTANCE_PASS` for both the baseline candidate and the idempotency-enhanced unnumbered SQL.
- Runtime NOSUPERUSER/NOBYPASSRLS proved reservation and exact accepted registration, failed inspection-SHA registration leaving no original, cross-case invisibility, and UPDATE/TRUNCATE denial with reservation/original retained.
- No real bucket, scanner, role assignment, numbered/shared migration or production resource was created.

### Service boundary and remaining STOP

- Node.js `v24.18.0` TypeScript build: PASS. Document transport/inspection/idempotency focused suite: 6 PASS / 0 FAIL / 0 SKIP.
- Full non-browser regression: 684 total / 671 PASS / 4 baseline FAIL / 9 opt-in or external-environment SKIP. The unchanged failures remain two `currentDesignV1.golden.test.ts` and two `freeDiagnosisRuleBasedV1VerticalSlice.integration.test.ts`; no new failure is attributable to this checkpoint.

- The private transport and structural inspection are runnable, but no approved malware-scanner deployment or private bucket/IAM exists. Therefore document upload routes remain unmounted and no document original is claimed as production accepted.
- The verified text-source formal API remains independently runnable and is not blocked by the document lane. The formal production router remains intentionally unmounted pending runtime provisioning and strict end-to-end command composition.
- A production-like existing-UI workflow through stored review, reservation/finalization, distinct internal approval, DOCX-derived PDF, Evidence Book and authorized download has not yet been accepted on PC/mobile. Pure repository and mock route checks are not substituted for this gate.
- The fixed PDF converter image and the general container image remain Security NO-GO. Customer release remains disabled.

## Actual workflow checkpoint - 2026-12-06

### Fixed input and idempotent recovery correction

- Starting commit `bf270f18aac43f988af16b8320fd32ad89ff16ab` and tree `147dca4497535effa3669597f46f2045ffcca747` matched exactly.
- A repeated artifact-generation request now discovers its actual server state from the latest append-only reservation event. `FINALIZED` is returned only for a recorded finalization; reserved, upload-confirmed and reconciliation-required requests return `PENDING_RECONCILIATION` and never upload again.
- Unknown or client-asserted states fail closed. Existing request ID, actor, review hash, format, reservation and artifact bindings remain unchanged.

### Isolated PostgreSQL 16 evidence

- Reused fixed PostgreSQL image `postgres@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d` on `atlib-test-runner` through IAP.
- A disposable database used separate Migration Owner and NOSUPERUSER/NOBYPASSRLS Runtime roles with FORCE RLS. It proved operation-scoped authority, immutable formal review/reservation/command-manifest inserts, retry discovery from the committed `RESERVED` ledger event, one manifest for one request, cross-case invisibility, and denial of UPDATE and TRUNCATE while the manifest remained present.
- Result: `ASSESSMENT_ACTUAL_WORKFLOW_PG16_ACCEPTANCE_PASS`. The disposable container was removed. No shared database, numbered migration, bucket, IAM assignment or production resource was changed.

### Honest acceptance boundary and construction proposal

- Node.js `v24.18.0` TypeScript build: PASS. Formal source/review/artifact focused suite: 14 PASS / 0 FAIL / 0 SKIP, including the new status-discovery test.
- Full non-browser regression: 686 total / 673 PASS / 4 baseline FAIL / 9 opt-in or external-environment SKIP. The unchanged failures remain two `currentDesignV1.golden.test.ts` and two `freeDiagnosisRuleBasedV1VerticalSlice.integration.test.ts`; no new failure is attributable to this checkpoint.
- Production dependency audit: 0 vulnerabilities (`npm audit --omit=dev`). This does not clear the container Security Gate. `git diff --check`: PASS.
- The existing consultant workspace JavaScript does not call the formal source/review/generation/approval/download endpoints, and the formal router remains intentionally unmounted in the production server. Therefore an existing-UI text-evidence-to-download PC/mobile E2E was not executed and is not reported as accepted.
- The PG16 result validates the real persistence, authority, RLS and idempotency ledger boundaries; it does not substitute for browser/router, actual object storage, malware scanner, DOCX-derived PDF, Evidence Book, Microsoft Office, or distinct-user download acceptance.
- `docs/assessment-standalone-service-infrastructure-proposal-20261206.md` defines the concrete private-bucket, IAM, scanner, migration/runtime, retention, legal-hold, customer-release, cost and approval candidate without provisioning it.
- Security Gate remains NO-GO. FACTACT remains deferred to Phase 2. Production/shared migration, migration numbering, bucket/IAM/scanner construction, registry publication, deployment, merge and customer submission remain prohibited.

## Existing UI formal acceptance checkpoint - 2026-12-06

### Fixed input and correction

- Starting commit `5d2c430d88f34da93d24734a6a056b1639f6c84e` and tree `925acc1693a808dc7083e2cb84a95c3fd3a9fcee` matched exactly.
- The existing consultant `assessment-workspace.html` and the newly connected formal panel were used; no replacement UI or mock formal API was built.
- Actual browser acceptance found one domain-contract mismatch: scenario years without a newly scheduled ACT sent an empty `activities` array. The panel now displays scheduled option titles and requires an explicit human-entered activity when none exists. It never fabricates an activity.

### Isolated PG16 and browser acceptance

- Reused fixed PostgreSQL 16 image `postgres@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d` and fixed Playwright environment on `atlib-test-runner`.
- The formal router was mounted only in a disposable Express process. The database used separate Migration Owner and NOSUPERUSER/NOBYPASSRLS Runtime roles, FORCE RLS, exact operation assignments and the approved candidate SQL dependency order.
- An actual signed HttpOnly staff session drove the existing UI through saved workspace load, nine fact observations and three budget evidences, original-text display and human confirmation, structured review save, DOCX/PPTX generation, page reload, same-author approval rejection, second-person internal approval, authorized download and SHA256 comparison.
- Both desktop `1440x1000` and mobile `390x844` completed. Japanese text and approved artifact rows remained visible without observed missing glyphs or horizontal clipping. Result: `ASSESSMENT_STANDALONE_UI_E2E_PASS` (1 PASS / 0 FAIL / 0 SKIP).
- A manifest with a review ID/hash not matching the stored review was rejected under a real approver capability. The happy path was exercised through the UI; the direct repository call was used only for this negative integrity assertion.
- The Preparation/Workspace read side used the explicit synthetic nine-option/three-scenario model fixture. Formal evidence, review, reservation, artifact, event manifest and authority paths used the actual restricted PostgreSQL repositories. Artifact bytes used the isolated create-only store, not GCS; this is not claimed as object-storage acceptance.

### Evidence and regression

- Desktop screenshot: SHA256 `2c5ca4047b0a7387799ccb49d987a0db76b52e045dcc6481e98711a2071a2ef5`.
- Mobile screenshot: SHA256 `3240a126b8dc0d18d12665db01520bde044d3fde05ca4ccd9dfbbc6fe9e1c907`.
- Downloaded DOCX: 20,975 bytes, SHA256 `4532879067339535a694b15e4e75bfff800bf63d4c0937fc36ceacdcc2d54730`.
- Downloaded PPTX: 391,352 bytes, SHA256 `2e14102be738c457c35a6fd1aed1d6ec2473548da53b9b6a9eb72d19181d4469`.
- Node.js `v24.18.0`; TypeScript build PASS; focused formal source/repository/review/artifact suite 17 PASS / 0 FAIL / 0 SKIP.
- Full non-browser regression: 686 total / 673 PASS / 4 baseline FAIL / 9 opt-in or external-environment SKIP. The unchanged failures remain two `currentDesignV1.golden.test.ts` and two `freeDiagnosisRuleBasedV1VerticalSlice.integration.test.ts`; no new failure is attributable to this checkpoint.
- Production dependency audit: 0 vulnerabilities (`npm audit --omit=dev`). This does not clear the container Security Gate.

### Remaining service gates

- Read-only GCP inventory confirmed no Assessment-specific bucket or service account. No bucket, IAM role, scanner, migration number, deployment or production router mount was created.
- DOCX-derived delivery PDF, Evidence Book, actual private GCS generation/readback, real malware-scanner verdict and new Microsoft Office all-page acceptance were not completed by this checkpoint. Existing accepted Office renderer evidence is unchanged and is not relabelled as a new run.
- Security Gate remains NO-GO. Customer release remains fail-closed. FACTACT remains Phase 2 under git_KAIZEN #206.

## PDF release and staging construction checkpoint - 2026-12-06

### Fixed input and implementation correction

- Starting commit `0ed7b0656775bf78cc33b4b417b8a0c1a807fcd7` and tree `f1a9f7b608fb3342451ca7256695a92aa3b6b6dd` matched exactly.
- Node.js `v24.18.0`, UI syntax and TypeScript build passed before changes. The added PDF/Evidence Book source, approval and lineage tests passed.
- Full-page rendering found a real Evidence Book defect: LibreOffice placed the second page at the physical left edge and clipped Japanese text. The renderer now keeps each evidence heading/body/source group together, inserts a deterministic page break after every eight entries, and applies explicit entry indentation. Re-rendering proved both pages readable with no clipping.
- Added OOXML assertions for Japanese disclosure labels, keep controls, and absence of private locator and actor IDs. A revoked/inaccessible current reference remains fail-closed.

### Actual isolated conversion and visual acceptance

- Rebuilt the pinned technical converter from the existing Dockerfile on `atlib-test-runner`. Local image ID: `sha256:d70f1077d70a973786fe2bf50f3095317e5d463e6ac8050d8fe9a997c3e8668c`; LibreOffice `26.8.3.1`; font manifest SHA256 `4cbadac22501aa927a77a65f48e07e7dfc5bde8d8a9a11b51924f51b96ad87d9`.
- Execution was nonroot, network-none, read-only root, dropped all capabilities, no-new-privileges, bounded to 1 CPU/1 GiB/128 PIDs, with a fresh tmpfs profile and server-generated paths. The application was not given the Docker socket.
- Actual internally approved DOCX bytes converted to an 18-page A4 PDF. Output size 551,275 bytes; SHA256 `4d00655041a15cd0a2a40903811d131c54ac0a68b451305ec42b7e6104ee0364`.
- All 18 pages were rendered and inspected. Japanese glyphs, tables, nine ACT options, three scenarios and totals JPY 3,215,000 / 5,635,000 / 7,195,000 were present without observed overlap, clipping or table loss.
- The PDF faithfully retains `内部確認用・未承認` and internal reference IDs. It is therefore an internal acceptance artifact, not a customer delivery master. No approved bytes were silently edited.
- The 12-entry Evidence Book DOCX SHA256 is `bf798962ac5bc13edcb4e903f392953675848d2987f8233f03cd10c57e337ae4`; the final two-page PDF SHA256 is `2f0895f77c933aebd2d4eba8f96584fe6d666695a3a1945f1ce66630153bc0db`. Both pages were visually inspected after the clipping fix. They contain only the selected statements, evidence class/source kind and confirmation date; no source locator, staff ID or raw original was observed.

### Verification and honest boundary

- Focused formal source/evidence/PDF/artifact/approval suite: 18 PASS / 0 FAIL / 0 SKIP.
- Full non-browser regression: 689 total / 676 PASS / 4 baseline FAIL / 9 opt-in or external-environment SKIP. The four unchanged failures remain two `currentDesignV1.golden.test.ts` and two `freeDiagnosisRuleBasedV1VerticalSlice.integration.test.ts` failures; no new regression is attributable to this checkpoint.
- The existing restricted PG16/UI acceptance still proves real formal evidence, review, DOCX/PPTX artifacts and separate approval. The new derivative workflow has unit/lineage/SQL coverage and actual converter output, but a single browser run that live-converts the exact newly generated bytes and internally approves PDF/Book was not completed. A fixed-output substitution was rejected because OOXML ZIP bytes are not stable across runs and such a receipt would falsely claim exact conversion.
- Preparation/Workspace browser reads remain fixture-backed. Real source repositories require the existing Design v2 eligibility/report/handoff graph and shared base migrations; this checkpoint did not invent or bypass that authority chain.
- The staging proposal now names separate staging/production originals and deliverables buckets, uses the existing per-service Cloud Run identities with environment-specific bucket bindings, separate scanner identities, exact scanner signature policy, migration order, rollback and cost assumptions. No resource was created.
- The converter image retains the previously recorded vulnerability findings and is only a local technical candidate. Security Gate remains NO-GO; no registry publication, exception or production use occurred.
