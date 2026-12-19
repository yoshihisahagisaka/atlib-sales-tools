import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {withLocalAssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
import {AssessmentLocalEvidenceRepo} from '../src/services/assessmentLocalEvidenceRepo';
const caseId='11111111-1111-4111-8111-111111111111',principal='22222222-2222-4222-8222-222222222222';
const identity={issuer:'https://accounts.google.com' as const,subject:'test-local'};
const row={case_id:caseId,tenant_id:null,organization_id:null,service_id:null,support_target_id:null,mapping_revision:1,principal_id:principal,factact_actor_id:null};
test('record, human confirm, read actual source bytes, revoke; old revisions cannot be reused',async()=>{
 let bytes=Buffer.from('synthetic interview notes'),latest:Record<string,unknown>|undefined;
 const original=Buffer.from(bytes);
 const source={kind:'INTERVIEW_RECORD',id:principal,version:1,sha256:createHash('sha256').update(bytes).digest('hex'),locator:'section 1'};
 const client={query:async(sql:string,p:unknown[]=[])=>{
   if(sql.includes('resolve_local_paid_assessment_case_access'))return {rows:[row]};
   if(sql.includes('clock_timestamp() AS at'))return {rows:[{at:'2026-12-05T00:00:00.000Z'}]};
   if(sql.startsWith('SELECT case_id'))return {rows:latest?[latest]:[]};
   if(sql.includes('INSERT INTO public.paid_assessment_local_evidence_revision_v1')){
     latest=sql.includes("'REVOKED',NULL,NULL")?{case_id:p[0],evidence_id:p[1],revision:p[2],action:'REVOKED'}:
       {case_id:p[0],evidence_id:p[1],revision:p[2],action:p[3],record_json:JSON.parse(String(p[4])),record_hash:p[5]};}
   return {rows:[]};},release:()=>{}} as unknown as PoolClient;
 const pool={connect:async()=>client} as unknown as Pick<Pool,'connect'>;
 const run=<T>(permission:Parameters<typeof withLocalAssessmentCaseAccess>[3],fn:(repo:AssessmentLocalEvidenceRepo)=>Promise<T>)=>
   withLocalAssessmentCaseAccess(pool,caseId,identity,permission,(c,a)=>fn(new AssessmentLocalEvidenceRepo(c,a,{readOriginal:async(k,s)=>{assert.equal(k,caseId);assert.equal(s.id,source.id);return bytes;}})));
 const ref=await run('EVIDENCE_RECORD',r=>r.record({kind:'OBSERVATION',statement:'確認対象',source}));
 await assert.rejects(run('EVIDENCE_RECORD',r=>r.confirm(ref,'FACT')),/OPERATION_ACCESS_DENIED/);
 const confirmed=await run('EVIDENCE_CONFIRM',r=>r.confirm(ref,'FACT'));
 assert.equal(confirmed.version,2);
 await assert.rejects(run('EVIDENCE_REVIEW',r=>r.readCurrent(caseId,ref)),/NOT_CURRENT/);
 assert.equal((await run('EVIDENCE_REVIEW',r=>r.readCurrent(caseId,confirmed))).kind,'FACT');
 bytes=Buffer.from('tampered');await assert.rejects(run('EVIDENCE_REVIEW',r=>r.readCurrent(caseId,confirmed)),/SOURCE_BYTES_MISMATCH/);bytes=original;
 await run('EVIDENCE_REVOKE',r=>r.revoke(confirmed,'correction'));
 await assert.rejects(run('EVIDENCE_REVIEW',r=>r.readCurrent(caseId,confirmed)),/NOT_CURRENT/);
});
