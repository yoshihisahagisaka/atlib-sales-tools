# PR #169 Staff production-base WSC overlay result — 2026-12-12 JST

## Decision

The owner-approved, production-base WSC-only overlay was built and scanned once.
The overlay identity and non-target application/runtime identity checks passed,
but the new immutable digest does not satisfy the existing Security Gate.
No revision was deployed and production traffic remains unchanged.

`STAFF_PRODUCTION_RELEASE=NO_GO`

## Fixed inputs and outputs

- PR source HEAD: `b340356331c1d09c2c8a42d9a4b805b823f15ebc`
- Overlay definition commit: `03ebb7c0af5085388b61a5aa7a7f55c4e122eb24`
- Overlay definition tree: `7fec3d4daa5099cd0f4368eee3702b5f1e314aec`
- Production base: `sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936`
- Reviewed change source: `sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b`
- Build ID: `e1b2dc3f-b00d-4469-ae6b-9108e87e49fe`
- New digest: `sha256:11a0011d49acc86339a3b0c06a14d0e6e667a6b4cf50f8f013a97bb9dcf3108a`
- Scan operation: `projects/msp-zabbix/locations/asia/operations/9235cf27-bca0-4831-9018-8d2306b0a5ff`
- Scan ID: `projects/msp-zabbix/locations/asia/scans/60fdf2cc-0176-4361-978c-cab2459ff6d0`

Exactly one successful Cloud Build/Push and one completed On-Demand Scan were
performed for the new digest. Windows and the existing test VM rejected the
scan command before scan creation; the completed scan used the existing Cloud
Shell route. API read-back found one operation for the new digest.

## Overlay scope

Only these four runtime files were copied from the reviewed change image:

1. `/app/public/admin/web-security-check.html`
2. `/app/public/admin/web-security-check.js`
3. `/app/public/css/style.css`
4. `/app/dist/routes/adminWebSecurityCheck.js`

They implement only the approved mail-domain input, specified-domain diagnosis,
and approved report display/PDF boundary. No source, dependency, OS, database,
authentication, IAM, Secret, or runtime redesign was included.

## Identity and compatibility evidence

- Production-base `/app` fingerprint excluding the four targets:
  `0d2bce4b7f6a42ee726eabfa6f3b2fbc0adfd81e979c3df25e24722208b8f326`
- The same fingerprint was observed after the overlay:
  `WSC169_ONLY_FOUR_FILES_CHANGED=PASS`.
- All four target SHA-256 values matched the reviewed source.
- Both JavaScript files passed `node --check` in the image build.
- The final image remained non-root.
- The runtime stage is `FROM` the serving production digest and changes no
  `CMD`, `ENTRYPOINT`, environment variable, dependency, or OS layer contract.
- Therefore the production startup contract is retained and the overlay does
  not introduce any `SECUMIE_DB_*` or PIRA management database requirement.

This is static/image-level startup compatibility evidence. A Cloud Run revision
was not created because the Security Gate below is NO-GO.

## Scan Identity Gate

The completed operation metadata contains the exact expected immutable image
URI. The corrected, unbounded vulnerability read completed with exit code 0;
no limit or filter was used. All 348 occurrences contained only:

`asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:11a0011d49acc86339a3b0c06a14d0e6e667a6b4cf50f8f013a97bb9dcf3108a`

Package issues covered OS and NPM packages. The package-issue counts were OS
342 and NPM 7 (one occurrence can contain more than one package issue).

`SCAN_IDENTITY_GATE=PASS`

## Vulnerability result

| Severity | Count |
| --- | ---: |
| Critical | 1 |
| High | 33 |
| Medium | 51 |
| Low | 138 |
| Minimal | 103 |
| Unknown | 22 |

`SECURITY_GATE=NO_GO`

The expired or previously discussed exception is not applied to this digest.
The previous production scan resource is now `NOT_FOUND`; its preserved
`OBSERVED_NOT_APPROVED` evidence was used only as historical comparison.
Compared by CVE/package/version/type/severity, the new scan has 56 blocker
tuples versus 44 in that evidence: 13 added/changed and 1 removed/changed.
Added/changed blockers include glibc Unknown entries, Expat High entries,
DBus High, and Pango Unknown entries. This can reflect vulnerability-database
updates even though the application/runtime package inventory was preserved;
it does not authorize ignoring the current scan.

## Limited acceptance

- Existing Staging functional PASS evidence for the three WSC changes is reused.
- Four-file overlay content and non-target identity: PASS.
- Existing production startup contract and absence of new PIRA DB requirements:
  PASS at image/static-contract level.
- New-digest runtime deployment/startup and production-like functional probe:
  NOT EXECUTED because Security Gate is NO-GO.
- Public WEB, Insight, production Staff revision/traffic, DB, IAM, Secret, and
  Migration: unchanged.

## Required next decision

Before any 0% deployment, the owner and technical governance must perform a
new digest-specific disposition of Critical 1, High 33, and Unknown 22 under
the common vulnerability policy. The old digest's risk decision must not be
copied automatically. Until that decision is recorded, Staff Production stays
NO-GO and no further Build or Scan is justified.
