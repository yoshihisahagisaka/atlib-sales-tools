# WSC approved report rollout — 2026-12-10

## Scope

This change keeps the existing WSC diagnosis engine and adds the approved SECU:MIE WEB report frame and an independently selectable mail diagnosis domain to all three entry points:

- public SECU:MIE WEB diagnosis;
- staff single diagnosis;
- staff CSV batch diagnosis (the existing three-column format remains valid; `メールドメイン` is an optional fourth column).

The mail-domain field is prefilled from the applicant/company email when available and remains editable. When no mail domain is supplied, the existing website-host fallback is retained.

## Canonical evidence

- Public production source: `50a1ed5fcdf1529ce946e16e00feafa16c753500`
- Public production revision: `secumie-web-general-prod-wsc-copy-50a1ed5`
- Public production image digest: `sha256:673231bbdbce0643972b67a7c147ce64b272dc471b8fbbffbcb53591057e768a`
- Staff production revision: `sales-tools-secumie-staff-a700eab`
- Staff production image digest: `sha256:a700eab...`
- Integration base: `fa0acb4a947...` (`origin/feat/secumie-general-lead-intake-20261128`)
- Approved logo source: `prototypes/secumie-general/secumie-web.png`
- Approved logo Git object: `9cff588bb532c1c11016a0ec0371dc8d6d0701`

The copied report asset must retain the same Git object hash.

## Verification

- TypeScript build: `npm.cmd run build`
- Staff service and CSV compatibility: `node -r ts-node/register --test test/wscSalesService.test.ts`
- WSC evaluator/report regression: `node src/wsc/vendor/tools/wsc-vs1/test.mjs`
- Phase 2A/2B/2C and public destination/presentation regressions must remain green before release.
- Generated PDFs require page-by-page visual inspection against `MBE_簡易診断レポート_SECUMIE_WEB共通デザイン.pdf` before staging approval.

## Release gates

Do not deploy when any of the following is unresolved:

1. the canonical production source/revision/digest cannot be re-established immediately before release;
2. the exact logo object hash differs;
3. build, regression, PDF generation, or visual inspection fails;
4. candidate-image vulnerability scanning is missing, stale, or outside the approved exception policy;
5. staging smoke checks do not prove separate Web and mail targets, correct headers/DNS findings, report download, and consultation routes;
6. rollback revision/digest and traffic-switch commands have not been recorded.

Production traffic may move only after these gates pass. Re-run the same smoke checks after the traffic change and roll back immediately on a material mismatch.

## PDF acceptance evidence (2026-12-10)

- Existing runner only: `msp-zabbix / asia-northeast1-a / atlib-test-runner`
- Isolated work area: `/tmp/wsc-acceptance-20261210`
- Fixed converter image: `assessment-pdf-converter:20261206`
- Execution controls: no network, read-only root filesystem, temporary `/tmp`, all capabilities dropped, `no-new-privileges`, PID/memory/CPU limits, read-only inputs
- Transfer integrity: all 29 candidate PDFs passed `sha256sum -c sha256-windows.txt`
- Automated acceptance: `WSC_PDF_ACCEPTANCE_PASS=29`
- Acceptance coverage: PDF count, page count, required text, A4 bounding boxes, and rendering of every page
- MBE approved reference: 7 pages; SHA-256 `925ccdd6bf8dc14eef546dbe20e95a364247e2e869e080993ba8a1f053e4a831`
- Final evidence archive SHA-256: `e4eda693e925a37d55bc1b2933568a678a942334d568b527bbf8bd97a2133703`
- Local evidence: `output/pdf/wsc-acceptance-20261210/final/evidence`
- Local candidates: `output/pdf/wsc-acceptance-20261210/candidates`

The seven-page combined candidate was visually compared page by page with the seven-page MBE approved reference. The final candidate has the common SECU:MIE WEB header on pages 2–7, the exact approved logo and page counter in the footer, and no observed clipping, overlap, overflow, or unintended page break.
