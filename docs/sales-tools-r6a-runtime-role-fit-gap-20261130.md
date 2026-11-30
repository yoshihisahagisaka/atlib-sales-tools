# R6-A — Runtime Role least privilege: Production inventory & source Fit/Gap

Date: 2026-11-30 JST
Status: **REVIEW / PARTIAL MANIFEST — NO PRODUCTION GRANT AUTHORIZATION**

## Source identity and boundary

- Canonical candidate: Draft PR #125, exact `cd01b010a19718a8b526258332a935d345bc8b58`, unchanged.
- Task: [Issue #129](https://github.com/yoshihisahagisaka/atlib-sales-tools/issues/129).
- Read-only Production inventory: operator-uploaded `studio_results_20261127_1524.csv` (67 rows). Additional operator evidence at PR #125 confirms legacy owners, role membership and `pgcrypto`.
- Assessment E5-C adds future migrations 037/038 requirements documented in [Issue #129 comment](https://github.com/yoshihisahagisaka/atlib-sales-tools/issues/129#issuecomment-7235593891); those are **not applied in this R5 baseline** and must be incorporated at later cross-lane integration, not silently materialized here.
- The observed privileges are for overprivileged `sales_tools_app`, **not** approved privileges for a new runtime role.

## Design constraints

1. The current Production role `sales_tools_runtime` is **absent**. Its references in Migrations 018/026/027/033/035 do not prove it exists or has privileges.
2. Current `sales_tools_app`: CREATEDB/CREATEROLE and inherited+SET `cloudsqlsuperuser`, public CREATE; owner of 9 legacy tables (including `schema_migrations`), plus `pgcrypto` 1.3 extension and its 36 C-language functions.
3. Migration login is distinct; keep existing ledger and `pgcrypto` intact. Do **not** run `REASSIGN OWNED`, rewrite historical migrations, or automatically apply broad default ACLs.
4. New restricted runtime must not own tables/extensions, have CREATEDB/CREATEROLE/superuser membership/public CREATE, or read/write `schema_migrations`. Do not grant TRUNCATE or REFERENCES indiscriminately.
5. `SELECT FOR UPDATE/SHARE` needs UPDATE permission on at least one column as well as SELECT ([PostgreSQL 16 docs](https://www.postgresql.org/docs/16/ddl-priv.html)). Mark row-lock tables as requiring explicit field-level impact review, even if a naive query scan sees SELECT only.
6. Cloud SQL **built-in** user creation can automatically confer `cloudsqlsuperuser`/CREATEDB/CREATEROLE unless the appropriate custom-role path is used ([Google documentation](https://docs.cloud.google.com/sql/docs/postgres/create-manage-users)). A locally created, restricted PostgreSQL LOGIN is **not proof** that a Production Cloud SQL user will start restricted.

## All 67 Production tables — observations vs provisional requirements

Table inventory: 67/67, all `public`, no sequences in this scoped export; 58 migration-owned, 9 app-owned. Current app effective CRUD: 66/67; audit designation table only SELECT/INSERT.

Legend: `S` SELECT, `I` INSERT, `U` UPDATE, `D` DELETE. `SI+LOCK` means SELECT/INSERT found and an additional UPDATE privilege is needed for row locking, **not yet specified**. Every value in "Provisional need" requires broader cross-file audit; it is **not** a GRANT directive. STOP/UNCLASSIFIED means do not invent or grant privileges.

| Table | Current owner | Current app effective | Provisional need | Source evidence (R5) | Open issue |
| --- | --- | --- | --- | --- | --- |
| `ai_executions` | `sales_tools_migration` | SIUD | SIU | src/services/diagnosisPreparationRepo.ts:59,69,74; diagnosisReviewRepo.ts:38,54 | WORKER_REVIEW |
| `ai_proposal_sources` | `sales_tools_migration` | SIUD | SI | src/services/diagnosisReviewRepo.ts:50; diagnosisPreparationRepo.ts:97 |  |
| `ai_proposals` | `sales_tools_migration` | SIUD | SIU | src/services/diagnosisReviewRepo.ts:49,69; diagnosisPreparationRepo.ts:95,157 |  |
| `assessment_confirmation_items` | `sales_tools_migration` | SIUD | SI | src/services/diagnosisReviewRepo.ts:93,101 |  |
| `assessment_handoffs` | `sales_tools_migration` | SIUD | SIU | src/services/diagnosisAssessmentRepo.ts:17,21,24 |  |
| `assessment_scope_clarifications` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `assessment_structure_suggestion` | `sales_tools_migration` | SIUD | SI | src/services/freeDiagnosisRuleBasedCaseRepo.ts:355,366; migrations/027:182 | IMMUTABLE |
| `business_web_consultation_leads` | `sales_tools_migration` | SIUD | SIU | src/services/businessWebConsultationLeadRepo.ts:12,17,21 |  |
| `case_transitions` | `sales_tools_migration` | SIUD | SI | src/services/diagnosisPreparationRepo.ts:48; diagnosisAssessmentRepo.ts:27 |  |
| `company` | `sales_tools_migration` | SIUD | SI | src/services/salesCustomerRepo.ts:38,81; freeDiagnosisSalesLauncherRepo.ts:45 |  |
| `contact` | `sales_tools_migration` | SIUD | SI | src/services/salesCustomerRepo.ts:53,91; freeDiagnosisSalesLauncherRepo.ts:49 |  |
| `diagnosis_audit_logs` | `sales_tools_migration` | SIUD | SI | src/services/diagnosisReviewRepo.ts:20; diagnosisPreparationRepo.ts:39 |  |
| `diagnosis_cases` | `sales_tools_migration` | SIUD | SIU | src/services/itManagementDiagnosisRepo.ts:58,96,115; diagnosisReviewRepo.ts:19 | ROW_LOCK |
| `diagnosis_deletion_requests` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `diagnosis_deletion_tombstones` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `diagnosis_futures` | `sales_tools_migration` | SIUD | SIU? | src/services/itManagementDiagnosisRepo.ts:154,183 | UPDATE_REVIEW |
| `diagnosis_hearing_record_revisions` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `diagnosis_hearing_records` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `diagnosis_insights` | `sales_tools_migration` | SIUD | SIU | src/services/diagnosisReviewRepo.ts:33,82; vs1ReviewReportFeedbackRepo.ts:30 |  |
| `diagnosis_plan_items` | `sales_tools_migration` | SIUD | SIU | src/services/diagnosisPreparationRepo.ts:138,187,198 | DYNAMIC_SQL |
| `diagnosis_policy_acknowledgements` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `diagnosis_public_application_idempotency` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `diagnosis_report_pdf_artifacts` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `diagnosis_reports` | `sales_tools_migration` | SIUD | SIU | src/services/diagnosisReportRepo.ts:21,26,51; freeDiagnosisDesignV2PersistenceRepo.ts:679,739 |  |
| `diagnosis_restore_reconciliation_runs` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `diagnosis_retention_holds` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `diagnosis_themes` | `sales_tools_migration` | SIUD | SIU | src/services/diagnosisPreparationRepo.ts:126,183,198 | DYNAMIC_SQL |
| `diagnosis_transcript_consents` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `estimate_line_items` | `sales_tools_app` | SIUD | SID | src/services/estimateRepo.ts:164,339,367 |  |
| `estimate_preconditions` | `sales_tools_app` | SIUD | SIU | src/services/estimatePreconditionRepo.ts:40,50,63 |  |
| `estimate_selected_preconditions` | `sales_tools_app` | SIUD | SID | src/services/estimateRepo.ts:222,340,393 |  |
| `estimates` | `sales_tools_app` | SIUD | SIU | src/services/estimateRepo.ts:144,302,329,356 |  |
| `free_hearing_assessments` | `sales_tools_app` | SIUD | SIU | src/services/freeHearingAssessmentRepo.ts:90,144,178,190 |  |
| `hearing_intake_response_v2` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `hearing_statement_v2` | `sales_tools_migration` | SIUD | SI | src/services/freeDiagnosisRuleBasedCaseRepo.ts:219,228; migrations/027:121 | IMMUTABLE |
| `human_reviews` | `sales_tools_migration` | SIUD | SI | src/services/diagnosisReviewRepo.ts:23,123 |  |
| `infravision_partner_leads` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `insight_sources` | `sales_tools_migration` | SIUD | SI | src/services/diagnosisReviewRepo.ts:34,97 |  |
| `investigation_output` | `sales_tools_migration` | SIUD | SI | src/services/freeDiagnosisRuleBasedCaseRepo.ts:293,304 |  |
| `isms_diagnostic_submissions` | `sales_tools_app` | SIUD | SIU | src/services/ismsDiagnosticRepo.ts:64,86,113,143 |  |
| `it_management_diagnosis_analysis_result_v2` | `sales_tools_migration` | SIUD | SI | src/services/freeDiagnosisDesignV2PersistenceRepo.ts:280,466; migrations/033:105-117 | IMMUTABLE |
| `it_management_diagnosis_case_v2` | `sales_tools_migration` | SIUD | SIU | src/services/testCaseManagementRepo.ts:37,55; freeDiagnosisDesignV2PersistenceRepo.ts:261,309 | ROW_LOCK |
| `it_management_diagnosis_case_v2_audit` | `sales_tools_migration` | SIUD | SI | src/services/freeDiagnosisDesignV2PersistenceRepo.ts:267; staffProxyDesignV2SubmissionService.ts:63 |  |
| `it_management_diagnosis_current_state_revision_v2` | `sales_tools_migration` | SIUD | SI | src/services/freeDiagnosisDesignV2PersistenceRepo.ts:351,383; migrations/033:108 | IMMUTABLE |
| `it_management_diagnosis_generated_narrative_v2` | `sales_tools_migration` | SIUD | SI | src/services/freeDiagnosisDesignV2PersistenceRepo.ts:288,472; migrations/033:114 | IMMUTABLE |
| `it_management_diagnosis_human_edited_narrative_v2` | `sales_tools_migration` | SIUD | SI | src/services/freeDiagnosisDesignV2PersistenceRepo.ts:515,511; migrations/033:117 | IMMUTABLE |
| `it_management_diagnosis_original_survey_snapshot_v2` | `sales_tools_migration` | SIUD | SI | src/services/freeDiagnosisDesignV2PersistenceRepo.ts:343,378; migrations/033:105 | IMMUTABLE |
| `it_management_diagnosis_test_case_designation_audit` | `sales_tools_migration` | SI | SI | src/services/testCaseManagementRepo.ts:39; migrations/035:30; migrations/036 | APPEND_ONLY |
| `it_management_public_self_submission` | `sales_tools_migration` | SIUD | SI+LOCK | src/services/publicCustomerSelfSubmissionService.ts:30,60,70 | ROW_LOCK_UPDATE_PRIVILEGE_REVIEW |
| `kaizen_assessment_facts` | `sales_tools_migration` | SIUD | SIU | src/services/kaizenAssessmentRepo.ts:313,480,528 |  |
| `kaizen_assessments` | `sales_tools_migration` | SIUD | SIU | src/services/kaizenAssessmentRepo.ts:242,360,458,567 |  |
| `kaizen_diagnostics` | `sales_tools_app` | SIUD | SIU | src/services/kaizenDiagnosticRepo.ts:93,148,182,194 |  |
| `management_feedback_decisions` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `market_rates` | `sales_tools_app` | SIUD | SIU | src/services/marketRateRepo.ts:75,97,127,195 |  |
| `marketing_initiative` | `sales_tools_migration` | SIUD | SIU | src/services/marketingInitiativeRepo.ts:43,58,62,76 |  |
| `organizations` | `sales_tools_migration` | SIUD | SI | src/services/itManagementDiagnosisRepo.ts:95,177 |  |
| `participant_roles` | `sales_tools_migration` | SIUD | SI | src/services/itManagementDiagnosisRepo.ts:102,127,215 |  |
| `participants` | `sales_tools_migration` | SIUD | SI | src/services/itManagementDiagnosisRepo.ts:100,192,215 |  |
| `rule_analysis_execution` | `sales_tools_migration` | SIUD | SIU | src/services/freeDiagnosisRuleBasedCaseRepo.ts:286,312,331 |  |
| `sales_activity` | `sales_tools_migration` | SIUD | SI+LOCK | src/services/salesCustomerRepo.ts:61,103; staffProxyDesignV2SubmissionService.ts:95 | ROW_LOCK_UPDATE_PRIVILEGE_REVIEW |
| `sales_conversation_intakes` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `sales_intake_audit_logs` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |
| `schema_migrations` | `sales_tools_app` | SIUD | NONE | src/db/migrate.ts:9-13; src/db/migrateCli.ts:4 | MIGRATION_ONLY |
| `source_records` | `sales_tools_migration` | SIUD | SI | src/services/diagnosisReportRepo.ts:78,79,87 |  |
| `survey_questions` | `sales_tools_migration` | SIUD | SI | src/services/itManagementDiagnosisRepo.ts:75,89,181 | SEED_RUNTIME_REVIEW |
| `survey_responses` | `sales_tools_migration` | SIUD | SIU | src/services/itManagementDiagnosisRepo.ts:129,132,181 | UPSERT |
| `web_development_partner_leads` | `sales_tools_migration` | SIUD | STOP / UNCLASSIFIED | Runtime code/search not finished | REVIEW_REQUIRED |

Currently source-evidenced: **50/67** table names. Remaining **17/67** have no complete code-derived permission evidence yet and are **STOP / UNCLASSIFIED**. The evidence table above is an intermediate discovery record, not a complete authorized grant manifest. Cross-file joins, multi-line/dynamic SQL, worker code, triggers, column-level updates, and extension EXECUTE remain part of final Fit/Gap.

## Isolated R6-A acceptance slice

`test/runtimeRoleLeastPrivilege.postgres.test.cjs` exercises a **subset** of application operations against a disposable PostgreSQL 16 database (`r6_role_test`) at loopback `127.0.0.1:55439` only. It is disabled unless `RUN_R6_ROLE_PG16=1`.

- Reuses the **real migration runner** and existing SQL: old/legacy owner first (001–005) → migration owner second (027, 033, 034, 035). Verifies historical owner of 9 tables and `pgcrypto`; migration-ledger rerun skips.
- Introduces a separate synthetic, non-owner, no-CREATEDB/no-CREATEROLE/no-schema-CREATE login with a **test-only subset** of object grants. This is intentionally **not** the Production grant matrix.
- Positive: CRM/company/contact/activity, IT case, immutable snapshot insert, designation audit insert, marketing initiative insert/update, estimates insert/detail delete, `pgcrypto.digest`.
- Negative: migration ledger read/delete, CREATE/ALTER table, immutable snapshot/audit UPDATE/DELETE/TRUNCATE, privileged SET ROLE.
- No Production network access, data, Secret, cloud resource, role changes, or image push. CI uses an ephemeral PostgreSQL container; existing `atlib-test-runner` VM can reuse the same script with a separately reviewed *run-owned* disposable container.

**Limit:** This is a foundation smoke, not full-service or 67-table acceptance. The legacy 58-table Production owner topology is **not fully reproduced**; future complete rehearsal must cover remaining migrations and the E5-C 037/038 add-on only when service integration is ready. No Production grant can be generated or accepted on R6-A alone.

## Pending R6-B work (Issue #129)

- Complete per-table source audit, including unclassified tables, dynamic SQL and workers; compare actual column-level UPDATE/DELETE, GRANT provenance, extension EXECUTE.
- Map rows requiring `FOR UPDATE` to an explicit UPDATE column with a business rationale; avoid broad updates on append-only tables.
- Test scope-complete application operations under the restricted role and validate negative paths and ownership/rollback.
- Draw the minimum viable Production identity and secret-rotation design; specify owner-review, migration behavior, audited exact GRANT/REVOKE list and rollback. None authorized yet.
- R5 #125 stays the **only proposed main Canonical PR**, and this R6 PR is a child Draft/review path, not a competing main merge.

## Release gates unchanged

Runtime least privilege **BLOCKED**; Critical 4/High 136 residual security decision remains pending; Slack Secret Manager preparation does not imply Cloud Run integration; no-traffic Candidate Deploy/Production Traffic/main Merge **NO-GO**.
