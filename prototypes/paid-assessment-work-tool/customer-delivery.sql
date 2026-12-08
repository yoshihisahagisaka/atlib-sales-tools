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
CREATE TABLE public.paid_assessment_customer_artifact_manifest_v1(
 candidate_id UUID NOT NULL REFERENCES public.paid_assessment_customer_candidate_v1(id) ON DELETE RESTRICT,
 artifact_id UUID NOT NULL REFERENCES public.paid_assessment_deliverable_artifact_v1(id) ON DELETE RESTRICT,
 role TEXT NOT NULL CHECK(role IN ('CUSTOMER_WORD_SOURCE','CUSTOMER_PDF_MASTER','CUSTOMER_EVIDENCE_BOOK')),
 review_payload_hash TEXT NOT NULL CHECK(review_payload_hash~'^[0-9a-f]{64}$'),
 disclosure_hash TEXT NOT NULL CHECK(disclosure_hash~'^[0-9a-f]{64}$'),
 artifact_sha256 TEXT NOT NULL CHECK(artifact_sha256~'^[0-9a-f]{64}$'),
 object_generation TEXT NOT NULL CHECK(object_generation~'^[1-9][0-9]{0,29}$'),
 PRIMARY KEY(candidate_id,role),UNIQUE(candidate_id,artifact_id)
);
CREATE FUNCTION public.validate_assessment_customer_delivery_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c public.paid_assessment_customer_candidate_v1%ROWTYPE;p public.paid_assessment_customer_delivery_event_v1%ROWTYPE;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-customer-candidate:'||NEW.candidate_id::TEXT,0));
 SELECT * INTO c FROM public.paid_assessment_customer_candidate_v1 WHERE id=NEW.candidate_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown customer candidate';END IF;
 SELECT * INTO p FROM public.paid_assessment_customer_delivery_event_v1 WHERE candidate_id=NEW.candidate_id ORDER BY sequence DESC LIMIT 1;
 IF p.id IS NULL THEN
  IF NEW.sequence<>1 OR NEW.action<>'APPROVED_INTERNAL' OR NEW.actor_id=c.author_id
   OR NEW.created_at<c.created_at
   OR (SELECT count(*) FROM public.paid_assessment_customer_artifact_manifest_v1 m WHERE m.candidate_id=c.id)<>3
   OR NEW.event_json->>'candidateHash' IS DISTINCT FROM c.candidate_hash
   OR NEW.event_json->>'disclosureReviewed' IS DISTINCT FROM 'true'
   OR NEW.event_json->>'visualQualityReviewed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Invalid customer approval';END IF;
 ELSE
  IF NEW.sequence<>p.sequence+1 OR NEW.created_at<p.created_at THEN RAISE EXCEPTION 'Invalid customer event order';END IF;
  IF p.action='APPROVED_INTERNAL' THEN
   IF NEW.action<>'RELEASE_AUTHORIZED' OR NEW.actor_id=c.author_id
    OR NEW.event_json->>'candidateHash' IS DISTINCT FROM c.candidate_hash
    OR NEW.event_json->>'recipientId' IS NULL OR NEW.event_json->>'method' IS NULL OR NEW.event_json->>'method' NOT IN ('AUTHORIZED_SECURE_TRANSFER','IN_PERSON')
    THEN RAISE EXCEPTION 'Invalid customer release authorization';END IF;
  ELSIF p.action='RELEASE_AUTHORIZED' THEN
   IF NEW.action NOT IN ('DELIVERY_RECORDED','DELIVERY_OUTCOME_UNKNOWN')
    OR NEW.actor_id<>p.actor_id OR NEW.event_json->>'candidateHash' IS DISTINCT FROM c.candidate_hash
    OR NEW.event_json->>'recipientId' IS DISTINCT FROM p.event_json->>'recipientId'
    OR NEW.event_json->>'method' IS DISTINCT FROM p.event_json->>'method'
    OR (NEW.action='DELIVERY_RECORDED' AND (
      NEW.event_json#>>'{evidence,kind}' IS DISTINCT FROM CASE p.event_json->>'method'
        WHEN 'AUTHORIZED_SECURE_TRANSFER' THEN 'SECURE_TRANSFER_RECEIPT'
        WHEN 'IN_PERSON' THEN 'IN_PERSON_ACKNOWLEDGEMENT' END
      OR NULLIF(btrim(NEW.event_json#>>'{evidence,id}'),'') IS NULL
      OR COALESCE(NEW.event_json#>>'{evidence,sha256}','') !~ '^[0-9a-f]{64}
    OR (NEW.action='DELIVERY_OUTCOME_UNKNOWN' AND NULLIF(NEW.event_json->>'reason','') IS NULL)
   THEN RAISE EXCEPTION 'Invalid customer delivery outcome';END IF;
  ELSE RAISE EXCEPTION 'Terminal customer delivery state';END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER assessment_customer_candidate_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_customer_candidate_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_customer_delivery_event_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_customer_delivery_event_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_customer_artifact_manifest_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_customer_artifact_manifest_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_customer_delivery_event_sequence BEFORE INSERT ON public.paid_assessment_customer_delivery_event_v1 FOR EACH ROW EXECUTE FUNCTION public.validate_assessment_customer_delivery_event();
ALTER TABLE public.paid_assessment_customer_candidate_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_candidate_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_delivery_event_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_delivery_event_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_artifact_manifest_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_artifact_manifest_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_customer_candidate_read ON public.paid_assessment_customer_candidate_v1 FOR SELECT USING(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND current_setting('atlib.assessment_mode',true)='LOCAL'
 AND current_setting('atlib.assessment_permission',true) IN ('DELIVERABLE_RECONCILE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RELEASE','DELIVERABLE_READ'));
CREATE POLICY assessment_customer_candidate_insert ON public.paid_assessment_customer_candidate_v1 FOR INSERT WITH CHECK(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND author_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID
 AND current_setting('atlib.assessment_mode',true)='LOCAL' AND current_setting('atlib.assessment_permission',true)='DELIVERABLE_RECONCILE');
CREATE POLICY assessment_customer_manifest_read ON public.paid_assessment_customer_artifact_manifest_v1 FOR SELECT USING(
 EXISTS(SELECT 1 FROM public.paid_assessment_customer_candidate_v1 c WHERE c.id=candidate_id));
CREATE POLICY assessment_customer_manifest_insert ON public.paid_assessment_customer_artifact_manifest_v1 FOR INSERT WITH CHECK(
 current_setting('atlib.assessment_mode',true)='LOCAL' AND current_setting('atlib.assessment_permission',true)='DELIVERABLE_RECONCILE' AND EXISTS(
  SELECT 1 FROM public.paid_assessment_customer_candidate_v1 c
  JOIN public.paid_assessment_deliverable_artifact_v1 a ON a.id=paid_assessment_customer_artifact_manifest_v1.artifact_id
  JOIN public.paid_assessment_deliverable_storage_v1 s ON s.artifact_id=a.id
  JOIN public.paid_assessment_standalone_artifact_command_v1 cmd ON cmd.artifact_id=a.id AND cmd.case_id=c.case_id
  WHERE c.id=paid_assessment_customer_artifact_manifest_v1.candidate_id AND a.source_case_id=c.case_id
  AND c.author_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID
  AND a.artifact_sha256=paid_assessment_customer_artifact_manifest_v1.artifact_sha256
  AND s.object_generation=paid_assessment_customer_artifact_manifest_v1.object_generation
  AND paid_assessment_customer_artifact_manifest_v1.review_payload_hash=c.candidate_json->>'reviewPayloadHash'
  AND paid_assessment_customer_artifact_manifest_v1.disclosure_hash=c.candidate_json->>'disclosureHash'
  AND cmd.purpose='CUSTOMER_CANDIDATE' AND cmd.review_payload_hash=paid_assessment_customer_artifact_manifest_v1.review_payload_hash
  AND cmd.disclosure_hash=paid_assessment_customer_artifact_manifest_v1.disclosure_hash
  AND a.id::TEXT=CASE paid_assessment_customer_artifact_manifest_v1.role
    WHEN 'CUSTOMER_WORD_SOURCE' THEN c.candidate_json#>>'{word,artifactId}'
    WHEN 'CUSTOMER_PDF_MASTER' THEN c.candidate_json#>>'{pdf,artifactId}'
    WHEN 'CUSTOMER_EVIDENCE_BOOK' THEN c.candidate_json#>>'{evidenceBook,artifactId}' END));
CREATE POLICY assessment_customer_event_read ON public.paid_assessment_customer_delivery_event_v1 FOR SELECT USING(
 EXISTS(SELECT 1 FROM public.paid_assessment_customer_candidate_v1 c WHERE c.id=candidate_id));
CREATE POLICY assessment_customer_event_insert ON public.paid_assessment_customer_delivery_event_v1 FOR INSERT WITH CHECK(
 actor_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID
 AND current_setting('atlib.assessment_mode',true)='LOCAL'
 AND EXISTS(SELECT 1 FROM public.paid_assessment_customer_candidate_v1 c
   WHERE c.id=paid_assessment_customer_delivery_event_v1.candidate_id
   AND c.case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID)
 AND ((action='APPROVED_INTERNAL' AND current_setting('atlib.assessment_permission',true)='DELIVERABLE_APPROVE_INTERNAL') OR
  (action IN ('RELEASE_AUTHORIZED','DELIVERY_RECORDED','DELIVERY_OUTCOME_UNKNOWN') AND current_setting('atlib.assessment_permission',true)='DELIVERABLE_RELEASE')));
REVOKE ALL ON FUNCTION public.validate_assessment_customer_delivery_event() FROM PUBLIC;
-- Policies define the accepted operation boundary, but no Runtime table grant
-- is issued in this unnumbered candidate. Individual migration/grant approval
-- remains required before staging mount.
REVOKE ALL ON public.paid_assessment_customer_candidate_v1,public.paid_assessment_customer_delivery_event_v1,
 public.paid_assessment_customer_artifact_manifest_v1 FROM PUBLIC;

      OR NEW.event_json->'deliveryRecorded' IS DISTINCT FROM 'true'::jsonb))
    OR (NEW.action='DELIVERY_OUTCOME_UNKNOWN' AND NULLIF(NEW.event_json->>'reason','') IS NULL)
   THEN RAISE EXCEPTION 'Invalid customer delivery outcome';END IF;
  ELSE RAISE EXCEPTION 'Terminal customer delivery state';END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER assessment_customer_candidate_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_customer_candidate_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_customer_delivery_event_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_customer_delivery_event_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_customer_artifact_manifest_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_customer_artifact_manifest_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_customer_delivery_event_sequence BEFORE INSERT ON public.paid_assessment_customer_delivery_event_v1 FOR EACH ROW EXECUTE FUNCTION public.validate_assessment_customer_delivery_event();
ALTER TABLE public.paid_assessment_customer_candidate_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_candidate_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_delivery_event_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_delivery_event_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_artifact_manifest_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_customer_artifact_manifest_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_customer_candidate_read ON public.paid_assessment_customer_candidate_v1 FOR SELECT USING(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND current_setting('atlib.assessment_mode',true)='LOCAL'
 AND current_setting('atlib.assessment_permission',true) IN ('DELIVERABLE_RECONCILE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RELEASE','DELIVERABLE_READ'));
CREATE POLICY assessment_customer_candidate_insert ON public.paid_assessment_customer_candidate_v1 FOR INSERT WITH CHECK(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND author_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID
 AND current_setting('atlib.assessment_mode',true)='LOCAL' AND current_setting('atlib.assessment_permission',true)='DELIVERABLE_RECONCILE');
CREATE POLICY assessment_customer_manifest_read ON public.paid_assessment_customer_artifact_manifest_v1 FOR SELECT USING(
 EXISTS(SELECT 1 FROM public.paid_assessment_customer_candidate_v1 c WHERE c.id=candidate_id));
CREATE POLICY assessment_customer_manifest_insert ON public.paid_assessment_customer_artifact_manifest_v1 FOR INSERT WITH CHECK(
 current_setting('atlib.assessment_mode',true)='LOCAL' AND current_setting('atlib.assessment_permission',true)='DELIVERABLE_RECONCILE' AND EXISTS(
  SELECT 1 FROM public.paid_assessment_customer_candidate_v1 c
  JOIN public.paid_assessment_deliverable_artifact_v1 a ON a.id=paid_assessment_customer_artifact_manifest_v1.artifact_id
  JOIN public.paid_assessment_deliverable_storage_v1 s ON s.artifact_id=a.id
  JOIN public.paid_assessment_standalone_artifact_command_v1 cmd ON cmd.artifact_id=a.id AND cmd.case_id=c.case_id
  WHERE c.id=paid_assessment_customer_artifact_manifest_v1.candidate_id AND a.source_case_id=c.case_id
  AND c.author_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID
  AND a.artifact_sha256=paid_assessment_customer_artifact_manifest_v1.artifact_sha256
  AND s.object_generation=paid_assessment_customer_artifact_manifest_v1.object_generation
  AND paid_assessment_customer_artifact_manifest_v1.review_payload_hash=c.candidate_json->>'reviewPayloadHash'
  AND paid_assessment_customer_artifact_manifest_v1.disclosure_hash=c.candidate_json->>'disclosureHash'
  AND cmd.purpose='CUSTOMER_CANDIDATE' AND cmd.review_payload_hash=paid_assessment_customer_artifact_manifest_v1.review_payload_hash
  AND cmd.disclosure_hash=paid_assessment_customer_artifact_manifest_v1.disclosure_hash
  AND a.id::TEXT=CASE paid_assessment_customer_artifact_manifest_v1.role
    WHEN 'CUSTOMER_WORD_SOURCE' THEN c.candidate_json#>>'{word,artifactId}'
    WHEN 'CUSTOMER_PDF_MASTER' THEN c.candidate_json#>>'{pdf,artifactId}'
    WHEN 'CUSTOMER_EVIDENCE_BOOK' THEN c.candidate_json#>>'{evidenceBook,artifactId}' END));
CREATE POLICY assessment_customer_event_read ON public.paid_assessment_customer_delivery_event_v1 FOR SELECT USING(
 EXISTS(SELECT 1 FROM public.paid_assessment_customer_candidate_v1 c WHERE c.id=candidate_id));
CREATE POLICY assessment_customer_event_insert ON public.paid_assessment_customer_delivery_event_v1 FOR INSERT WITH CHECK(
 actor_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID
 AND current_setting('atlib.assessment_mode',true)='LOCAL'
 AND EXISTS(SELECT 1 FROM public.paid_assessment_customer_candidate_v1 c
   WHERE c.id=paid_assessment_customer_delivery_event_v1.candidate_id
   AND c.case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID)
 AND ((action='APPROVED_INTERNAL' AND current_setting('atlib.assessment_permission',true)='DELIVERABLE_APPROVE_INTERNAL') OR
  (action IN ('RELEASE_AUTHORIZED','DELIVERY_RECORDED','DELIVERY_OUTCOME_UNKNOWN') AND current_setting('atlib.assessment_permission',true)='DELIVERABLE_RELEASE')));
REVOKE ALL ON FUNCTION public.validate_assessment_customer_delivery_event() FROM PUBLIC;
-- Policies define the accepted operation boundary, but no Runtime table grant
-- is issued in this unnumbered candidate. Individual migration/grant approval
-- remains required before staging mount.
REVOKE ALL ON public.paid_assessment_customer_candidate_v1,public.paid_assessment_customer_delivery_event_v1,
 public.paid_assessment_customer_artifact_manifest_v1 FROM PUBLIC;
