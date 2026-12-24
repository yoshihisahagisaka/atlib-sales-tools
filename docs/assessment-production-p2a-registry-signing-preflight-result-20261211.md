# Assessment P2a Registry / signing preflight result — 2026-12-11 JST

Status: **STOP before build/publication**. Security Gate remains **NO-GO**.

This record resumes the Owner-approved P2a lane in `assessment-production-p2a-p3a-execution-approved-20261210.md` and stops at its explicit signing-route prerequisite. No image build, Registry write, scan, signature, Job, migration, IAM, Secret, deployment or traffic change was performed.

## Fixed scope

- Reviewed build source: `617f69e74c91f47aa39bc34f5fc385a9578bb88e` / tree `3b4926ec58c5c9d8207cf2846d333d1af0f34330`
- Current approval/documentation HEAD: `64b3102eb4e6e8c65cd8baefcab154d646e86d7d` / tree `b3f7f266c9b0d02c43aee170206ab2dee9eab20b`
- Target: `asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools-production-assessment-foundation-037-038:assessment-p2a-617f69e74c91`
- Fixed manifest Git blob: `9fc523f155e167241dc18600bf96287039ce8800`
- Fixed manifest SHA-256: `83c3028084f8b38cce2518f741bfa197fce52067e0de2beb7250846541551af1`

## Read-only measured result

1. Active account/project were `yoshihisa.hagisaka@atlib.jp` / `msp-zabbix`.
2. Existing private Artifact Registry repository `cloud-run-source-deploy` exists in `asia-northeast1`, Docker standard mode, Google-managed encryption.
3. The target package does not exist. Package list returned `[]`; direct tag listing returned `404 NOT_FOUND`. Therefore the approved no-overwrite target is unused.
4. Existing Cloud Build history proves successful build/push and provenance conventions, including Sales Tools migration images and Secure Guard migration image build `c2aca93e-2a88-4229-9165-f405c1c644e4`. The observed build identity is the existing project compute service account.
5. Repository/source searches found build provenance and official Distroless signature verification, but no successful first-party candidate `cosign sign`, approved signer identity, private trust root, KMS key reference or signature verification contract.
6. Cloud KMS API is disabled for project `135863453696`; no existing project KMS signing key can be enumerated or reused.
7. Binary Authorization API is disabled; no existing Attestor can be enumerated or reused.
8. The official Distroless signature and Cloud Build provenance do not constitute a signature over the Assessment candidate digest.

The approval contract requires the existing approved signing route to be established before Registry publication. It is absent/ambiguous, so build and publication must stop here. Building first and choosing a signer afterward would create an unsigned Registry candidate outside the approved sequence.

## Minimum resolution proposal requiring separate approval

Recommended minimum is an explicit, digest-bound **keyless first-party signing contract** on the existing build lane, avoiding a long-lived private key:

1. Approve the existing Cloud Build service account as the sole candidate signer for this image path.
2. Approve one exact OIDC issuer/subject contract and whether the digest/certificate entry may be disclosed to the public Sigstore transparency log.
3. Pin the Cosign image/tool digest and verification policy in the reviewed Cloud Build configuration.
4. Require verification of repository path, immutable digest, source revision `617f69e...`, builder identity, complete provenance, signature certificate identity/issuer and transparency inclusion before accepting the result.
5. Grant only the minimum token/signing and Artifact Registry attachment permissions required by the approved command; do not grant image overwrite/delete, deployment, Job execution, DB or IAM administration.
6. Record rollback as revoking signer permission and rejecting the candidate digest. Do not delete or overwrite evidence.

If public transparency disclosure is not approved or the existing Cloud Build identity cannot satisfy the approved issuer contract, use the alternative private route: separately approve Cloud KMS API enablement, one asymmetric signing key/key version, a dedicated least-privilege signer binding, a private verification policy and rotation/revocation runbook. Binary Authorization is not required merely to create a Cosign KMS signature and should not be enabled unless deployment admission is separately approved.

Neither option is authorized by the current approval. No key, service account, permission, API, Secret, repository or signing configuration was created.

## Resume conditions

After one signing option is explicitly approved with exact signer/issuer/trust-store and permissions:

1. Reconfirm target package/tag absence.
2. Build the clean reviewed `617f69e...` source once using the existing Artifact Builder and successful Cloud Build convention.
3. Fix the final Registry index/amd64 digest and verify OCI revision, fixed manifest, exact 037/038 bytes, control files and default execution denial.
4. Scan the exact final digest and require Critical 0 / High 0 without exception.
5. Generate and hash the SBOM; retrieve complete Cloud Build provenance.
6. Sign and verify the exact final digest using only the newly approved signer contract.
7. Register the evidence in PR #168. Do not create or execute the migration Job.

Until then, P2a Registry publication and the overall Security Gate remain **NO-GO**.
