-- Candidate only; run after deliverable-review.sql in disposable PG16.
-- No migration number, grant, bucket creation, production authorization.
-- One immutable storage association per existing immutable artifact.
CREATE TABLE public.paid_assessment_deliverable_storage_v1 (
  artifact_id UUID PRIMARY KEY REFERENCES public.paid_assessment_deliverable_artifact_v1(id) ON DELETE RESTRICT,
  bucket TEXT NOT NULL CHECK (bucket ~ '^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$'),
  object_key TEXT NOT NULL CHECK (length(object_key) BETWEEN 1 AND 500),
  object_generation TEXT NOT NULL CHECK (object_generation ~ '^[1-9][0-9]{0,29}$'),
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 33554432),
  UNIQUE(bucket,object_key,object_generation),
  UNIQUE(bucket,object_key)
);
CREATE TRIGGER assessment_deliverable_storage_immutable BEFORE UPDATE OR DELETE
 ON public.paid_assessment_deliverable_storage_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
ALTER TABLE public.paid_assessment_deliverable_storage_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_storage_v1 FORCE ROW LEVEL SECURITY;
-- Operation policies are installed below. No runtime grants are installed.
REVOKE ALL ON public.paid_assessment_deliverable_storage_v1 FROM PUBLIC;

-- Reservation is committed before external upload. It is immutable; every
-- outcome is an append-only event and ambiguous writes require exact reconcile.
CREATE TABLE public.paid_assessment_deliverable_reservation_v1(
  id UUID PRIMARY KEY, case_id UUID NOT NULL REFERENCES public.paid_assessment_case_binding_v1(case_id) ON DELETE RESTRICT,
  artifact_id UUID NOT NULL, artifact_version INTEGER NOT NULL CHECK(artifact_version>0),
  format TEXT NOT NULL CHECK(format IN ('DOCX','PDF','PPTX','EVIDENCE_BOOK')),
  expected_sha256 TEXT NOT NULL CHECK(expected_sha256 ~ '^[0-9a-f]{64}$'),
  expected_size_bytes INTEGER NOT NULL CHECK(expected_size_bytes BETWEEN 1 AND 33554432),
  preparation_selection_hash TEXT NOT NULL CHECK(preparation_selection_hash ~ '^[0-9a-f]{64}$'),
  workspace_hash TEXT NOT NULL CHECK(workspace_hash ~ '^[0-9a-f]{64}$'),
  reserved_by_principal_id UUID NOT NULL, reserved_at TIMESTAMPTZ NOT NULL,
  UNIQUE(case_id,artifact_id,artifact_version,format)
);
CREATE TABLE public.paid_assessment_deliverable_reservation_event_v1(
  id UUID PRIMARY KEY,reservation_id UUID NOT NULL REFERENCES public.paid_assessment_deliverable_reservation_v1(id) ON DELETE RESTRICT,
  sequence INTEGER NOT NULL CHECK(sequence>0),action TEXT NOT NULL CHECK(action IN ('RESERVED','UPLOAD_CONFIRMED','RECONCILIATION_REQUIRED','RECONCILED')),
  actor_principal_id UUID NOT NULL,bucket TEXT,object_key TEXT,object_generation TEXT,size_bytes INTEGER,artifact_sha256 TEXT,created_at TIMESTAMPTZ NOT NULL,
  UNIQUE(reservation_id,sequence),CHECK((action IN ('RESERVED','RECONCILIATION_REQUIRED') AND bucket IS NULL AND object_key IS NULL AND object_generation IS NULL AND size_bytes IS NULL AND artifact_sha256 IS NULL)
    OR (action IN ('UPLOAD_CONFIRMED','RECONCILED') AND bucket IS NOT NULL AND object_key IS NOT NULL AND object_generation IS NOT NULL AND size_bytes IS NOT NULL AND artifact_sha256 IS NOT NULL))
);
CREATE FUNCTION public.validate_assessment_deliverable_reservation_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior_action TEXT; prior_sequence INTEGER; prior_at TIMESTAMPTZ;
  reservation public.paid_assessment_deliverable_reservation_v1%ROWTYPE;
  expected_key TEXT;
