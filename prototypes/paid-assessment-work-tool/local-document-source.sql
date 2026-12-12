-- Candidate only: immutable source reservation and accepted original metadata.
-- Apply after case-access and deliverable-review candidates. No real bucket/GRANT.
CREATE TABLE public.paid_assessment_document_reservation_v1(
 case_id UUID NOT NULL REFERENCES public.paid_assessment_case_binding_v1(case_id) ON DELETE RESTRICT,
 request_id UUID NOT NULL,
 source_id UUID NOT NULL,source_format TEXT NOT NULL CHECK(source_format IN ('PDF','XLSX')),
 expected_sha256 TEXT NOT NULL CHECK(expected_sha256~'^[0-9a-f]{64}$'),
 expected_size INTEGER NOT NULL CHECK(expected_size BETWEEN 5 AND 33554432),
 reserved_by UUID NOT NULL,reserved_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(case_id,source_id),UNIQUE(case_id,request_id)
);
CREATE TABLE public.paid_assessment_document_original_v1(
 case_id UUID NOT NULL,source_id UUID NOT NULL,
 bucket TEXT NOT NULL CHECK(bucket~'^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$'),
 object_key TEXT NOT NULL CHECK(length(object_key) BETWEEN 1 AND 500),
 object_generation TEXT NOT NULL CHECK(object_generation~'^[1-9][0-9]{0,29}$'),
 inspection_json JSONB NOT NULL CHECK(jsonb_typeof(inspection_json)='object' AND inspection_json->>'decision' IS NOT DISTINCT FROM 'ACCEPTED'),
 registered_by UUID NOT NULL,registered_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(case_id,source_id),UNIQUE(bucket,object_key),
 FOREIGN KEY(case_id,source_id) REFERENCES public.paid_assessment_document_reservation_v1(case_id,source_id) ON DELETE RESTRICT
);
CREATE TRIGGER assessment_document_reservation_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_document_reservation_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_document_original_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_document_original_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
ALTER TABLE public.paid_assessment_document_reservation_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_document_reservation_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_document_original_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_document_original_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_document_reservation_read ON public.paid_assessment_document_reservation_v1 FOR SELECT USING(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND current_setting('atlib.assessment_mode',true)='LOCAL' AND
 current_setting('atlib.assessment_permission',true) IN ('EVIDENCE_RECORD','EVIDENCE_CONFIRM','EVIDENCE_REVIEW','WORK_READ','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE'));
CREATE POLICY assessment_document_original_read ON public.paid_assessment_document_original_v1 FOR SELECT USING(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND current_setting('atlib.assessment_mode',true)='LOCAL' AND
 current_setting('atlib.assessment_permission',true) IN ('EVIDENCE_RECORD','EVIDENCE_CONFIRM','EVIDENCE_REVIEW','WORK_READ','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE'));
CREATE POLICY assessment_document_reservation_insert ON public.paid_assessment_document_reservation_v1 FOR INSERT WITH CHECK(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND reserved_by=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID
 AND current_setting('atlib.assessment_mode',true)='LOCAL' AND current_setting('atlib.assessment_permission',true)='EVIDENCE_RECORD');
CREATE POLICY assessment_document_original_insert ON public.paid_assessment_document_original_v1 FOR INSERT WITH CHECK(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND registered_by=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID
 AND current_setting('atlib.assessment_mode',true)='LOCAL' AND current_setting('atlib.assessment_permission',true)='EVIDENCE_RECORD'
 AND EXISTS(SELECT 1 FROM public.paid_assessment_document_reservation_v1 r WHERE r.case_id=paid_assessment_document_original_v1.case_id
 AND r.source_id=paid_assessment_document_original_v1.source_id AND r.reserved_by=paid_assessment_document_original_v1.registered_by
 AND r.expected_sha256=paid_assessment_document_original_v1.inspection_json->>'sha256'
 AND r.source_format=paid_assessment_document_original_v1.inspection_json->>'format'
 AND paid_assessment_document_original_v1.object_key='assessment/source/v1/'||r.case_id::TEXT||'/'||r.source_id::TEXT||'/v1/original.'||lower(r.source_format)));
REVOKE ALL ON public.paid_assessment_document_reservation_v1,public.paid_assessment_document_original_v1 FROM PUBLIC;
