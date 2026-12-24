import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {withLocalAssessmentCaseAccess,type AssessmentPermission} from '../src/services/assessmentCaseAccess';
import {seedRealAssessmentSource} from './support/assessmentRealSourceFixture';

const ownerUrl=process.env.ASSESSMENT_P2_FORMAL_OWNER_PG_URL;
const runtimeUrl=process.env.ASSESSMENT_P2_FORMAL_RUNTIME_PG_URL;
const run=ownerUrl&&runtimeUrl?test:test.skip;
const readOperations:AssessmentPermission[]=['WORK_READ','EVIDENCE_REVIEW','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE'];

run('corrected formal Workspace policy permits only the six accepted LOCAL read operations',async()=>{
 const owner=new Pool({connectionString:ownerUrl!}),runtime=new Pool({connectionString:runtimeUrl!});
 try{
  const seed=await seedRealAssessmentSource(owner,'p2-formal-reader',[...readOperations,'WORK_WRITE']);
  const identity={issuer:'https://accounts.google.com' as const,subject:'p2-formal-reader'};
  for(const operation of readOperations){
   const count=await withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,operation,async client=>
    Number((await client.query('SELECT count(*)::int n FROM public.paid_assessment_workspace_draft_v1 WHERE source_case_id=$1',[seed.caseId])).rows[0]!.n));
   assert.equal(count,1,operation);
  }
  const bare=await runtime.query('SELECT count(*)::int n FROM public.paid_assessment_workspace_draft_v1');
  assert.equal(Number(bare.rows[0]!.n),0,'missing context must see no Workspace rows');
  const writeCount=await withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'WORK_WRITE',async client=>
   Number((await client.query('SELECT count(*)::int n FROM public.paid_assessment_workspace_draft_v1 WHERE source_case_id=$1',[seed.caseId])).rows[0]!.n));
  assert.equal(writeCount,0,'WORK_WRITE is not a formal Workspace read permission');
  await assert.rejects(withLocalAssessmentCaseAccess(runtime,randomUUID(),identity,'WORK_READ',async()=>1),/CASE_ACCESS_DENIED/);
  await assert.rejects(runtime.query('SELECT * FROM public.paid_assessment_case_assignment_v1'),/permission denied/);
  await owner.query('UPDATE public.paid_assessment_case_assignment_v1 SET revoked_at=clock_timestamp() WHERE case_id=$1',[seed.caseId]);
  await assert.rejects(withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'WORK_READ',async()=>1),/CASE_ACCESS_DENIED/);
 }finally{await runtime.end();await owner.end();}
});
