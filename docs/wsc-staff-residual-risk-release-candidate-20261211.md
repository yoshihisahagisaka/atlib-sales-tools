# WSC Staff / Sales Tools residual risk release decision preparation — 2026-12-11 JST

Status: technical risk assessment candidate, NOT RISK ACCEPTED, Staff SECURITY_NO_GO. No production/staging deployment, traffic, DB/IAM/Secret, new build or scan is authorized by this record. Public GO for its exact candidate is independent; not proof of current production. Assessment #168 P2a/P3a approved scope unchanged.

## Canonical knowledge and evidence

- Service-wide standard: [Secure Guard / SECU:MIE security parity 2026-11-28](https://github.com/yoshihisahagisaka/atlib-msp-customer-portal/blob/b9bc0e6c3c6e4e4c37b4aa0fe1433365beeea52c/docs/SECURE_GUARD_SECURITY_PARITY_SECUMIE_20261128.md). Preserve original scanner severity and effective severity; fixed-version remediation, exact immutable digest, no suppression or automatic exception.
- [Assessment #167 review](https://github.com/yoshihisahagisaka/atlib-sales-tools/pull/167#issuecomment-7433322923): Chromium-path libxml2, no blind package removal; reuse PDF and runtime regression.
- Nov 24 Sales Tools conditional risk acceptance precedent from prior chat: accepted exact evaluated image, monthly review, immediate reassessment when compatible fix/exploitation/exposure changes; no fixed calendar deadline was imposed in that decision. Related issues #102–105. This is historical precedent, not a new exception or a transferable approval. Prior SECU:MIE OpenSSL exception expired; never reuse it.
- PR #169 evidence audit [#7606052386](https://github.com/yoshihisahagisaka/atlib-sales-tools/pull/169#issuecomment-7606052386) invalidates Staff old GO: actual original Staff scan resourceUri was Public. Three Staff images have identical 195 dpkg package inventory hash b67e852070448419868ff59fa4db2054987f42cef4a3838911a7aad4fb9e4cd4; actual rebuild/overlay finding sets identical. No reason to rescan or rebuild to repeat diagnosis. Prior functionality/PDF/CI remains accepted in measured scope, Staff authenticated E2E still pending, memory OOM known (1 GiB existing production contract, not a new approval).
- Exact candidate: asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b; source a697db220b701dfbbb4a082e95874b27e13df1d7 / tree bd5fff2867a038e245564d4f589386899784af36. Scan projects/msp-zabbix/locations/asia/scans/c053add6-2cac-43ab-becd-55889e5b7fe2. Uploaded original JSON independently parsed/hash verified 9b1732667b918fe7d8a29406180d0e787b251ea21df4436ce0f790516267754c, 245 occurrences, exactly one resourceUri (target above). Effective severity with source fallback: C0/H12/M34/L111/MINIMAL85/UNKNOWN3. Raw source severity: C4/H51/M114/L18/UNKNOWN58 (missing). Do not conflate counts. No new scanner call.

## Official Debian trixie review / 15 primary findings

Official tracker checked 2026-12-11. All 15 lack a fixed trixie version in the reviewed tracker entries; do not mix unstable into production. This is an evaluation of prerequisites, not proof of no reachable exploit or of final risk acceptance. Scan records remain unchanged. Each row links the official advisory.

| CVE | Package/version | Official fix state and attack prerequisites | Proposed disposition / required evidence |
|---|---|---|---|
| [2026-117610](https://security-tracker.debian.org/tracker/CVE-2026-117610) | expat 2.9.0-1~deb13u1 | Trixie vulnerable; sid 2.11.0-2 fixed; external entity parsing crash | Assess real native XML/external entity path, not just Node parser |
| [2026-141595](https://security-tracker.debian.org/tracker/CVE-2026-141595) | expat same | Trixie/sid vulnerable; crafted DTD CPU exhaustion | Verify untrusted DTD not passed; aggregate request/render concurrency and time/resource bounds |
| [2026-141596](https://security-tracker.debian.org/tracker/CVE-2026-141596) | expat same | Trixie/sid vulnerable; CDATA/parser suspension crash | Assess actual parser configuration and untrusted XML path |
| [2026-137992](https://security-tracker.debian.org/tracker/CVE-2026-137992) | expat same | Trixie/sid vulnerable; DTD processing CPU exhaustion | Same XML/DoS boundary; verify controls |
| [2026-118370](https://security-tracker.debian.org/tracker/CVE-2026-118370) | expat same | Trixie vulnerable; sid 2.11.0-2 fixed; very large XML memory corruption | Verify native parser input bounds across all routes, not only WSC JSON |
| [2026-54369](https://security-tracker.debian.org/tracker/CVE-2026-54369) | acl 2.3.2-2 | Trixie no-dsa, point release plan; privileged ACL pathname operation | Conditional candidate if no privileged caller over user-controlled paths |
| [2026-54370](https://security-tracker.debian.org/tracker/CVE-2026-54370) | acl same | Trixie no-dsa, point release plan; privileged recursive ACL operation | Same conditional candidate; check actual tools, privileges and caller |
| [2026-54371](https://security-tracker.debian.org/tracker/CVE-2026-54371) | attr 1:2.5.2-3 | Trixie no-dsa; privileged recursive xattr utility | Conditional candidate, verify no privileged untrusted filesystem operation |
| [2026-9538](https://security-tracker.debian.org/tracker/CVE-2026-9538) | perl 5.40.1-6+deb13u1 | Trixie postponed; Archive::Tar memory exhaustion | Conditional candidate if no untrusted Archive::Tar invocation |
| [2026-148636](https://security-tracker.debian.org/tracker/CVE-2026-148636) | perl same | Trixie/sid vulnerable; CPAN::Meta::YAML CPU exhaustion | Conditional candidate if no untrusted YAML to affected Perl module |
| [2026-34980](https://security-tracker.debian.org/tracker/CVE-2026-34980) | cups 2.4.10-3+deb13u2 | Trixie vulnerable; sid 2.4.17-1 fixed; network-exposed cupsd/shared print queue | Conditional candidate if only library, no cupsd/shared listener or user print execution |
| [2023-5574](https://security-tracker.debian.org/tracker/CVE-2023-5574) | xorg-server 2:21.1.16-1.3+deb13u4 | Trixie postponed; legacy multi-screen Xvfb condition | Conditional candidate if no affected Xvfb configuration/process |
| [2026-147322](https://security-tracker.debian.org/tracker/CVE-2026-147322) | pango1.0 1.56.3-1 | Trixie/sid vulnerable; upstream 1.58.3 fix; out-of-range text attributes | UNKNOWN in scanner, memory corruption; priority review of actual Pango markup/layout parser and controllable attributes |
| [2026-147323](https://security-tracker.debian.org/tracker/CVE-2026-147323) | pango1.0 same | Trixie/sid vulnerable; upstream 1.58.3 fix; font-feature/letter-spacing attribute memory corruption | UNKNOWN in scanner, priority review; do not infer safe from headless alone |
| [2026-109908](https://security-tracker.debian.org/tracker/CVE-2026-109908) | libfontenc 1:1.1.8-1 | Trixie vulnerable; local X font encoding-file injection condition | UNKNOWN in scanner; conditional candidate only if no writable font/encoding input, X server path unavailable |

Eight conditional acceptance candidates (acl/attr/perl/cups/xorg/libfontenc) require proof, seven expat/Pango priority items remain unresolved. None accepted yet. Preserve UNKNOWN as scanner status. Do not count technical assessment as approval.

## 2026-12-11 bounded route and dependency review

The complete Staff entry point was reviewed, not only the WSC route. It exposes
legacy public JSON form routes plus Google Workspace authenticated admin routes;
there is no multipart upload, XML upload, archive upload, arbitrary font upload,
or application call to Perl, ACL/xattr utilities, CUPS print utilities, Xvfb or
Pango markup APIs. Runtime is nonroot. PIRA generates XLSX; it does not import
customer XLSX. WSC and Design-v2 PDF paths use Playwright Chromium. WSC escapes
report/customer values before `page.setContent`, aborts HTTP(S) requests in the
render context, limits rendering concurrency to one, applies 30-second content
and 60-second PDF timeouts, and closes Chromium in `finally`.

This establishes conditional low reachability for acl/attr, Perl, CUPS, Xorg
and libfontenc, but it is not a severity rewrite or approval. Expat and Pango
remain transitive native Chromium/support packages. Static source review cannot
prove that every Chromium parser/font-layout path avoids the vulnerable native
code, and authenticated access alone is not a sufficient mitigation for memory
corruption or resource exhaustion. The five Expat effective-HIGH findings and
two Pango scanner-UNKNOWN findings therefore remain STOP. Original scanner
severity and effective severity remain recorded separately; no finding is
removed or reclassified merely because its apparent route is constrained.

Result: no policy-compliant digest-scoped risk-acceptance candidate can be
recommended yet. Eight findings have evidence suitable for a future owner
decision, while seven Expat/Pango findings lack the reachability exclusion or
additional mitigation required by the common policy. Staff Security NO-GO and
Production NO-GO remain unchanged. Review again on a compatible trixie fix,
known exploitation/KEV change, route/runtime/font/XML exposure change, or an
evidence-backed compensating control; do not reuse the expired exception.

## Raw CRITICAL and cross-scanner reconciliation

Four source CRITICAL with lower effective severity require explicit documented handling, not severity substitution: [CVE-2026-6653](https://security-tracker.debian.org/tracker/CVE-2026-6653) libxml2 (LOW effective, Debian trixie vulnerable, malformed XML/DTD path, prior Assessment Trivy Critical; assess XML with expat); [CVE-2023-45924](https://security-tracker.debian.org/tracker/CVE-2023-45924) libglvnd (MINIMAL, Debian negligible/disputed, assess X/GL server trust); [CVE-2005-2541](https://security-tracker.debian.org/tracker/CVE-2005-2541) tar (MINIMAL, Debian intended behavior; assess untrusted archive extraction/permissions); [CVE-2019-1010022](https://security-tracker.debian.org/tracker/CVE-2019-1010022) glibc (MINIMAL, Debian upstream non-security assessment; requires separate stack corruption). Of 51 source HIGH, 12 are effective HIGH, 20 LOW, 18 MINIMAL, 1 MEDIUM. Preserve all 39 lower-effective source HIGH and group by actual dependency/attack path; don't waive by aggregate. Known fix-available npm 7 occurrences (qs 3, protobufjs 2, uuid 1, glob 1) are lower effective severity; compatible lockfile updates first, major transitive upgrades separately assess compatibility; no automatic npm override. Reuse prior #103–105 procedure. Check known exploitation using official provider/KEV and actual exposed routes before risk signoff.

## Source review / limited remaining evidence (one batch, not repeated E2E)

Actual reviewed PR source Dockerfile nonroot USER node, Node24, no npm/npx, Chromium --with-deps, fixed Japanese fonts. Overlay copies only four UI/error-boundary files, unchanged OS and dependencies. WSC src/server.ts mounts admin route with adminAuthGate and 2mb JSON; src/routes/adminWebSecurityCheck.ts strict name/url/email limits and CSV limit, serial browser diagnosis, no raw archive endpoint in this route; src/services/wscSalesService.ts headless Chromium, HTTP(S) interception, setContent 30s, PDF 60s, browser finally-close; src/services/freeDiagnosisDesignV2ReportPdf.ts existing concurrency limiter max2 and escaped HTML. These are source controls, not process/network isolation or proof all shared Sales Tools routes are safe. Chromium sandbox and file/data/blob/WebSocket/worker/service-worker/redirect behavior are not independently demonstrated. WSC outbound diagnostic acquisition is distinct from PDF render. Authentication and nonroot alone do not eliminate shared SA/DB/secret risks.

## Exact-digest owner exception — 2026-12-12 JST

The system owner explicitly accepts the unresolved residual risk for the exact
Staff image below as a one-off exception to the common `Critical 0 / High 0`
release criterion. This is risk acceptance, not remediation, a severity change,
or a clean Security Gate result.

- image: `asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b`
- scan: `projects/msp-zabbix/locations/asia/scans/c053add6-2cac-43ab-becd-55889e5b7fe2`
- observed effective findings: Critical 0 / High 12 / Unknown 3
- risk owner: system owner
- initial review due: 2027-01-12 JST
- review cadence: monthly; no automatic extension
- monitoring: daily official-fix availability review
- immediate reassessment triggers: a compatible official fix, exploitation or
  KEV/advisory information, severity change, or XML/DTD/SVG/font/markup/rendering
  input or execution-path change

The owner acknowledges that Expat and Pango reachability remains unresolved and
that memory-corruption and resource-exhaustion impact remains possible. All CVE,
package/version, source severity and effective severity records above remain
unchanged. The expired OpenSSL exception is not reused. This exception applies
only to the listed immutable digest and does not transfer to another digest,
service, environment, rebuild, or rescan result.

The exception authorizes the existing release procedure for this exact image,
including a 0% production candidate, preflight, explicit traffic promotion,
bounded production acceptance, and rollback to the verified prior revision.
It does not authorize new functionality, dependency or runtime redesign, a new
build or scan, DB migration, IAM/Secret changes, Public WEB/Insight changes, or
PR merge.

Codex: reuse exact digest existing image/inspection evidence, existing route/auth/SSRF/CSV/PDF/XLSX tests and accepted business outputs. One bounded static+runtime read-only investigation of actual full shared Staff image (not only WSC), no cloud mutation or scan. Use existing saved inventories and prior runtime logs if enough. Confirm binary/package source mapping (source package vs installed binary), dependency reasons, no cupsd or Xvfb affected config/listeners, no privileged ACL/xattr calls or attacker-writeable font paths, no untrusted Perl archive/YAML path. Check complete source/route graph (including public routes on shared service, AI/PDF imports, PIRA XLSX, XML/SVG/fonts, arbitrary HTML/URL/input) and actual parser/renderer config, bounded acquisition/input/timeout/concurrency, identity/secret/egress access, runtime sandbox/child process behavior. Avoid exploit payloads or production probes; benign negative fixtures in existing isolated VM only if needed. Use existing report render and limiter patterns for narrow remediation only if a concrete missing control is found. If all checks prove conditions, prepare one exact digest-scoped risk acceptance ticket with CVE-wise evidence, compensating controls, reason no compatible fix, risk owner, monthly review and immediate fix/exploitation/exposure trigger; proposed review date 2027-01-11 (not automatic exception expiry), no expired exception, no automatic approval. Unknown/actual reachable serious memory corruption or unbounded abuse remains STOP until mitigation or evidence-backed owner decision. Do not relax gate to ship. No new image if no code/dependency change; if necessary one controlled change and one new digest scan with exact resourceUri/complete count and provenance. Final approval requires separate owner decision and existing 0% tagged restricted business acceptance, 1 GiB established resource baseline, production rollback target, explicit traffic approval. Do not conflate WSC release with Assessment construction or image security. Existing #168 approved P2a/P3a only, no new evidence of execution.
