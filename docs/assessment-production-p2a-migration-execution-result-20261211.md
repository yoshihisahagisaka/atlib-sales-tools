# Assessment P2a production migration execution result — 2026-12-11 JST

Status: **P2a production Migration 037/038 PASS**. The overall Assessment Security Gate remains **NO-GO**.

This execution followed `assessment-production-p2a-migration-execution-approved-20261211.md`. No unrelated migration, IAM/Secret/Role change, deployment, merge, traffic change, restore, customer delivery, or WSC lane operation was performed.

## Fixed anchors

- Execution approval HEAD/tree: `0bf304d3d593494eef7268cad567e486147adc71` / `f04b5c802e10818d73444e27ffe6d1c54f37f62d`
- Image: `asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools-production-assessment-foundation-037-038@sha256:d8af81919bf9d74724c42ce1180ebe3201ab65ba9e8968de898fa93425cd78d7`
- Manifest SHA-256: `83c3028084f8b38cce2518f741bfa197fce52067e0de2beb7250846541551af1`
- Migration 037 SHA-256: `c71d4d87d2a2ea07fc8f7e63ef90d6fa84681b1fdb5e007fa99dc1ddd1c36f31`
- Migration 038 SHA-256: `e8b5f4fa5192971459a292fd65d5f966078e1aa40b2c77378b5f97df15eb6399`
- Approval ID: `assessment-p2a-037-038-20261211`
- Existing Secret reference: `sales-tools-production-migration-db-password:1` (`ENABLED`; payload not read)

## Pre-execution guards and backup

- Offline Job contract selftest: PASS
- Target Job: confirmed absent before create; target Execution list empty
- Cloud SQL: `msp-customer-portal-db`, PostgreSQL 16.16, `RUNNABLE`
- Backup/PITR: enabled; transaction log retention 7 days
- Connection capacity: current observed maximum 2 against the accepted maximum 25 before execution
- Conflicting Cloud SQL operations: none
- Duplicate backup description: none
- Existing 036 route reused: `sales-tools-sa`, migration Secret, Cloud SQL socket, task 1, parallelism 1, retry 0, timeout 600 seconds

One pre-execution backup was created and completed before Job creation:

- Backup ID: `1796973382399`
- Type/status: `ON_DEMAND` / `SUCCESSFUL`
- Description: `assessment-p2a-037-038-20261211`
- Start/end: `2026-12-11T07:16:22.405Z` / `2026-12-11T07:17:53.641Z`
- Location: `asia`

No restore was performed.

## Job acceptance

The create-only Job `sales-tools-prod-assessment-foundation-037-038-migration` was created once. It uses the fixed digest, existing service account and Secret Version 1, Cloud SQL socket, one task, parallelism one, retry zero, and a 600-second timeout. CPU/memory resolved to the existing route's `1000m` / `512Mi` defaults.

The persistent Job remains disabled:

- `P2A_EXECUTION_AUTHORIZED=false`
- Generation/observed generation: `1` / `1`
- Final execution count: `3`
- No persistent approval ID or migration authorization was added

Cloud Run v2 returns the short Job ID in `Execution.job` and omits inherited Cloud SQL volume fields from the Execution override readback. The contract helper was minimally corrected to validate the raw Execution-specific image/args/env/retry/result and separately bind inherited volume/mount configuration to the unchanged, verified Job v2 readback. The selftest now exercises this observed v2 form. No identity, digest, authorization, or volume requirement was relaxed.

## Three bounded executions

| Phase | Execution ID | Result | Retry |
| --- | --- | --- | --- |
| Read-only preflight | `sales-tools-prod-assessment-foundation-037-038-migration-jfxhf` | succeeded 1 | 0 |
| Migration | `sales-tools-prod-assessment-foundation-037-038-migration-f4jg4` | succeeded 1 | 0 |
| Independent SELECT-only postflight | `sales-tools-prod-assessment-foundation-037-038-migration-srvl5` | succeeded 1 | 0 |

There are exactly these three Executions for the Job. Each v2 readback passed the fixed image, command, phase-specific environment, Secret Version, service account, task/parallelism, retry, timeout, completion, and task-result subgates.

## Database acceptance

Preflight reported PostgreSQL 16.16, database `sales_tools`, and ledger count 38. The migration runner repeated its locked preflight at ledger 38, held the approved advisory lock, and recorded exactly one application of each file:

- `037_design_v2_paid_assessment_source_handoff.sql`
- `038_paid_assessment_preparation_selection.sql`

`P2A_EXECUTION_PASS` reported ledger count 40. The independent verifier then reported ledger count 40 and passed all packaged assertions:

| Table | Owner | SELECT | INSERT | UPDATE | DELETE | TRUNCATE |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `paid_assessment_source_handoff_v2` | `sales_tools_migration` | allowed | allowed | denied | denied | denied |
| `paid_assessment_preparation_selection_v1` | `sales_tools_migration` | allowed | allowed | denied | denied | denied |

The verifier also asserted that both append-only triggers exist, are enabled (`tgenabled='O'`), and are not internal before emitting its PASS marker. Preflight, locked preflight, migration postflight, and independent postflight role, membership, capabilities, and default ACL values match. Existing Role, membership, and default ACL were not changed.

## Unchanged production service and final state

- Sales Tools generation: `97`
- Latest created/ready revision: `sales-tools-secumie-staff-a700eab`
- Serving traffic: unchanged, 100% on that revision
- Service account: `sales-tools-sa@msp-zabbix.iam.gserviceaccount.com`
- Serving image: `sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936`
- Final Cloud SQL operations in progress: 0
- Backup `1796973382399`: still `SUCCESSFUL`
- Secret Version 1: still `ENABLED`
- Persistent migration Job: still execution-disabled

## Private evidence

Evidence archive:

`gs://msp-zabbix_cloudbuild/p2a-production-execution/assessment-p2a-prod-20261211-0bf304d-evidence.zip`

Archive SHA-256: `13b482cc9318c637202cf24774159b1c7415d195a1ecb634ad3e68f479bb2e27`

The archive contains the approval/code hashes, intent trail, offline selftest, backup readback, plan/create/readback records, all three Execution readbacks and structured logs, PASS markers, final Job/Execution/infrastructure/service summaries, and a per-file SHA-256 manifest. It was uploaded to the existing private bucket with no-clobber.

## Remaining boundaries

P2a production database migration is complete. P2b, P3, application deployment, route activation, customer delivery, FACTACT integration, and the overall Security Gate remain separate. The overall Security Gate remains **NO-GO**.
