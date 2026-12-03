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
  status TEXT NOT NULL CHECK(status IN ('INTERNAL_REVIEW','RETURNED','INTERNALLY_APPROVED','SUPERSEDED')),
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
CREATE TRIGGER assessment_deliverable_artifact_immutable BEFORE UPDATE OR DELETE ON paid_assessment_deliverable_artifact_v1
  FOR EACH ROW EXECUTE FUNCTION prevent_assessment_deliverable_history_mutation();
CREATE TRIGGER assessment_deliverable_review_event_immutable BEFORE UPDATE OR DELETE ON paid_assessment_deliverable_review_event_v1
  FOR EACH ROW EXECUTE FUNCTION prevent_assessment_deliverable_history_mutation();
-- No grants: R6 role/ACL and customer release authority remain approval gates.
