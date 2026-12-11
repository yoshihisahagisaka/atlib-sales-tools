# Assessment P2a formal migration image acceptance result — 2026-12-11 JST

Status: **P2a image acceptance candidate PASS**. The overall Security Gate remains **NO-GO pending supervisory decision**. This work did not create or run a Job, execute a migration, create a backup, change IAM/Secret/API/Registry configuration, deploy, merge, change traffic, or deliver anything to a customer.

## Fixed scope and result

- Approval HEAD/tree: `47688548a6943e382bd5f5bd6da80bb1fa1882e5` / `8f65d4360d14480acb9d65e2336f99478f0ffecc`
- Reviewed build source/tree: `617f69e74c91f47aa39bc34f5fc385a9578bb88e` / `3b4926ec58c5c9d8207cf2846d333d1af0f34330`
- Build ID: `3ce5bcb7-b389-4746-aa6d-45e459a07213` (`SUCCESS`, Cloud Build location `global`)
- Existing build identity: `135863453696-compute@developer.gserviceaccount.com`
- Final image: `asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools-production-assessment-foundation-037-038@sha256:d8af81919bf9d74724c42ce1180ebe3201ab65ba9e8968de898fa93425cd78d7`
- Platform: `linux/amd64`
- Runtime identity: `65532:65532`
- Default execution: denied with `P2A_NOT_AUTHORIZED`; `migration_execution_authorized=false`

The target tag was absent immediately before submission. The formal image was built and registered once. The existing Artifact Registry repository, Cloud Build service account, source staging bucket, logging convention, and historical Docker builder were reused. No image overwrite or duplicate formal image build occurred.

## Artifact and source identity

The exact reviewed source was checked out in an isolated worktree, remained clean after `npm ci` and the Node.js 24 build, and produced the release artifact through the existing builder.

| Item | SHA-256 |
| --- | --- |
| Manifest | `83c3028084f8b38cce2518f741bfa197fce52067e0de2beb7250846541551af1` |
| Migration 037 | `c71d4d87d2a2ea07fc8f7e63ef90d6fa84681b1fdb5e007fa99dc1ddd1c36f31` |
| Migration 038 | `e8b5f4fa5192971459a292fd65d5f966078e1aa40b2c77378b5f97df15eb6399` |
| Dockerfile | `08e7e48e4e9d9047fd1587024af9c659858262f241b04dd520a92ac782a5b288` |
| Submitted Cloud Build config | `c5da18ccc787e4ee61e7371c9923613faa578647d645d218eeced3bae1ed9bb8` |
| Complete context inventory | `f04aa074f2a49237e58590b404f7984458c4557a459deb4f38dc587b7f4f73f6` |
| Uploaded source archive | `7f7c09a73a80cb7486bba71a37e6d9d59c6b82e2c69548724367f38c8f3edbf8` |

The signed provenance binds the build to `gs://msp-zabbix_cloudbuild/source/1796962695.916199-0684d598f6a94fb39a3fa821688f6570.tgz#1796962697207022` and the same source archive SHA-256. The immutable archive was downloaded and extracted. All 371 inventoried entries matched path, size, and SHA-256; the archive's additional entry was the inventory itself, for 372 verified files total. No unexpected or missing file was found.

The signed build configuration and authenticated Build record agree on the fixed Docker builder digest `sha256:91eaff0806a70dc0b3c853191a2da9995b2aa88d9b24196182344a4cef633603`, the single `linux/amd64` build step and arguments, source object/generation/file hash, `requestedVerifyOption=VERIFIED`, and logging mode. The signed subject independently binds the exact tag and final digest. Signed internal parameters bind project number, Build ID, global location, and the existing Cloud Build service account.

## Runtime inspection and scan

The exact distribution digest was pulled in the existing isolated Cloud Build lane. Inspection confirmed `linux/amd64`, revision label `617f69e74c91f47aa39bc34f5fc385a9578bb88e`, non-root `65532:65532`, the original manifest and two migration hashes, and default execution denial without a database connection.

- Scan operation: `projects/msp-zabbix/locations/us/operations/fd1995be-a014-49dd-90bc-223f44dc3052`
- Scan ID: `projects/msp-zabbix/locations/us/scans/e0f75a14-28e0-4cc5-bc83-823b46311dd1`
- Scan resource URI: exact final digest above
- Effective severity: Critical 0, High 0, Unknown 0, Medium 3, Low 11, Minimal 7
- Package occurrence totals: glibc 10, gcc-14 7, protobufjs 2, openssl 2

