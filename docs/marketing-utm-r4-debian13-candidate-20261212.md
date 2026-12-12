# Marketing Initiative R4 Debian 13 candidate evidence — 2026-12-12

## Result

R4 produced one immutable Staff candidate from the existing WSC Node 24 / Debian 13 runtime and scanned that exact digest. Critical is zero. The release remains `SECURITY_NO_GO` because ten unfixed High and three Unknown findings require the already-defined CVE-level review and a new digest-scoped approval. No expired exception or prior-image scan result was transferred.

## Source and base validation

- required starting HEAD: `69e022daf16d89c5932fad080046965e12f3322d`
- `apply-r4.cjs` SHA-256: `89D6E23983A15B3FA78F8E2B9059E404351C8925F55DF0F257652A1D3EAA6EF3`
- R4 source commit: `3f0684b29fcb7114ae9c2faa814488a3bc8967a3`
- fixed base: `sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b`
- read-only base inspection build: `42b8c2fd-b1bb-456b-95aa-d08da8bc4e39`

The base was executed by immutable digest. It reported Debian 13 (trixie), Node `24.24.0`, UID/GID 1000 `node`, GLib source package `glib2.0 2.84.4-3~deb13u5`, `/app`, `docker-entrypoint.sh`, and `node dist/server.js`. Existing `server.js`, WSC service, Design-v2 PDF service, and Staff Marketing Initiative UI were present and syntactically loadable. The Debian tracker records Bookworm `2.74.6-2+deb12u9` as vulnerable and the Trixie fixed floor as `2.84.4-3~deb13u4`: https://security-tracker.debian.org/tracker/CVE-2026-58016

The R4 verifier checks the installed source package using `dpkg-query` and `dpkg --compare-versions`; it does not trust an image tag or apt candidate. Both the pre-modification and final nonroot in-image checks measured `2.84.4-3~deb13u5` and passed. No Debian 12/13 package mixing was introduced.

## Build and scan identity

- successful candidate build/push: `46982ceb-69d2-406b-8665-4e9d2669a02b`
- immutable candidate: `asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:0da2b4822e2540b6cd0ba09bfc303acff8074c8f48d533d80173149962c9a0df`
- GLib installed-version gate: PASS
- nonroot and runtime module-closure gate: PASS
- Xvfb/xserver-common removal safety gate: PASS
- scan: `projects/msp-zabbix/locations/asia/scans/667b63ab-a6e2-4074-a322-e8bd0bbb7715`
- operation: `projects/msp-zabbix/locations/asia/operations/559029f6-a6a5-4665-bf73-6b9c0e966dd4`
- identity gate: PASS; exact resource URI; full pagination; 215 occurrences; OS 208 / NPM 9
- severity: Critical 0 / High 10 / Medium 34 / Low 105 / Minimal 63 / Unknown 3

High findings without a reported compatible fix are Expat (five), ACL (two), CUPS (one), attr (one), and Perl (one). Unknown findings without a reported compatible fix are Pango (two) and libfontenc (one). These are within the existing WSC CVE categories, but the earlier assessment is evidence only; the new digest still requires explicit residual-risk approval. Chromium sandbox, PDF generation, and 1 GiB acceptance remain the existing WSC runtime gates, with no automatic sandbox fallback permitted.

## Turnstile preparation

The prepared production contract is:

- widget: `atlib-business-kaizen-prod`
- hostname: `service.atlib.jp`
- mode: Invisible
- actions: `diagnosis_start`, `diagnosis_complete`
- secret name: `business-kaizen-prod-turnstile-secret`
- runtime access: existing Sales Tools service account only
- initial state: `ENABLED=false`, `PUBLIC_READY=false`

The only matching existing GCP secret metadata previously found was SECU:MIE-owned and is not reused. Widget/Secret creation and IAM binding were not performed because IAM/Secret mutation remains outside the execution boundary. No secret value was read or logged.

## Preserved release boundary

Migration 039/040/007, WEB/Insight, and Corporate PR #80 candidates remain unchanged. R1/R2/R3 business and migration PASS evidence was inherited. No production migration, deploy, traffic change, IAM/Secret change, or merge occurred. Draft PR #170 remains Draft.
