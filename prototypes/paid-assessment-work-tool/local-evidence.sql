-- Candidate only; after case-access.sql and deliverable-review.sql.
-- Case-scoped evidence history, not an operational registry. Source bytes
-- remain in the authorized immutable source store, not copied to this ledger.
CREATE TABLE public.paid_assessment_local_evidence_revision_v1(
 case_id UUID NOT NULL REFERENCES public.paid_assessment_case_binding_v1(case_id) ON DELETE RESTRICT,
 evidence_id UUID NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),
 action TEXT NOT NULL CHECK(action IN ('RECORDED','CONFIRMED','REVOKED')),
 record_json JSONB,record_hash TEXT,actor_id UUID NOT NULL,recorded_at TIMESTAMPTZ NOT NULL,reason TEXT,
 PRIMARY KEY(case_id,evidence_id,revision),
 CHECK((action='REVOKED' AND record_json IS NULL AND record_hash IS NULL AND reason IS NOT NULL AND btrim(reason)<>'')
 OR (action IN ('RECORDED','CONFIRMED') AND record_json IS NOT NULL AND jsonb_typeof(record_json)='object' AND record_hash IS NOT NULL AND record_hash~'^[0-9a-f]{64}$' AND reason IS NULL)),
 CHECK(record_json IS NULL OR (record_json->>'caseId' IS NOT DISTINCT FROM case_id::TEXT AND record_json->>'id' IS NOT DISTINCT FROM evidence_id::TEXT AND record_json->>'version' IS NOT DISTINCT FROM revision::TEXT))
);
CREATE FUNCTION public.validate_assessment_local_evidence_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior public.paid_assessment_local_evidence_revision_v1%ROWTYPE;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-local-evidence:'||NEW.evidence_id::TEXT,0));
 SELECT * INTO prior FROM public.paid_assessment_local_evidence_revision_v1 WHERE case_id=NEW.case_id AND evidence_id=NEW.evidence_id ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND THEN
  IF NEW.revision<>1 OR NEW.action<>'RECORDED' OR NEW.record_json->>'kind' IS NULL OR NEW.record_json->>'kind' NOT IN ('OBSERVATION','UNKNOWN')
     OR NEW.record_json->>'recordedBy' IS DISTINCT FROM NEW.actor_id::TEXT OR NEW.record_json->>'confirmedBy' IS NOT NULL OR NEW.record_json->>'confirmedAt' IS NOT NULL
     THEN RAISE EXCEPTION 'Invalid local evidence origin';END IF;
 ELSE
  IF NEW.revision<>prior.revision+1 OR NEW.recorded_at<prior.recorded_at OR prior.action='REVOKED' THEN RAISE EXCEPTION 'Invalid local evidence revision';END IF;
  IF NEW.action='CONFIRMED' THEN
   IF prior.action<>'RECORDED' OR prior.record_json->>'kind' IS DISTINCT FROM 'OBSERVATION' OR NEW.record_json->>'kind' IS NULL OR NEW.record_json->>'kind' NOT IN ('FACT','EVIDENCE')
    OR NEW.record_json->>'confirmedBy' IS DISTINCT FROM NEW.actor_id::TEXT OR NEW.record_json->>'confirmedAt' IS NULL
    OR (NEW.record_json - ARRAY['version','kind','confirmedBy','confirmedAt']) IS DISTINCT FROM (prior.record_json - ARRAY['version','kind','confirmedBy','confirmedAt'])
    THEN RAISE EXCEPTION 'Invalid local evidence confirmation';END IF;
  ELSIF NEW.action<>'REVOKED' THEN RAISE EXCEPTION 'Invalid local evidence action';END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.validate_assessment_local_evidence_revision() FROM PUBLIC;
CREATE TRIGGER assessment_local_evidence_sequence BEFORE INSERT ON public.paid_assessment_local_evidence_revision_v1 FOR EACH ROW EXECUTE FUNCTION public.validate_assessment_local_evidence_revision();
CREATE TRIGGER assessment_local_evidence_immutable BEFORE UPDATE OR DELETE ON public.paid_assessment_local_evidence_revision_v1 FOR EACH ROW EXECUTE FUNCTION public.prevent_assessment_deliverable_history_mutation();
ALTER TABLE public.paid_assessment_local_evidence_revision_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paid_assessment_local_evidence_revision_v1 FORCE ROW LEVEL SECURITY;
CREATE POLICY assessment_local_evidence_read ON public.paid_assessment_local_evidence_revision_v1 FOR SELECT USING(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND current_setting('atlib.assessment_mode',true)='LOCAL' AND
 current_setting('atlib.assessment_permission',true) IN ('WORK_READ','EVIDENCE_RECORD','EVIDENCE_CONFIRM','EVIDENCE_REVOKE','EVIDENCE_REVIEW','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE'));
CREATE POLICY assessment_local_evidence_write ON public.paid_assessment_local_evidence_revision_v1 FOR INSERT WITH CHECK(
 case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID AND actor_id=NULLIF(current_setting('atlib.assessment_principal',true),'')::UUID AND current_setting('atlib.assessment_mode',true)='LOCAL' AND
 ((action='RECORDED' AND current_setting('atlib.assessment_permission',true)='EVIDENCE_RECORD') OR (action='CONFIRMED' AND current_setting('atlib.assessment_permission',true)='EVIDENCE_CONFIRM') OR (action='REVOKED' AND current_setting('atlib.assessment_permission',true)='EVIDENCE_REVOKE')));
REVOKE ALL ON public.paid_assessment_local_evidence_revision_v1 FROM PUBLIC;
