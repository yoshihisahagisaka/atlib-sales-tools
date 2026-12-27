import test from 'node:test';
import assert from 'node:assert/strict';
import type {Pool,PoolClient,QueryResult} from 'pg';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {withAssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
import {AssessmentArtifactReservationRepo} from '../src/services/assessmentArtifactReservation';
import {assessmentArtifactKey,type AssessmentArtifactLocation,type AssessmentArtifactStore,type AssessmentArtifactTarget} from '../src/services/assessmentArtifactStorage';

const caseId='11111111-1111-4111-8111-111111111111',artifactId='22222222-2222-4222-8222-222222222222';
const principal='33333333-3333-4333-8333-333333333333',actor='44444444-4444-4444-8444-444444444444';
const identity={issuer:'https://accounts.google.com' as const,subject:'reservation-test'};
const accessRow={case_id:caseId,tenant_id:caseId,organization_id:caseId,service_id:caseId,support_target_id:caseId,mapping_revision:1,principal_id:principal,factact_actor_id:actor};
const target:AssessmentArtifactTarget={caseId,artifactId,version:1,format:'PDF'};
const bytes=Buffer.from('%PDF-1.7\nreservation\n'),sha=createHash('sha256').update(bytes).digest('hex');
const location:AssessmentArtifactLocation={bucket:'isolated-assessment-test',key:assessmentArtifactKey(target),generation:'123',sizeBytes:bytes.length,sha256:sha};

function harness(){
  let reservation:Record<string,unknown>|undefined,latestAction='RESERVED',reads=0;
  const queries:string[]=[];
  const client={query:async(sql:string,params:unknown[]=[])=>{
    queries.push(sql);
    if(sql.startsWith('SELECT * FROM public.resolve_'))return {rows:[accessRow]};
    if(sql.includes('INSERT INTO public.paid_assessment_deliverable_reservation_v1')){
      reservation={id:params[0],case_id:params[1],artifact_id:params[2],artifact_version:params[3],format:params[4],expected_sha256:params[5],
        expected_size_bytes:params[6],preparation_selection_hash:params[7],workspace_hash:params[8],reserved_by_principal_id:params[9],reserved_at:params[10]};
      return {rows:[]};
    }
    if(sql.includes('FROM public.paid_assessment_deliverable_reservation_v1 WHERE'))return {rows:reservation?[reservation]:[]};
    if(sql.includes('SELECT action FROM public.paid_assessment_deliverable_reservation_event_v1'))return {rows:[{action:latestAction}]};
    if(sql.includes('INSERT INTO public.paid_assessment_deliverable_reservation_event_v1')){latestAction=String(params[2]);return {rows:[]};}
    return {rows:[]};
  },release:()=>undefined} as unknown as PoolClient;
  const pool={connect:async()=>client} as unknown as Pick<Pool,'connect'>;
  const store={create:async()=>{throw Error('upload is deliberately outside repository transaction');},read:async(_target:AssessmentArtifactTarget,_location:AssessmentArtifactLocation)=>{reads++;return bytes;}} satisfies AssessmentArtifactStore;
  return {pool,client,store,queries,get reads(){return reads;},get latestAction(){return latestAction;}};
}

test('commits reservation before upload and reconciles only an exact pinned generation under a separate permission',async()=>{
  const h=harness();let reservationId='';
  await withAssessmentCaseAccess(h.pool,caseId,identity,'DELIVERABLE_RESERVE',async(client,access)=>{
    const repo=new AssessmentArtifactReservationRepo(client,access,h.store);
    const saved=await repo.reserve({target,expectedSha256:sha,expectedSizeBytes:bytes.length,preparationSelectionHash:'a'.repeat(64),workspaceHash:'b'.repeat(64)});
    reservationId=saved.reservationId;assert.equal(saved.reservedBy,principal);assert.equal(h.reads,0);
  });
  await withAssessmentCaseAccess(h.pool,caseId,identity,'DELIVERABLE_RECONCILE',async(client,access)=>{
    const result=await new AssessmentArtifactReservationRepo(client,access,h.store).reconcile(reservationId,location);
    assert.equal(result.location.generation,'123');
  });
  assert.equal(h.reads,1);assert.equal(h.latestAction,'UPLOAD_CONFIRMED');
  assert.equal(h.queries.some(sql=>sql.includes('INSERT INTO public.paid_assessment_deliverable_reservation_v1')),true);
});

test('mismatched reconciliation is rejected before storage IO and remains append-only',async()=>{
  const h=harness();let reservationId='';
  await withAssessmentCaseAccess(h.pool,caseId,identity,'DELIVERABLE_RESERVE',async(client,access)=>{
    reservationId=(await new AssessmentArtifactReservationRepo(client,access,h.store).reserve({target,expectedSha256:sha,expectedSizeBytes:bytes.length,
      preparationSelectionHash:'a'.repeat(64),workspaceHash:'b'.repeat(64)})).reservationId;
  });
  await assert.rejects(withAssessmentCaseAccess(h.pool,caseId,identity,'DELIVERABLE_RECONCILE',async(client,access)=>
    new AssessmentArtifactReservationRepo(client,access,h.store).reconcile(reservationId,{...location,sha256:'f'.repeat(64)})),/RECONCILIATION_MISMATCH/);
  assert.equal(h.reads,0);assert.equal(h.latestAction,'RESERVED');
});

test('candidate SQL keeps reservation history immutable and RLS operation-specific without granting a runtime role',()=>{
  const sql=readFileSync('prototypes/paid-assessment-work-tool/deliverable-storage.sql','utf8');
  assert.match(sql,/validate_assessment_deliverable_reservation_event/);
  assert.match(sql,/pg_advisory_xact_lock/);
  assert.match(sql,/Reservation location mismatch/);
  assert.match(sql,/Finalization differs from confirmed generation/);
  assert.match(sql,/Finalization requires complete artifact/);
  assert.match(sql,/Reservation actor mismatch/);
  assert.match(sql,/Reservation event time must be monotonic/);
  assert.doesNotMatch(sql,/FOR UPDATE/);
  assert.match(sql,/ENABLE ROW LEVEL SECURITY/g);
  assert.match(sql,/FORCE ROW LEVEL SECURITY/g);
  assert.match(sql,/NULLIF\(current_setting\('atlib\.assessment_case',true\),' '\)|NULLIF\(current_setting\('atlib\.assessment_case',true\),''\)/);
  assert.match(sql,/DELIVERABLE_RESERVE/);assert.match(sql,/DELIVERABLE_RECONCILE/);
  assert.doesNotMatch(sql,/GRANT\s+(SELECT|INSERT|UPDATE|DELETE|TRUNCATE|ALL)/i);
});