All 21 occurrences name the same final digest. Unknown is zero. The three Medium findings are `CVE-2026-137194` in protobufjs 7.6.5 (scanner reports 7.6.6 as fixed) and `CVE-2026-95690` / `CVE-2026-121481` in Debian OpenSSL 3.5.10-1~deb13u1 (scanner reports no finite fixed version). They are retained as residual findings; no suppression, severity rewrite, or unrelated dependency update was made.

- Scan JSON SHA-256: `c78901446084a7144a4e5f180f8a1b84f478dd1a09c8f2ad22f96f5b609bc9a6`
- CycloneDX SBOM SHA-256: `95f4c149a13c7c829ce02993b0e7c3925bbf3830de86f05af726f04450c492ad`
- SBOM tool: Trivy 0.76.2, resolved image digest `sha256:8f6bb947dbc528902e11f2f5be52f7b519f6a39d5d148f41166f2040499768fb`

## Google-signed provenance verification

The actual V1 DSSE envelope contains one Google `google-hosted-worker` ECDSA signature plus an independent PQC signature. The verifier was corrected to select exactly one approved ECDSA trust-root signature instead of rejecting the additional independent signature. It was also corrected to bind the observed Cloud Build location `global`; the Artifact Registry region remains `asia-northeast1` and was not conflated with Build location.

The existing Cloud Build service account could read the provenance but could not read the Google-owned KMS public key. No permission was added. The existing operator credential successfully retrieved public key version 1 from project `verified-builder`. The DSSE PAE signature was then verified with Node.js standard cryptography against that key and the exact envelope payload.

- Signature result: **PASS**
- Key ID: `projects/verified-builder/locations/global/keyRings/attestor/cryptoKeys/google-hosted-worker/cryptoKeyVersions/1`
- Public-key PEM SHA-256: `dce2862fc127efa3e4d24bb944fc55192137e9e179015b3427f274405b795d3b`
- Public-key SPKI DER SHA-256: `3fe6dfada209606798e976322c8b69acae580a6708b7112f0f7a053a5b96d675`
- Verified raw payload SHA-256: `951b9f8191ce8f2f47d4f1d0bec241016e205305d3cf3e1f6e79156defe9bd27`
- Canonical captured provenance SHA-256: `466b7446e9e561d16f1582b6cf16cc34f43ada269c0b610968af66c9d6962759`
- Builder: `https://cloudbuild.googleapis.com/GoogleHostedWorker`
- Invocation: `https://cloudbuild.googleapis.com/v1/projects/msp-zabbix/locations/global/builds/3ce5bcb7-b389-4746-aa6d-45e459a07213`
- Build type: `https://cloud.google.com/build/gcb-buildtypes/google-worker/v1`

After signature verification, the verified payload's subject digest/tag, builder, invocation, build type, source archive/generation/SHA-256, resolved Docker builder digest, effective build arguments, and verification option were compared with the independently authenticated Build record and downloaded source archive. All required links matched. The source revision is proven through the independently verified complete reviewed context and fixed OCI label; it is not misrepresented as a signed Git-trigger claim.

The bounded Python verifier compiled successfully. Its genuine claims passed, and focused mutations to subject digest, builder, and invocation were rejected. Two read-only Cloud Build attempts stopped safely before cryptographic acceptance: the first exposed the incorrect regional Build-location assumption, and the second confirmed that the Cloud Build service account lacks Google KMS public-key read access. A third diagnostic run confirmed the same permission boundary. None built or pushed an image, changed permissions, or authorized migration execution. The approved official DSSE PAE verification route above was used instead.

## Private evidence

Sanitized hashes and conclusions are in this record. Raw evidence is private under:

`gs://msp-zabbix_cloudbuild/p2a-evidence/3ce5bcb7-b389-4746-aa6d-45e459a07213/`

It contains the authenticated Build record, complete scan JSON, CycloneDX SBOM, canonical provenance capture, verified payload, signed build configuration, Google public key, and acceptance summary. Objects were written with no-clobber. The original immutable Cloud Build source object remains at the signed location above.

## Remaining gates

1. Supervisory review must decide the overall Security Gate; this record does not change it from NO-GO.
2. The lower-severity residual findings remain visible. protobufjs 7.6.6 should be evaluated in the normal dependency-maintenance lane, not changed inside this fixed P2a artifact.
3. Owner execution approval, fresh production DB preflight, backup/PITR conditions, Job execution, and migration remain separate and were not performed.
4. The Cloud Build service account's inability to read the Google-owned public key is documented; no IAM change is required for this acceptance because verification used an existing operator's read-only official-key path. Any future fully automated verification would require a separately approved trust/permission design.

