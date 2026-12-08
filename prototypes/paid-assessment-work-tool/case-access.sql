-- Candidate only. Local authorization/mapping, not a second FACTACT registry.
-- Apply only in disposable PG16 after existing diagnosis schema. No principals,
-- production role names, grants, migration number or real customer data.
CREATE TABLE public.paid_assessment_case_binding_v1(
  case_id UUID PRIMARY KEY REFERENCES public.it_management_diagnosis_case_v2(id) ON DELETE RESTRICT,
  -- Optional Core mapping. The existing Sales Tools case is the local identity.
  tenant_id UUID, organization_id UUID, service_id UUID, support_target_id UUID,
  CHECK(num_nonnulls(tenant_id,organization_id,service_id,support_target_id) IN (0,4)),
  revision INTEGER NOT NULL CHECK(revision>0), active BOOLEAN NOT NULL DEFAULT false,
  approved_by TEXT NOT NULL CHECK(btrim(approved_by)<>''), approved_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE public.paid_assessment_case_assignment_v1(
  case_id UUID NOT NULL REFERENCES public.paid_assessment_case_binding_v1(case_id) ON DELETE RESTRICT,
  principal_id UUID NOT NULL,
  issuer TEXT NOT NULL CHECK(issuer='https://accounts.google.com'),
  subject TEXT NOT NULL CHECK(length(subject) BETWEEN 1 AND 255),
  factact_actor_id UUID,
  permissions TEXT[] NOT NULL CHECK(cardinality(permissions)>0 AND
    permissions <@ ARRAY['WORK_READ','WORK_WRITE','EVIDENCE_RECORD','EVIDENCE_CONFIRM','EVIDENCE_REVOKE','EVIDENCE_REVIEW','DELIVERABLE_RESERVE','DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE','DELIVERABLE_READ','DELIVERABLE_RETURN','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_SUPERSEDE','DELIVERABLE_RELEASE']::TEXT[] AND array_position(permissions,NULL) IS NULL),
  effective_from TIMESTAMPTZ NOT NULL, effective_until TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ, approved_by TEXT NOT NULL CHECK(btrim(approved_by)<>''), approved_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(case_id,principal_id), UNIQUE(case_id,issuer,subject),
  CHECK(effective_until IS NULL OR effective_until>effective_from)
);
REVOKE ALL ON public.paid_assessment_case_binding_v1,public.paid_assessment_case_assignment_v1 FROM PUBLIC;
-- Security definer owned by approved non-runtime migration/authority owner.
-- Runtime gets only EXECUTE on this narrow lookup after review. Shared locks
-- serialize authority mutations until operation COMMIT, as in FACTACT scoped
-- authority commit-lock precedent. Grant issuance/revocation must be audited by
-- separate privileged workflow; runtime may not create or edit these rows.
CREATE FUNCTION public.resolve_paid_assessment_case_access(
  p_case UUID,p_issuer TEXT,p_subject TEXT,p_permission TEXT)
RETURNS TABLE(case_id UUID,tenant_id UUID,organization_id UUID,service_id UUID,support_target_id UUID,
  mapping_revision INTEGER,principal_id UUID,factact_actor_id UUID)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE b public.paid_assessment_case_binding_v1%ROWTYPE;
        a public.paid_assessment_case_assignment_v1%ROWTYPE;
BEGIN
  -- A failed second resolution must not leave a prior operation context usable.
  PERFORM set_config('atlib.assessment_case','',true);
  PERFORM set_config('atlib.assessment_principal','',true);
  PERFORM set_config('atlib.assessment_mapping_revision','',true);
  PERFORM set_config('atlib.assessment_permission','',true);
  PERFORM set_config('atlib.assessment_mode','',true);
  SELECT * INTO b FROM public.paid_assessment_case_binding_v1 x WHERE x.case_id=p_case AND x.active AND x.tenant_id IS NOT NULL FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO a FROM public.paid_assessment_case_assignment_v1 x
    WHERE x.case_id=p_case AND x.issuer=p_issuer AND x.subject=p_subject
      AND x.factact_actor_id IS NOT NULL AND p_permission=ANY(x.permissions) AND x.effective_from<=clock_timestamp()
      AND (x.effective_until IS NULL OR x.effective_until>clock_timestamp()) AND x.revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('atlib.assessment_case',b.case_id::TEXT,true);
  PERFORM set_config('atlib.assessment_principal',a.principal_id::TEXT,true);
  PERFORM set_config('atlib.assessment_mapping_revision',b.revision::TEXT,true);
  PERFORM set_config('atlib.assessment_permission',p_permission,true);
  PERFORM set_config('atlib.assessment_mode','CORE',true);
  RETURN QUERY SELECT b.case_id,b.tenant_id,b.organization_id,b.service_id,b.support_target_id,b.revision,a.principal_id,a.factact_actor_id;
END $$;
REVOKE ALL ON FUNCTION public.resolve_paid_assessment_case_access(UUID,TEXT,TEXT,TEXT) FROM PUBLIC;
-- No shared table policy or grant in this candidate. Storage FORCE RLS remains
-- default-deny. Add full table policies and role bindings only after real
-- preparation/handoff and artifact/event operation integration tests.

-- Standalone authorization is explicit and independent of Core mapping.
-- Separate entry point; a denied Core request must not fall back here.
CREATE FUNCTION public.resolve_local_paid_assessment_case_access(
  p_case UUID,p_issuer TEXT,p_subject TEXT,p_permission TEXT)
RETURNS TABLE(case_id UUID,tenant_id UUID,organization_id UUID,service_id UUID,support_target_id UUID,
  mapping_revision INTEGER,principal_id UUID,factact_actor_id UUID)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE b public.paid_assessment_case_binding_v1%ROWTYPE;
        a public.paid_assessment_case_assignment_v1%ROWTYPE;
BEGIN
  PERFORM set_config('atlib.assessment_case','',true);
  PERFORM set_config('atlib.assessment_principal','',true);
  PERFORM set_config('atlib.assessment_mapping_revision','',true);
  PERFORM set_config('atlib.assessment_permission','',true);
  PERFORM set_config('atlib.assessment_mode','',true);
  SELECT * INTO b FROM public.paid_assessment_case_binding_v1 x WHERE x.case_id=p_case AND x.active FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO a FROM public.paid_assessment_case_assignment_v1 x
    WHERE x.case_id=p_case AND x.issuer=p_issuer AND x.subject=p_subject
      AND p_permission=ANY(x.permissions) AND x.effective_from<=clock_timestamp()
      AND (x.effective_until IS NULL OR x.effective_until>clock_timestamp()) AND x.revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  -- The same physical case-row lock as the existing handoff/Preparation/
  -- Workspace mutators. Only after real assignment and operation resolution.
  -- The definer owns (or has approved lock privilege on) the shared case;
  -- runtime needs no blanket UPDATE grant to execute a formal source read.
  IF p_permission IN ('WORK_READ','EVIDENCE_REVIEW','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE') THEN
    PERFORM c.id FROM public.it_management_diagnosis_case_v2 c WHERE c.id=p_case FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
  END IF;
  -- Recipient authority follows the existing authorized physical case lock.
  -- FOR KEY SHARE would still require UPDATE privilege on the selected
  -- relations and would not block non-key changes (e.g. contact email).
  -- Lock the exact existing company/contact under the definer, only on
  -- RELEASE, without granting the runtime UPDATE on shared CRM tables.
  IF p_permission='DELIVERABLE_RELEASE' THEN
    PERFORM ct.id FROM public.it_management_diagnosis_case_v2 c
      JOIN public.company co ON co.id=c.company_id
      JOIN public.contact ct ON ct.id=c.contact_id AND ct.company_id=co.id
      WHERE c.id=p_case FOR SHARE OF co,ct;
    IF NOT FOUND THEN RETURN; END IF;
  END IF;
  PERFORM set_config('atlib.assessment_case',b.case_id::TEXT,true);
  PERFORM set_config('atlib.assessment_principal',a.principal_id::TEXT,true);
  PERFORM set_config('atlib.assessment_mapping_revision',b.revision::TEXT,true);
  PERFORM set_config('atlib.assessment_permission',p_permission,true);
  PERFORM set_config('atlib.assessment_mode','LOCAL',true);
  RETURN QUERY SELECT b.case_id,NULL::UUID,NULL::UUID,NULL::UUID,NULL::UUID,b.revision,a.principal_id,NULL::UUID;
END $$;
REVOKE ALL ON FUNCTION public.resolve_local_paid_assessment_case_access(UUID,TEXT,TEXT,TEXT) FROM PUBLIC;
