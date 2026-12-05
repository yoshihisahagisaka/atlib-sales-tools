# Assessment Security Gate remediation candidate (2026-12-05)

## Decision

Security Gate remains **NO-GO**. The candidate reduces the recorded runtime result from Critical 4 / High 125 to Critical 1 / High 85 and produces a separate migration image with Critical 0 / High 2, but neither image satisfies the zero-unresolved-Critical/High gate. No finding is suppressed and no risk acceptance is implied.

## Adopted candidate

- Build and runtime base: Node.js 24.22.3 on Debian 13 trixie-slim, pinned to `sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4`.
- API runtime: Debian 13 runtime with Playwright Chromium and Noto CJK fonts retained, OS security updates applied, npm/npx removed, and `node` non-root execution.
- Migration runtime: Node.js 24 Debian 13 distroless nonroot, pinned to `sha256:675c532423b908f9e56f9d60a4e62309b63cd2a3175acb90a46b96f7ee68e121`, with only production dependencies, compiled code, and SQL migrations.
- Both targets are built with BuildKit SBOM and max provenance attestations. The evidence records local manifest-list/image IDs; these are not represented as Artifact Registry distribution digests.

Candidate B was adopted for the migration process only. A distroless API runtime is not compatible with the current in-process Chromium render paths. Candidate C was not implemented: `freeDiagnosisDesignV2ReportPdf.ts` and `wscSalesService.ts` launch Playwright directly, so browser separation requires a new service/transport contract outside this change.

## Scan result and classification

Trivy 0.76.2 used the database downloaded on 2026-12-05. Full compact inventories, installed versions, fixed-version fields, source classification, and Debian tracker URLs are in `docs/evidence/assessment-security-gate-20261205/`.

| Image | Critical | High | Classification |
| --- | ---: | ---: | --- |
| Previous Debian 12 runtime | 4 | 125 | PR #166 baseline |
| Debian 13 API runtime | 1 | 85 | 46 base-origin High; 39 browser dependency High; 1 browser dependency Critical |
| Distroless migration | 0 | 2 | pinned distroless OpenSSL packages |

The remaining Critical is `CVE-2026-6653` in `libxml2`, installed by the Chromium OS dependency path. Debian currently marks trixie vulnerable and provides no trixie fixed version. Debian likewise records the representative util-linux and X.Org groups as vulnerable in trixie. The migration findings `CVE-2026-107494` and `CVE-2026-124709` have a Debian trixie security fix in OpenSSL `3.5.10-1~deb13u1`; the pinned distroless digest has not yet incorporated it. Therefore the migration digest must be refreshed and rescanned before acceptance.

## Runtime verification

- Node.js: `v24.22.3` in both targets.
- Runtime identity: `node` (UID/GID 1000); migration identity: `65532:65532`.
- Runtime npm/npx: absent.
- Japanese font: `Noto Sans CJK JP` resolved by fontconfig.
- Real Chromium PDF render: passed (`RUNTIME_PDF_PASS`, 4,825 bytes).
- Production npm audit at image build: 0 vulnerabilities.
- TypeScript build: passed.
- Non-browser regression: 652 tests; 639 passed, 4 failed, 9 skipped. The four failures are the unchanged baseline expectations in `currentDesignV1.golden.test.ts` (2) and `freeDiagnosisRuleBasedV1VerticalSlice.integration.test.ts` (2); no new failure was introduced.
- Workspace rebind repository regression: 9 passed, including the two new compatibility/rollback cases.

The generated local IDs are:

- API runtime: `sha256:a936bcd87908e965baf82026243c4ecf289db8a766ad1cd264b67cb179db838d`
- Migration: `sha256:4cf705fd932a1a9ca88422c15fe365b7f847c72add2cbb31b66371aeeee6f4af`

These are local BuildKit manifest-list IDs, not final distribution digests. No registry push, signing, production GCP change, or Security Gate override was performed.

## Workspace rebind compatibility correction

- Restores the existing 1,000-entry limit for `detached.analysisReferences`.
- Performs complete snapshot schema validation before hashing and INSERT.
- Rejects history overflow before the write and leaves the enclosing transaction to roll back.
- Verifies a legacy snapshot with 101 detached references decodes without changing its content hash.

No existing data is deleted and hash validation is not weakened.

## Remaining acceptance gates

1. Publish or otherwise obtain refreshed immutable Node.js 24 Debian 13 and distroless digests, then rescan all images until the approved Critical/High policy is met or a time-bounded, digest-specific exception is explicitly approved.
2. Push the final images to the approved registry and verify distribution digests, signatures, and provenance there. Local attestations alone do not satisfy this gate.
3. Run Artifact Registry On-Demand Scan against those final digests. No registry upload or GCP mutation was authorized in this work.
4. Retain the in-process browser packages until a separately approved browser-worker contract exists; removing them would break current PDF and WSC behavior.
5. Complete the recorded PostgreSQL 16 and PC/mobile opt-in acceptance lanes with their explicit disposable-environment inputs. The GCP CLI credential expired after image evidence collection, so these opt-in lanes were not rerun and must not be reported as PASS.

## Evidence

The committed evidence directory contains CycloneDX SBOMs, BuildKit metadata, image inspection, Critical/High inventories, the complete classification in CSV/JSON, and runtime contract/PDF checks. Full Trivy JSON and build logs remain in the isolated evidence archive because they are substantially larger; their hashes are retained with the local archive.
