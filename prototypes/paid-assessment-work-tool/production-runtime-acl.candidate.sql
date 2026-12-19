-- CANDIDATE ONLY. Apply only after the twelve reviewed Assessment SQL files,
-- role provisioning approval, and atomic route cut-over. No role creation,
-- default ACL change, legacy pool change, or Core resolver exposure.
DO $role_guard$
DECLARE
  g pg_catalog.pg_roles%ROWTYPE;
  l pg_catalog.pg_roles%ROWTYPE;
BEGIN
  SELECT * INTO STRICT g FROM pg_catalog.pg_roles
    WHERE rolname='sales_tools_assessment_runtime';
  SELECT * INTO STRICT l FROM pg_catalog.pg_roles
    WHERE rolname='sales_tools_assessment_login';
  IF g.rolcanlogin OR NOT l.rolcanlogin
     OR g.rolconnlimit<>1 OR l.rolconnlimit<>1
     OR NOT g.rolinherit OR NOT l.rolinherit
     OR g.rolsuper OR g.rolcreatedb OR g.rolcreaterole OR g.rolreplication OR g.rolbypassrls
     OR l.rolsuper OR l.rolcreatedb OR l.rolcreaterole OR l.rolreplication OR l.rolbypassrls
     OR has_schema_privilege(g.oid,'public','CREATE')
     OR has_schema_privilege(l.oid,'public','CREATE')
     OR EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=g.oid)
     OR (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE member=l.oid)<>1
     OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members
         WHERE member=l.oid AND roleid=g.oid AND NOT admin_option
           AND inherit_option AND set_option)
  THEN RAISE EXCEPTION 'P2B_FORMAL_ROLE_BOUNDARY'; END IF;
END
$role_guard$;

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

REVOKE EXECUTE ON FUNCTION public.prevent_assessment_work_pattern_revision_mutation() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.prevent_assessment_workspace_draft_mutation() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.prevent_assessment_budget_draft_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_paid_assessment_case_access(UUID,TEXT,TEXT,TEXT) FROM PUBLIC,sales_tools_assessment_runtime;
REVOKE ALL ON FUNCTION public.resolve_local_paid_assessment_case_access(UUID,TEXT,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_local_paid_assessment_case_access(UUID,TEXT,TEXT,TEXT) TO sales_tools_assessment_runtime;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sales_tools_assessment_runtime','sales_tools_assessment_login'] LOOP
    IF has_schema_privilege(r,'public','CREATE') OR
       has_table_privilege(r,'public.paid_assessment_case_binding_v1','SELECT') OR
       has_table_privilege(r,'public.paid_assessment_case_assignment_v1','SELECT') OR
       has_table_privilege(r,'public.paid_assessment_workspace_draft_v1','INSERT') THEN
      RAISE EXCEPTION 'Assessment runtime effective privilege exceeds candidate';
    END IF;
  END LOOP;
END $$;
