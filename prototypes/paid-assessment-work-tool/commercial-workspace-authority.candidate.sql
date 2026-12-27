-- Unnumbered forward-only candidate; do not change 042–054 or execute against production.
-- Execution wrapper must verify the reviewed baseline, pre-created narrow authority group/login,
-- role attributes, cross-DB isolation, effective grants and a current capacity/backup gate.
-- All statements form one atomic migration transaction in the existing operator pattern.
CREATE OR REPLACE FUNCTION public.resolve_local_paid_assessment_case_access(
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
  SELECT * INTO b FROM public.paid_assessment_case_binding_v1 x WHERE x.case_id=p_case AND x.active
    AND num_nonnulls(x.tenant_id,x.organization_id,x.service_id,x.support_target_id)=0 FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO a FROM public.paid_assessment_case_assignment_v1 x
    WHERE x.case_id=p_case AND x.issuer=p_issuer AND x.subject=p_subject
      AND x.factact_actor_id IS NULL AND p_permission=ANY(x.permissions) AND x.effective_from<=clock_timestamp()
      AND (x.effective_until IS NULL OR x.effective_until>clock_timestamp()) AND x.revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  -- The same physical case-row lock as the existing handoff/Preparation/
  -- Workspace mutators. Only after real assignment and operation resolution.
  -- The definer owns (or has approved lock privilege on) the shared case;
  -- runtime needs no blanket UPDATE grant to execute a formal source read.
  IF p_permission IN ('WORK_READ','WORK_WRITE','EVIDENCE_REVIEW','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE') THEN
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

-- Preserve all old SELECT policies and extend only the local WORK_WRITE context.
CREATE POLICY assessment_workspace_author_read ON public.paid_assessment_workspace_draft_v1
FOR SELECT TO sales_tools_assessment_runtime USING(
  source_case_id=NULLIF(pg_catalog.current_setting('atlib.assessment_case',true),'')::UUID
  AND pg_catalog.current_setting('atlib.assessment_mode',true)='LOCAL'
  AND pg_catalog.current_setting('atlib.assessment_permission',true)='WORK_WRITE');
CREATE POLICY assessment_workspace_author_insert ON public.paid_assessment_workspace_draft_v1
FOR INSERT TO sales_tools_assessment_runtime WITH CHECK(
  source_case_id=NULLIF(pg_catalog.current_setting('atlib.assessment_case',true),'')::UUID
  AND created_by_user_id=pg_catalog.current_setting('atlib.assessment_principal',true)
  AND pg_catalog.current_setting('atlib.assessment_mode',true)='LOCAL'
  AND pg_catalog.current_setting('atlib.assessment_permission',true)='WORK_WRITE'
  AND EXISTS(SELECT 1 FROM public.paid_assessment_source_handoff_v2 h
    JOIN public.paid_assessment_preparation_selection_v1 s ON s.handoff_id=h.id AND s.source_case_id=h.source_case_id
    WHERE h.id=paid_assessment_workspace_draft_v1.handoff_id
      AND h.source_case_id=paid_assessment_workspace_draft_v1.source_case_id
      AND s.id=paid_assessment_workspace_draft_v1.selection_id
      AND s.version=paid_assessment_workspace_draft_v1.selection_version
      AND NOT EXISTS(SELECT 1 FROM public.paid_assessment_source_handoff_v2 h2
        WHERE h2.source_case_id=h.source_case_id AND h2.version>h.version)
      AND NOT EXISTS(SELECT 1 FROM public.paid_assessment_preparation_selection_v1 s2
        WHERE s2.handoff_id=s.handoff_id AND s2.version>s.version)));
GRANT INSERT ON public.paid_assessment_workspace_draft_v1 TO sales_tools_assessment_runtime;

-- No online Runtime credential may invoke the authority command. First commercial
-- operation uses the distinct Owner-operated, restricted login; the same operator
-- route is used for subsequent assignments, not the migration or postgres login.
CREATE TABLE public.paid_assessment_authority_event_v1(
  request_id UUID PRIMARY KEY,
  case_id UUID NOT NULL REFERENCES public.paid_assessment_case_binding_v1(case_id) ON DELETE RESTRICT,
  principal_id UUID NOT NULL,
  operator_login NAME NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('GRANT','REVOKE')),
  request_json JSONB NOT NULL CHECK(jsonb_typeof(request_json)='object'),
  prior_assignment JSONB,
  resulting_assignment JSONB NOT NULL CHECK(jsonb_typeof(resulting_assignment)='object'),
  mapping_revision INTEGER NOT NULL CHECK(mapping_revision>0),
  recorded_at TIMESTAMPTZ NOT NULL
);
CREATE FUNCTION public.prevent_assessment_authority_event_mutation()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Assessment authority event is append-only'; END $$;
CREATE TRIGGER assessment_authority_event_immutable BEFORE UPDATE OR DELETE
ON public.paid_assessment_authority_event_v1 FOR EACH ROW
EXECUTE FUNCTION public.prevent_assessment_authority_event_mutation();

