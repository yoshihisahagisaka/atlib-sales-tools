import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import express from 'express';
import type {AddressInfo} from 'node:net';
import {createAdminAssessmentFormalRouter} from '../src/routes/adminAssessmentFormal';
import {CUSTOMER_PDF_SELF_APPROVAL_PREFIX} from '../src/domain/paidAssessmentDeliverableReview';
import {CUSTOMER_PDF_APPROVAL_REASON,customerPdfReportLineageSchema} from '../src/services/assessmentStandalonePdf';
import {renderAssessmentCustomerPdf,customerReportHtmlSha256} from '../src/services/assessmentCustomerHtmlPdf';
import {contentHash} from '../src/domain/diagnosisReport';
import {withLocalAssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
import {PaidAssessmentPreparationSelectionRepo} from '../src/services/paidAssessmentPreparationSelectionRepo';
import {AssessmentWorkspaceDraftRepo} from '../src/services/assessmentWorkspaceDraftRepo';
import {seedRealAssessmentPreparation,seedRealAssessmentSource} from './support/assessmentRealSourceFixture';
import {AssessmentCustomerDeliveryRepo,resolveExistingCaseRecipient} from '../src/services/assessmentCustomerDeliveryRepo';
import {customerCandidateSchema} from '../src/domain/paidAssessmentCustomerDelivery';
import {AssessmentLocalTextSourceRepo} from '../src/services/assessmentLocalTextSourceRepo';
import {AssessmentLocalEvidenceRepo} from '../src/services/assessmentLocalEvidenceRepo';
import {AssessmentStandaloneReviewRepo} from '../src/services/assessmentStandaloneReviewRepo';
import {generateStandaloneAssessmentArtifact,assertStandaloneDerivativeCurrent} from '../src/services/assessmentStandaloneArtifactWorkflow';
import {AssessmentStoredArtifactRepo} from '../src/services/assessmentStoredArtifactRepo';
import {buildStandaloneReviewAuthority} from '../src/services/assessmentStandaloneArtifactBinding';
import {assessmentArtifactKey,type AssessmentArtifactLocation,type AssessmentArtifactStore,type AssessmentArtifactTarget} from '../src/services/assessmentArtifactStorage';
import {createIsolatedAssessmentPdfConverter} from './support/assessmentIsolatedPdfConverter';

const ownerUrl=process.env.ASSESSMENT_REAL_SOURCE_OWNER_PG_URL,runtimeUrl=process.env.ASSESSMENT_REAL_SOURCE_RUNTIME_PG_URL;
const run=ownerUrl&&runtimeUrl?test:test.skip;
class P2CreateOnlyStore implements AssessmentArtifactStore{
 private generation=0;readonly objects=new Map<string,{bytes:Buffer;location:AssessmentArtifactLocation}>();
 async create(target:AssessmentArtifactTarget,bytes:Uint8Array){const key=assessmentArtifactKey(target);if(this.objects.has(key))throw Error('OBJECT_EXISTS');
  const value=Buffer.from(bytes),location={bucket:'assessment-p2-isolated',key,generation:String(++this.generation),sizeBytes:value.length,sha256:createHash('sha256').update(value).digest('hex')};
  this.objects.set(key,{bytes:value,location});return location;}
 async read(target:AssessmentArtifactTarget,location:AssessmentArtifactLocation){const found=this.objects.get(assessmentArtifactKey(target));
  if(!found||JSON.stringify(found.location)!==JSON.stringify(location))throw Error('OBJECT_MISMATCH');return Buffer.from(found.bytes);}
}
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

const runCustomerCommands=ownerUrl&&runtimeUrl&&process.env.ASSESSMENT_P2_LIVE_PDF==='1'?test:test.skip;
const runHtmlCommands=ownerUrl&&runtimeUrl&&process.env.ASSESSMENT_LIVE_HTML_PDF==='1'?test:test.skip;
for(const simpleReport of [false,true])(simpleReport?runHtmlCommands:runCustomerCommands)(simpleReport?'Assessment commercial approved PDF only':'P2 restricted Runtime executes the actual customer generation-to-delivery command chain',async()=>{
 const owner=new Pool({connectionString:ownerUrl!}),runtime=new Pool({connectionString:runtimeUrl!}),store=new P2CreateOnlyStore();
 try{
  if(simpleReport){
   const db=(await owner.query<{name:string}>('SELECT current_database() name')).rows[0]!.name;
   assert.match(db,/^assessment_(?:test|acceptance|isolated)_[a-z0-9_]+$/);
   const actual=(await runtime.query<{name:string;superuser:boolean;bypass:boolean}>(`SELECT current_database() name,rolsuper superuser,rolbypassrls bypass FROM pg_roles WHERE rolname=current_user`)).rows[0];
   assert.deepEqual(actual,{name:db,superuser:false,bypass:false});
  }
  const author={issuer:'https://accounts.google.com' as const,subject:'p2-author-'+randomUUID()},approver={issuer:'https://accounts.google.com' as const,subject:'p2-approver-'+randomUUID()};
  const authorPermissions=['WORK_READ','EVIDENCE_RECORD','EVIDENCE_CONFIRM','EVIDENCE_REVIEW','DELIVERABLE_GENERATE','DELIVERABLE_RESERVE','DELIVERABLE_RECONCILE','DELIVERABLE_READ',...(simpleReport?['DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RELEASE'] as const:[])] as const;
   const {seed,approverId}=await (async()=>{
    if(!simpleReport){
     const seed=await seedRealAssessmentSource(owner,author.subject,authorPermissions);
     const approverId=randomUUID();
     await owner.query(`INSERT INTO public.paid_assessment_case_assignment_v1(case_id,principal_id,issuer,subject,permissions,effective_from,approved_by,approved_at)
      VALUES($1,$2,'https://accounts.google.com',$3,$4::text[],clock_timestamp()-interval '1 minute',$5,clock_timestamp())`,
      [seed.caseId,approverId,approver.subject,['WORK_READ','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RELEASE'],seed.actor]);
     return {seed,approverId};
    }
    // R2 commercial fixture: grant first, then save under restricted Runtime authority.
    const authorityUrl=process.env.ASSESSMENT_COMMERCIAL_AUTHORITY_PG_URL;
    assert.ok(authorityUrl,'ISOLATED_COMMERCIAL_AUTHORITY_REQUIRED');
    const authority=new Pool({connectionString:authorityUrl,max:1});
    try{
     const db=(await owner.query<{name:string}>('SELECT current_database() name')).rows[0]!.name;
     const identify=async(pool:Pool)=>(await pool.query(`SELECT current_database() AS db,current_user AS actor,session_user AS login,
      current_setting('server_version_num')::int AS version,rolsuper AS superuser,rolbypassrls AS bypass,
      rolcreaterole AS createrole,rolcreatedb AS createdb FROM pg_roles WHERE rolname=current_user`)).rows[0]!;
     for(const [info,role] of [[await identify(runtime),'sales_tools_assessment_login'],[await identify(authority),'sales_tools_assessment_authority_login']] as const){
      assert.equal(info.db,db);assert.equal(Math.floor(info.version/10000),16);
      assert.equal(info.actor,role);assert.equal(info.login,role);
      assert.equal(info.superuser,false);assert.equal(info.bypass,false);assert.equal(info.createrole,false);assert.equal(info.createdb,false);
     }
     const prepared=await seedRealAssessmentPreparation(owner),selection=prepared.selected.saved;
     assert.ok(selection);
     const expires=new Date(Date.now()+3600000).toISOString();
     const command='SELECT public.manage_local_paid_assessment_assignment_v1($1::uuid,$2::uuid,$3,$4,$5::text[],$6::timestamptz,$7::integer,$8) AS result';
     const grant=async(subject:string,permissions:readonly string[],revision:number)=>{
      const requestId=randomUUID();
      const result=(await authority.query<{result:{requestId:string;principalId:string;revision:number;action:string;replay:boolean}}>(
       command,[requestId,prepared.caseId,'GRANT',subject,[...permissions],expires,revision,'synthetic PDF acceptance'])).rows[0]!.result;
      assert.equal(result.requestId,requestId);assert.equal(result.revision,revision+1);assert.equal(result.action,'GRANT');assert.equal(result.replay,false);
      return result.principalId;
     };
     const principalId=await grant(author.subject,[...authorPermissions,'WORK_WRITE'],0);
     const approverId=await grant(approver.subject,['WORK_READ','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RELEASE','DELIVERABLE_READ'],1);
     assert.notEqual(principalId,approverId);
     const preparation=new PaidAssessmentPreparationSelectionRepo(runtime);
     const drafts=new AssessmentWorkspaceDraftRepo(preparation,{list:async()=>[]});
     const saved=await withLocalAssessmentCaseAccess(runtime,prepared.caseId,author,'WORK_WRITE',async(client,access)=>{
      assert.equal(access.principal_id,principalId);assert.equal(access.mapping_revision,2);
      return drafts.saveAuthorized(client,access,preparation,{selectionId:selection.id,selectionVersion:selection.version,expectedVersion:0,draft:prepared.model.snapshot.draft},async()=>[]);
     });
     assert.equal(saved.version,1);assert.equal(saved.selectionId,selection.id);assert.equal(saved.selectionVersion,selection.version);
     return {seed:{...prepared,saved,principalId},approverId};
    }finally{await authority.end();}
   })();
  const mapping=new Map<string,{kind:'ASSESSMENT_VERIFIED_REFERENCE';id:string;version:number;hash:string}>();
  async function evidence(oldId:string,statement:string,kind:'FACT'|'EVIDENCE'){
   const recorded=await withLocalAssessmentCaseAccess(runtime,seed.caseId,author,'EVIDENCE_RECORD',async(client,access)=>{
    const sources=new AssessmentLocalTextSourceRepo(client,access),source=await sources.recordOriginal({kind:'INTERVIEW_RECORD',text:'Synthetic original: '+statement});
    return new AssessmentLocalEvidenceRepo(client,access,sources).record({kind:'OBSERVATION',statement,source});
   });
   const confirmed=await withLocalAssessmentCaseAccess(runtime,seed.caseId,author,'EVIDENCE_CONFIRM',(client,access)=>
    new AssessmentLocalEvidenceRepo(client,access,new AssessmentLocalTextSourceRepo(client,access)).confirm(recorded,kind));
   mapping.set(oldId,confirmed);
  }
  for(const gap of seed.model.review.gaps)await evidence(gap.current.source.id,gap.current.statement,'FACT');
  for(const scenario of seed.model.review.scenarios)if(scenario.budgetReview)await evidence(scenario.budgetReview.source.id,scenario.budgetReview.note,'EVIDENCE');
  function replace(value:unknown):unknown{
   if(Array.isArray(value))return value.map(replace);
   if(value&&typeof value==='object'){
    const object=value as Record<string,unknown>;
    if(typeof object.id==='string'&&typeof object.kind==='string'&&mapping.has(object.id))return mapping.get(object.id);
    return Object.fromEntries(Object.entries(object).map(([key,item])=>[key,replace(item)]));
   }
   if(typeof value==='string'&&mapping.has(value))return mapping.get(value)!.id;
   return value;
  }
  const preparation=new PaidAssessmentPreparationSelectionRepo(runtime),workspace=new AssessmentWorkspaceDraftRepo(preparation,{list:async()=>[]});
  const source={selectionId:seed.saved.selectionId,selectionVersion:seed.saved.selectionVersion,workspaceVersion:seed.saved.version,workspaceHash:contentHash(seed.saved.snapshot)};
  const replaced=replace(seed.model.review) as typeof seed.model.review;
  const reviewInput={...replaced,caseId:seed.caseId,workspaceHash:source.workspaceHash,report:{...replaced.report,customerLabel:seed.model.company}};
  const escapedProbe='<img src="https://example.invalid/assessment-synthetic" onerror="alert(1)">';
  const review=await withLocalAssessmentCaseAccess(runtime,seed.caseId,author,'EVIDENCE_REVIEW',(client,access)=>
   new AssessmentStandaloneReviewRepo(client,access,preparation,workspace,new AssessmentLocalTextSourceRepo(client,access))
    .record(source,reviewInput,{summary:simpleReport?'Synthetic P2 customer acceptance '+escapedProbe:'Synthetic P2 customer acceptance',decisionQuestions:['Confirm customer release boundary']}));
  const disclosure=[...mapping.values()].map(reference=>({reference,sourceDescription:'Synthetic verified Assessment source'}));
  if(simpleReport){
   // Reuse the same synthetic restricted PG16 data setup; actual HTML browser
   // rendering replaces the old Office converter for this test only.
   let renderedHash:string|undefined,renderCount=0;
   const origin='https://assessment.example.test',app=express();
   app.use(express.json(),(req,_res,next)=>{
    const role=req.get('x-fixture-role');
    req.staffIdentity=role==='author'?author:role==='approver'?approver:{issuer:'https://accounts.google.com',subject:'unassigned-'+author.subject};next();
   },createAdminAssessmentFormalRouter({pool:runtime,preparation,workspace,expectedOrigin:origin,enableStandaloneReview:true,
    standaloneArtifactStore:store,enableCustomerRelease:true,customerPdfRenderer:async html=>{
      renderCount++;renderedHash=customerReportHtmlSha256(html);
      assert.ok(html.includes('&lt;img src=&quot;https://example.invalid/assessment-synthetic&quot;'));
      assert.ok(!html.includes(escapedProbe));assert.ok(!/<(?:script|img|iframe|object)\b/i.test(html));
      for(const title of ['エグゼクティブサマリー','1. 目指す未来','2. 改善提案','3. シナリオ比較・投資予算','4. 年度別改善計画','5. 改善効果の確認・経営判断事項','付録｜根拠・参照一覧'])assert.ok(html.includes(title),title);
      assert.equal(html.includes('ASSESSMENT_VERIFIED_REFERENCE'),false);
      return renderAssessmentCustomerPdf(html);
    }}));
   const server=app.listen(0,'127.0.0.1');
   try{
    if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/'+seed.caseId;
    const post=(path:string,role:'author'|'approver'|'unassigned',body:unknown)=>fetch(url+path,{method:'POST',headers:{Origin:origin,
      'Content-Type':'application/json','X-Assessment-Formal':'1','X-Fixture-Role':role},body:JSON.stringify(body)});
    const command={purpose:'CUSTOMER_CANDIDATE',format:'PDF',mode:'CUSTOMER_REPORT',requestId:randomUUID(),reviewId:review.id,reviewPayloadHash:review.payloadHash};
    assert.equal((await post('/customer-candidates','author',{})).status,404);
    const created=await post('/artifacts/generate','author',command);
    assert.equal(created.status,201);const generated=await created.json() as {artifactId:string;status:string};
    assert.equal(generated.status,'FINALIZED');
    const replay=await post('/artifacts/generate','author',command);assert.equal(replay.status,201);
    assert.equal((await replay.json() as {artifactId:string}).artifactId,generated.artifactId);
    assert.equal(store.objects.size,1);assert.equal(renderCount,1);
    const stored=await withLocalAssessmentCaseAccess(runtime,seed.caseId,author,'DELIVERABLE_READ',(client,access)=>
      new AssessmentStoredArtifactRepo(client,access,store).latest(seed.caseId,generated.artifactId));
    assert.equal(stored.artifact.format,'PDF');assert.equal(stored.artifact.status,'INTERNAL_REVIEW');
     const lineage=await withLocalAssessmentCaseAccess(runtime,seed.caseId,author,'DELIVERABLE_READ',async(client)=>{
      const result=await client.query<{derivation_json:unknown}>(
       'SELECT derivation_json FROM public.paid_assessment_standalone_artifact_command_v1 WHERE case_id=$1 AND artifact_id=$2',[seed.caseId,generated.artifactId]);
      assert.equal(result.rows.length,1);
      return customerPdfReportLineageSchema.parse(result.rows[0]!.derivation_json);
     });
    assert.equal(lineage.renderer,'HTML_PLAYWRIGHT_V1');assert.equal(lineage.sourceSha256,renderedHash);assert.equal(lineage.outputSha256,stored.artifact.artifactSha256);
    const prefix='/artifacts/'+generated.artifactId,expected={expectedVersion:stored.artifact.version,expectedArtifactSha256:stored.artifact.artifactSha256};
    const approval={...expected,reviewId:review.id,reviewPayloadHash:review.payloadHash,reason:CUSTOMER_PDF_APPROVAL_REASON};
    assert.equal((await post(prefix+'/download-approved-pdf','approver',expected)).status,409);
    assert.equal((await post(prefix+'/approve-internal','author',approval)).status,409);
    assert.equal((await post(prefix+'/approve-internal','approver',{...approval,reason:null})).status,409);
    assert.equal((await post(prefix+'/approve-internal','approver',approval)).status,200);
    assert.equal((await post(prefix+'/download-approved-pdf','unassigned',expected)).status,403);
    assert.equal((await post(prefix+'/download-approved-pdf','approver',{...expected,expectedArtifactSha256:'0'.repeat(64)})).status,409);
    const downloaded=await post(prefix+'/download-approved-pdf','approver',expected);
    assert.equal(downloaded.status,200);assert.equal(downloaded.headers.get('x-assessment-output-status'),'CUSTOMER_APPROVED_PDF');
    const bytes=Buffer.from(await downloaded.arrayBuffer());
    assert.equal(bytes.subarray(0,5).toString('ascii'),'%PDF-');
    assert.equal(createHash('sha256').update(bytes).digest('hex'),stored.artifact.artifactSha256);
    const second=await post('/artifacts/generate','author',{...command,requestId:randomUUID()});
    assert.equal(second.status,201);
    const selfId=(await second.json() as {artifactId:string}).artifactId;
    assert.notEqual(selfId,generated.artifactId);
    const selfArtifact=await withLocalAssessmentCaseAccess(runtime,seed.caseId,author,'DELIVERABLE_READ',(client,access)=>
      new AssessmentStoredArtifactRepo(client,access,store).latest(seed.caseId,selfId));
    const selfPrefix='/artifacts/'+selfId,selfExpected={expectedVersion:selfArtifact.artifact.version,expectedArtifactSha256:selfArtifact.artifact.artifactSha256};
    const selfApproval={...approval,...selfExpected,reason:CUSTOMER_PDF_SELF_APPROVAL_PREFIX+'責任者による確認'};
    assert.equal((await post(selfPrefix+'/download-approved-pdf','author',selfExpected)).status,409);
    assert.equal((await post(selfPrefix+'/approve-internal','unassigned',selfApproval)).status,403);
    assert.equal((await post(selfPrefix+'/approve-internal','author',{...selfApproval,reason:null})).status,409);
    assert.equal((await post(selfPrefix+'/approve-internal','author',{...selfApproval,reason:CUSTOMER_PDF_APPROVAL_REASON})).status,409);
    assert.equal((await post(selfPrefix+'/approve-internal','approver',selfApproval)).status,409);
    await assert.rejects(withLocalAssessmentCaseAccess(runtime,seed.caseId,author,'DELIVERABLE_APPROVE_INTERNAL',async(client,access)=>{
      await client.query(`INSERT INTO public.paid_assessment_deliverable_review_event_v1
        (id,artifact_id,sequence,action,actor_user_id,reason,created_at) VALUES($1,$2,2,'APPROVED_INTERNAL',$3,NULL,clock_timestamp())`,
        [randomUUID(),selfId,access.principal_id]);
    }),/cannot approve own artifact/);
    assert.equal((await post(selfPrefix+'/approve-internal','author',selfApproval)).status,200);
    const selfApproved=await withLocalAssessmentCaseAccess(runtime,seed.caseId,author,'DELIVERABLE_READ',(client,access)=>
      new AssessmentStoredArtifactRepo(client,access,store).latest(seed.caseId,selfId));
    assert.equal(selfApproved.artifact.events.at(-1)?.actor,seed.principalId);
    assert.equal(selfApproved.artifact.events.at(-1)?.reason,selfApproval.reason);
    const listed=await post('/artifacts/list','author',{});
    assert.equal(listed.status,200);
    const listedItems=(await listed.json() as {items:{artifactId:string;customerPdfApproved?:boolean;generatedByMe?:boolean}[]}).items;
    assert.equal(listedItems.find(item=>item.artifactId===selfId)?.customerPdfApproved,true);
    assert.equal(listedItems.find(item=>item.artifactId===selfId)?.generatedByMe,true);
    assert.equal((await post(selfPrefix+'/download-approved-pdf','author',{...selfExpected,expectedArtifactSha256:'0'.repeat(64)})).status,409);
    const selfDownload=await post(selfPrefix+'/download-approved-pdf','author',selfExpected);
    assert.equal(selfDownload.status,200);
    assert.equal(selfDownload.headers.get('x-assessment-output-status'),'CUSTOMER_APPROVED_PDF');
    const selfBytes=Buffer.from(await selfDownload.arrayBuffer());
    assert.equal(selfBytes.subarray(0,5).toString('ascii'),'%PDF-');
    assert.equal(createHash('sha256').update(selfBytes).digest('hex'),selfExpected.expectedArtifactSha256);
     await withLocalAssessmentCaseAccess(runtime,seed.caseId,author,'DELIVERABLE_READ',async(client)=>{
      assert.equal((await client.query('SELECT count(*)::int AS n FROM public.paid_assessment_standalone_artifact_command_v1 WHERE case_id=$1',[seed.caseId])).rows[0]!.n,2);
      assert.equal((await client.query('SELECT count(*)::int AS n FROM public.paid_assessment_customer_candidate_v1 WHERE case_id=$1',[seed.caseId])).rows[0]!.n,0);
     });
   }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
   return;
  }
  const converter=await createIsolatedAssessmentPdfConverter(),deps={pool:runtime,preparation,workspace,store,converter};
  const docx=await generateStandaloneAssessmentArtifact(deps,seed.caseId,author,{purpose:'CUSTOMER_CANDIDATE',format:'DOCX',requestId:randomUUID(),reviewId:review.id,reviewPayloadHash:review.payloadHash,disclosure});
  assert.equal(docx.status,'FINALIZED');
  async function approve(artifactId:string){return withLocalAssessmentCaseAccess(runtime,seed.caseId,approver,'DELIVERABLE_APPROVE_INTERNAL',async(client,access)=>{
   const currentReview=await new AssessmentStandaloneReviewRepo(client,access,preparation,workspace,new AssessmentLocalTextSourceRepo(client,access)).readForArtifact({id:review.id,payloadHash:review.payloadHash});
   const artifacts=new AssessmentStoredArtifactRepo(client,access,store);await artifacts.assertStandaloneApprovalBinding(artifactId,review.id,review.payloadHash);
   const current=await artifacts.forInternalApproval(seed.caseId,artifactId);
   const manifest=await client.query<{derivation_json:unknown;purpose:string;disclosure_hash:string|null;disclosure_json:unknown}>(`SELECT derivation_json,purpose,disclosure_hash,disclosure_json FROM public.paid_assessment_standalone_artifact_command_v1 WHERE case_id=$1 AND artifact_id=$2`,[seed.caseId,artifactId]);
   await assertStandaloneDerivativeCurrent(client,access,store,current.artifact,currentReview,manifest.rows[0]!.derivation_json,manifest.rows[0]!);
   const at=(await client.query<{at:Date}>('SELECT clock_timestamp() at')).rows[0]!.at.toISOString();
   const authority=buildStandaloneReviewAuthority({artifact:current.artifact,review:currentReview,authenticatedActor:access.principal_id,serverAt:at,permissions:[access.permission]});
   return artifacts.review(seed.caseId,artifactId,{action:'APPROVE_INTERNAL',reason:null,expectedVersion:current.artifact.version,expectedArtifactSha256:current.artifact.artifactSha256},authority);
  });}
  const approvedWord=await approve(docx.artifactId);
  const pdf=await generateStandaloneAssessmentArtifact(deps,seed.caseId,author,{purpose:'CUSTOMER_CANDIDATE',format:'PDF',requestId:randomUUID(),reviewId:review.id,reviewPayloadHash:review.payloadHash,
   source:{artifactId:approvedWord.artifact.artifactId,version:approvedWord.artifact.version,sha256:approvedWord.artifact.artifactSha256},disclosure});
  const book=await generateStandaloneAssessmentArtifact(deps,seed.caseId,author,{purpose:'CUSTOMER_CANDIDATE',format:'EVIDENCE_BOOK',requestId:randomUUID(),reviewId:review.id,reviewPayloadHash:review.payloadHash,disclosure});
  assert.equal(pdf.status,'FINALIZED');assert.equal(book.status,'FINALIZED');
  const approvedPdf=await approve(pdf.artifactId),approvedBook=await approve(book.artifactId);
  const wordStored=await withLocalAssessmentCaseAccess(runtime,seed.caseId,author,'DELIVERABLE_READ',(client,access)=>new AssessmentStoredArtifactRepo(client,access,store).latest(seed.caseId,docx.artifactId));
  const lineage=(await owner.query<{derivation_json:{converter:unknown}}>('SELECT derivation_json FROM public.paid_assessment_standalone_artifact_command_v1 WHERE artifact_id=$1',[pdf.artifactId])).rows[0]!.derivation_json;
  const ref=(stored:typeof wordStored)=>({artifactId:stored.artifact.artifactId,version:stored.artifact.version,format:stored.artifact.format as 'DOCX'|'PDF'|'EVIDENCE_BOOK',generation:stored.location.generation,sha256:stored.artifact.artifactSha256,sizeBytes:stored.location.sizeBytes});
  const disclosureHash=(await owner.query<{disclosure_hash:string}>('SELECT disclosure_hash FROM public.paid_assessment_standalone_artifact_command_v1 WHERE artifact_id=$1',[docx.artifactId])).rows[0]!.disclosure_hash;
  const now=(await owner.query<{at:Date}>('SELECT clock_timestamp() at')).rows[0]!.at.toISOString(),candidate=customerCandidateSchema.parse({candidateId:randomUUID(),caseId:seed.caseId,version:1,
   reviewId:review.id,reviewRevision:1,reviewPayloadHash:review.payloadHash,disclosureHash,authorId:seed.principalId,createdAt:now,word:ref(wordStored),pdf:ref(approvedPdf),evidenceBook:ref(approvedBook),
   pdfSourceSha256:wordStored.artifact.artifactSha256,converterIdentityHash:contentHash(lineage.converter)}),candidateHash=contentHash(candidate);
  await withLocalAssessmentCaseAccess(runtime,seed.caseId,author,'DELIVERABLE_RECONCILE',(client,access)=>new AssessmentCustomerDeliveryRepo(client,access,store,{preparation,workspace,sources:new AssessmentLocalTextSourceRepo(client,access)}).insertCandidate(candidate,{disclosureHash,selection:disclosure}));
  await withLocalAssessmentCaseAccess(runtime,seed.caseId,approver,'DELIVERABLE_APPROVE_INTERNAL',(client,access)=>new AssessmentCustomerDeliveryRepo(client,access,store,{preparation,workspace,sources:new AssessmentLocalTextSourceRepo(client,access)}).approve(randomUUID(),
   {candidateId:candidate.candidateId,candidateHash,approvedBy:approverId,approvedAt:now,disclosureReviewed:true,visualQualityReviewed:true}));
  const recipient=(await owner.query<{contact_id:string}>('SELECT contact_id FROM public.it_management_diagnosis_case_v2 WHERE id=$1',[seed.caseId])).rows[0]!.contact_id;
  const release=await withLocalAssessmentCaseAccess(runtime,seed.caseId,approver,'DELIVERABLE_RELEASE',(client,access)=>new AssessmentCustomerDeliveryRepo(client,access,store,{preparation,workspace,sources:new AssessmentLocalTextSourceRepo(client,access)}).authorizeRelease(candidate.candidateId,
   {requestId:randomUUID(),expectedCandidateHash:candidateHash,recipientId:recipient,method:'IN_PERSON',reason:'Synthetic P2 acceptance only'}));
  const receipt=Buffer.from('independent synthetic receipt '+candidate.candidateId),receiptSha=createHash('sha256').update(receipt).digest('hex'),requestId=randomUUID();
  const execute=(metadata:{candidateId:string;recipientId:string})=>withLocalAssessmentCaseAccess(runtime,seed.caseId,approver,'DELIVERABLE_RELEASE',(client,access)=>new AssessmentCustomerDeliveryRepo(client,access,store,{preparation,workspace,sources:new AssessmentLocalTextSourceRepo(client,access),
   verifyDeliveryEvidence:async input=>({bytes:receipt,candidateId:metadata.candidateId,recipientId:metadata.recipientId,method:input.method,deliverableSha256s:input.deliverableSha256s})}).recordDeliveryOutcome(candidate.candidateId,
   {action:'DELIVERY_RECORDED',requestId,expectedCandidateHash:candidateHash,evidence:{kind:'IN_PERSON_ACKNOWLEDGEMENT',id:'p2-synthetic-receipt',sha256:receiptSha}}));
  await assert.rejects(execute({candidateId:randomUUID(),recipientId:recipient}),/EVIDENCE_MISMATCH/);
  const outcome=await execute({candidateId:candidate.candidateId,recipientId:recipient});assert.equal((outcome as {deliveryRecorded:boolean}).deliveryRecorded,true);assert.equal((release as {deliveryRecorded:boolean}).deliveryRecorded,false);
  assert.equal((await owner.query('SELECT count(*)::int n FROM public.paid_assessment_customer_delivery_event_v1 WHERE candidate_id=$1',[candidate.candidateId])).rows[0]!.n,3);
 }finally{await runtime.end();await owner.end();}
});
