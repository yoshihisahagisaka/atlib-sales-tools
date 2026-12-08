import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {contentHash} from '../src/domain/diagnosisReport';
import {withLocalAssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
import {PaidAssessmentPreparationSelectionRepo} from '../src/services/paidAssessmentPreparationSelectionRepo';
import {AssessmentWorkspaceDraftRepo} from '../src/services/assessmentWorkspaceDraftRepo';
import {seedRealAssessmentSource} from './support/assessmentRealSourceFixture';
import {AssessmentCustomerDeliveryRepo,resolveExistingCaseRecipient} from '../src/services/assessmentCustomerDeliveryRepo';
import {customerCandidateSchema} from '../src/domain/paidAssessmentCustomerDelivery';

const ownerUrl=process.env.ASSESSMENT_REAL_SOURCE_OWNER_PG_URL,runtimeUrl=process.env.ASSESSMENT_REAL_SOURCE_RUNTIME_PG_URL;
const run=ownerUrl&&runtimeUrl?test:test.skip;
run('restricted PG16 resolves actual handoff, Preparation and Workspace and denies changed decision without case UPDATE privilege',async()=>{
 const owner=new Pool({connectionString:ownerUrl!}),runtime=new Pool({connectionString:runtimeUrl!});
 try{
  const db=await runtime.query<{name:string;superuser:boolean;bypass:boolean;can_update:boolean;company_update:boolean;contact_update:boolean}>(`SELECT current_database() AS name,
    r.rolsuper AS superuser,r.rolbypassrls AS bypass,has_table_privilege(current_user,'public.it_management_diagnosis_case_v2','UPDATE') AS can_update,
    has_table_privilege(current_user,'public.company','UPDATE') AS company_update,has_table_privilege(current_user,'public.contact','UPDATE') AS contact_update
    FROM pg_roles r WHERE r.rolname=current_user`);
  const name=db.rows[0]?.name;
  assert.match(name??'',/^assessment_(?:test|acceptance|isolated)_[a-z0-9_]+$/);
  assert.equal((await owner.query('SELECT current_database() AS name')).rows[0]?.name,name);
  assert.deepEqual(db.rows[0],{name,superuser:false,bypass:false,can_update:false,company_update:false,contact_update:false});
  const identity={issuer:'https://accounts.google.com' as const,subject:'real-source-'+randomUUID()};
  const seed=await seedRealAssessmentSource(owner,identity.subject,['WORK_READ','EVIDENCE_REVIEW','DELIVERABLE_RELEASE']);
  const prep=new PaidAssessmentPreparationSelectionRepo(runtime);
  const ws=new AssessmentWorkspaceDraftRepo(prep,{list:async()=>[]});
  const expected={selectionId:seed.saved.selectionId,selectionVersion:seed.saved.selectionVersion,workspaceVersion:seed.saved.version,workspaceHash:contentHash(seed.saved.snapshot)};
  const actual=await withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'WORK_READ',(client,access)=>ws.readAuthorizedSnapshot(client,access,prep,expected));
  assert.equal(actual.view.saved?.handoffId,seed.handoff.id);
  assert.equal(actual.view.preparation?.sourceRefs.report.id,seed.reportId);
  assert.equal(actual.view.preparation?.toConfirm.length,9);
  assert.equal(actual.workspace.snapshot.draft.options.length,9);
  assert.equal(actual.workspace.snapshot.draft.scenarios?.length,3);
  const crm=(await owner.query<{contact_id:string}>(`SELECT contact_id FROM public.it_management_diagnosis_case_v2 WHERE id=$1`,[seed.caseId])).rows[0]!;
  const recipient=await withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'DELIVERABLE_RELEASE',async(client,access)=>{
    const value=await resolveExistingCaseRecipient(client,access,crm.contact_id);
    const concurrent=await owner.connect();
    try{
      await concurrent.query('BEGIN');await concurrent.query("SET LOCAL lock_timeout='250ms'");
      await assert.rejects(concurrent.query(`UPDATE public.contact SET email=email WHERE id=$1`,[crm.contact_id]),/lock timeout|canceling statement/i);
      await concurrent.query('ROLLBACK');
    }finally{concurrent.release();}
    return value;
  });
  assert.equal(recipient.recipientId,crm.contact_id);assert.ok(recipient.allowedMethods.includes('IN_PERSON'));
  await assert.rejects(withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'DELIVERABLE_RELEASE',(client,access)=>
    resolveExistingCaseRecipient(client,access,randomUUID())),/NOT_AUTHORIZED/);
  await assert.rejects(withLocalAssessmentCaseAccess(runtime,seed.caseId,{...identity,subject:'unassigned'},'WORK_READ',(c,a)=>ws.readAuthorizedSnapshot(c,a,prep,expected)),/CASE_ACCESS_DENIED/);
  await assert.rejects(withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'WORK_READ',(c,a)=>ws.readAuthorizedSnapshot(c,a,prep,{...expected,workspaceHash:'0'.repeat(64)})),/WORKSPACE_VERSION_CONFLICT/);
  const decision={route:'STOP_HOLD',materialDecision:'Synthetic stop',nextAction:'None'};
  const snapshot={...seed.context,decision};
  // Same lock used by existing feedback mutation, no runtime grant.
  const admin=await owner.connect();
  try{await admin.query('BEGIN');await admin.query('SELECT id FROM it_management_diagnosis_case_v2 WHERE id=$1 FOR UPDATE',[seed.caseId]);
   await admin.query(`INSERT INTO management_feedback_decisions
    (id,it_management_diagnosis_case_v2_id,version,route_code,material_decision,next_action,context_snapshot_json,context_hash,decided_by_user_id)
    VALUES($1,$2,2,'STOP_HOLD',$3,$4,$5,$6,$7)`,[randomUUID(),seed.caseId,decision.materialDecision,decision.nextAction,JSON.stringify(snapshot),contentHash(snapshot),seed.actor]);
   await admin.query('COMMIT');
  }catch(e){await admin.query('ROLLBACK');throw e;}finally{admin.release();}
  await assert.rejects(withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'WORK_READ',(c,a)=>ws.readAuthorizedSnapshot(c,a,prep,expected)),/HANDOFF_STALE/);
 }finally{await runtime.end();await owner.end();}
});

