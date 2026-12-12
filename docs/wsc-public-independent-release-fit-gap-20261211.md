# PR #169 Public independent release Fit/Gap — 2026-12-11 JST

Status: **technically separable; approval plan only; no deployment or traffic authorization**.

## Fixed evidence

- Candidate: `asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/secumie-general@sha256:e3b072e0e1c0d2cb6cb125835c6f3e895fafba7822c8fa0724825648ac9d7bc1`
- Scan: `projects/msp-zabbix/locations/asia/scans/92a9be9c-80f2-444c-8874-3973ebf3e9ca`
- Existing four-scan readback found 26 Public occurrences, all bound to the exact Public resourceUri. The invalid Staff GO was a substitution of this valid Public result, not a defect in the Public scan.
- Existing result: Critical 0 / High 0 / Unknown 0. No exception was used.
- Source/CI/PDF/Turnstile evidence already accepted in PR #169 remains reused. No build or scan is required for this plan.

## Fit/Gap

| Boundary | Evidence | Decision |
|---|---|---|
| Runtime separation | Public runs `dist/secumieGeneralServer.js` from `Dockerfile.secumie-general`; Staff runs `dist/server.js` from the separate Sales Tools image and service. | FIT: Public traffic can change without changing Staff image or traffic. |
| Data contract | Both WEB and INSIGHT persist to the existing `secumie_general.lead` contract. Rows are discriminated by `kind`; `diagnosis_result` is JSONB. Public writes through `secumie_general_writer_prod`; Staff reads through the existing staff role/repository. | FIT: current Staff does not call a versioned Public API and can read the stored WEB object without a schema change. |
| New WEB result | Public stores `{normalizedUrl, report}` through the existing `begin/complete/getCompleted` contract. Staff lead detail returns `diagnosis_result` as JSON and does not require a new column or enum. | FIT: additive report content does not break the Staff persistence/read contract. |
| Consultation/lead/notification | Public owns Turnstile verification, receipt, DB write, SMTP/Slack notification and schedule URL. Staff is a later authenticated reader/CRM operator, not a synchronous dependency. | FIT: existing consent, receipt and notification contract is unchanged. |
| Migration | PR #169 WSC report/runtime change uses the existing production migrations 001–006 and adds no migration. | FIT: migration is prohibited and unnecessary. |
| Turnstile | Production runtime requires the existing site key/secret and verifies exact hostname and action. The 2026-11-28 owner decision moves actual Turnstile verification to production and does not authorize a staging secret, bypass or relaxed hostname/action. | FIT with production acceptance pending; never record the unexecuted E2E as PASS. |
| Rollback | Public is a separate Cloud Run service/revision. Existing runbooks preserve the previous Public revision and switch only the named Public service. | FIT: rollback does not require a Staff rollback. |
| Scan identity | The Public scan has nonzero occurrences whose complete readback contains one exact Public resourceUri. The corrected gate rejects mixed/mismatched resources before counts. | FIT for this exact digest only. |

## Runbook gap

`scripts/readiness/secumie_general_public_release.py` is useful precedent but must **not** be executed unchanged:

- it iterates both WEB and INSIGHT services, while PR #169 requires only `secumie-web-general-prod`;
- its embedded candidate/rollback constants describe an older release;
- its historical security review deadline has expired;
- its smoke test explicitly leaves real diagnosis/DB/SMTP E2E pending.

The approved operator plan therefore needs a digest-bound WEB-only invocation or a narrowly updated runbook. This is a release-control correction, not a rebuild, dependency change, IAM change or migration.

## Limited Public release plan for owner approval

1. Read-only preflight immediately before release: resolve current `secumie-web-general-prod` serving revision/digest, traffic, ingress, default URL setting, service account, environment/Secret references, SQL sidecar/network contract and rollback revision. Record observed values; stop on drift.
2. Revalidate the existing Public Scan with the corrected identity gate against the exact candidate digest. This reads the existing Scan only; it does not rescan.
3. Verify candidate revision at 0% uses the exact digest and copied production configuration. Do not create IAM, Secret, DB or migration resources.
4. Keep Staff service/revision/traffic unchanged and record before/after equality.
5. Obtain the normal traffic-switch approval. This document is not that approval.
6. Switch only `secumie-web-general-prod` using the existing tagged-revision method.
7. On the formal production hostname, perform the deferred Turnstile/action/hostname test, start diagnosis, WEB/mail-domain diagnosis, stored result, report, consultation/notification and primary existing Public smoke. Use synthetic data.
8. On any failure, restore the recorded previous Public revision only. Do not roll back or alter Staff.

Public independent release is therefore **possible but not yet authorized**. Staff remains Security NO-GO and is not part of this proposed traffic change.
