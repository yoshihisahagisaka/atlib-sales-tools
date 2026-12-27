import test from 'node:test';
import assert from 'node:assert/strict';
import type {Pool,PoolClient} from 'pg';
import {StaffAuthService} from '../src/services/staffAuthService';
import {withAssessmentCaseAccess,withLocalAssessmentCaseAccess,assertLocalAssessmentCaseAccess,assertAssessmentCaseAccess,type AssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
import {AssessmentStoredArtifactRepo} from '../src/services/assessmentStoredArtifactRepo';
import type {AssessmentArtifactStore} from '../src/services/assessmentArtifactStorage';
import type {DeliverableArtifact,DeliverableReviewAuthority} from '../src/domain/paidAssessmentDeliverableReview';
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const identity={issuer:'https://accounts.google.com' as const,subject:'synthetic-subject'};
const row={case_id:id,tenant_id:id,organization_id:id,service_id:id,support_target_id:id,mapping_revision:1,principal_id:id,factact_actor_id:other};
test('legacy sessions remain valid but verified subject is carried only in new signed session',()=>{
  const auth=new StaffAuthService('synthetic-test-secret');
  assert.equal(auth.verifySessionToken(auth.issueSessionToken({email:'staff@example.test'})).identity,undefined);
  const signed=auth.issueSessionToken({email:'staff@example.test',identity});
  assert.deepEqual(auth.verifySessionToken(signed).identity,identity);
});
test('case authority denies legacy session, missing assignment and foreign scope; same transaction commits or rolls back',async()=>{
  const log:string[]=[];let rows:unknown[]=[row],called=0;
  const client={query:async(sql:string,params?:unknown[])=>{log.push(sql);
    if(sql.startsWith('SELECT')){assert.deepEqual(params,[id,identity.issuer,identity.subject,'WORK_READ']);return {rows};}
    return {rows:[]};},release:()=>log.push('RELEASE')} as unknown as PoolClient;
  const pool={connect:async()=>client} as unknown as Pick<Pool,'connect'>;
  await assert.rejects(withAssessmentCaseAccess(pool,id,undefined,'WORK_READ',async()=>{called++;}),/VERIFIED_IDENTITY_REQUIRED/);assert.deepEqual(log,[]);
  rows=[];await assert.rejects(withAssessmentCaseAccess(pool,id,identity,'WORK_READ',async()=>{called++;}),/ACCESS_DENIED/);
  assert.deepEqual(log.slice(-2),['ROLLBACK','RELEASE']);
  rows=[{...row,case_id:other}];await assert.rejects(withAssessmentCaseAccess(pool,id,identity,'WORK_READ',async()=>{called++;}),/ACCESS_DENIED/);
  rows=[row];assert.equal(await withAssessmentCaseAccess(pool,id,identity,'WORK_READ',async(c,a)=>{assert.equal(c,client);assert.deepEqual(a,{...row,permission:'WORK_READ'});called++;return 'ok';}),'ok');
  assert.equal(called,1);assert.deepEqual(log.slice(-2),['COMMIT','RELEASE']);
});

test('operation capability is bound to actual transaction, permission and lifetime; forged/escaped contexts deny before IO',async()=>{
  let queryCount=0,storageCount=0;
  const client={query:async(sql:string)=>{queryCount++;return {rows:sql.startsWith('SELECT')?[row]:[]};},release:()=>{}} as unknown as PoolClient;
  const pool={connect:async()=>client} as unknown as Pick<Pool,'connect'>;
  const store={create:async()=>{storageCount++;throw Error('unexpected IO');},read:async()=>{storageCount++;throw Error('unexpected IO');}} satisfies AssessmentArtifactStore;
  let escaped:AssessmentCaseAccess|undefined;
  await withAssessmentCaseAccess(pool,id,identity,'WORK_READ',async(c,a)=>{
    escaped=a;
    assertAssessmentCaseAccess(c,a,'WORK_READ');
    assert.throws(()=>assertAssessmentCaseAccess(c,{...a},'WORK_READ'),/OPERATION_ACCESS_DENIED/);
    assert.throws(()=>assertAssessmentCaseAccess({} as PoolClient,a,'WORK_READ'),/OPERATION_ACCESS_DENIED/);
    const count=queryCount;
    const repository=new AssessmentStoredArtifactRepo(c,a,store);
    const hash='a'.repeat(64);
    await assert.rejects(repository.latest(id,other),/OPERATION_ACCESS_DENIED/);
    await assert.rejects(repository.insertGenerated({} as DeliverableArtifact,{} as never,other),/OPERATION_ACCESS_DENIED/);
    await assert.rejects(repository.review(id,other,{action:'APPROVE_INTERNAL',reason:null,expectedVersion:1,expectedArtifactSha256:hash},{} as DeliverableReviewAuthority),/OPERATION_ACCESS_DENIED/);
    await assert.rejects(repository.review(id,other,{action:'RETURN',reason:'reason',expectedVersion:1,expectedArtifactSha256:hash},{} as DeliverableReviewAuthority),/OPERATION_ACCESS_DENIED/);
    await assert.rejects(repository.supersede(id,other,{} as DeliverableReviewAuthority,'reason'),/OPERATION_ACCESS_DENIED/);
    assert.equal(queryCount,count);assert.equal(storageCount,0);
  });
  assert.throws(()=>assertAssessmentCaseAccess(client,escaped!,'WORK_READ'),/OPERATION_ACCESS_DENIED/);
});
test('authority expiry or scope change at final check rolls back; no stale success',async()=>{
  for(const finalRows of [[],[{...row,mapping_revision:2}]]){
    const log:string[]=[];let reads=0;
    const client={query:async(sql:string)=>{log.push(sql);return {rows:sql.startsWith('SELECT')?(++reads===1?[row]:finalRows):[]};},release:()=>log.push('RELEASE')} as unknown as PoolClient;
    const pool={connect:async()=>client} as unknown as Pick<Pool,'connect'>;
    await assert.rejects(withAssessmentCaseAccess(pool,id,identity,'WORK_READ',async()=> 'not committed'),/CASE_ACCESS_DENIED|CASE_AUTHORITY_CHANGED/);
    assert.equal(reads,2);assert.equal(log.includes('COMMIT'),false);assert.deepEqual(log.slice(-2),['ROLLBACK','RELEASE']);
  }
});

test('standalone case authority requires explicit local entry point and no fabricated Core IDs',async()=>{
  const local={...row,tenant_id:null,organization_id:null,service_id:null,support_target_id:null,factact_actor_id:null};
  const log:string[]=[];
  const client={query:async(sql:string)=>{log.push(sql);return {rows:sql.startsWith('SELECT')?[local]:[]};},release:()=>{}} as unknown as PoolClient;
  const pool={connect:async()=>client} as unknown as Pick<Pool,'connect'>;
  await withLocalAssessmentCaseAccess(pool,id,identity,'EVIDENCE_CONFIRM',async(c,a)=>{
    assertLocalAssessmentCaseAccess(c,a,'EVIDENCE_CONFIRM');assert.equal(a.tenant_id,null);
  });
  assert.equal(log.filter(x=>x.includes('resolve_local_paid_assessment_case_access')).length,2);
  let called=false;
  await assert.rejects(withAssessmentCaseAccess(pool,id,identity,'WORK_READ',async()=>{called=true;}));
  assert.equal(called,false);
  assert.equal(log.filter(x=>x.includes('resolve_local_paid_assessment_case_access')).length,2);
});
