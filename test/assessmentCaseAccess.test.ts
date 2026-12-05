import test from 'node:test';
import assert from 'node:assert/strict';
import type {Pool,PoolClient} from 'pg';
import {StaffAuthService} from '../src/services/staffAuthService';
import {withAssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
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
  rows=[row];assert.equal(await withAssessmentCaseAccess(pool,id,identity,'WORK_READ',async(c,a)=>{assert.equal(c,client);assert.deepEqual(a,row);called++;return 'ok';}),'ok');
  assert.equal(called,1);assert.deepEqual(log.slice(-2),['COMMIT','RELEASE']);
});
