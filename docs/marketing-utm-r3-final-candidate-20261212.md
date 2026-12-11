# Marketing Initiative R3 final candidate evidence (2026-12-12)

## Initial result (superseded by owner correction)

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

## Resumed result

The owner corrected the Turnstile interpretation: absence in the current production revision is the expected default-off state and is not an image Build/Scan blocker. The release configuration is fixed as `https://service.atlib.jp`, hostname `service.atlib.jp`, `PRODUCTION`, Invisible widget, actions `diagnosis_start` / `diagnosis_complete`, with both `ENABLED=false` and `PUBLIC_READY=false` initially. No code change was required for this correction.

Two pre-push build attempts failed before producing an image: the repository Docker context excluded the overlay verifier, then the image verifier detected one missing WSC closure module. The minimal fixes are commits `accf675` and `dc7c4a5`. The successful single candidate creation is:

- source: `dc7c4a549e8865836a73c363902aa65931c2428c`
- Cloud Build: `4c18c1c5-82ec-494e-af4e-d5c1a4d7ba57`
- immutable image: `asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:2ce1ad30e9342330393930bf1076593826fa21d155f36991385bd18ea1a42288`
- in-image nonroot/module closure verification: PASS
- registry push: completed

The exact digest was scanned once successfully from a temporary Linux Cloud SDK environment because On-Demand Scan is unsupported on Windows. The existing `secumie_scan_identity_gate.py` invoked the scan and performed an unfiltered, fully paginated read:

- scan: `projects/msp-zabbix/locations/asia/scans/3f33eb2d-0dd1-4d71-a6ce-a0b0d4e328de`
- operation: `projects/msp-zabbix/locations/asia/operations/b69b080f-b802-4631-a1e5-0a5acf52f821`
- identity gate: PASS; one exact resource URI; 281 occurrences; OS 275 / NPM 7
- severity: Critical 1 / High 30 / Medium 50 / Low 115 / Minimal 63 / Unknown 22
- Critical: `CVE-2026-58016`, `glib2.0` `2.74.6-2+deb12u9`, CVSS 9.1, network/low-complexity/no-privileges/no-user-interaction, no compatible fixed version reported (`MAXIMUM` marker)

The Staff Security Gate is therefore **NO-GO** under the existing unrelaxed policy. No deployment, traffic change, migration, IAM/Secret change, or merge followed the scan.

Turnstile Secret Manager metadata contains one existing match, `secumie-prod-turnstile-secret`; its name and ownership indicate SECU:MIE, so it is not approved for unconditional reuse by Business KAIZEN. No secret value was read. The Corporate evidence defines a dedicated Invisible widget/site key but does not establish an existing production widget for `service.atlib.jp`. Remaining preparation is a dedicated Business KAIZEN production widget and minimally scoped Secret/reference, followed later by the fixed default-off environment settings. Those mutations remain unapproved.

Migration 039/040/007, WEB/Insight runtime evidence, and the Corporate PR #80 delta remain the R2-prepared candidates. They were not deployed or migrated, and no previously PASS test was rerun. Because the common Staff gate is now stopped on a Critical finding, no additional production candidate promotion was performed.
