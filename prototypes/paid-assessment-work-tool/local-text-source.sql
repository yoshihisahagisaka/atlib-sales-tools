-- Candidate only. Case-scoped small text originals. Apply after case-access
-- and deliverable-review.sql. Binary documents remain in private GCS lane.
CREATE TABLE public.paid_assessment_local_text_source_v1(
 case_id UUID NOT NULL REFERENCES public.paid_assessment_case_binding_v1(case_id) ON DELETE RESTRICT,
 source_id UUID NOT NULL,source_version INTEGER NOT NULL CHECK(source_version=1),
 source_kind TEXT NOT NULL CHECK(source_kind IN ('INTERVIEW_RECORD','SYSTEM_OBSERVATION')),
 source_bytes BYTEA NOT NULL CHECK(octet_length(source_bytes) BETWEEN 1 AND 65536),
 source_sha256 TEXT NOT NULL CHECK(source_sha256~'^[0-9a-f]{64}$' AND source_sha256=encode(sha256(source_bytes),'hex')),
 recorded_by UUID NOT NULL,recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(case_id,source_id,source_version)
);
CREATE TRIGGER assessment_local_text_source_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_local_text_source_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
ALTER TABLE public.paid_assessment_local_text_source_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_local_text_source_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_local_text_source_read ON public.paid_assessment_local_text_source_v1 FOR SELECT USING(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND current_setting('atlib.assessment_mode',true)='LOCAL' AND
 current_setting('atlib.assessment_permission',true) IN ('EVIDENCE_RECORD','EVIDENCE_CONFIRM','EVIDENCE_REVIEW','WORK_READ','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE'));
CREATE POLICY assessment_local_text_source_insert ON public.paid_assessment_local_text_source_v1 FOR INSERT WITH CHECK(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND recorded_by=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID
 AND current_setting('atlib.assessment_mode',true)='LOCAL' AND current_setting('atlib.assessment_permission',true)='EVIDENCE_RECORD');
REVOKE ALL ON public.paid_assessment_local_text_source_v1 FROM PUBLIC;
