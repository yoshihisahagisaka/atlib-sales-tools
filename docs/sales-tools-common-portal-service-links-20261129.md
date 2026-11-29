# Sales Tools Common Portal — verified target links and release boundary

Date: 2026-11-29 JST
Scope: Common Portal navigation only; no service ownership, diagnosis/lead contract, or Common KPI change.

## Operator-specified target destinations

| Service | Staff page | Portal navigation |
| --- | --- | --- |
| IT経営KAIZEN | `https://sales.atlib.jp/admin/free-diagnosis-v1.html` | Existing `/admin/free-diagnosis-v1.html`; unchanged |
| SECU:MIE | `https://sales.atlib.jp/admin/secumie-general-leads.html` | Add `/admin/secumie-general-leads.html` under Services and Administration |

These URLs were supplied by the operator as completed service pages. Treat them as the **navigation contract**; actual live HTTP/authorization behavior was not independently verified here.

## Implementation boundary

- Add only a link/card to the already authenticated common portal `public/admin/index.html`.
- SECU:MIE service KPI is shown as **UNCONNECTED**; no synthetic count, data aggregation, or adapter invention.
- Keep existing IT経営KAIZEN and 業務KAIZEN links, business flow and staff authentication unchanged.
- Playwright portal navigation contract asserts correct SECU:MIE target and explicit unconnected KPI label.
- No SECU:MIE diagnosis/intake UI, API, database migration, or permissions implementation in this common-portal slice.

## Critical source-versus-production Fit/Gap

At inspected R5 baseline `cd01b010a19718a8b526258332a935d345bc8b58`, the repository **does not contain** `public/admin/secumie-general-leads.html`. Separate Draft PR #51 provides `public/admin/secumie-web.html` (a **different route**) and must not be assumed to supply the operator's exact destination.

Therefore **a successful link test does not establish that the destination will survive a future Sales Tools Production deployment**. Prior to any candidate release from R5 or descendants:

1. Retrieve the actual Production source/revision route ownership of `/admin/secumie-general-leads.html` and its API dependencies from the SECU:MIE owning lane (possibly a newer deployed staff package).
2. Compare that confirmed deployed functionality with the exact proposed release image's file tree/API routes. Keep the service-specific feature under its owning lane; integrate or preserve by an explicitly reviewed deployment/overlay path.
3. Run exact release-tag read-only authenticated Staff smoke for both links without exposing customer records or altering lead states.
4. STOP if target pages, auth, or API route are missing from candidate. Do not replace current deployed service code with R5 alone merely because R5 portal navigation tests pass.

The Production source identity and old Traffic revision must be refreshed at release time; old R5 assumptions about the deployed state may be stale.

## Integration policy

This navigation change is built as a **child Draft PR of #125**, not an independent main Merge path. Future Canonical integration must include it **once**, without duplicating #119–#125 history. Do not merge this child into `main` separately.

No Cloud Run Deploy, Traffic, Secret, IAM, Production DB, Migration, Artifact Registry push, or main merge is authorized. Release NO-GO from #125 and Issue #129 (least-privilege runtime) remains in force.
