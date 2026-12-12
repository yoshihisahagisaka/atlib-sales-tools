# WSC Security Gate remediation — 2026-12-10

## Scope and decision

This change remediates the candidate images for PR #169 only. It does not deploy a revision, alter traffic, change a database or migration, or reuse an expired vulnerability exception. Production and staging remain unchanged until new immutable digests pass the common Security Gate.

The Cloud Shell scan supplied by the release owner is the baseline:

| Candidate | Critical | High | Unknown |
| --- | ---: | ---: | ---: |
| Public `43ac6e9c…c6c51` | 0 | 4 | 8 |
| Staff `31fc88d2…fdc0b` | 10 | 90 | 30 |

The existing Cloud Shell evidence remains at `$HOME/wsc-security-20261210-K94ShF`. These counts are not attributed to the current production images.

## Reused assets

- PR #167 runtime pattern: Node.js 24 / Debian 13, multi-stage build, non-root execution, removal of npm/npx from the final staff runtime, and preservation of Chromium and Noto CJK fonts.
- Existing Public distroless pattern and dedicated `Dockerfile.secumie-general`.
- Existing WSC PDF acceptance, 29 candidate PDFs, MBE seven-page comparison, exact logo evidence and CI run `48477408885`.
- Existing GCP project, Artifact Registry, Cloud Build, and `atlib-test-runner`; no new validation environment.

Assessment application, database and migration changes from PR #167 are intentionally excluded.

## Root cause and remediation

### Public

- The prior pinned distroless digest contained `libssl3t64 3.5.9-1~deb13u1` and `libc6 2.41-12+deb13u5`.
- Debian publishes OpenSSL `3.5.10-1~deb13u1` and the glibc security update DSA-6693-1.
- Official `gcr.io/distroless/nodejs24-debian13:nonroot` resolved to immutable digest `sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe`. Direct dpkg inventory extraction on the existing GCP runner verified `libssl3t64 3.5.10-1~deb13u1` and `libc6 2.41-12+deb13u6`.
- `unzipper 0.10.14` was present only through `exceljs 4.4.0`. The Public entry point and its reachable modules do not provide Excel import/export. The build stage retains the complete dependency set, while the dedicated Public production-dependency stage removes `exceljs` and verifies that both `exceljs` and `unzipper` are absent before the distroless copy.

Official references:

- https://security-tracker.debian.org/tracker/source-package/openssl
- https://security-tracker.debian.org/tracker/DSA-6693-1
- https://github.com/GoogleContainerTools/distroless
- https://www.npmjs.com/package/unzipper?activeTab=versions

### Staff

- The previous candidate used Node.js 20 on Debian 12 and retained npm plus the full browser dependency surface.
- Staff genuinely uses `exceljs` for authenticated PIRA XLSX export, so ExcelJS is retained.
- `unzipper` is pinned through npm `overrides` to official version `0.12.4`; the lockfile records the registry integrity. A real workbook is generated and loaded again to verify compatibility.
- The runtime adopts the PR #167 pattern using pinned Node.js 24 / Debian 13, installs Chromium and Noto CJK, applies Debian security updates, removes npm/npx, and runs as the non-root `node` user.
- The migration target is separated into the refreshed distroless Node.js 24 non-root image. No migration content is changed.

## Acceptance and Security Gate result

Required before any staging or production change:

1. build exact tracked source and record immutable Public and Staff digests;
2. verify source-revision labels, non-root identity, Node startup, absence of npm/npx, Chromium startup, Noto CJK and real PDF generation;
3. verify Public runtime excludes ExcelJS/unzipper and Staff XLSX generation/loading still passes;
4. run affected Public, Staff, authentication/authorization, WSC and API/DB contract regressions;
5. use the already successful Cloud Shell On-Demand Scan route for the new digests and classify all remaining Critical, High and Unknown findings;
6. require zero unresolved Critical/High and reviewed Unknown findings under the common policy.

All conditions above passed for tracked commit `f53efe7d1989154bf0cfaefe6f187c95c85dee42`.

Immutable candidate images:

| Candidate | Digest | Critical | High | Unknown | Decision |
| --- | --- | ---: | ---: | ---: | --- |
| Public | `sha256:e3b072e0e1c0d2cb6cb125835c6f3e895fafba7822c8fa0724825648ac9d7bc1` | 0 | 0 | 0 | GO |
| Staff | `sha256:7e355c3213d7cc58956dbe698dbd4af1c92b27396b630bc65bd6d26e2f86e816` | 0 | 0 | 0 | GO |

