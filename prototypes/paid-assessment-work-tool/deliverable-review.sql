-- Candidate only. No migration number, runtime grants or production authorization.
CREATE TABLE paid_assessment_deliverable_artifact_v1 (
  id UUID PRIMARY KEY,
  source_case_id UUID NOT NULL REFERENCES it_management_diagnosis_case_v2(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version>0),
  preparation_selection_id UUID NOT NULL REFERENCES paid_assessment_preparation_selection_v1(id) ON DELETE RESTRICT,
  preparation_selection_version INTEGER NOT NULL CHECK(preparation_selection_version>0),
  preparation_selection_hash TEXT NOT NULL CHECK(preparation_selection_hash ~ '^[0-9a-f]{64}$'),
  workspace_version INTEGER NOT NULL CHECK(workspace_version>0),
  workspace_hash TEXT NOT NULL CHECK(workspace_hash ~ '^[0-9a-f]{64}$'),
  evidence_review_hash TEXT CHECK(evidence_review_hash IS NULL OR evidence_review_hash ~ '^[0-9a-f]{64}$'),
  option_scenario_review_hash TEXT CHECK(option_scenario_review_hash IS NULL OR option_scenario_review_hash ~ '^[0-9a-f]{64}$'),
  format TEXT NOT NULL CHECK(format IN ('DOCX','PDF','PPTX','EVIDENCE_BOOK')),
  artifact_sha256 TEXT NOT NULL CHECK(artifact_sha256 ~ '^[0-9a-f]{64}$'),
  created_by_user_id TEXT NOT NULL CHECK(btrim(created_by_user_id)<>''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(source_case_id,version,format)
);
CREATE TABLE paid_assessment_deliverable_review_event_v1 (
  id UUID PRIMARY KEY,
  artifact_id UUID NOT NULL REFERENCES paid_assessment_deliverable_artifact_v1(id) ON DELETE RESTRICT,
  sequence INTEGER NOT NULL CHECK(sequence>0),
  action TEXT NOT NULL CHECK(action IN ('GENERATED','RETURNED','APPROVED_INTERNAL','SUPERSEDED')),
  actor_user_id TEXT NOT NULL CHECK(btrim(actor_user_id)<>''),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(artifact_id,sequence)
);
CREATE FUNCTION prevent_assessment_deliverable_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Assessment deliverable history is append-only'; END $$;
CREATE FUNCTION validate_assessment_deliverable_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE prior_action TEXT; prior_sequence INTEGER; evidence_hash TEXT; option_hash TEXT;
BEGIN
  -- Serialize event insertion for one immutable artifact. The application must
  -- insert artifact + GENERATED event, or one review event, in one transaction.
  SELECT evidence_review_hash,option_scenario_review_hash INTO evidence_hash,option_hash
    FROM paid_assessment_deliverable_artifact_v1 WHERE id=NEW.artifact_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown deliverable artifact'; END IF;
  SELECT action,sequence INTO prior_action,prior_sequence FROM paid_assessment_deliverable_review_event_v1
    WHERE artifact_id=NEW.artifact_id ORDER BY sequence DESC LIMIT 1;
  IF prior_sequence IS NULL THEN
    IF NEW.sequence<>1 OR NEW.action<>'GENERATED' THEN RAISE EXCEPTION 'First event must be GENERATED'; END IF;
  ELSE
    IF NEW.sequence<>prior_sequence+1 THEN RAISE EXCEPTION 'Non-contiguous deliverable event sequence'; END IF;
    IF prior_action='SUPERSEDED' THEN RAISE EXCEPTION 'Terminal deliverable state'; END IF;
    IF prior_action IN ('RETURNED','APPROVED_INTERNAL') AND NEW.action<>'SUPERSEDED' THEN RAISE EXCEPTION 'Only supersede may follow review result'; END IF;
    IF NEW.action='GENERATED' THEN RAISE EXCEPTION 'GENERATED may occur only once'; END IF;
    IF NEW.action='RETURNED' AND (NEW.reason IS NULL OR btrim(NEW.reason)='') THEN RAISE EXCEPTION 'Return reason required'; END IF;
    IF NEW.action='APPROVED_INTERNAL' AND (evidence_hash IS NULL OR option_hash IS NULL) THEN RAISE EXCEPTION 'Review hashes required'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assessment_deliverable_event_sequence BEFORE INSERT ON paid_assessment_deliverable_review_event_v1
  FOR EACH ROW EXECUTE FUNCTION validate_assessment_deliverable_event();
CREATE TRIGGER assessment_deliverable_artifact_immutable BEFORE UPDATE OR DELETE ON paid_assessment_deliverable_artifact_v1
  FOR EACH ROW EXECUTE FUNCTION prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_deliverable_review_event_immutable BEFORE UPDATE OR DELETE ON paid_assessment_deliverable_review_event_v1
  FOR EACH ROW EXECUTE FUNCTION prevent_assessment_deliverable_history_mutation();
-- No grants: R6 role/ACL and customer release authority remain approval gates.
