import test from 'node:test';
import assert from 'node:assert/strict';
import type {Pool,PoolClient} from 'pg';
import {withLocalAssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
import {AssessmentLocalTextSourceRepo} from '../src/services/assessmentLocalTextSourceRepo';
const id='11111111-1111-4111-8111-111111111111',principal='22222222-2222-4222-8222-222222222222';
const identity={issuer:'https://accounts.google.com' as const,subject:'test-text'};
const row={case_id:id,tenant_id:null,organization_id:null,service_id:null,support_target_id:null,mapping_revision:1,principal_id:principal,factact_actor_id:null};
test('original text preserves exact bytes, server computes SHA; wrong case or altered bytes deny',async()=>{
 let stored:Record<string,unknown>|undefined;
 const client={query:async(sql:string,p:unknown[]=[])=>{
   if(sql.includes('resolve_local_paid_assessment_case_access'))return {rows:[row]};
   if(sql.startsWith('INSERT')){stored={case_id:p[0],source_id:p[1],source_version:1,source_kind:p[2],source_bytes:p[3],source_sha256:p[4]};return {rows:[]};}
   if(sql.startsWith('SELECT case_id'))return {rows:stored?[stored]:[]};
   return {rows:[]};},release:()=>{}} as unknown as PoolClient;
 const pool={connect:async()=>client} as unknown as Pick<Pool,'connect'>;
 const run=<T>(permission:Parameters<typeof withLocalAssessmentCaseAccess>[3],fn:(repo:AssessmentLocalTextSourceRepo)=>Promise<T>)=>
   withLocalAssessmentCaseAccess(pool,id,identity,permission,(c,a)=>fn(new AssessmentLocalTextSourceRepo(c,a)));
 const original='  お客様の発言：確認中\r\n';
 const ref=await run('EVIDENCE_RECORD',r=>r.recordOriginal({kind:'INTERVIEW_RECORD',text:original}));
 assert.equal((await run('EVIDENCE_REVIEW',r=>r.readOriginal(id,ref))).toString('utf8'),original);
 await assert.rejects(run('EVIDENCE_REVIEW',r=>r.readOriginal(principal,ref)),/SCOPE_INVALID/);
 await assert.rejects(run('WORK_READ',r=>r.recordOriginal({kind:'INTERVIEW_RECORD',text:'denied'})),/OPERATION_ACCESS_DENIED/);
 stored!.source_bytes=Buffer.from('altered');
 await assert.rejects(run('EVIDENCE_REVIEW',r=>r.readOriginal(id,ref)),/SOURCE_MISMATCH/);
});

test('blank and UTF-8 byte overflow are rejected before INSERT',async()=>{
 let inserts=0;
 const client={query:async(sql:string)=>{
   if(sql.includes('resolve_local_paid_assessment_case_access'))return {rows:[row]};
   if(sql.startsWith('INSERT'))inserts++;
   return {rows:[]};
 },release:()=>{}} as unknown as PoolClient;
 const pool={connect:async()=>client} as unknown as Pick<Pool,'connect'>;
 const record=(text:string)=>withLocalAssessmentCaseAccess(pool,id,identity,'EVIDENCE_RECORD',(c,a)=>
   new AssessmentLocalTextSourceRepo(c,a).recordOriginal({kind:'SYSTEM_OBSERVATION',text}));
 await assert.rejects(record(' \r\n\t '),/ASSESSMENT_LOCAL_TEXT_SIZE_OR_ENCODING_INVALID/);
 // 30,000 UTF-16 code units pass the schema length guard but exceed 64 KiB as UTF-8.
 await assert.rejects(record('界'.repeat(30_000)),/ASSESSMENT_LOCAL_TEXT_SIZE_OR_ENCODING_INVALID/);
 await assert.rejects(record('x'.repeat(65_537)));
 assert.equal(inserts,0);
});
