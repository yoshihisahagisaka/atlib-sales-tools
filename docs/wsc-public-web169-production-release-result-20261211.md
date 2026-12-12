# WSC Public WEB production release result — 2026-12-11 JST

## Outcome

Public WEB was released after the explicit system-owner approval. All mandatory production-hostname acceptance items passed. No rollback was required. Staff remains Security Gate NO-GO and was not deployed.

- PR: `#169`
- Approved source HEAD: `8f5ed74533e629cda65e8cc1be6ae0638fa181d0`
- Service: `secumie-web-general-prod`
- Production URL: `https://service.atlib.jp/secumie-web/`
- Released revision: `secumie-web-general-prod-wsc169-e3b072e`
- Released digest: `sha256:e3b072e0e1c0d2cb6cb125835c6f3e895fafba7822c8fa0724825648ac9d7bc1`
- Final traffic: released revision 100%
- Rollback revision retained: `secumie-web-general-prod-wsc-copy-50a1ed5`
- Rollback digest: `sha256:673231bbdec86d0bc4edfea9c7b17a0f9f48a3a2ef48e55d06e5993dc3cf3cce`
- Existing Scan: `projects/msp-zabbix/locations/asia/scans/92a9be9c-80f2-444c-8874-3973ebf3e9ca`
- Security Gate: Critical 0 / High 0 / Unknown 0; identity gate PASS; no rescan

## Preflight and traffic switch

Immediately before switching, `python scripts/readiness/wsc_public_web169_candidate.py --verify-existing` passed. It confirmed the rollback revision at 100%, candidate at 0%, candidate Ready state, exact immutable digest, existing Scan identity, runtime/Secret/IAM/ingress consistency, unchanged Staff and Insight, and no unexpected serving revision.

Traffic was then switched only for `secumie-web-general-prod` to `secumie-web-general-prod-wsc169-e3b072e=100`. Final Cloud Run readback confirmed:

- `Ready=True`
- exact app digest `sha256:e3b072e0e1c0d2cb6cb125835c6f3e895fafba7822c8fa0724825648ac9d7bc1`
- traffic exactly 100% to the released revision
- ingress remains `internal-and-cloud-load-balancing`
- default URL remains disabled
- existing service account, Secret references, Cloud SQL sidecar, network and runtime settings remain in place

## Production acceptance

The approved synthetic data was used. The production URL and input form displayed normally. Turnstile completed successfully on the formal hostname. WEB and mail-domain diagnosis completed, and the result HTML showed the approved SECU:MIE logo and WEB/mail findings. The print preview rendered an eight-page report with the approved cover, logo and content. The detailed-investigation/consultation CTA opened successfully.

The consultation form was submitted once with the approved note `PR #169 本番受入テスト。営業対応不要`. It redirected to the established TimeRex scheduling page; no appointment was booked.

The current Staff administration screen displayed the new diagnosis and consultation without a Staff deployment. It showed diagnosis completed, consultation requested, notification sent, sales status not handled, and marketing consent absent. Read-only API verification returned:

- test record ID: `4a93875f-3d02-472e-b0b5-d0acb6eb832b`
- diagnosis status: `COMPLETED`
- consultation status: `REQUESTED`
- notification status: `SENT`
- sales status: `NEW`
- sales contact allowed: `false`

The system owner confirmed receipt of both the email and Slack notifications. The email subject was `【SECU:MIE WEB】無料相談申込：atLIB本番受入テスト（WSC-20261211）`; the configured Slack destination was `#pj-msp-営業関連` (`C0BMF78CES1`). Notification settings were not changed.

## Test-data disposition

No established, approved limited-deletion procedure was identified during this release. The record above is therefore retained and explicitly held as synthetic production-acceptance data. It must not be treated as a sales opportunity. No customer record, audit evidence or unrelated data was changed or deleted.

## Unchanged lanes and rollback

- Staff `sales-tools-secumie-staff-a700eab` remains at 100%; Staff Security Gate and Production NO-GO remain in force.
- Insight `secumie-insight-general-prod-notify-03e48d9` remains at 100%.
- No Staff or Insight deployment, image build/push, scan, migration, IAM/Secret/network change, revision deletion or PR merge was performed.
- Rollback was not executed. If a release defect is later confirmed, the approved WEB-only rollback target remains `secumie-web-general-prod-wsc-copy-50a1ed5`; the traffic state and absence of an unexpected third serving revision must be checked before use.

## Final decision

Public WEB release: **COMPLETE / GO**.

Remaining STOP: Staff release only. Staff requires separate Security Gate resolution and production approval. PR #169 remains Draft and unmerged.