CREATE FUNCTION public.manage_local_paid_assessment_assignment_v1(
  p_request UUID,p_case UUID,p_action TEXT,p_subject TEXT,p_permissions TEXT[],
  p_effective_until TIMESTAMPTZ,p_expected_revision INTEGER,p_reason TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET timezone='UTC' AS $$
DECLARE
  b public.paid_assessment_case_binding_v1%ROWTYPE;
  a public.paid_assessment_case_assignment_v1%ROWTYPE;
  e public.paid_assessment_authority_event_v1%ROWTYPE;
  before_row JSONB;
  perms TEXT[];
  request_body JSONB;
  at_time TIMESTAMPTZ;
  new_revision INTEGER;
  has_binding BOOLEAN;
BEGIN
  IF session_user<>'sales_tools_assessment_authority_login'
     OR NOT pg_catalog.pg_has_role(session_user,'sales_tools_assessment_authority_admin','MEMBER') THEN
    RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_OPERATOR_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_request IS NULL OR p_case IS NULL OR p_action IS NULL OR p_action NOT IN ('GRANT','REVOKE')
    OR p_subject IS NULL OR length(p_subject) NOT BETWEEN 1 AND 255 OR btrim(p_subject)<>p_subject
    OR p_expected_revision IS NULL OR p_expected_revision<0 OR p_expected_revision>=2147483647
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_COMMAND_INVALID' USING ERRCODE='22023';
  END IF;
  IF p_action='GRANT' THEN
    IF p_permissions IS NULL OR cardinality(p_permissions) NOT BETWEEN 1 AND 14
       OR array_position(p_permissions,NULL) IS NOT NULL
       OR NOT (p_permissions <@ ARRAY['WORK_READ','WORK_WRITE','EVIDENCE_RECORD','EVIDENCE_CONFIRM','EVIDENCE_REVOKE','EVIDENCE_REVIEW','DELIVERABLE_RESERVE','DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE','DELIVERABLE_READ','DELIVERABLE_RETURN','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_SUPERSEDE','DELIVERABLE_RELEASE']::TEXT[])
       OR p_effective_until IS NULL OR NOT isfinite(p_effective_until) THEN
      RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_COMMAND_INVALID' USING ERRCODE='22023';
    END IF;
    SELECT array_agg(DISTINCT x ORDER BY x) INTO perms FROM unnest(p_permissions) x;
    IF cardinality(perms)<>cardinality(p_permissions) THEN
      RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_COMMAND_INVALID' USING ERRCODE='22023';
    END IF;
  ELSE
    IF p_permissions IS NOT NULL OR p_effective_until IS NOT NULL THEN
      RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_COMMAND_INVALID' USING ERRCODE='22023';
    END IF;
  END IF;
  request_body:=jsonb_build_object('caseId',p_case,'action',p_action,'subject',p_subject,
    'permissions',perms,'effectiveUntil',p_effective_until,'expectedRevision',p_expected_revision,'reason',btrim(p_reason));
  -- All commands for a case serialize, including initial binding; existing
  -- resolver holds a SHARE lock on binding and assignment until commit.
  PERFORM pg_advisory_xact_lock(hashtextextended('assessment-authority:'||p_case::TEXT,0));
  SELECT * INTO e FROM public.paid_assessment_authority_event_v1 WHERE request_id=p_request;
  IF FOUND THEN
    IF e.request_json<>request_body OR e.operator_login<>session_user THEN
      RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_REQUEST_CONFLICT' USING ERRCODE='23505';
    END IF;
    RETURN jsonb_build_object('requestId',e.request_id,'principalId',e.principal_id,
      'revision',e.mapping_revision,'action',e.action,'replay',true);
  END IF;
  at_time:=clock_timestamp();
  IF p_action='GRANT' AND p_effective_until<=at_time THEN
    RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_EXPIRED' USING ERRCODE='22023';
  END IF;
  SELECT * INTO b FROM public.paid_assessment_case_binding_v1 WHERE case_id=p_case FOR UPDATE;
  has_binding:=FOUND;
  IF NOT has_binding THEN
    IF p_action<>'GRANT' OR p_expected_revision<>0 THEN
      RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_REVISION_CONFLICT' USING ERRCODE='40001';
    END IF;
    -- Only an existing Sales Tools case; eligibility/preparation is separately
    -- verified by existing server repositories every time, not by this command.
    IF NOT EXISTS(SELECT 1 FROM public.it_management_diagnosis_case_v2 WHERE id=p_case) THEN
      RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_CASE_NOT_FOUND' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.paid_assessment_case_binding_v1(case_id,revision,active,approved_by,approved_at)
      VALUES(p_case,1,true,session_user::TEXT,at_time) RETURNING * INTO b;
    new_revision:=1;
  ELSE
    IF NOT b.active OR num_nonnulls(b.tenant_id,b.organization_id,b.service_id,b.support_target_id)<>0
       OR b.revision<>p_expected_revision THEN
      RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_REVISION_CONFLICT' USING ERRCODE='40001';
    END IF;
    new_revision:=b.revision+1;
  END IF;
  SELECT * INTO a FROM public.paid_assessment_case_assignment_v1
    WHERE case_id=p_case AND issuer='https://accounts.google.com' AND subject=p_subject FOR UPDATE;
  IF FOUND THEN
    IF a.factact_actor_id IS NOT NULL THEN RAISE EXCEPTION 'ASSESSMENT_LOCAL_AUTHORITY_REQUIRED' USING ERRCODE='42501'; END IF;
    before_row:=to_jsonb(a);
    IF p_action='REVOKE' THEN
      IF a.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_ALREADY_REVOKED' USING ERRCODE='22023'; END IF;
      UPDATE public.paid_assessment_case_assignment_v1 SET revoked_at=at_time,approved_by=session_user::TEXT,approved_at=at_time
        WHERE case_id=p_case AND principal_id=a.principal_id RETURNING * INTO a;
    ELSE
      IF a.revoked_at IS NULL AND (a.effective_until IS NULL OR a.effective_until>at_time) THEN
        RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_ACTIVE_ASSIGNMENT_EXISTS' USING ERRCODE='22023';
      END IF;
      UPDATE public.paid_assessment_case_assignment_v1 SET permissions=perms,effective_from=at_time,
        effective_until=p_effective_until,revoked_at=NULL,approved_by=session_user::TEXT,approved_at=at_time
        WHERE case_id=p_case AND principal_id=a.principal_id RETURNING * INTO a;
    END IF;
  ELSE
    IF p_action<>'GRANT' THEN RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_ASSIGNMENT_NOT_FOUND' USING ERRCODE='22023'; END IF;
    INSERT INTO public.paid_assessment_case_assignment_v1
      (case_id,principal_id,issuer,subject,permissions,effective_from,effective_until,approved_by,approved_at)
      VALUES(p_case,pg_catalog.gen_random_uuid(),'https://accounts.google.com',p_subject,perms,at_time,p_effective_until,session_user::TEXT,at_time)
      RETURNING * INTO a;
  END IF;
  IF has_binding THEN
    UPDATE public.paid_assessment_case_binding_v1 SET revision=new_revision,
      approved_by=session_user::TEXT,approved_at=at_time WHERE case_id=p_case;
  END IF;
  INSERT INTO public.paid_assessment_authority_event_v1
    (request_id,case_id,principal_id,operator_login,action,request_json,prior_assignment,resulting_assignment,mapping_revision,recorded_at)
    VALUES(p_request,p_case,a.principal_id,session_user,p_action,request_body,before_row,to_jsonb(a),new_revision,at_time);
  RETURN jsonb_build_object('requestId',p_request,'principalId',a.principal_id,'revision',new_revision,'action',p_action,'replay',false);
END $$;

REVOKE ALL ON TABLE public.paid_assessment_authority_event_v1 FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_assessment_authority_event_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.manage_local_paid_assessment_assignment_v1(UUID,UUID,TEXT,TEXT,TEXT[],TIMESTAMPTZ,INTEGER,TEXT) FROM PUBLIC;
DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['sales_tools_app','sales_tools_runtime','sales_tools_assessment_runtime','sales_tools_assessment_login',
    'sales_tools_assessment_authority_admin','sales_tools_assessment_authority_login'] LOOP
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.paid_assessment_authority_event_v1 FROM %I',r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.prevent_assessment_authority_event_mutation() FROM %I',r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.manage_local_paid_assessment_assignment_v1(UUID,UUID,TEXT,TEXT,TEXT[],TIMESTAMPTZ,INTEGER,TEXT) FROM %I',r);
    END IF;
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.manage_local_paid_assessment_assignment_v1(UUID,UUID,TEXT,TEXT,TEXT[],TIMESTAMPTZ,INTEGER,TEXT)
TO sales_tools_assessment_authority_admin;
-- Default-ACL drift must not grant a third principal; abort the enclosing migration.
DO $$
DECLARE f REGPROCEDURE:='public.manage_local_paid_assessment_assignment_v1(uuid,uuid,text,text,text[],timestamptz,integer,text)'::REGPROCEDURE;
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_roles WHERE rolname IN ('sales_tools_assessment_authority_admin','sales_tools_assessment_authority_login')
       AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication
       AND rolcanlogin=(rolname='sales_tools_assessment_authority_login'))<>2 OR
     EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m
       WHERE (m.member='sales_tools_assessment_authority_admin'::REGROLE::OID
          OR (m.member='sales_tools_assessment_authority_login'::REGROLE::OID
             AND (m.roleid<>'sales_tools_assessment_authority_admin'::REGROLE::OID OR m.admin_option)))) OR
     EXISTS(SELECT 1 FROM pg_catalog.pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.oid=f AND (a.grantee NOT IN (p.proowner,'sales_tools_assessment_authority_admin'::REGROLE::OID)
      OR (a.grantee<>p.proowner AND a.is_grantable))) OR
     EXISTS(SELECT 1 FROM pg_catalog.pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
       WHERE c.oid='public.paid_assessment_authority_event_v1'::REGCLASS AND a.grantee<>c.relowner) OR
     NOT has_function_privilege('sales_tools_assessment_authority_login',f,'EXECUTE') OR
     has_function_privilege('sales_tools_assessment_login',f,'EXECUTE') OR
     pg_has_role('sales_tools_assessment_authority_login','sales_tools_assessment_runtime','MEMBER') OR
     pg_has_role('sales_tools_assessment_login','sales_tools_assessment_authority_admin','MEMBER') OR
     has_table_privilege('sales_tools_assessment_login','public.paid_assessment_workspace_draft_v1','UPDATE,DELETE,TRUNCATE') OR
     has_schema_privilege('sales_tools_assessment_authority_login','public','CREATE') OR
     has_table_privilege('sales_tools_assessment_authority_login','public.paid_assessment_case_assignment_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR
     has_table_privilege('sales_tools_assessment_authority_login','public.paid_assessment_case_binding_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR
     has_table_privilege('sales_tools_assessment_authority_login','public.paid_assessment_authority_event_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
    RAISE EXCEPTION 'ASSESSMENT_AUTHORITY_ACL_MISMATCH';
  END IF;
END $$;

-- Commercial PDF only: preserve historical 045 bytes and append the forward change here.
CREATE OR REPLACE FUNCTION public.validate_assessment_deliverable_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE prior_action TEXT; prior_sequence INTEGER; prior_created_at TIMESTAMPTZ;
  evidence_hash TEXT; option_hash TEXT; generated_by TEXT; generated_at TIMESTAMPTZ;
BEGIN
  -- Serialize event insertion for one immutable artifact. The application must
  -- insert artifact + GENERATED event, or one review event, in one transaction.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-artifact:' || NEW.artifact_id::TEXT, 0));
  SELECT evidence_review_hash,option_scenario_review_hash,created_by_user_id,created_at
    INTO evidence_hash,option_hash,generated_by,generated_at
    FROM public.paid_assessment_deliverable_artifact_v1 WHERE id=NEW.artifact_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown deliverable artifact'; END IF;
  SELECT action,sequence,created_at INTO prior_action,prior_sequence,prior_created_at FROM public.paid_assessment_deliverable_review_event_v1
    WHERE artifact_id=NEW.artifact_id ORDER BY sequence DESC LIMIT 1;
  IF prior_sequence IS NULL THEN
    IF NEW.sequence<>1 OR NEW.action<>'GENERATED' THEN RAISE EXCEPTION 'First event must be GENERATED'; END IF;
    IF NEW.actor_user_id<>generated_by OR NEW.created_at<>generated_at THEN RAISE EXCEPTION 'Generated event must match artifact actor and time'; END IF;
  ELSE
    IF NEW.sequence<>prior_sequence+1 THEN RAISE EXCEPTION 'Non-contiguous deliverable event sequence'; END IF;
    IF NEW.created_at<prior_created_at THEN RAISE EXCEPTION 'Deliverable event time must be monotonic'; END IF;
    IF prior_action='SUPERSEDED' THEN RAISE EXCEPTION 'Terminal deliverable state'; END IF;
    IF prior_action IN ('RETURNED','APPROVED_INTERNAL') AND NEW.action<>'SUPERSEDED' THEN RAISE EXCEPTION 'Only supersede may follow review result'; END IF;
    IF NEW.action='GENERATED' THEN RAISE EXCEPTION 'GENERATED may occur only once'; END IF;
    IF NEW.action='RETURNED' AND (NEW.reason IS NULL OR btrim(NEW.reason)='') THEN RAISE EXCEPTION 'Return reason required'; END IF;
    IF NEW.action='APPROVED_INTERNAL' AND (evidence_hash IS NULL OR option_hash IS NULL) THEN RAISE EXCEPTION 'Review hashes required'; END IF;
    IF NEW.action='APPROVED_INTERNAL' AND lower(btrim(NEW.actor_user_id))=lower(btrim(generated_by)) THEN
      IF pg_catalog.current_setting('atlib.assessment_mode',true) IS DISTINCT FROM 'LOCAL'
         OR pg_catalog.current_setting('atlib.assessment_permission',true) IS DISTINCT FROM 'DELIVERABLE_APPROVE_INTERNAL'
         OR pg_catalog.current_setting('atlib.assessment_principal',true) IS DISTINCT FROM NEW.actor_user_id
         OR NEW.reason IS NULL OR char_length(NEW.reason)>2000
         OR left(NEW.reason,char_length('顧客向けPDFの内容・開示範囲・表示を確認済み / SELF_APPROVAL: '))<>'顧客向けPDFの内容・開示範囲・表示を確認済み / SELF_APPROVAL: '
         OR substring(NEW.reason FROM char_length('顧客向けPDFの内容・開示範囲・表示を確認済み / SELF_APPROVAL: ')+1) !~ '[^[:space:]]'
         OR NOT EXISTS(SELECT 1 FROM public.paid_assessment_standalone_artifact_command_v1 m
           WHERE m.artifact_id=NEW.artifact_id AND m.case_id::TEXT=pg_catalog.current_setting('atlib.assessment_case',true)
             AND m.author_id::TEXT=generated_by AND m.format='PDF' AND m.purpose='CUSTOMER_CANDIDATE'
             AND m.derivation_json->>'format'='PDF' AND m.derivation_json->>'source'='CUSTOMER_REPORT'
             AND m.derivation_json->>'renderer'='HTML_PLAYWRIGHT_V1') THEN
        RAISE EXCEPTION 'Deliverable author cannot approve own artifact without authorized customer PDF self-approval reason';
      END IF;
    ELSIF NEW.action='APPROVED_INTERNAL' AND left(NEW.reason,char_length('顧客向けPDFの内容・開示範囲・表示を確認済み / SELF_APPROVAL: '))='顧客向けPDFの内容・開示範囲・表示を確認済み / SELF_APPROVAL: ' THEN
      RAISE EXCEPTION 'Invalid self-approval actor';
    END IF;
  END IF;
  RETURN NEW;
END $$;