Cloud Shell On-Demand Scan resources:

- Public: `projects/msp-zabbix/locations/asia/scans/92a9be9c-80f2-444c-8874-3973ebf3e9ca`
- Staff: `projects/msp-zabbix/locations/asia/scans/3c03d9d1-1dac-4f5e-832f-a43bf7d81ab9`
- Evidence directory: `$HOME/wsc-security-20261210-K94ShF/remediation-f53efe7`
- Public result SHA-256: `c46cd3eceebae27e16a6a972238805dc5b3dc746df05bcae0f7b79cdf61aeebd`
- Staff result SHA-256: `8100fa97ded024279432f457e3c66fd07dfab251bbe0b9e7b0cdbdde26817f72`

Both images retain only 11 LOW, 8 MEDIUM and 7 MINIMAL findings; there are no Critical, High or Unknown findings requiring an exception. No expired OpenSSL exception was used. CI run `48483711998` and runtime validation build `b4c387d0-08ce-4559-a968-ff2c04ea0cf3` passed. The Security Gate for these two immutable candidate digests is GO. This decision does not deploy either image; production and staging remain unchanged.

## Current production risk (separate assessment)

Read-only Cloud Run inspection confirmed that production still serves different images:

- Public `secumie-web-general-prod`: `sha256:673231bbdec86d0bc4edfea9c7b17a0f9f48a3a2ef48e55d06e5993dc3cf3cce`, revision `secumie-web-general-prod-wsc-copy-50a1ed5`, 100% traffic.
- Staff `sales-tools`: `sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936`, revision `sales-tools-secumie-staff-a700eab`, 100% traffic.

The Staff production digest has prior scan `projects/msp-zabbix/locations/asia/scans/5a45abca-6dfc-4669-801b-871ac84c77e3` recording Critical 1, High 30 and Unknown 13. Its owner-approved exception deadline was `2026-12-05T00:00:00+09:00`, so it is expired and cannot authorize the new candidate or continued risk acceptance. No matching scan record for the exact current Public production digest was found in the inspected repository evidence. Therefore the clean candidate scans must not be attributed to production: production risk remains separately open until each exact production digest is assessed or replaced through the approved release process. This task made no production change.

## 2026-12-11 superseding Staff Security Gate decision

The Staff GO statement above is superseded and invalid. Readback of all four
Scan resources proved that Staff Scan `3c03d9d1-1dac-4f5e-832f-a43bf7d81ab9`
contains 26 occurrences whose `resourceUri` is the Public image
`secumie-general@sha256:e3b072e0e1c0d2cb6cb125835c6f3e895fafba7822c8fa0724825648ac9d7bc1`.
It contains no occurrence for the expected Staff image. The saved Staff JSON
SHA-256 is valid, but it faithfully preserves the wrong Public target.

The valid Staff overlay scan is
`projects/msp-zabbix/locations/asia/scans/c053add6-2cac-43ab-becd-55889e5b7fe2`
for `sales-tools@sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b`:
Critical 0, High 12, Unknown 3. Staff remains Security Gate NO-GO. No
vulnerability exception applies.

All future SECU:MIE scan evidence must pass
`scripts/readiness/secumie_scan_identity_gate.py` before severity counts are
evaluated. The gate requires separate immutable expected and invoked image
values, Scan ID, completed execution record, completed pagination, known
package types, and exact equality of every occurrence `resourceUri`. Empty
results still require the execution record. Mismatched, mixed, missing or
unverifiable targets are NO-GO regardless of counts. Public and Staff evidence
must use separate records and must never be substituted for one another.

The negative regression in `test/secumie_scan_identity_gate_test.py` reproduces
the PR #169 failure mode by presenting 26 Public occurrences as Staff evidence
and requires rejection before counts can authorize a release. The corrected
gate does not accept operator-authored `commandCompleted` or pagination
booleans. It runs the unbounded `gcloud ... list-vulnerabilities` command itself
and derives completion from its exit status and parsed JSON. Existing scans
with zero occurrences are unverifiable and fail closed; zero may pass only when
the same process invoked the scan for the exact immutable image, captured the
completed operation metadata (`done`, operation ID and exact `resourceUri`),
captured the returned Scan ID, used the default all-package scan without any
skip list, and then completed the unbounded read. This gate must be
reused by the common Security Gate scripts rather than creating another
scanner environment.