BEGIN
  -- Immutable rows need no UPDATE privilege for serialization. Shared protocol
  -- with the repository: same reservation UUID and namespace, xact lifetime.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-reservation:' || NEW.reservation_id::TEXT, 0));
  SELECT * INTO reservation FROM public.paid_assessment_deliverable_reservation_v1 WHERE id=NEW.reservation_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown deliverable reservation'; END IF;
  IF NEW.created_at < reservation.reserved_at THEN RAISE EXCEPTION 'Reservation event precedes reservation'; END IF;
  IF NEW.action IN ('UPLOAD_CONFIRMED','RECONCILED') THEN
    expected_key := 'assessment/v1/' || reservation.case_id::TEXT || '/' || reservation.artifact_id::TEXT ||
      '/v' || reservation.artifact_version::TEXT || '/' || lower(reservation.format) || '.' ||
      CASE reservation.format WHEN 'DOCX' THEN 'docx' WHEN 'PPTX' THEN 'pptx' ELSE 'pdf' END;
    IF NEW.object_key IS DISTINCT FROM expected_key OR NEW.artifact_sha256 IS DISTINCT FROM reservation.expected_sha256
       OR NEW.size_bytes IS DISTINCT FROM reservation.expected_size_bytes
       OR NEW.object_generation IS NULL OR NEW.object_generation !~ '^[1-9][0-9]{0,29}
    WHERE reservation_id=NEW.reservation_id ORDER BY sequence DESC LIMIT 1;
  IF prior_sequence IS NULL THEN
    IF NEW.sequence<>1 OR NEW.action<>'RESERVED' THEN RAISE EXCEPTION 'First reservation event must be RESERVED'; END IF;
    IF NEW.actor_principal_id<>reservation.reserved_by_principal_id THEN RAISE EXCEPTION 'Reservation actor mismatch'; END IF;
  ELSE
    IF NEW.sequence<>prior_sequence+1 THEN RAISE EXCEPTION 'Non-contiguous reservation event sequence'; END IF;
    IF NEW.created_at<prior_at THEN RAISE EXCEPTION 'Reservation event time must be monotonic'; END IF;
    IF prior_action IN ('UPLOAD_CONFIRMED','RECONCILED') THEN RAISE EXCEPTION 'Terminal reservation state'; END IF;
    IF prior_action='RECONCILIATION_REQUIRED' AND NEW.action<>'RECONCILED' THEN RAISE EXCEPTION 'Reservation requires exact reconciliation'; END IF;
    IF prior_action='RESERVED' AND NEW.action NOT IN ('UPLOAD_CONFIRMED','RECONCILIATION_REQUIRED','RECONCILED') THEN RAISE EXCEPTION 'Invalid reservation transition'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assessment_deliverable_reservation_event_sequence BEFORE INSERT ON public.paid_assessment_deliverable_reservation_event_v1
 FOR EACH ROW EXECUTE FUNCTION public.validate_assessment_deliverable_reservation_event();
CREATE TRIGGER assessment_deliverable_reservation_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_deliverable_reservation_v1
 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_deliverable_reservation_event_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_deliverable_reservation_event_v1
 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
ALTER TABLE public.paid_assessment_deliverable_reservation_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_reservation_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_reservation_event_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_reservation_event_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.paid_assessment_deliverable_reservation_v1,public.paid_assessment_deliverable_reservation_event_v1 FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_assessment_deliverable_reservation_event() FROM PUBLIC;

