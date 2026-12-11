# WSC Public WEB 0% candidate result — 2026-12-11 JST

## Outcome

The approved Public image was deployed only as a zero-traffic production candidate. Production traffic was not switched. No image build, push, rescan, IAM/Secret/DB/network change, Staff/Insight deployment, migration, or PR merge was performed.

- Service: `secumie-web-general-prod`
- Serving/rollback revision: `secumie-web-general-prod-wsc-copy-50a1ed5` (100%)
- Serving digest: `sha256:673231bbdec86d0bc4edfea9c7b17a0f9f48a3a2ef48e55d06e5993dc3cf3cce`
- Candidate revision: `secumie-web-general-prod-wsc169-e3b072e` (0%)
- Candidate digest: `sha256:e3b072e0e1c0d2cb6cb125835c6f3e895fafba7822c8fa0724825648ac9d7bc1`
- Candidate revision condition: `Ready=True`, reason `Retired` (normal for this zero-traffic revision)
- Existing Scan: `projects/msp-zabbix/locations/asia/scans/92a9be9c-80f2-444c-8874-3973ebf3e9ca`
- Scan identity: exact candidate resource URI for all 26 occurrences; LOW 11 / MEDIUM 8 / MINIMAL 7; Critical 0 / High 0 / Unknown 0; no rescan

The candidate retains the production service account, Secret references, ingress/default-URL boundary, SQL proxy/private connection, network, CPU, memory, concurrency and timeout. The only accepted runtime payload change is the Public app image. Cloud Run's empty output-only `sandboxes` map and the already-established SQL proxy OCI-index/platform-manifest representation are the only normalized readback forms.

## Guard and negative-test result

`scripts/readiness/wsc_public_web169_candidate.py` separates preflight, candidate creation and read-only verification. It fails closed on project, artifact digest, scan identity/completeness, resource URI, occurrence count/severity, traffic, ingress, default URL, IAM, Secret-reference, SQL target, network, service account, sidecar, runtime annotation, other-service or unexpected spec drift. `--apply` and `--verify-existing` are mutually exclusive. The self-test rejects a sidecar-image change and the scan identity test suite contains nine positive/negative cases, including image mix-up and incomplete/untrusted evidence.

Final read-only command:

```text
python scripts/readiness/wsc_public_web169_candidate.py --verify-existing
```

Result: scan identity PASS, candidate Ready/Digest/config PASS, old WEB traffic 100% and candidate traffic 0%, WEB IAM unchanged, Staff and Insight spec/IAM/revision/traffic snapshots unchanged.

## Unchanged lanes

- Staff service `sales-tools`: `sales-tools-secumie-staff-a700eab` remains serving at 100%. Staff Security Gate and Production NO-GO remain in force.
- Insight service `secumie-insight-general-prod`: `secumie-insight-general-prod-notify-03e48d9` remains serving at 100%.

## Separately approved traffic procedure (not executed)

Before any switch, rerun the read-only verifier and independently confirm the service has exactly the rollback revision at 100%, the named candidate at 0%, and no unexpected third serving revision. Confirm the formal hostname acceptance test data and notification disposition. Only after the separate owner traffic approval, update traffic for `secumie-web-general-prod` alone to the fixed candidate revision at 100%; do not invoke the historical WEB/Insight combined runbook.

Immediately verify the service traffic and exact candidate digest, then perform the deferred production-hostname acceptance: Turnstile hostname/action, WEB and mail-domain diagnosis, result HTML/print, approved logo/report design, DB persistence, current Staff result view, consultation CTA and existing receipt/notification behavior using synthetic data.

Rollback is WEB-only to `secumie-web-general-prod-wsc-copy-50a1ed5` at 100%. It is permitted only if the current serving state is exactly the just-released candidate. If an unexpected third revision or allocation is present, stop without automatic rollback and preserve evidence.

## Remaining STOP

Production traffic switching and the formal-hostname Turnstile/business E2E are not executed and are not recorded as PASS. They require the separate approval gate. Staff remains Security NO-GO. PR #169 remains Draft and unmerged.
