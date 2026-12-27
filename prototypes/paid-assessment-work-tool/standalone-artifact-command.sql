-- Candidate only, after standalone-review.sql and deliverable-storage.sql.
-- Immutable command manifest and request idempotency. Artifact ledger remains
-- authoritative for status; no release or external write is authorized here.
CREATE TABLE public.paid_assessment_standalone_artifact_command_v1(
 case_id UUID NOT NULL REFERENCES public.paid_assessment_case_binding_v1(case_id) ON DELETE RESTRICT,
 request_id UUID NOT NULL,reservation_id UUID NOT NULL UNIQUE REFERENCES public.paid_assessment_deliverable_reservation_v1(id) ON DELETE RESTRICT,
 artifact_id UUID NOT NULL UNIQUE,review_id UUID NOT NULL REFERENCES public.paid_assessment_standalone_review_v1(id) ON DELETE RESTRICT,
 review_payload_hash TEXT NOT NULL CHECK(review_payload_hash~'^[0-9a-f]{64}$'),
 format TEXT NOT NULL CHECK(format IN ('DOCX','PPTX','PDF','EVIDENCE_BOOK')),
 purpose TEXT NOT NULL DEFAULT 'INTERNAL' CHECK(purpose IN ('INTERNAL','CUSTOMER_CANDIDATE')),
 disclosure_hash TEXT CHECK(disclosure_hash IS NULL OR disclosure_hash~'^[0-9a-f]{64}$'),
 disclosure_json JSONB CHECK(disclosure_json IS NULL OR jsonb_typeof(disclosure_json)='array'),
 derivation_json JSONB CHECK(derivation_json IS NULL OR jsonb_typeof(derivation_json)='object'),
 artifact_json JSONB NOT NULL CHECK(jsonb_typeof(artifact_json)='object'),
 author_id UUID NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(case_id,request_id),
 CHECK((format IN ('PDF','EVIDENCE_BOOK'))=(derivation_json IS NOT NULL)),
 CHECK((purpose='INTERNAL' AND disclosure_hash IS NULL AND disclosure_json IS NULL) OR
   (purpose='CUSTOMER_CANDIDATE' AND disclosure_hash IS NOT NULL AND disclosure_json IS NOT NULL AND format<>'PPTX')),
 CHECK(derivation_json IS NULL OR (derivation_json->>'format' IS NOT DISTINCT FROM format AND derivation_json->>'outputSha256' IS NOT DISTINCT FROM artifact_json->>'artifactSha256')),

 CHECK(artifact_json->>'caseId' IS NOT DISTINCT FROM case_id::TEXT AND artifact_json->>'artifactId' IS NOT DISTINCT FROM artifact_id::TEXT
   AND artifact_json->>'format' IS NOT DISTINCT FROM format AND artifact_json->>'generatedBy' IS NOT DISTINCT FROM author_id::TEXT)
);
CREATE TRIGGER assessment_standalone_artifact_command_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_standalone_artifact_command_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
ALTER TABLE public.paid_assessment_standalone_artifact_command_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_standalone_artifact_command_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_standalone_artifact_command_read ON public.paid_assessment_standalone_artifact_command_v1 FOR SELECT USING(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND current_setting('atlib.assessment_mode',true)='LOCAL'
 AND current_setting('atlib.assessment_permission',true) IN ('DELIVERABLE_RESERVE','DELIVERABLE_RECONCILE','DELIVERABLE_READ','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_GENERATE','DELIVERABLE_RELEASE'));
CREATE POLICY assessment_standalone_artifact_command_insert ON public.paid_assessment_standalone_artifact_command_v1 FOR INSERT WITH CHECK(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND author_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID
 AND current_setting('atlib.assessment_mode',true)='LOCAL' AND current_setting('atlib.assessment_permission',true)='DELIVERABLE_RESERVE'
 AND EXISTS(SELECT 1 FROM public.paid_assessment_deliverable_reservation_v1 r
 WHERE r.id=paid_assessment_standalone_artifact_command_v1.reservation_id AND r.case_id=paid_assessment_standalone_artifact_command_v1.case_id
 AND r.artifact_id=paid_assessment_standalone_artifact_command_v1.artifact_id AND r.format=paid_assessment_standalone_artifact_command_v1.format
 AND r.reserved_by_principal_id=paid_assessment_standalone_artifact_command_v1.author_id
 AND r.expected_sha256=paid_assessment_standalone_artifact_command_v1.artifact_json->>'artifactSha256'
 AND r.artifact_version::TEXT=paid_assessment_standalone_artifact_command_v1.artifact_json->>'version'));
REVOKE ALL ON public.paid_assessment_standalone_artifact_command_v1 FROM PUBLIC;
