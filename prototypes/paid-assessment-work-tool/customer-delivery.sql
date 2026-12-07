-- Unnumbered candidate. Apply after approved artifact/storage/command tables.
-- Do NOT grant or mount until customer-specific artifact lineage, real scoped
-- authority and exact-byte approval have passed isolated acceptance.
CREATE TABLE public.paid_assessment_customer_candidate_v1(
 id UUID PRIMARY KEY,case_id UUID NOT NULL REFERENCES public.paid_assessment_case_binding_v1(case_id) ON DELETE RESTRICT,
 version INTEGER NOT NULL CHECK(version>0),review_id UUID NOT NULL REFERENCES public.paid_assessment_standalone_review_v1(id) ON DELETE RESTRICT,
 candidate_json JSONB NOT NULL CHECK(jsonb_typeof(candidate_json)='object'),
 candidate_hash TEXT NOT NULL CHECK(candidate_hash~'^[0-9a-f]{64}$'),
 disclosure_json JSONB NOT NULL CHECK(jsonb_typeof(disclosure_json)='object'),
 author_id UUID NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(case_id,version),
 CHECK(candidate_json->>'candidateId' IS NOT DISTINCT FROM id::TEXT
 AND candidate_json->>'caseId' IS NOT DISTINCT FROM case_id::TEXT
 AND candidate_json->>'reviewId' IS NOT DISTINCT FROM review_id::TEXT
 AND candidate_json->>'authorId' IS NOT DISTINCT FROM author_id::TEXT)
);
CREATE TABLE public.paid_assessment_customer_delivery_event_v1(
 id UUID PRIMARY KEY,candidate_id UUID NOT NULL REFERENCES public.paid_assessment_customer_candidate_v1(id) ON DELETE RESTRICT,
 sequence INTEGER NOT NULL CHECK(sequence>0),request_id UUID NOT NULL UNIQUE,
 action TEXT NOT NULL CHECK(action IN ('APPROVED_INTERNAL','RELEASE_AUTHORIZED','DELIVERY_RECORDED','DELIVERY_OUTCOME_UNKNOWN')),
 actor_id UUID NOT NULL,event_json JSONB NOT NULL CHECK(jsonb_typeof(event_json)='object'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),UNIQUE(candidate_id,sequence),
 CHECK(event_json->>'action' IS NOT DISTINCT FROM action AND event_json->>'candidateId' IS NOT DISTINCT FROM candidate_id::TEXT
 AND event_json->>'actorId' IS NOT DISTINCT FROM actor_id::TEXT)
);
CREATE TRIGGER assessment_customer_candidate_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_customer_candidate_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_customer_delivery_event_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_customer_delivery_event_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
ALTER TABLE public.paid_assessment_customer_candidate_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_candidate_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_delivery_event_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_delivery_event_v1 FORCE ROW LEVEL SECURITY;
-- Default deny, intentionally NO policies/GRANT until exact package writer,
-- current source resolver and scoped release/event state machine are wired.
REVOKE ALL ON public.paid_assessment_customer_candidate_v1,public.paid_assessment_customer_delivery_event_v1 FROM PUBLIC;
