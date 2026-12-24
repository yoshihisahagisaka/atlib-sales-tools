# Assessment P2 production execution package — final limited candidate

Status: **NOT EXECUTION APPROVED / Security Gate NO-GO**. This package authorizes no production Migration, role, Grant, Secret, backup, Registry publication, deployment, traffic, merge or customer delivery. It supplements `assessment-production-p2-execution-approval-candidate-20261210.md`; accepted P1/P2 isolated evidence is reused and was not rerun.

## P2a package

`scripts/migration/buildAssessmentProductionFoundationReleaseArtifact.cjs` copies only the reviewed 037/038 Git blobs, existing compiled migration runner, read-only pre/post verifiers and the pinned candidate Dockerfile. Its inventory SHA256-binds every control file and records `NOT_EXECUTION_APPROVED` and `NO_GO`.

From a clean reviewed tree after `npm run build`:

```powershell
$reviewed = (git rev-parse HEAD).Trim()
node scripts/migration/buildAssessmentProductionFoundationReleaseArtifact.cjs --reviewed-sha $reviewed --output C:\approved-temp\assessment-p2a-$reviewed
```

The immutable image must be built from that output with `SOURCE_REVISION=$reviewed`, scanned, given SBOM/provenance, signed and published by the approved release lane. Historic migration digest `sha256:4cf705fd932a1a9ca88422c15fe365b7f847c72add2cbb31b66371aeeee6f4af` had two HIGH OpenSSL findings and is comparison evidence, not an accepted execution digest. No tag or local image ID substitutes for an accepted registry digest. The candidate Job therefore contains `P2A_ACCEPTED_IMMUTABLE_IMAGE_DIGEST_REQUIRED` and cannot execute as committed.

After individual approval, run the packaged preflight with `PREFLIGHT_READ_ONLY=true`. It requires PG16 production identity, exact 38-entry ledger, target tables absent, source tables present, and measured role/default ACL. Compare current backup/PITR and restore-point metadata with the ticket; this package creates no backup. Only then put the accepted digest into a separately reviewed copy of `release/cloud-run-jobs/sales-tools-prod-assessment-foundation-037-038.candidate.yaml`, inspect its rendered diff and execute once. Unknown outcome is resolved from Job history and ledger, never speculative retry. Run `verifyAssessmentProductionFoundation.cjs` with `VERIFY_READ_ONLY=true`; it requires exact 40-entry ledger, both owners/triggers, SELECT/INSERT without UPDATE/DELETE/TRUNCATE, and unchanged role/default ACL.

Abort before mutation on drift, missing usable backup/PITR, image/SBOM/signature mismatch or preflight failure. An in-transaction failure rolls back that file and ledger row. After a committed file, never DROP or erase ledger/history and never restore over unrelated writes; stop activation and prepare a reviewed forward correction. Prior isolated atomicity/no-op evidence is reused.

## P2b atomic boundary

The formal manifest defines the atomic contract. After separately approved role provisioning, all 13 reviewed SQL files, ACL overlay and approved numbered ledger entries execute in one transaction under existing advisory lock `(17492026,1)`. The overlay is last, but commit cannot occur before inherited legacy grants are removed, FORCE RLS is installed and every approved ledger entry is recorded. Partial commit and global Default ACL changes are forbidden. Numbering is `PENDING_FORMAL_NUMBERING_APPROVAL`, so the offline bundle is intentionally not executable.

The dedicated connection reads only `ASSESSMENT_DB_*`, requires exact user `sales_tools_assessment_runtime`, uses application name `sales-tools-assessment`, max one connection per instance and no legacy credential fallback. Existing pool/editor paths remain unchanged. Formal Router cut-over stays fail-closed until dedicated Secret binding, assignment administration/audit workflow, instance/revision capacity, private storage/converter/scanner and rollback are individually accepted. Runtime has no DML on binding/assignment; assignment and revocation require the privileged audited operational path. This repository does not invent that authority.

The corrected Workspace policy permits case-scoped LOCAL SELECT for exactly `WORK_READ`, `EVIDENCE_REVIEW`, `DELIVERABLE_GENERATE`, `DELIVERABLE_APPROVE_INTERNAL`, `DELIVERABLE_RECONCILE` and `DELIVERABLE_RELEASE`. `WORK_WRITE`, cross-case, missing context and direct authority-table reads remain denied. Custom GUC context is trusted-server state, not arbitrary-SQL compromise isolation.

## Individual execution approvals

1. P2a: exact target, reviewed commit/tree, artifact inventory, accepted signed image digest, current 38-row preflight, backup/PITR restore point, timeout/operator and post-verifier.
2. P2b role: approved Cloud SQL role-administration route and exact attributes; no legacy/admin membership.
3. P2b schema: formal numbering and a single atomic 13-SQL/ACL/ledger transaction.
4. Runtime: dedicated Secret binding, bounded instance/revision connection total and assignment operations.
5. Cut-over: Router mount, legacy-path disablement, rollback window and production receipt adapter acceptance.
6. Security Gate resolution. FACTACT formal connection remains Phase 2.

## Supervisor final package correction — 2026-12-10
Verified 45852827c37541ec3578e80c53e762656cf65d8c and #7577127082, existing 4 local and workspace ACL six-operation PG16 delta PASS accepted, no rerun. Found actual image COPY path differed from contract lookup; unify /app/manifest.json. Candidate Docker CMD previously invoked generic runner directly without a same-lock preflight or explicit execution flag. New dedicated wrapper invokes existing compiled runMigrations unchanged on the same client under outer acquisition of the existing reentrant advisory lock, validates exact Job/target/manifest hash/two SQL bytes and explicit approval ID/flag, bounded lock/statement timeouts, locked read-only pre/post checks, no repeat after unknown/partial. Candidate flag false, image placeholder remains. Existing verifier contract now checks actual principal, role flags, membership and ledger owner/privileges against P1. Exact original SQL unchanged; no real DB or deploy. This new wrapper/packaging delta is unexecuted in chat; require actual packaged image startup with default deny (no DB), isolated exact role/ledger/lock/pre/post failure delta only. Do not claim old inventory SHA applies to changed package. Existing signed digest/approval still separate; environment flag is not signature verification. Reuse approved Secure Guard migration security remediation: same two HIGH CVE-2026-107494/124709, Debian fixed 3.5.10-1~deb13u1; actual official Distroless latest package content check and signature, only update pin if verified compatible fixed candidate, then scan resulting exact image; no unapproved Registry push. If fix not in official image retain NO-GO, no ignore/automatic exception. P2b preparation and P3 storage-only approval scope can proceed independently, no deployment or actual migration under unresolved gate. No formal numbering/role/secret/grant or production change.
