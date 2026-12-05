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
-- No policies means deny by default for non-bypass roles. Add only reviewed
-- case/organization/actor policies together with the existing artifact/event
-- policies, using authenticated server transaction context + assignment.
REVOKE ALL ON public.paid_assessment_deliverable_storage_v1 FROM PUBLIC;
