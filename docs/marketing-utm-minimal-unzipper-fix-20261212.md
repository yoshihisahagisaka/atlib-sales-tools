# Marketing Initiative minimal Staff unzipper fix evidence — 2026-12-12

## Result

The existing minimal Staff candidate was reused and only `unzipper` was updated from 0.12.4 to 0.12.5. One immutable candidate was built, pushed, and scanned by exact digest. CVE-2026-59972 is absent from the new scan. Critical is zero; the ten High and three Unknown findings are the pre-existing WSC residual categories with no compatible fixed version reported. Staff remains `SECURITY_NO_GO` pending the existing digest-scoped residual-risk decision and runtime acceptance gates.

## Source and delta

- required starting HEAD: `2edf145423675b27640d10650d20e9105dfc1b86`
- `apply-unzipper-fix.cjs` SHA-256: `CC6577CEEFC77ADC312129B4347ABFCDBE7C697C9F03EDF551862CCA06407423`
- dependency update commit: `56acbf8e83064c0431098fb8a851cae9488c2c91`
- verifier compatibility fix commit: `20dfe9e2b48feea1bdf6bb677e9310f3c644dcb9`
- base candidate: `sales-tools@sha256:3a89c20205c0258356cbeb7d5a6a81a42454768e292f075dca1265128f5fa882`

The supplied script verified the fixed HEAD, clean worktree, reviewed package blobs, and lockfile delta. The generated Dockerfile overlays only `/app/node_modules/unzipper` on the immutable existing Staff candidate. The first Cloud Build (`6656206d-14da-4290-ab53-0d7308960975`) stopped before producing an image because Node package exports blocked the verifier's direct `package.json` resolution. The verifier was minimally corrected to resolve the exported package main and derive its package root; no runtime or UTM behavior was changed.

## Build and scan identity

- successful build/push: `ce946431-6bef-4907-a4f8-d888dc86587b`
- immutable candidate: `asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:f455197eefbc93c173336e601b7905bcc9057f1300c459181ae6137cbdcc45e6`
- in-image gate: `UNZIPPER_0_12_5_EXCELJS_ROUNDTRIP_NONROOT=PASS`
- scan invocation build: `4e8d86f5-e46d-4247-b631-e636c240091f`
- scan: `projects/msp-zabbix/locations/asia/scans/6047fc18-a71a-4925-b419-e5678f7ae2b2`
- operation: `projects/msp-zabbix/locations/asia/operations/8c89cb5b-a6c3-4592-89b3-125177e91f06`
- identity gate: PASS; exact resource URI; full pagination; 215 occurrences; OS 208 / NPM 9
- severity: Critical 0 / High 10 / Medium 34 / Low 105 / Minimal 63 / Unknown 3

The remaining High findings are Expat (five), ACL (two), CUPS (one), attr (one), and Perl (one). Unknown findings are Pango (two) and libfontenc (one). The scanner reports no compatible fixed version for these 13 findings. They match the existing WSC residual categories; no prior digest exception is transferred.

## Preserved boundary

The SECU:MIE WEB/Insight candidate remains unchanged at `secumie-general@sha256:287c738355e1de8f73a5de1fecf20a173a98e2a5393378fa6c04258e43466415` with its existing Critical 0 / High 0 / Unknown 0 PASS evidence. Existing UTM and migration PASS evidence was inherited and not rerun. No production migration, deploy, traffic, IAM/Secret change, or merge occurred. Draft PR #170 remains Draft.
