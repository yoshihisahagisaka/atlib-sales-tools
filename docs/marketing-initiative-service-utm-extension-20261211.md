# Marketing Initiative service UTM extension — 2026-12-11

## Canonical base

- Implementation base: `c217a8de9e8027b3acfd6c6e5a02103f3369f3bf`, the latest approved WSC branch containing Staff source `2ce0c325bb003f6462f1a48f0e4a1bda29962621` and WEB approved source `8f5ed74533e629cda65e8cc1be6ae0638fa181d0`.
- Business anonymous KPI is inherited from PR #100 commits `55a1b7203103c1a8c9e12306b49f725aff8c2b91` and `15122dcb0e65fb6d929e1428078de931d2c1017d`; no redesign of its event-time classification was made.
- Insight production revision `secumie-insight-general-prod-notify-03e48d9` maps to source `03e48d93817d9c97e29af8afa6c5de4125ebdeef` and public image `sha256:4baf0622413b8d671d2d66c6f606ddfc313dfeb7ee417d9a964a35f04f97c9c8` in the existing release evidence.
- `main` is not the base because it does not reproduce the serving Staff/SECU:MIE source.

## Minimal delta

- Extend the initiative service-key constraint and API enum to `IT_KAIZEN`, `BUSINESS_WEB`, `SECUMIE_WEB`, and `SECUMIE_INSIGHT` without changing Migration 034.
- Preserve IT KPI SQL and response fields unchanged.
- Reuse Business anonymous daily buckets. `REGISTERED` is fixed at event receipt; `OTHER` is not retrospectively reconstructed. Consultation leads remain dynamically matched, with the existing inactive timestamp boundary.
- Capture SECU:MIE UTM5 only in `/api/start`. UTM5 is part of the immutable idempotency payload hash and is never accepted by completion, consultation, or Insight revision routes.
- Query the Sales Tools and SECU:MIE databases through their existing separate pools. No cross-database SQL, FDW, shared role, or broad grant is introduced.
- Return `serviceKpi.status=UNKNOWN` when a service adapter is unavailable and `ERROR` when its read fails; absence/failure is not converted to zero.

## Migration boundary

All new SQL remains unnumbered. Production ledger read-only verification must precede number assignment. The SECU:MIE candidate grants only writer INSERT and staff SELECT for the five new columns. No Production SQL was executed.

## Verification evidence

- TypeScript build: PASS.
- Focused existing/delta suite: 23 PASS, covering PR #100 anonymous KPI, current SECU:MIE runtime/admin boundaries, and unchanged Marketing Initiative behavior.
- New delta contract: 3 PASS, covering four service keys, immutable/nullable SECU:MIE UTM intake, kind separation, test exclusion, exact NULL-safe UTM matching, and inactive history cutoff.
- Existing broader PASS evidence was reused and not rerun.

## Release STOPs

- Assign migration numbers only after both Sales Tools and SECU:MIE Production ledgers are read read-only and ownership/ACL deltas are approved.
- Corporate Business Self Check still needs the already-designed event sender/widget/CSP release; backend availability alone does not produce events.
- Staff image Security Gate remains NO-GO after the expired exception and invalid substituted scan. A new release must use the corrected scan-identity gate and approved Staff Security Gate lane.
- Production image build/push, migrations, deploy, traffic, and merge require separate approval.
