-- Candidate SQL ONLY. Not in migrations/; do not apply to shared Staging or Production.
-- Reserve migration filename and reconcile R6 least-privilege manifest before promotion.
CREATE TABLE paid_assessment_work_pattern_revision_v1 (
  pattern_id TEXT NOT NULL CHECK (pattern_id ~ '^[A-Z0-9][A-Z0-9_-]{0,99}$'),
  revision INTEGER NOT NULL CHECK (revision > 0),
  pattern_json JSONB NOT NULL CHECK (jsonb_typeof(pattern_json) = 'object'),
  created_by_user_id TEXT NOT NULL CHECK (btrim(created_by_user_id) <> ''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(pattern_id, revision),
  CHECK ((pattern_json->>'id') IS NOT NULL AND pattern_json->>'id' = pattern_id),
  CHECK ((pattern_json->>'revision') IS NOT NULL AND pattern_json->>'revision' = revision::text)
);
CREATE FUNCTION prevent_assessment_work_pattern_revision_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Assessment work pattern revision is append-only';
END $$;
CREATE TRIGGER assessment_work_pattern_revision_immutable BEFORE UPDATE OR DELETE
  ON paid_assessment_work_pattern_revision_v1 FOR EACH ROW
  EXECUTE FUNCTION prevent_assessment_work_pattern_revision_mutation();
-- Grants intentionally deferred to shared R6 manifest. No grants to legacy runtime role here.
