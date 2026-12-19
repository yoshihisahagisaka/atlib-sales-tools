-- Candidate only; run after case-access.sql and deliverable-review.sql in disposable PG16.
CREATE TABLE public.paid_assessment_deliverable_reservation_v1(
 id UUID PRIMARY KEY,case_id UUID NOT NULL REFERENCES public.paid_assessment_case_binding_v1(case_id),artifact_id UUID NOT NULL,
 artifact_version INTEGER NOT NULL CHECK(artifact_version>0),format TEXT NOT NULL CHECK(format IN ('DOCX','PDF','PPTX','EVIDENCE_BOOK')),
 expected_sha256 TEXT NOT NULL CHECK(expected_sha256~'^[0-9a-f]{64}$'),expected_size_bytes INTEGER NOT NULL CHECK(expected_size_bytes BETWEEN 1 AND 33554432),
 preparation_selection_hash TEXT NOT NULL CHECK(preparation_selection_hash~'^[0-9a-f]{64}$'),workspace_hash TEXT NOT NULL CHECK(workspace_hash~'^[0-9a-f]{64}$'),
 reserved_by_principal_id UUID NOT NULL,reserved_at TIMESTAMPTZ NOT NULL,UNIQUE(case_id,artifact_id,artifact_version,format));
CREATE TABLE public.paid_assessment_deliverable_reservation_event_v1(
 id UUID PRIMARY KEY,reservation_id UUID NOT NULL REFERENCES public.paid_assessment_deliverable_reservation_v1(id),sequence INTEGER NOT NULL CHECK(sequence>0),
 action TEXT NOT NULL CHECK(action IN ('RESERVED','RECONCILIATION_REQUIRED','UPLOAD_CONFIRMED','FINALIZED')),actor_principal_id UUID NOT NULL,
 bucket TEXT,object_key TEXT,object_generation TEXT,size_bytes INTEGER,artifact_sha256 TEXT,created_at TIMESTAMPTZ NOT NULL,UNIQUE(reservation_id,sequence),
 CHECK((action IN ('RESERVED','RECONCILIATION_REQUIRED') AND bucket IS NULL AND object_key IS NULL AND object_generation IS NULL AND size_bytes IS NULL AND artifact_sha256 IS NULL) OR
 (action IN ('UPLOAD_CONFIRMED','FINALIZED') AND bucket IS NOT NULL AND object_key IS NOT NULL AND object_generation IS NOT NULL AND size_bytes IS NOT NULL AND artifact_sha256 IS NOT NULL)));
CREATE TABLE public.paid_assessment_deliverable_storage_v1(
 artifact_id UUID PRIMARY KEY REFERENCES public.paid_assessment_deliverable_artifact_v1(id),reservation_id UUID NOT NULL UNIQUE REFERENCES public.paid_assessment_deliverable_reservation_v1(id),
 bucket TEXT NOT NULL CHECK(bucket~'^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$'),object_key TEXT NOT NULL CHECK(length(object_key) BETWEEN 1 AND 500),
 object_generation TEXT NOT NULL CHECK(object_generation~'^[1-9][0-9]{0,29}$'),size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 33554432),UNIQUE(bucket,object_key,object_generation),UNIQUE(bucket,object_key));
ALTER TABLE public.paid_assessment_deliverable_artifact_v1 ADD COLUMN reservation_id UUID NOT NULL UNIQUE REFERENCES public.paid_assessment_deliverable_reservation_v1(id);

