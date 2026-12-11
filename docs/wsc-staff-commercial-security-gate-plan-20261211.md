# WSC Staff commercial Security Gate plan — 2026-12-11 JST

## Decision summary

Staff remains `SECURITY_NO_GO` and `PRODUCTION_NO_GO`. A policy-compliant release path exists, but it requires one bounded runtime-hardening change, one new immutable image, one identity-verified scan, and a separate digest-scoped residual-risk decision if Expat/Pango findings remain without compatible Debian fixes.

The shortest safe path is:

1. reuse the proven headless-only/Xvfb-removal Dockerfile pattern;
2. harden the two existing PDF renderers without changing report content;
3. build once after the change is reviewed;
4. scan that exact digest once with the corrected identity gate;
5. accept only `Critical=0`, no new/fix-available blocker, and a separately approved CVE-by-CVE residual-risk record for any still-present Expat/Pango finding;
6. perform the already-defined 1 GiB, 0% Staff staging acceptance before any production approval.

This is not an exception reuse or a Security Gate relaxation. If the common policy does not permit a newly approved digest-scoped residual-risk decision for unfixed findings, the release remains NO-GO until a compatible fixed runtime is available.

## Existing-scan integrity and production comparison

The candidate scan was read in full with no filter or limit. All 245 occurrences have the exact candidate resource URI:

`asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b`

Result: Critical 0 / High 12 / Medium 34 / Low 111 / Minimal 85 / Unknown 3. The blocker set is exactly the documented 15 OS findings; none reports a fixed version in the scan result.

The recorded current-production scan `projects/msp-zabbix/locations/asia/scans/5a45abca-6dfc-4669-801b-871ac84c77e3` now returns `NOT_FOUND` from the scan API. Its historical artifact remains useful but cannot pass the corrected live identity/read-completeness gate today. No replacement production scan was started because this phase did not authorize a new scan.

Historical production evidence is Critical 1 / High 30 / Unknown 13 versus candidate Critical 0 / High 12 / Unknown 3. The candidate removes the historical Critical and materially reduces blocker counts, but this aggregate improvement is not release authorization and the old CVE set cannot be re-attested from the deleted Scan ID. The candidate therefore has lower measured scanner risk than the retained production image, while still failing the present Staff gate.

## Candidate blocker inventory

| Package | CVE | Effective severity | Candidate version | Compatible scan fix |
|---|---|---:|---|---|
| xorg-server | CVE-2023-5574 | High | 2:21.1.16-1.3+deb13u4 | none reported |
| libfontenc | CVE-2026-109908 | Unknown | 1:1.1.8-1 | none reported |
| expat | CVE-2026-117610, CVE-2026-118370, CVE-2026-137992, CVE-2026-141595, CVE-2026-141596 | High | 2.9.0-1~deb13u1 | none reported |
| pango1.0 | CVE-2026-147322, CVE-2026-147323 | Unknown | 1.56.3-1 | none reported |
| perl | CVE-2026-9538, CVE-2026-148636 | High | 5.40.1-6+deb13u1 | none reported |
| cups | CVE-2026-34980 | High | 2.4.10-3+deb13u2 | none reported |
| acl | CVE-2026-54369, CVE-2026-54370 | High | 2.3.2-2 | none reported |
| attr | CVE-2026-54371 | High | 1:2.5.2-3 | none reported |

The existing eight conditional low-reachability assessments for ACL, attr, Perl, CUPS, Xorg and libfontenc remain reusable. Original and effective severities must remain recorded; no finding is removed by assessment alone.

## Expat and Pango path assessment

Both Staff PDF paths launch Playwright Chromium in the shared Sales Tools runtime:

- `src/services/wscSalesService.ts`
- `src/services/freeDiagnosisDesignV2ReportPdf.ts`

Both use server-generated HTML, 30-second content timeout, 60-second PDF timeout, bounded concurrency, `finally` browser close, and HTTP(S) request abortion. WSC customer/result values and Design-v2 content are HTML-escaped. Design-v2 also emits a CSP of `default-src 'none'; img-src data:; style-src 'unsafe-inline'` and embeds approved images as data URLs. The reviewed Staff route graph has no XML/DTD/SVG/font upload, Pango-markup API, archive upload, or arbitrary customer HTML endpoint.

These controls strongly restrict attacker-controlled XML, DTD, SVG, font files and Pango attributes. They do not prove that native Expat/Pango code is absent from Chromium or unreachable in every renderer path. Chromium PDF/font layout is the actual runtime use case, so removing Expat or Pango without a supported dependency proof is unsafe and likely to break Chromium or Japanese output. The seven findings remain the priority residual-risk set.

The existing isolated VM is reachable through IAP and has Docker, but the fixed candidate image was not cached. Its login context has neither an active gcloud account nor a default service-account token, so the exact-image runtime dependency/load measurement could not be completed without changing access. No IAM was added and no alternate image was substituted. A later authorized run must use the established safe-transfer mechanism or a time-bounded Artifact Registry read grant, then record `ldd`/package ownership and `/proc` loaded-library evidence during a normal approved PDF render. A single “library not loaded” observation is not sufficient by itself.

