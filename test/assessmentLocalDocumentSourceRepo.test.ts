import test from 'node:test';
import assert from 'node:assert/strict';
import type {PoolClient} from 'pg';
import {withLocalAssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
import {AssessmentLocalDocumentSourceRepo} from '../src/services/assessmentLocalDocumentSourceRepo';

const caseId='11111111-1111-4111-8111-111111111111',principal='22222222-2222-4222-8222-222222222222';
const identity={issuer:'https://accounts.google.com' as const,subject:'document-user'};
const access={case_id:caseId,tenant_id:null,organization_id:null,service_id:null,support_target_id:null,
  mapping_revision:1,principal_id:principal,factact_actor_id:null};
const requestId='33333333-3333-4333-8333-333333333333';

test('document reservation is transaction-serialized and idempotent only for identical bytes',async()=>{
  let stored:Record<string,unknown>|undefined,inserts=0;
  const client={query:async(sql:string,params:unknown[]=[]):Promise<{rows:any[]}|any>=>{
    if(sql.includes('resolve_local_paid_assessment_case_access'))return {rows:[access]};
    if(sql.includes('FROM public.paid_assessment_document_reservation_v1 WHERE case_id=$1 AND request_id=$2'))return {rows:stored?[stored]:[]};
    if(sql.startsWith('INSERT INTO public.paid_assessment_document_reservation_v1')){
      inserts++;stored={case_id:params[0],request_id:params[1],source_id:params[2],source_format:params[3],
        expected_sha256:params[4],expected_size:params[5],reserved_by:params[6]};return {rows:[]};
    }
    return {rows:[]};
  },release:()=>{}} as unknown as PoolClient;
  const pool={connect:async()=>client};
  const store={create:async()=>{throw new Error('not used');},read:async()=>{throw new Error('not used');}};
  const inspector={inspect:async()=>{throw new Error('not used');}};
  const pdf=Buffer.from('%PDF-real-reservation-bytes');
  const first=await withLocalAssessmentCaseAccess(pool,caseId,identity,'EVIDENCE_RECORD',(_client,a)=>
    new AssessmentLocalDocumentSourceRepo(client,a,store,inspector).reserve(requestId,'PDF',pdf));
  const second=await withLocalAssessmentCaseAccess(pool,caseId,identity,'EVIDENCE_RECORD',(_client,a)=>
    new AssessmentLocalDocumentSourceRepo(client,a,store,inspector).reserve(requestId,'PDF',Buffer.from(pdf)));
  assert.deepEqual(second,first);assert.equal(inserts,1);
  await assert.rejects(withLocalAssessmentCaseAccess(pool,caseId,identity,'EVIDENCE_RECORD',(_client,a)=>
    new AssessmentLocalDocumentSourceRepo(client,a,store,inspector).reserve(requestId,'PDF',Buffer.from('%PDF-changed'))),/IDEMPOTENCY_CONFLICT/);
  assert.equal(inserts,1);
});

test('ingestion never uploads a second time following an unknown write result',async()=>{
  const {ingestAssessmentDocument}=await import('../src/services/assessmentDocumentIngest');
  let stored:Record<string,unknown>|undefined,inserts=0,uploads=0,committed=false;
  const client={query:async(sql:string,params:unknown[]=[]):Promise<{rows:any[]}|any>=>{
    if(sql==='COMMIT'){committed=true;return {rows:[]};}
    if(sql.includes('resolve_local_paid_assessment_case_access'))return {rows:[access]};
    if(sql.includes('FROM public.paid_assessment_document_reservation_v1 WHERE case_id=$1 AND request_id=$2'))return {rows:stored?[stored]:[]};
    if(sql.startsWith('INSERT INTO public.paid_assessment_document_reservation_v1')){
      inserts++;stored={case_id:params[0],request_id:params[1],source_id:params[2],source_format:params[3],
        expected_sha256:params[4],expected_size:params[5],reserved_by:params[6]};return {rows:[]};
    }
    if(sql.includes('LEFT JOIN public.paid_assessment_document_original_v1'))return {rows:stored?[stored]:[]};
    return {rows:[]};
  },release:()=>{}} as unknown as PoolClient;
  const deps={pool:{connect:async()=>client},store:{create:async()=>{
    assert.equal(committed,true);uploads++;throw new Error('unknown storage result');
  },read:async()=>{throw new Error('not registered');}},inspector:{inspect:async()=>{assert.fail('unregistered');}}};
  const pdf=Buffer.from('%PDF-real-reservation-bytes');
  const first=await ingestAssessmentDocument(deps,caseId,identity,requestId,'PDF',pdf);
  assert.equal(first.status,'PENDING_RECONCILIATION');
  const second=await ingestAssessmentDocument(deps,caseId,identity,requestId,'PDF',pdf);
  assert.deepEqual(second,first);assert.equal(inserts,1);assert.equal(uploads,1);
});
