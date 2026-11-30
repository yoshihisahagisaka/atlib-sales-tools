-- Candidate only. Do not apply to shared database before R6 approval.
CREATE TABLE paid_assessment_budget_draft_v1 (
  budget_id UUID NOT NULL,
  version INTEGER NOT NULL CHECK(version>0),
  owner_email TEXT NOT NULL CHECK(owner_email=btrim(lower(owner_email)) AND owner_email<>''),
  input_json JSONB NOT NULL CHECK(jsonb_typeof(input_json)='object'),
  input_hash TEXT NOT NULL CHECK(input_hash ~ '^[0-9a-f]{64}$'),
  copied_from_id UUID,
  copied_from_version INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(budget_id,version),
  CHECK((copied_from_id IS NULL)=(copied_from_version IS NULL)),
  FOREIGN KEY(copied_from_id,copied_from_version) REFERENCES paid_assessment_budget_draft_v1(budget_id,version) ON DELETE RESTRICT
);
CREATE INDEX assessment_budget_owner_current_idx ON paid_assessment_budget_draft_v1(owner_email,budget_id,version DESC);
CREATE FUNCTION prevent_assessment_budget_draft_mutation() RETURNS trigger LANGUAGE plpgsql AS $budget_immutable$
BEGIN
  RAISE EXCEPTION 'Assessment budget draft is append-only';
END;
$budget_immutable$;
CREATE TRIGGER assessment_budget_draft_immutable BEFORE UPDATE OR DELETE ON paid_assessment_budget_draft_v1
FOR EACH ROW EXECUTE FUNCTION prevent_assessment_budget_draft_mutation();
-- Grants: reconcile least privilege separately. No production changes here.
