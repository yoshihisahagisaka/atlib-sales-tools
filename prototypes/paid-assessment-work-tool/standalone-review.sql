-- Candidate only. Apply after case-access.sql and deliverable-review.sql.
-- One immutable review revision per case. Existing case lock serializes
-- revision allocation; no additional master registry or customer release.
CREATE TABLE public.paid_assessment_standalone_review_v1(
 id UUID PRIMARY KEY,
 case_id UUID NOT NULL REFERENCES public.paid_assessment_case_binding_v1(case_id) ON DELETE RESTRICT,
 revision INTEGER NOT NULL CHECK(revision>0),
 payload_json JSONB NOT NULL CHECK(jsonb_typeof(payload_json)='object' AND octet_length(payload_json::text)<=1048576),
 payload_hash TEXT NOT NULL CHECK(payload_hash~'^[0-9a-f]{64}$'),
 evidence_review_hash TEXT NOT NULL CHECK(evidence_review_hash~'^[0-9a-f]{64}$'),
 option_scenario_review_hash TEXT NOT NULL CHECK(option_scenario_review_hash~'^[0-9a-f]{64}$'),
 reviewed_by UUID NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(case_id,revision),
 CHECK(payload_json#>>'{input,caseId}' IS NOT DISTINCT FROM case_id::TEXT),
 CHECK(payload_json#>>'{input,workspaceHash}' IS NOT DISTINCT FROM payload_json#>>'{source,workspaceHash}'),
 CHECK((payload_json#>>'{source,workspaceHash}') IS NOT NULL)
);
CREATE TRIGGER assessment_standalone_review_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_standalone_review_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
ALTER TABLE public.paid_assessment_standalone_review_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_standalone_review_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_standalone_review_read ON public.paid_assessment_standalone_review_v1 FOR SELECT USING(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND current_setting('atlib.assessment_mode',true)='LOCAL'
 AND current_setting('atlib.assessment_permission',true) IN ('WORK_READ','EVIDENCE_REVIEW','DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RELEASE'));
CREATE POLICY assessment_standalone_review_insert ON public.paid_assessment_standalone_review_v1 FOR INSERT WITH CHECK(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND reviewed_by=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID
 AND current_setting('atlib.assessment_mode',true)='LOCAL' AND current_setting('atlib.assessment_permission',true)='EVIDENCE_REVIEW');
REVOKE ALL ON public.paid_assessment_standalone_review_v1 FROM PUBLIC;