## Runtime optimization that can be reused

The repository already contains the validated sequence:

- `7f0e7ef`: Playwright `install --with-deps --only-shell chromium`
- `cd65ad1`: purge `xvfb` and `xserver-common`, assert `/usr/bin/Xvfb` absent
- `05e24d4`: `apt-get autoremove --purge`

Current Staff `Dockerfile` again uses full `install --with-deps chromium` and does not remove Xvfb. Reapplying the earlier headless-only sequence is the preferred limited Dockerfile change. It preserves Playwright Chromium and Japanese fonts while removing a headed X server that neither renderer invokes. A dry-run package plan and post-build inventory must prove that only Xvfb/orphaned packages are removed and required Chromium libraries remain. This should remove or reduce the Xorg/libfontenc attack surface, but it is not expected to remove Expat/Pango.

## Limited code-level hardening proposal

Do not change report content, diagnosis rules, logo, CSV, XLSX, DB or routes. Introduce one shared PDF-launch helper used only by the two existing renderers, with these controls:

- static rendering context with `javaScriptEnabled: false` and `serviceWorkers: 'block'`;
- explicit blocking of HTTP(S), WebSocket and other non-required external acquisition paths supported by Playwright 1.63;
- a minimal Chromium child environment that does not inherit DB, SMTP, OAuth, API or other application secrets;
- preserve only required locale, HOME/tmp, fontconfig and Playwright browser-path variables;
- verify whether `chromiumSandbox: true` works in the exact Cloud Run-compatible runtime; retain it only after successful isolated runtime and staging tests, and never silently fall back to `--no-sandbox`;
- keep existing 30/60-second timeouts, WSC concurrency 1, Design-v2 concurrency 2, nonroot user and browser close-on-finally behavior;
- add negative tests proving script execution, external URL fetch, WebSocket/service-worker activity and environment-secret exposure are unavailable while the existing 29 WSC PDFs and representative Design-v2 Japanese PDF remain valid.

This reduces attack preconditions and blast radius for parser/font-layout memory corruption even when a library remains installed. It must be verified in the exact image; source-only tests are not enough.

## Residual-risk decision candidate

After the bounded change and exact-digest scan, prepare a new approval record only if all of the following hold:

- Critical remains 0;
- no compatible Debian stable fix is omitted;
- no new or changed High/Unknown is introduced;
- Xvfb/Xorg-only packages are absent as planned;
- Expat/Pango runtime ownership and actual normal-PDF path are recorded;
- no untrusted XML/DTD/SVG/font/markup upload or arbitrary HTML route exists;
- renderer acquisition, script, service-worker, child-environment, timeout, concurrency, nonroot and sandbox boundaries are evidenced;
- PDF/CSV/XLSX and major Sales Tools regressions pass;
- the record fixes the immutable digest, every CVE/package/version, original and effective severity, attack conditions, controls, residual impact, review owner and immediate reassessment triggers.

Recommended review cadence is monthly, with immediate reassessment on a compatible Debian fix, known exploitation/KEV change, Chromium/Playwright/base-image change, new XML/SVG/font/HTML input path, sandbox failure or renderer/network-boundary change. This is a new decision candidate, not reuse of the expired OpenSSL exception.

## Minimum authorized execution batch

1. Approve read-only Artifact Registry access or an existing safe transfer of the exact candidate to `atlib-test-runner`; perform the bounded dependency/load measurement.
2. Review one patch containing only the Dockerfile headless/Xvfb sequence, shared PDF hardening helper, the two renderer call-site changes and focused tests.
3. Run source tests plus existing PDF29/representative Design-v2, CSV3/CSV4, PIRA XLSX, Node/nonroot and major Sales Tools checks affected by the runtime change.
4. Authorize one Cloud Build/Push after the delta is fixed.
5. Run one On-Demand Scan of the completed immutable image. Require corrected identity gate, full pagination, exact `resourceUri`, package types and occurrence completeness.
6. If Critical/High/Unknown are all zero, Security Gate can proceed normally. If only unfixed, controlled Expat/Pango findings remain, STOP for the separate technical-owner/owner digest-scoped residual-risk decision.
7. Only after Security Gate authorization, deploy Staff staging at 1 GiB and 0% and execute the already-approved focused acceptance. If the former IAM is expired, request only the minimum time-bounded replacement; do not extend it implicitly.
8. Prepare a 0% Staff production candidate and explicit traffic approval/rollback gate. Public WEB and Insight remain unchanged.

## Required decisions

- authorize the minimum exact-image read path on the existing VM (safe transfer or time-bounded Artifact Registry read only);
- approve or reject the limited Dockerfile/PDF-isolation implementation batch before Build/Push;
- after the new scan, decide whether the common policy permits a new exact-digest residual-risk acceptance for unfixed Expat/Pango findings;
- separately approve any expired Staging access and all production traffic changes.

Until those decisions and evidence exist, Staff stays NO-GO. No build, push, scan, staging/production deployment, IAM/Secret/DB/network change, migration, Public change, Insight change or PR merge was performed during this assessment.