run('restricted PG16 records verified customer delivery evidence once and enforces RLS and append-only history',async()=>{
 const owner=new Pool({connectionString:ownerUrl!}),runtime=new Pool({connectionString:runtimeUrl!});
 try{
  const rls=await runtime.query<{forced:boolean}>(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) AS forced
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname=ANY($1::text[])`,[['paid_assessment_customer_candidate_v1','paid_assessment_customer_delivery_event_v1','paid_assessment_customer_artifact_manifest_v1']]);
  assert.equal(rls.rows[0]?.forced,true);
  const identity={issuer:'https://accounts.google.com' as const,subject:'customer-delivery-'+randomUUID()};
  const seed=await seedRealAssessmentSource(owner,identity.subject,['DELIVERABLE_RELEASE']);
  const authorId=randomUUID(),candidateId=randomUUID(),reviewId=randomUUID(),hash='a'.repeat(64);
  const recipient=(await owner.query<{contact_id:string}>('SELECT contact_id FROM public.it_management_diagnosis_case_v2 WHERE id=$1',[seed.caseId])).rows[0]!.contact_id;
  const makeRef=(format:'DOCX'|'PDF'|'EVIDENCE_BOOK',bytes:Buffer)=>({artifactId:randomUUID(),version:1,format,generation:'1',sha256:createHash('sha256').update(bytes).digest('hex'),sizeBytes:bytes.length});
  const word=makeRef('DOCX',Buffer.from('synthetic customer word source'));
  const pdf=makeRef('PDF',Buffer.from('%PDF-1.7\nsynthetic customer master'));
  const evidenceBook=makeRef('EVIDENCE_BOOK',Buffer.from('%PDF-1.7\nsynthetic evidence book'));
  const candidate=customerCandidateSchema.parse({candidateId,caseId:seed.caseId,version:1,reviewId,reviewRevision:1,reviewPayloadHash:hash,
   disclosureHash:hash,authorId,createdAt:'2026-12-08T00:00:00.000Z',word,pdf,evidenceBook,pdfSourceSha256:word.sha256,converterIdentityHash:hash});
  const candidateHash=contentHash(candidate),workspaceHash='b'.repeat(64);
  await owner.query(`INSERT INTO public.paid_assessment_standalone_review_v1
   (id,case_id,revision,payload_json,payload_hash,evidence_review_hash,option_scenario_review_hash,reviewed_by,created_at)
   VALUES($1,$2,1,$3::jsonb,$4,$5,$6,$7,$8)`,[reviewId,seed.caseId,JSON.stringify({input:{caseId:seed.caseId,workspaceHash},source:{workspaceHash}}),hash,hash,hash,authorId,candidate.createdAt]);
  for(const ref of [word,pdf,evidenceBook]){
   const reservationId=randomUUID();
   await owner.query(`INSERT INTO public.paid_assessment_deliverable_reservation_v1
    (id,case_id,artifact_id,artifact_version,format,expected_sha256,expected_size_bytes,preparation_selection_hash,workspace_hash,reserved_by_principal_id,reserved_at)
    VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10)`,[reservationId,seed.caseId,ref.artifactId,ref.format,ref.sha256,ref.sizeBytes,hash,workspaceHash,authorId,candidate.createdAt]);
   await owner.query(`INSERT INTO public.paid_assessment_deliverable_artifact_v1
    (id,source_case_id,version,preparation_selection_id,preparation_selection_version,preparation_selection_hash,workspace_version,workspace_hash,
     evidence_review_hash,option_scenario_review_hash,format,artifact_sha256,created_by_user_id,created_at,reservation_id)
    VALUES($1,$2,1,$3,1,$4,1,$5,$6,$7,$8,$9,$10,$11,$12)`,[ref.artifactId,seed.caseId,seed.saved.selectionId,hash,workspaceHash,hash,hash,ref.format,ref.sha256,authorId,candidate.createdAt,reservationId]);
  }
  await owner.query(`INSERT INTO public.paid_assessment_customer_candidate_v1
   (id,case_id,version,review_id,candidate_json,candidate_hash,disclosure_json,author_id,created_at)
   VALUES($1,$2,1,$3,$4::jsonb,$5,$6::jsonb,$7,$8)`,[candidateId,seed.caseId,reviewId,JSON.stringify(candidate),candidateHash,
    JSON.stringify({disclosureHash:hash,selection:[{reference:{kind:'ASSESSMENT_VERIFIED_REFERENCE',id:randomUUID(),version:1,hash},sourceDescription:'Synthetic verified source'}]}),authorId,candidate.createdAt]);
  const roles=['CUSTOMER_WORD_SOURCE','CUSTOMER_PDF_MASTER','CUSTOMER_EVIDENCE_BOOK'];
  for(const [index,ref] of [word,pdf,evidenceBook].entries())await owner.query(`INSERT INTO public.paid_assessment_customer_artifact_manifest_v1
   (candidate_id,artifact_id,role,review_payload_hash,disclosure_hash,artifact_sha256,object_generation) VALUES($1,$2,$3,$4,$5,$6,$7)`,
   [candidateId,ref.artifactId,roles[index],hash,hash,ref.sha256,ref.generation]);
  await owner.query(`INSERT INTO public.paid_assessment_customer_delivery_event_v1
   (id,candidate_id,sequence,request_id,action,actor_id,event_json,created_at) VALUES($1,$2,1,$3,'APPROVED_INTERNAL',$4,$5::jsonb,$6)`,
   [randomUUID(),candidateId,randomUUID(),seed.principalId,JSON.stringify({action:'APPROVED_INTERNAL',candidateId,actorId:seed.principalId,candidateHash,disclosureReviewed:true,visualQualityReviewed:true}),'2026-12-08T01:00:00.000Z']);
  const releaseRequestId=randomUUID(),release={action:'RELEASE_AUTHORIZED',requestId:releaseRequestId,candidateId,candidateHash,caseId:seed.caseId,
   actorId:seed.principalId,at:'2026-12-08T02:00:00.000Z',recipientId:recipient,method:'IN_PERSON',reason:'Synthetic hand delivery',
   deliverables:[pdf,evidenceBook],deliveryRecorded:false};
  await owner.query(`INSERT INTO public.paid_assessment_customer_delivery_event_v1
   (id,candidate_id,sequence,request_id,action,actor_id,event_json,created_at) VALUES($1,$2,2,$3,'RELEASE_AUTHORIZED',$4,$5::jsonb,$6)`,
   [randomUUID(),candidateId,releaseRequestId,seed.principalId,JSON.stringify(release),release.at]);
  const receipt=Buffer.from('signed synthetic in-person acknowledgement '+candidateId),receiptSha=createHash('sha256').update(receipt).digest('hex');
  const command={action:'DELIVERY_RECORDED' as const,requestId:randomUUID(),expectedCandidateHash:candidateHash,
   evidence:{kind:'IN_PERSON_ACKNOWLEDGEMENT' as const,id:'synthetic-ack',sha256:receiptSha}};
  let verificationCount=0;
  const execute=(bytes:Buffer)=>withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'DELIVERABLE_RELEASE',(client,access)=>
   new AssessmentCustomerDeliveryRepo(client,access,{} as never,{preparation:{} as never,workspace:{} as never,sources:{} as never,
    verifyDeliveryEvidence:async input=>{verificationCount++;return {bytes,candidateId:input.candidateId,recipientId:input.recipientId,method:input.method,deliverableSha256s:input.deliverableSha256s};}})
    .recordDeliveryOutcome(candidateId,command));
  await assert.rejects(execute(Buffer.from('tampered receipt')),/EVIDENCE_MISMATCH/);
  const first=await execute(receipt),second=await execute(receipt);
  assert.deepEqual(second,first);assert.equal((first as {deliveryRecorded:boolean}).deliveryRecorded,true);assert.equal(verificationCount,3);
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM public.paid_assessment_customer_delivery_event_v1 WHERE candidate_id=$1 AND sequence=3',[candidateId])).rows[0]!.n,1);
  await assert.rejects(runtime.query('UPDATE public.paid_assessment_customer_delivery_event_v1 SET event_json=event_json WHERE candidate_id=$1',[candidateId]),/permission denied/i);
  await assert.rejects(runtime.query('DELETE FROM public.paid_assessment_customer_delivery_event_v1 WHERE candidate_id=$1',[candidateId]),/permission denied/i);
  assert.equal((await runtime.query('SELECT count(*)::int AS n FROM public.paid_assessment_customer_candidate_v1 WHERE id=$1',[candidateId])).rows[0]!.n,0);
  await owner.query('UPDATE public.paid_assessment_case_assignment_v1 SET revoked_at=clock_timestamp() WHERE case_id=$1 AND principal_id=$2',[seed.caseId,seed.principalId]);
  await assert.rejects(execute(receipt),/CASE_ACCESS_DENIED/);
 }finally{await runtime.end();await owner.end();}
});
