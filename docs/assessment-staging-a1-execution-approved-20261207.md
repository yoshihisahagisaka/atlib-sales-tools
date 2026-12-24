# Staging A1 individual execution approval — 2026-12-07 JST
Status: OWNER APPROVED A1 ONLY; execution not yet performed.
Owner: Staging A1の個別実行を承認します。指定された非公開Bucket 2件とScanner専用サービスアカウント1件の作成のみを許可します。事前照合を行い、IAM権限付与、Migration、Deploy、本番変更は禁止とします。Security Gateは維持してください。
Baseline PR #168 2f125edf2f05a136d8da50821321e3797912d6d8 / 3ad40b69e0dc2ba369f8ce33f3153f8e071df81a. Parent docs/assessment-staging-a1-and-final-release-20261207.md and git_KAIZEN #204 owner decision.
Approved: msp-zabbix project number 135863453696, asia-northeast1. Two exact named Standard PAP/UBLA buckets and assessment-scanner-staging SA only; no explicit IAM binding, keys, object upload, lifecycle deletion, retention lock, migration, deployment, registry, production or release. Prior budget envelope unchanged. NO-GO unchanged.
Runbook: scripts/assessment-staging-a1-20261207.sh
SHA256: 995ba110a9cfdc6f938d99649235e10543f360a09da3d4a6d68e2fa2b4fc8560
Git blob: 98b8480f2af09f46cd5ab117d59c2f0d29e591fb
Local bash -n PASS; synthetic gcloud/curl normal-path mock PASS and 403/no-write mock PASS. Not actual GCP acceptance. No authenticated GCP execution tool in chat; user may execute in authenticated Cloud Shell. Script uses fixed exact targets, verifies environment and 404 for all three before first create, then performs post-create metadata and user-managed key checks. Default soft delete not altered. Any ambiguous response or partial creation STOP; preserve resources and reconcile; never blind retry or auto-delete. IAM inherited privileges not verified; A2 separate. Record actual A1_PASS or STOP evidence before proceeding to A2. No other scope authorized.
