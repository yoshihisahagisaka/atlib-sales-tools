-- CANDIDATE ONLY. Apply only after the twelve reviewed Assessment SQL files,
-- role provisioning approval, and atomic route cut-over. No role creation,
-- default ACL change, legacy pool change, or Core resolver exposure.
DO $$
DECLARE r pg_roles%ROWTYPE;
BEGIN
  SELECT * INTO r FROM pg_roles WHERE rolname='sales_tools_assessment_runtime';
  IF NOT FOUND OR r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR NOT r.rolcanlogin THEN
    RAISE EXCEPTION 'Assessment runtime role is absent or privileged';
  END IF;
  IF (EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sales_tools_app') AND pg_has_role('sales_tools_assessment_runtime','sales_tools_app','MEMBER')) OR
     (EXISTS(SELECT 1 FROM pg_roles WHERE rolname='cloudsqlsuperuser') AND pg_has_role('sales_tools_assessment_runtime','cloudsqlsuperuser','MEMBER')) THEN
    RAISE EXCEPTION 'Assessment runtime role has forbidden membership';
  END IF;
END $$;

REVOKE CREATE ON SCHEMA public FROM sales_tools_assessment_runtime;

DO $$
DECLARE legacy text;
BEGIN
  FOREACH legacy IN ARRAY ARRAY['sales_tools_app','sales_tools_runtime'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=legacy) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_work_pattern_revision_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_workspace_draft_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_budget_draft_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_case_binding_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_case_assignment_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_local_text_source_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_document_reservation_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_document_original_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_local_evidence_revision_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_standalone_review_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_deliverable_reservation_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_deliverable_reservation_event_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_deliverable_storage_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_deliverable_artifact_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_deliverable_review_event_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_standalone_artifact_command_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_customer_candidate_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_customer_delivery_event_v1',legacy);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I','paid_assessment_customer_artifact_manifest_v1',legacy);
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON TABLE
  public.paid_assessment_work_pattern_revision_v1,
  public.paid_assessment_workspace_draft_v1,
  public.paid_assessment_budget_draft_v1,
  public.paid_assessment_case_binding_v1,
  public.paid_assessment_case_assignment_v1,
  public.paid_assessment_local_text_source_v1,
  public.paid_assessment_document_reservation_v1,
  public.paid_assessment_document_original_v1,
  public.paid_assessment_local_evidence_revision_v1,
  public.paid_assessment_standalone_review_v1,
  public.paid_assessment_deliverable_reservation_v1,
  public.paid_assessment_deliverable_reservation_event_v1,
  public.paid_assessment_deliverable_storage_v1,
  public.paid_assessment_deliverable_artifact_v1,
  public.paid_assessment_deliverable_review_event_v1,
  public.paid_assessment_standalone_artifact_command_v1,
  public.paid_assessment_customer_candidate_v1,
  public.paid_assessment_customer_delivery_event_v1,
  public.paid_assessment_customer_artifact_manifest_v1 FROM PUBLIC;

-- Existing source views are read-only to this dedicated connection.
GRANT SELECT ON TABLE
  public.company,public.contact,public.it_management_diagnosis_case_v2,
  public.diagnosis_reports,public.management_feedback_decisions,
  public.paid_assessment_source_handoff_v2,
  public.paid_assessment_preparation_selection_v1 TO sales_tools_assessment_runtime;

-- Global immutable pattern catalogue and case-scoped workspace are read-only.
GRANT SELECT ON TABLE public.paid_assessment_work_pattern_revision_v1,
  public.paid_assessment_workspace_draft_v1 TO sales_tools_assessment_runtime;

-- Authority rows remain inaccessible directly. The security-definer resolver
-- is the sole runtime authority entry point.
GRANT SELECT,INSERT ON TABLE
  public.paid_assessment_local_text_source_v1,
  public.paid_assessment_document_reservation_v1,
  public.paid_assessment_document_original_v1,
  public.paid_assessment_local_evidence_revision_v1,
  public.paid_assessment_standalone_review_v1,
  public.paid_assessment_deliverable_reservation_v1,
  public.paid_assessment_deliverable_reservation_event_v1,
  public.paid_assessment_deliverable_storage_v1,
  public.paid_assessment_deliverable_artifact_v1,
  public.paid_assessment_deliverable_review_event_v1,
  public.paid_assessment_standalone_artifact_command_v1,
  public.paid_assessment_customer_candidate_v1,
  public.paid_assessment_customer_delivery_event_v1,
  public.paid_assessment_customer_artifact_manifest_v1 TO sales_tools_assessment_runtime;

ALTER TABLE public.paid_assessment_workspace_draft_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_workspace_draft_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_workspace_formal_read ON public.paid_assessment_workspace_draft_v1 FOR SELECT USING(
  source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID
  AND current_setting('atlib.assessment_mode',true)='LOCAL'
  AND current_setting('atlib.assessment_permission',true) IN
    ('WORK_READ','EVIDENCE_REVIEW','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE'));

REVOKE ALL ON FUNCTION public.resolve_paid_assessment_case_access(UUID,TEXT,TEXT,TEXT) FROM PUBLIC,sales_tools_assessment_runtime;
REVOKE ALL ON FUNCTION public.resolve_local_paid_assessment_case_access(UUID,TEXT,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_local_paid_assessment_case_access(UUID,TEXT,TEXT,TEXT) TO sales_tools_assessment_runtime;

DO $$
BEGIN
  IF has_schema_privilege('sales_tools_assessment_runtime','public','CREATE') OR
     has_table_privilege('sales_tools_assessment_runtime','public.paid_assessment_case_binding_v1','SELECT') OR
     has_table_privilege('sales_tools_assessment_runtime','public.paid_assessment_case_assignment_v1','SELECT') OR
     has_table_privilege('sales_tools_assessment_runtime','public.paid_assessment_workspace_draft_v1','INSERT') THEN
    RAISE EXCEPTION 'Assessment runtime effective privilege exceeds candidate';
  END IF;
END $$;