CREATE FUNCTION public.validate_assessment_deliverable_reservation_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p_action TEXT;p_sequence INTEGER;p_at TIMESTAMPTZ;r public.paid_assessment_deliverable_reservation_v1%ROWTYPE;expected_key TEXT;
 p_bucket TEXT;p_key TEXT;p_generation TEXT;p_size INTEGER;p_sha TEXT;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-reservation:'||NEW.reservation_id::TEXT,0));
 SELECT * INTO r FROM public.paid_assessment_deliverable_reservation_v1 WHERE id=NEW.reservation_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown deliverable reservation';END IF;
 IF NEW.created_at<r.reserved_at THEN RAISE EXCEPTION 'Reservation event time must be monotonic';END IF;
 IF NEW.action IN ('UPLOAD_CONFIRMED','FINALIZED') THEN
  expected_key:='assessment/v1/'||r.case_id::TEXT||'/'||r.artifact_id::TEXT||'/v'||r.artifact_version::TEXT||'/'||lower(r.format)||'.'||CASE r.format WHEN 'DOCX' THEN 'docx' WHEN 'PPTX' THEN 'pptx' ELSE 'pdf' END;
  IF NEW.object_key IS DISTINCT FROM expected_key OR NEW.artifact_sha256 IS DISTINCT FROM r.expected_sha256 OR NEW.size_bytes IS DISTINCT FROM r.expected_size_bytes
   OR NEW.object_generation IS NULL OR NEW.object_generation!~'^[1-9][0-9]{0,29}$' OR NEW.bucket IS NULL OR NEW.bucket!~'^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$' THEN RAISE EXCEPTION 'Reservation location mismatch';END IF;
 END IF;
 SELECT action,sequence,created_at,bucket,object_key,object_generation,size_bytes,artifact_sha256 INTO p_action,p_sequence,p_at,p_bucket,p_key,p_generation,p_size,p_sha FROM public.paid_assessment_deliverable_reservation_event_v1 WHERE reservation_id=NEW.reservation_id ORDER BY sequence DESC LIMIT 1;
 IF p_sequence IS NULL THEN
  IF NEW.sequence<>1 OR NEW.action<>'RESERVED' THEN RAISE EXCEPTION 'Invalid reservation origin';END IF;
  IF NEW.actor_principal_id<>r.reserved_by_principal_id THEN RAISE EXCEPTION 'Reservation actor mismatch';END IF;
 ELSE
  IF NEW.sequence<>p_sequence+1 THEN RAISE EXCEPTION 'Invalid reservation event order';END IF;
  IF NEW.created_at<p_at THEN RAISE EXCEPTION 'Reservation event time must be monotonic';END IF;
  IF p_action='RESERVED' AND NEW.action NOT IN ('RECONCILIATION_REQUIRED','UPLOAD_CONFIRMED') THEN RAISE EXCEPTION 'Invalid reservation transition';END IF;
  IF p_action='RECONCILIATION_REQUIRED' AND NEW.action<>'UPLOAD_CONFIRMED' THEN RAISE EXCEPTION 'Reservation requires reconciliation';END IF;
  IF p_action='UPLOAD_CONFIRMED' AND NEW.action<>'FINALIZED' THEN RAISE EXCEPTION 'Upload requires finalization';END IF;
  IF p_action='FINALIZED' THEN RAISE EXCEPTION 'Terminal reservation state';END IF;
  IF NEW.action='FINALIZED' THEN
   IF ROW(NEW.bucket,NEW.object_key,NEW.object_generation,NEW.size_bytes,NEW.artifact_sha256) IS DISTINCT FROM ROW(p_bucket,p_key,p_generation,p_size,p_sha) THEN RAISE EXCEPTION 'Finalization differs from confirmed generation';END IF;
   IF NOT EXISTS(SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a JOIN public.paid_assessment_deliverable_storage_v1 s ON s.artifact_id=a.id JOIN public.paid_assessment_deliverable_review_event_v1 e ON e.artifact_id=a.id AND e.sequence=1 AND e.action='GENERATED' WHERE a.reservation_id=r.id AND a.id=r.artifact_id AND a.source_case_id=r.case_id AND a.version=r.artifact_version AND a.format=r.format AND a.artifact_sha256=r.expected_sha256 AND a.preparation_selection_hash=r.preparation_selection_hash AND a.workspace_hash=r.workspace_hash AND a.created_by_user_id=r.reserved_by_principal_id::TEXT AND s.reservation_id=r.id AND s.bucket=NEW.bucket AND s.object_key=NEW.object_key AND s.object_generation=NEW.object_generation AND s.size_bytes=NEW.size_bytes) THEN RAISE EXCEPTION 'Finalization requires complete artifact';END IF;
  END IF;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER assessment_deliverable_reservation_event_sequence BEFORE INSERT ON public.paid_assessment_deliverable_reservation_event_v1 FOR EACH ROW EXECUTE FUNCTION public.validate_assessment_deliverable_reservation_event();
CREATE TRIGGER assessment_deliverable_storage_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_deliverable_storage_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_deliverable_reservation_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_deliverable_reservation_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_deliverable_reservation_event_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_deliverable_reservation_event_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
REVOKE ALL ON FUNCTION public.validate_assessment_deliverable_reservation_event() FROM PUBLIC;

