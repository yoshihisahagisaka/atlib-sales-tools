# Marketing Initiative R3 final candidate evidence (2026-12-12)

## Result

R3 is stopped before image build, registry push, scan, migration, deploy, or traffic change because the read-only production Staff configuration does not contain the existing Business KAIZEN Turnstile contract required by the fixed source. This is the explicit `Turnstile setting mismatch` STOP condition. Security Gate remains NO-GO and Draft PR #170 remains Draft.

## Fixed source and overlay

- Required starting HEAD: `235300084c2ad0f5d7752f62d6039bce038921aa` (clean before application).
- Supplied applicator SHA-256: `BFE9649631F1BB74625EB7D9FD127F6AC2ABDFA0C705CD5993523DA42BA17A84`.
- Applicator result: `OVERLAY_SOURCE_CORRECTION_APPLIED; BUILD_AND_SECURITY_NOT_RUN`.
- Applicator commit: `1ff2d35530f22c7e21401d2f87ac16f5628467aa`.
- Existing WSC Security Gate commits integrated without conflict: `b1774c9`, `d28f308`, `cec1fb3`.
- Unified Staff overlay source commit: `765b985`.
- `git diff --check`: PASS.
- TypeScript build: PASS.
- Focused changed-surface tests: 10 total, 8 PASS, 2 environment-specific Windows Chromium sandbox skips, 0 FAIL.

The unified overlay retains the immutable production base `sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936`, adds the R1 runtime closure and WSC hardened PDF runtime closure, removes Xvfb/xserver-common with the approved dependency safety assertions, verifies module loading inside the image as the `node` user, and leaves the final image user as `node`.

## Production readback (read-only)

Cloud Run `sales-tools` remains at revision `sales-tools-secumie-staff-a700eab`, 100% traffic, with the immutable Staff digest above. The existing start contract remains `dist/server.js` inherited from the base image; the service account, 1 GiB/1 CPU limits, authentication environment, Sales Tools Cloud SQL attachment, SECU:MIE dedicated sidecar/pool, secret references, concurrency, timeout, and traffic were read only and were not changed.

The fixed source requires all of the following before the anonymous KPI endpoint can be enabled:

- `BUSINESS_KAIZEN_ANONYMOUS_KPI_ENABLED`
- `BUSINESS_KAIZEN_ANONYMOUS_KPI_TURNSTILE_SECRET`
- `BUSINESS_KAIZEN_ANONYMOUS_KPI_ALLOWED_ORIGINS`
- `BUSINESS_KAIZEN_ANONYMOUS_KPI_ALLOWED_HOSTNAMES`
- `BUSINESS_KAIZEN_ANONYMOUS_KPI_ENVIRONMENT`

None of those settings or secret references is present in the current production Staff revision. No secret value was read. Therefore the existing Corporate sender/Turnstile contract cannot be declared matched, and proceeding to a final image/scan would not satisfy the requested R3 release gate.

## Preserved R2 assets

Migration candidates 039/040/007 and their DB-specific manifests/allowlists remain unchanged and unexecuted. The R2 Corporate PR #80 pin and WEB/Insight runtime acceptance evidence remain inherited; no broad revalidation was performed. No production database write, migration, registry push, deploy, traffic change, IAM/secret change, or merge occurred.

## Required approval to resume

Owner approval is required for the coordinated Turnstile configuration contract: exact production origin/hostname, environment, enabled/readiness sequence, and the existing Secret Manager reference to use. This necessarily includes the separately prohibited IAM/Secret/config mutation authority. After that approval, resume from the single unified Staff overlay, perform one candidate build and one exact immutable-digest scan with `scripts/readiness/secumie_scan_identity_gate.py`, then evaluate Critical/High/unknown findings under `docs/wsc-staff-commercial-security-gate-plan-20261211.md`. Production migration remains prohibited until that gate passes.
