# Assessment staging execution approval sheet — 2026-12-07

Status: execution approval candidate only. Owner-approved direction and JPY 3,000/month ceiling are reflected. Nothing in this document authorizes provisioning, migration numbering, deployment, traffic, customer submission, or Security Gate release.

## Read-only preflight

- Project: `msp-zabbix` (`135863453696`), active.
- Region: `asia-northeast1`.
- Cloud Run: `sales-tools-staging`; latest ready revision `sales-tools-staging-p228`; runtime identity `sales-tools-staging-sa@msp-zabbix.iam.gserviceaccount.com`; min/max instances `0/2`; Cloud SQL attachment `msp-zabbix:asia-northeast1:sales-tools-staging-db`.
- Current service image: `asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools-staging@sha256:36be0d7b3a48921e855e95d3bb09ab6ddf50040e17bf0076df6b3c965d357439`. This is inventory, not an accepted Assessment release image.
- Cloud SQL candidate: `sales-tools-staging-db`, PostgreSQL 16, `asia-northeast1`, `db-f1-micro`, RUNNABLE.
- Registry: `asia-northeast1/cloud-run-source-deploy` exists.
- `msp-zabbix-assessment-staging-originals-an1` and `msp-zabbix-assessment-staging-deliverables-an1` both returned 404 and remain uncreated candidates.
- Shared migration ledger currently ends at `038_paid_assessment_preparation_selection.sql`. Assessment candidates remain unnumbered; the next number is not reserved here.

## Approval A — staging storage and scanner boundary

Approve only creation of the two staging buckets above in `asia-northeast1`, with public access prevention and uniform bucket-level access. Do not set lifecycle deletion or lock retention. Create `assessment-scanner-staging@msp-zabbix.iam.gserviceaccount.com`. Bind bucket-scoped custom roles: runtime gets create/get only on its staging originals and deliverables buckets; scanner gets get only on staging originals. Neither identity gets list, update, delete, IAM administration, or access to production buckets.

Proposed command sequence after approval (first run each `describe` command again and stop on any changed input):

```bash
gcloud storage buckets create gs://msp-zabbix-assessment-staging-originals-an1 --project=msp-zabbix --location=asia-northeast1 --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets create gs://msp-zabbix-assessment-staging-deliverables-an1 --project=msp-zabbix --location=asia-northeast1 --uniform-bucket-level-access --public-access-prevention
gcloud iam service-accounts create assessment-scanner-staging --project=msp-zabbix --display-name="Assessment scanner staging"
```

Custom role definitions and bucket IAM bindings must be reviewed as a separate exact diff before execution. Rollback revokes the new bindings and disables the scanner identity. Buckets are not deleted automatically; any accepted objects and audit bindings must first be reconciled.

## Approval B — migration and runtime grants

Assign migration numbers from the shared ledger immediately before execution. Apply, in one Migration Owner transaction per approved file, the existing dependency order: case access; deliverable review; workspace/local sources; local evidence; standalone review; deliverable reservation/storage; standalone artifact command; customer candidate/manifest/event. Record filename, SHA256, start/end time, actor and transaction outcome. Runtime remains `NOSUPERUSER`, `NOINHERIT`, `NOBYPASSRLS`; FORCE RLS remains enabled. Grant only the documented SELECT/INSERT/EXECUTE surface, including the distinct `DELIVERABLE_RELEASE` operation. Do not grant UPDATE, DELETE, TRUNCATE, DDL or role management.

Rollback unmounts the router, expires case assignments and revokes runtime grants. It does not drop immutable tables, delete object generations, or rewrite approval history.

## Approval C — accepted images and staged mount

Build scanner and converter images, run OS and production-dependency scans, emit SBOM/provenance, sign the registry digests, and record ClamAV signature versions/hashes. Deploy only accepted digests to staging with zero minimum instances and no traffic change until PG16, generation readback, EICAR/clean/stale-signature, PDF, PC/mobile, two-person approval and recovery acceptance pass. The locally verified converter ID `sha256:d70f1077d70a973786fe2bf50f3095317e5d463e6ac8050d8fe9a997c3e8668c` is not a registry digest and cannot be deployed.

Security Gate remains NO-GO. The bounded estimate remains JPY 1,500/month before tax under the documented assumptions, below the approved JPY 3,000 ceiling; configure 50/80/100 percent budget alerts before staged traffic. Any changed tier, warm instance, scan frequency, egress, or image size requires recalculation.

## Customer delivery boundary

Customer candidate creation binds the exact approved DOCX, derived PDF and customer Evidence Book generations to the current review and disclosure hashes. A distinct human must approve the whole package. That approver may separately authorize release only with a freshly resolved `DELIVERABLE_RELEASE` grant; the author may do neither. Authorization records no delivery outcome and exposes only the PDF and Evidence Book. Actual transmission and `DELIVERY_RECORDED` remain unavailable until a verifiable delivery-evidence contract and individual execution approval exist.