ALTER TABLE public.paid_assessment_deliverable_artifact_v1 ENABLE ROW LEVEL SECURITY;ALTER TABLE public.paid_assessment_deliverable_artifact_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_review_event_v1 ENABLE ROW LEVEL SECURITY;ALTER TABLE public.paid_assessment_deliverable_review_event_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_storage_v1 ENABLE ROW LEVEL SECURITY;ALTER TABLE public.paid_assessment_deliverable_storage_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_reservation_v1 ENABLE ROW LEVEL SECURITY;ALTER TABLE public.paid_assessment_deliverable_reservation_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_reservation_event_v1 ENABLE ROW LEVEL SECURITY;ALTER TABLE public.paid_assessment_deliverable_reservation_event_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_artifact_read ON public.paid_assessment_deliverable_artifact_v1 FOR SELECT USING(source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE','DELIVERABLE_READ','DELIVERABLE_RETURN','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_SUPERSEDE','DELIVERABLE_RELEASE'));
CREATE POLICY assessment_artifact_insert ON public.paid_assessment_deliverable_artifact_v1 FOR INSERT WITH CHECK(source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RECONCILE' AND EXISTS(SELECT 1 FROM public.paid_assessment_deliverable_reservation_v1 r WHERE r.id=paid_assessment_deliverable_artifact_v1.reservation_id AND r.case_id=paid_assessment_deliverable_artifact_v1.source_case_id AND r.artifact_id=paid_assessment_deliverable_artifact_v1.id AND r.artifact_version=paid_assessment_deliverable_artifact_v1.version AND r.format=paid_assessment_deliverable_artifact_v1.format AND r.expected_sha256=paid_assessment_deliverable_artifact_v1.artifact_sha256 AND r.preparation_selection_hash=paid_assessment_deliverable_artifact_v1.preparation_selection_hash AND r.workspace_hash=paid_assessment_deliverable_artifact_v1.workspace_hash AND r.reserved_by_principal_id::TEXT=paid_assessment_deliverable_artifact_v1.created_by_user_id));
CREATE POLICY assessment_review_event_read ON public.paid_assessment_deliverable_review_event_v1 FOR SELECT USING(EXISTS(SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_review_event_insert ON public.paid_assessment_deliverable_review_event_v1 FOR INSERT WITH CHECK(
 EXISTS(SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a
 WHERE a.id=paid_assessment_deliverable_review_event_v1.artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID
 AND (
 (paid_assessment_deliverable_review_event_v1.action='GENERATED' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RECONCILE'
 AND EXISTS(SELECT 1 FROM public.paid_assessment_deliverable_reservation_v1 r WHERE r.id=a.reservation_id AND paid_assessment_deliverable_review_event_v1.actor_user_id=r.reserved_by_principal_id::TEXT))
 OR (paid_assessment_deliverable_review_event_v1.action='RETURNED' AND paid_assessment_deliverable_review_event_v1.actor_user_id=NULLIF(current_setting('atlib.assessment_principal',true),'') AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RETURN')
 OR (paid_assessment_deliverable_review_event_v1.action='APPROVED_INTERNAL' AND paid_assessment_deliverable_review_event_v1.actor_user_id=NULLIF(current_setting('atlib.assessment_principal',true),'') AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_APPROVE_INTERNAL')
 OR (paid_assessment_deliverable_review_event_v1.action='SUPERSEDED' AND paid_assessment_deliverable_review_event_v1.actor_user_id=NULLIF(current_setting('atlib.assessment_principal',true),'') AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_SUPERSEDE'))));
CREATE POLICY assessment_storage_read ON public.paid_assessment_deliverable_storage_v1 FOR SELECT USING(EXISTS(SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_storage_insert ON public.paid_assessment_deliverable_storage_v1 FOR INSERT WITH CHECK(NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RECONCILE' AND EXISTS(SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_reservation_read ON public.paid_assessment_deliverable_reservation_v1 FOR SELECT USING(case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_RESERVE','DELIVERABLE_RECONCILE'));
CREATE POLICY assessment_reservation_insert ON public.paid_assessment_deliverable_reservation_v1 FOR INSERT WITH CHECK(case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND reserved_by_principal_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RESERVE');
CREATE POLICY assessment_reservation_event_read ON public.paid_assessment_deliverable_reservation_event_v1 FOR SELECT USING(EXISTS(SELECT 1 FROM public.paid_assessment_deliverable_reservation_v1 r WHERE r.id=reservation_id AND r.case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_reservation_event_insert ON public.paid_assessment_deliverable_reservation_event_v1 FOR INSERT WITH CHECK(actor_principal_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID AND EXISTS(SELECT 1 FROM public.paid_assessment_deliverable_reservation_v1 r WHERE r.id=reservation_id AND r.case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID) AND ((action='RESERVED' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RESERVE') OR (action IN ('RECONCILIATION_REQUIRED','UPLOAD_CONFIRMED','FINALIZED') AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RECONCILE')));
REVOKE ALL ON public.paid_assessment_deliverable_artifact_v1,public.paid_assessment_deliverable_review_event_v1,public.paid_assessment_deliverable_storage_v1,public.paid_assessment_deliverable_reservation_v1,public.paid_assessment_deliverable_reservation_event_v1 FROM PUBLIC;
