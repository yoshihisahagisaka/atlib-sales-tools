import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {AddressInfo} from 'node:net';
import express from 'express';
import {Pool} from 'pg';
import '../src/middleware/staffAuth';
import {createAdminAssessmentAuthorizedWorkspaceRouter} from '../src/routes/adminAssessmentAuthorizedWorkspace';
import {withLocalAssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
import {PaidAssessmentPreparationSelectionRepo} from '../src/services/paidAssessmentPreparationSelectionRepo';
import {seedRealAssessmentPreparation} from './support/assessmentRealSourceFixture';
import type {StoredWorkspaceDraft} from '../src/services/assessmentWorkspaceDraftRepo';

const ownerUrl=process.env.ASSESSMENT_REAL_SOURCE_OWNER_PG_URL;
const runtimeUrl=process.env.ASSESSMENT_REAL_SOURCE_RUNTIME_PG_URL;
const authorityUrl=process.env.ASSESSMENT_COMMERCIAL_AUTHORITY_PG_URL;
const run=ownerUrl&&runtimeUrl&&authorityUrl?test:test.skip;
const origin='https://staff.example.test';
const command='SELECT public.manage_local_paid_assessment_assignment_v1($1::uuid,$2::uuid,$3,$4,$5::text[],$6::timestamptz,$7::integer,$8) AS result';
const sourceTables=['company','contact','it_management_diagnosis_case_v2','diagnosis_reports','management_feedback_decisions','paid_assessment_source_handoff_v2','paid_assessment_preparation_selection_v1'];
type GrantResult={requestId:string;principalId:string;revision:number;action:string;replay:boolean};

run('commercial restricted PG16: actual source, initial grant, workspace versions/rebind, revoke and audit',async()=>{
 const owner=new Pool({connectionString:ownerUrl!,max:1});
 const runtime=new Pool({connectionString:runtimeUrl!,max:1});
 const authority=new Pool({connectionString:authorityUrl!,max:1});
 try{
  const identify=async(p:Pool)=>(await p.query(`SELECT current_database() AS db, current_user AS actor, session_user AS login,
   current_setting('server_version_num')::int AS version,r.rolsuper AS superuser,r.rolbypassrls AS bypass,
   r.rolcreaterole AS createrole,r.rolcreatedb AS createdb
   FROM pg_roles r WHERE rolname=current_user`)).rows[0]!;
  const [o,r,a]=await Promise.all([identify(owner),identify(runtime),identify(authority)]);
  assert.match(o.db,/^assessment_(?:test|acceptance|isolated)_[a-z0-9_]+$/);
  for(const info of [o,r,a]){assert.equal(info.db,o.db);assert.equal(Math.floor(info.version/10000),16);}
  for(const [info,actor] of [[r,'sales_tools_assessment_login'],[a,'sales_tools_assessment_authority_login']] as const){
   assert.equal(info.actor,actor);assert.equal(info.login,actor);
   assert.equal(info.superuser,false);assert.equal(info.bypass,false);assert.equal(info.createrole,false);assert.equal(info.createdb,false);
  }
  for(const name of sourceTables){
   assert.equal((await runtime.query('SELECT has_table_privilege(current_user,$1,\'SELECT\') AS allowed',['public.'+name])).rows[0]?.allowed,true);
   assert.equal((await runtime.query('SELECT has_table_privilege(current_user,$1,\'INSERT,UPDATE,DELETE,TRUNCATE\') AS allowed',['public.'+name])).rows[0]?.allowed,false);
  }
  const seed=await seedRealAssessmentPreparation(owner);
  assert.ok(seed.selected.saved);
  const author='commercial-author-'+randomUUID(),reviewer='commercial-reviewer-'+randomUUID();
  const expires=new Date(Date.now()+3600000).toISOString();
  const first=[randomUUID(),seed.caseId,'GRANT',author,['WORK_READ','WORK_WRITE','DELIVERABLE_GENERATE'],expires,0,'synthetic assignment'];
  const send=async(values:unknown[]):Promise<GrantResult> => (await authority.query(command,values)).rows[0]!.result as GrantResult;
  const grant=await send(first);assert.equal(grant.revision,1);assert.equal(grant.replay,false);
  assert.deepEqual(await send(first),{...grant,replay:true});
  await assert.rejects(send([...first.slice(0,7),'different reason']),/REQUEST_CONFLICT/);
  await assert.rejects(send([randomUUID(),seed.caseId,'GRANT',reviewer,['WORK_READ'],expires,0,'stale revision']),/REVISION_CONFLICT/);
  assert.equal((await send([randomUUID(),seed.caseId,'GRANT',reviewer,['WORK_READ','DELIVERABLE_APPROVE_INTERNAL'],expires,1,'synthetic reviewer'])).revision,2);
  await assert.rejects(runtime.query(command,[randomUUID(),seed.caseId,'GRANT','forged',['WORK_READ'],expires,2,'forged']),/permission denied/i);
  await assert.rejects(authority.query('SELECT * FROM public.paid_assessment_case_assignment_v1'),/permission denied/i);
  const app=express();app.use(express.json());
  // Synthetic session bridge ONLY in test; production must use existing staffAuth.
  app.use((req,_res,next)=>{
   const subject=req.get('x-test-subject');
   if(subject){req.staffEmail='synthetic@example.test';req.staffIdentity={issuer:'https://accounts.google.com',subject};}
   next();
  });
  app.use('/workspace',createAdminAssessmentAuthorizedWorkspaceRouter(runtime,origin));
  const server=app.listen(0,'127.0.0.1');
  try{
   if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
   const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/workspace/';
   const request=(path:string,subject?:string,input?:unknown,requestOrigin=origin)=>fetch(url+path,{
    method:input===undefined?'GET':'POST',
    headers:{...(subject?{'x-test-subject':subject}:{}),'content-type':'application/json','origin':requestOrigin,'x-assessment-workspace':'1'},
    ...(input===undefined?{}:{body:JSON.stringify(input)}),
   });
   const root=seed.caseId;
   const input={selectionId:seed.selected.saved.id,selectionVersion:seed.selected.saved.version,expectedVersion:0,draft:seed.model.snapshot.draft};
   assert.equal((await request(root+'/context')).status,401);
   assert.equal((await request(root+'/context','unassigned')).status,403);
   assert.equal((await request(randomUUID()+'/context',author)).status,403);
   assert.equal((await request(root+'/context',author)).status,200);
   assert.equal((await request(root+'/draft',author,input,'https://evil.example.test')).status,403);
   assert.equal((await request(root+'/draft',reviewer,input)).status,403);
   const created=await request(root+'/draft',author,input);assert.equal(created.status,200);
   const saved=(await created.json() as {saved:StoredWorkspaceDraft}).saved;assert.equal(saved.version,1);
   const unchanged=await request(root+'/draft',author,{...input,expectedVersion:1});assert.equal(unchanged.status,200);
   assert.deepEqual((await unchanged.json() as {saved:StoredWorkspaceDraft}).saved,saved);
   const draft=structuredClone(input.draft);draft.options[0]!.why+=' synthetic revision';
   const revised=await request(root+'/draft',author,{...input,draft,expectedVersion:1});assert.equal(revised.status,200);
   assert.equal((await revised.json() as {saved:StoredWorkspaceDraft}).saved.version,2);
   assert.equal((await request(root+'/draft',author,{...input,draft,expectedVersion:1})).status,409);
   assert.equal((await request(root+'/draft',reviewer)).status,200);
   // Actual source preparation edit; same handoff, new selection. No old review carry-forward.
   const changed=structuredClone(seed.model.selection);
   changed.candidates[0]!.requestedFrom+=' synthetic revision';
   const newSelection=(await new PaidAssessmentPreparationSelectionRepo(owner).save(root,seed.actor,changed)).view.saved!;
   assert.equal(newSelection.version,seed.selected.saved.version+1);
   assert.equal((await request(root+'/draft',author)).status,409);
   const candidateResponse=await request(root+'/draft/rebind-candidate',author);
   assert.equal(candidateResponse.status,200);
   const {candidate}=await candidateResponse.json() as {candidate:{priorItems:Array<{id:string}>}};
   assert.ok(candidate.priorItems.length>0);
   const rebind={selectionId:newSelection.id,selectionVersion:newSelection.version,expectedVersion:2,
    mappings:candidate.priorItems.map(x=>({fromPreparationItemId:x.id,disposition:'EXCLUDE',toPreparationItemId:null,confirmedByUser:true}))};
   assert.equal((await request(root+'/draft/rebind',reviewer,rebind)).status,403);
   const rebound=await request(root+'/draft/rebind',author,rebind);assert.equal(rebound.status,201);
   const reboundData=await rebound.json() as {saved:StoredWorkspaceDraft;reviewCarryForward:boolean};
   assert.equal(reboundData.saved.version,3);assert.equal(reboundData.reviewCarryForward,false);
   assert.equal(reboundData.saved.snapshot.rebindHistory?.at(-1)?.actor,grant.principalId);
   // Role can neither mutate old revisions nor insert without transaction authority.
   for(const sql of ['UPDATE public.paid_assessment_workspace_draft_v1 SET version=version','DELETE FROM public.paid_assessment_workspace_draft_v1','TRUNCATE public.paid_assessment_workspace_draft_v1']){
    await assert.rejects(runtime.query(sql),/permission denied/i);
   }
   await assert.rejects(runtime.query(`INSERT INTO public.paid_assessment_workspace_draft_v1
    (id,source_case_id,handoff_id,selection_id,selection_version,version,draft_json,draft_hash,created_by_user_id)
    VALUES($1,$2,$3,$4,$5,100,'{}','${'a'.repeat(64)}',$6)`,
    [randomUUID(),root,seed.handoff.id,newSelection.id,newSelection.version,grant.principalId]),/row-level security/i);
   // The same case lock used by authorized transactions blocks revocation until commit.
   const revoke=[randomUUID(),root,'REVOKE',author,null,null,2,'synthetic revocation'];
   await withLocalAssessmentCaseAccess(runtime,root,{issuer:'https://accounts.google.com',subject:author},'WORK_READ',async()=>{
    const c=await authority.connect();
    try{
     await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='250ms'");
     await assert.rejects(c.query(command,revoke),/lock timeout/i);
    }finally{await c.query('ROLLBACK');c.release();}
   });
   assert.equal((await send(revoke)).revision,3);
   assert.equal((await request(root+'/context',author)).status,403);
   assert.equal((await request(root+'/context',reviewer)).status,200);
   const again=await send([randomUUID(),root,'GRANT',author,['WORK_READ'],expires,3,'synthetic regrant']);
   assert.equal(again.revision,4);assert.equal(again.principalId,grant.principalId);
   assert.equal((await request(root+'/draft',author)).status,200);
   assert.equal((await request(root+'/draft',author,{...input,expectedVersion:3})).status,403);
   const audit=await owner.query('SELECT action,mapping_revision FROM public.paid_assessment_authority_event_v1 WHERE case_id=$1 ORDER BY mapping_revision',[root]);
   assert.deepEqual(audit.rows,[{action:'GRANT',mapping_revision:1},{action:'GRANT',mapping_revision:2},{action:'REVOKE',mapping_revision:3},{action:'GRANT',mapping_revision:4}]);
   await assert.rejects(owner.query('UPDATE public.paid_assessment_authority_event_v1 SET action=action WHERE case_id=$1',[root]),/append-only/i);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
 }finally{await Promise.all([authority.end(),runtime.end(),owner.end()]);}
});
