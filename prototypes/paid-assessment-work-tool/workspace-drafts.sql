-- Candidate only; outside migrations. Reconcile R6, migration number and grants before use.
CREATE TABLE paid_assessment_workspace_draft_v1 (
  id UUID PRIMARY KEY,
  source_case_id UUID NOT NULL REFERENCES it_management_diagnosis_case_v2(id) ON DELETE RESTRICT,
  handoff_id UUID NOT NULL REFERENCES paid_assessment_source_handoff_v2(id) ON DELETE RESTRICT,
  selection_id UUID NOT NULL REFERENCES paid_assessment_preparation_selection_v1(id) ON DELETE RESTRICT,
  selection_version INTEGER NOT NULL CHECK(selection_version>0),
  version INTEGER NOT NULL CHECK(version>0),
  draft_json JSONB NOT NULL CHECK(jsonb_typeof(draft_json)='object'),
  draft_hash TEXT NOT NULL CHECK(draft_hash ~ '^[0-9a-f]{64}$'),
  created_by_user_id TEXT NOT NULL CHECK(btrim(created_by_user_id)<>''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(handoff_id,version)
);
CREATE FUNCTION prevent_assessment_workspace_draft_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Assessment workspace draft is append-only';
END $$;
CREATE TRIGGER assessment_workspace_draft_immutable BEFORE UPDATE OR DELETE
  ON paid_assessment_workspace_draft_v1 FOR EACH ROW EXECUTE FUNCTION prevent_assessment_workspace_draft_mutation();
-- No runtime grants here. SELECT/INSERT only subject to R6 approval.