-- Candidate per-operation RLS. These policies are useful only with the trusted
-- transaction wrapper and a runtime role unable to issue arbitrary SQL or set
-- context directly. No role grants are included here.
ALTER TABLE public.paid_assessment_deliverable_artifact_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_artifact_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_review_event_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_review_event_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_artifact_read ON public.paid_assessment_deliverable_artifact_v1 FOR SELECT USING(
  source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_READ','DELIVERABLE_RETURN','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_SUPERSEDE','DELIVERABLE_RECONCILE','DELIVERABLE_GENERATE'));
CREATE POLICY assessment_artifact_insert ON public.paid_assessment_deliverable_artifact_v1 FOR INSERT WITH CHECK(
  source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND
  created_by_user_id=NULLIF(current_setting('atlib.assessment_principal',true),'') AND
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE'));
CREATE POLICY assessment_review_event_read ON public.paid_assessment_deliverable_review_event_v1 FOR SELECT USING(EXISTS(
  SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_review_event_insert ON public.paid_assessment_deliverable_review_event_v1 FOR INSERT WITH CHECK(
  actor_user_id=NULLIF(current_setting('atlib.assessment_principal',true),'') AND EXISTS(
    SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID) AND
  ((action='GENERATED' AND NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE')) OR
   (action='RETURNED' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RETURN') OR
   (action='APPROVED_INTERNAL' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_APPROVE_INTERNAL') OR
   (action='SUPERSEDED' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_SUPERSEDE')));
CREATE POLICY assessment_storage_read ON public.paid_assessment_deliverable_storage_v1 FOR SELECT USING(EXISTS(
  SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_storage_insert ON public.paid_assessment_deliverable_storage_v1 FOR INSERT WITH CHECK(
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE') AND EXISTS(
    SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_reservation_read ON public.paid_assessment_deliverable_reservation_v1 FOR SELECT USING(
  case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_RESERVE','DELIVERABLE_RECONCILE'));
CREATE POLICY assessment_reservation_insert ON public.paid_assessment_deliverable_reservation_v1 FOR INSERT WITH CHECK(
  case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND reserved_by_principal_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID AND
  NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RESERVE');
CREATE POLICY assessment_reservation_event_read ON public.paid_assessment_deliverable_reservation_event_v1 FOR SELECT USING(EXISTS(
  SELECT 1 FROM public.paid_assessment_deliverable_reservation_v1 r WHERE r.id=reservation_id AND r.case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_reservation_event_insert ON public.paid_assessment_deliverable_reservation_event_v1 FOR INSERT WITH CHECK(
  actor_principal_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID AND EXISTS(
    SELECT 1 FROM public.paid_assessment_deliverable_reservation_v1 r WHERE r.id=reservation_id AND r.case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID) AND
  ((action='RESERVED' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RESERVE') OR
   (action IN ('UPLOAD_CONFIRMED','RECONCILIATION_REQUIRED','RECONCILED') AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RECONCILE')));

       OR NEW.bucket IS NULL OR NEW.bucket !~ '^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]
    WHERE reservation_id=NEW.reservation_id ORDER BY sequence DESC LIMIT 1;
  IF prior_sequence IS NULL THEN
    IF NEW.sequence<>1 OR NEW.action<>'RESERVED' THEN RAISE EXCEPTION 'First reservation event must be RESERVED'; END IF;
  ELSE
    IF NEW.sequence<>prior_sequence+1 THEN RAISE EXCEPTION 'Non-contiguous reservation event sequence'; END IF;
    IF prior_action IN ('UPLOAD_CONFIRMED','RECONCILED') THEN RAISE EXCEPTION 'Terminal reservation state'; END IF;
    IF prior_action='RECONCILIATION_REQUIRED' AND NEW.action<>'RECONCILED' THEN RAISE EXCEPTION 'Reservation requires exact reconciliation'; END IF;
    IF prior_action='RESERVED' AND NEW.action NOT IN ('UPLOAD_CONFIRMED','RECONCILIATION_REQUIRED','RECONCILED') THEN RAISE EXCEPTION 'Invalid reservation transition'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assessment_deliverable_reservation_event_sequence BEFORE INSERT ON public.paid_assessment_deliverable_reservation_event_v1
 FOR EACH ROW EXECUTE FUNCTION public.validate_assessment_deliverable_reservation_event();
CREATE TRIGGER assessment_deliverable_reservation_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_deliverable_reservation_v1
 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_deliverable_reservation_event_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_deliverable_reservation_event_v1
 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
ALTER TABLE public.paid_assessment_deliverable_reservation_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_reservation_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_reservation_event_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_reservation_event_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.paid_assessment_deliverable_reservation_v1,public.paid_assessment_deliverable_reservation_event_v1 FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_assessment_deliverable_reservation_event() FROM PUBLIC;

-- Candidate per-operation RLS. These policies are useful only with the trusted
-- transaction wrapper and a runtime role unable to issue arbitrary SQL or set
-- context directly. No role grants are included here.
ALTER TABLE public.paid_assessment_deliverable_artifact_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_artifact_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_review_event_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_review_event_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_artifact_read ON public.paid_assessment_deliverable_artifact_v1 FOR SELECT USING(
  source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_READ','DELIVERABLE_RETURN','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_SUPERSEDE','DELIVERABLE_RECONCILE'));
CREATE POLICY assessment_artifact_insert ON public.paid_assessment_deliverable_artifact_v1 FOR INSERT WITH CHECK(
  source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND
  created_by_user_id=NULLIF(current_setting('atlib.assessment_principal',true),'') AND
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE'));
CREATE POLICY assessment_review_event_read ON public.paid_assessment_deliverable_review_event_v1 FOR SELECT USING(EXISTS(
  SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_review_event_insert ON public.paid_assessment_deliverable_review_event_v1 FOR INSERT WITH CHECK(
  actor_user_id=NULLIF(current_setting('atlib.assessment_principal',true),'') AND EXISTS(
    SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID) AND
  ((action='GENERATED' AND NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE')) OR
   (action='RETURNED' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RETURN') OR
   (action='APPROVED_INTERNAL' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_APPROVE_INTERNAL') OR
   (action='SUPERSEDED' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_SUPERSEDE')));
CREATE POLICY assessment_storage_read ON public.paid_assessment_deliverable_storage_v1 FOR SELECT USING(EXISTS(
  SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_storage_insert ON public.paid_assessment_deliverable_storage_v1 FOR INSERT WITH CHECK(
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE') AND EXISTS(
    SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_reservation_read ON public.paid_assessment_deliverable_reservation_v1 FOR SELECT USING(
  case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_RESERVE','DELIVERABLE_RECONCILE'));
CREATE POLICY assessment_reservation_insert ON public.paid_assessment_deliverable_reservation_v1 FOR INSERT WITH CHECK(
  case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND reserved_by_principal_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID AND
  NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RESERVE');
CREATE POLICY assessment_reservation_event_read ON public.paid_assessment_deliverable_reservation_event_v1 FOR SELECT USING(EXISTS(
  SELECT 1 FROM public.paid_assessment_deliverable_reservation_v1 r WHERE r.id=reservation_id AND r.case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_reservation_event_insert ON public.paid_assessment_deliverable_reservation_event_v1 FOR INSERT WITH CHECK(
  actor_principal_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID AND EXISTS(
    SELECT 1 FROM public.paid_assessment_deliverable_reservation_v1 r WHERE r.id=reservation_id AND r.case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID) AND
  ((action='RESERVED' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RESERVE') OR
   (action IN ('UPLOAD_CONFIRMED','RECONCILIATION_REQUIRED','RECONCILED') AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RECONCILE')));

    THEN RAISE EXCEPTION 'Reservation location mismatch'; END IF;
  END IF;
  SELECT action,sequence,created_at INTO prior_action,prior_sequence,prior_at FROM public.paid_assessment_deliverable_reservation_event_v1
    WHERE reservation_id=NEW.reservation_id ORDER BY sequence DESC LIMIT 1;
  IF prior_sequence IS NULL THEN
    IF NEW.sequence<>1 OR NEW.action<>'RESERVED' THEN RAISE EXCEPTION 'First reservation event must be RESERVED'; END IF;
  ELSE
    IF NEW.sequence<>prior_sequence+1 THEN RAISE EXCEPTION 'Non-contiguous reservation event sequence'; END IF;
    IF prior_action IN ('UPLOAD_CONFIRMED','RECONCILED') THEN RAISE EXCEPTION 'Terminal reservation state'; END IF;
    IF prior_action='RECONCILIATION_REQUIRED' AND NEW.action<>'RECONCILED' THEN RAISE EXCEPTION 'Reservation requires exact reconciliation'; END IF;
    IF prior_action='RESERVED' AND NEW.action NOT IN ('UPLOAD_CONFIRMED','RECONCILIATION_REQUIRED','RECONCILED') THEN RAISE EXCEPTION 'Invalid reservation transition'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assessment_deliverable_reservation_event_sequence BEFORE INSERT ON public.paid_assessment_deliverable_reservation_event_v1
 FOR EACH ROW EXECUTE FUNCTION public.validate_assessment_deliverable_reservation_event();
CREATE TRIGGER assessment_deliverable_reservation_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_deliverable_reservation_v1
 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_deliverable_reservation_event_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_deliverable_reservation_event_v1
 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
ALTER TABLE public.paid_assessment_deliverable_reservation_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_reservation_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_reservation_event_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_reservation_event_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.paid_assessment_deliverable_reservation_v1,public.paid_assessment_deliverable_reservation_event_v1 FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_assessment_deliverable_reservation_event() FROM PUBLIC;

-- Candidate per-operation RLS. These policies are useful only with the trusted
-- transaction wrapper and a runtime role unable to issue arbitrary SQL or set
-- context directly. No role grants are included here.
ALTER TABLE public.paid_assessment_deliverable_artifact_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_artifact_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_review_event_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_deliverable_review_event_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_artifact_read ON public.paid_assessment_deliverable_artifact_v1 FOR SELECT USING(
  source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_READ','DELIVERABLE_RETURN','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_SUPERSEDE','DELIVERABLE_RECONCILE'));
CREATE POLICY assessment_artifact_insert ON public.paid_assessment_deliverable_artifact_v1 FOR INSERT WITH CHECK(
  source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND
  created_by_user_id=NULLIF(current_setting('atlib.assessment_principal',true),'') AND
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE'));
CREATE POLICY assessment_review_event_read ON public.paid_assessment_deliverable_review_event_v1 FOR SELECT USING(EXISTS(
  SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_review_event_insert ON public.paid_assessment_deliverable_review_event_v1 FOR INSERT WITH CHECK(
  actor_user_id=NULLIF(current_setting('atlib.assessment_principal',true),'') AND EXISTS(
    SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID) AND
  ((action='GENERATED' AND NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE')) OR
   (action='RETURNED' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RETURN') OR
   (action='APPROVED_INTERNAL' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_APPROVE_INTERNAL') OR
   (action='SUPERSEDED' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_SUPERSEDE')));
CREATE POLICY assessment_storage_read ON public.paid_assessment_deliverable_storage_v1 FOR SELECT USING(EXISTS(
  SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_storage_insert ON public.paid_assessment_deliverable_storage_v1 FOR INSERT WITH CHECK(
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE') AND EXISTS(
    SELECT 1 FROM public.paid_assessment_deliverable_artifact_v1 a WHERE a.id=artifact_id AND a.source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_reservation_read ON public.paid_assessment_deliverable_reservation_v1 FOR SELECT USING(
  case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND
  NULLIF(current_setting('atlib.assessment_permission',true),'') IN ('DELIVERABLE_RESERVE','DELIVERABLE_RECONCILE'));
CREATE POLICY assessment_reservation_insert ON public.paid_assessment_deliverable_reservation_v1 FOR INSERT WITH CHECK(
  case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND reserved_by_principal_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID AND
  NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RESERVE');
CREATE POLICY assessment_reservation_event_read ON public.paid_assessment_deliverable_reservation_event_v1 FOR SELECT USING(EXISTS(
  SELECT 1 FROM public.paid_assessment_deliverable_reservation_v1 r WHERE r.id=reservation_id AND r.case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID));
CREATE POLICY assessment_reservation_event_insert ON public.paid_assessment_deliverable_reservation_event_v1 FOR INSERT WITH CHECK(
  actor_principal_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID AND EXISTS(
    SELECT 1 FROM public.paid_assessment_deliverable_reservation_v1 r WHERE r.id=reservation_id AND r.case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID) AND
  ((action='RESERVED' AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RESERVE') OR
   (action IN ('UPLOAD_CONFIRMED','RECONCILIATION_REQUIRED','RECONCILED') AND NULLIF(current_setting('atlib.assessment_permission',true),'')='DELIVERABLE_RECONCILE')));
