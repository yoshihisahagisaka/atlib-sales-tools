import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {CUSTOMER_PDF_SELF_APPROVAL_PREFIX,isApprovedCustomerPdf,validateStoredDeliverableArtifact,customerReleaseAllowed,reviewDeliverableArtifact,supersedeDeliverableArtifact,type DeliverableArtifact,type DeliverableReviewAuthority} from '../src/domain/paidAssessmentDeliverableReview';

const bytes=new TextEncoder().encode('synthetic deliverable');
const byteHash=createHash('sha256').update(bytes).digest('hex');
const artifact=(reviewed=true):DeliverableArtifact=>({artifactId:'11111111-1111-4111-8111-111111111111',caseId:'22222222-2222-4222-8222-222222222222',version:3,
  format:'DOCX',artifactSha256:byteHash,preparationSelection:{id:'33333333-3333-4333-8333-333333333333',version:2,hash:'b'.repeat(64)},
  workspace:{version:5,hash:'c'.repeat(64)},evidenceReviewHash:reviewed?'d'.repeat(64):null,optionScenarioReviewHash:reviewed?'e'.repeat(64):null,
  status:'INTERNAL_REVIEW',generatedBy:'consultant@example.test',generatedAt:'2026-12-03T01:00:00.000Z',
  events:[{sequence:1,action:'GENERATED',actor:'consultant@example.test',at:'2026-12-03T01:00:00.000Z',reason:null}]});
const authority=(permissions:DeliverableReviewAuthority['permissions']=['DELIVERABLE_RETURN','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_SUPERSEDE']):DeliverableReviewAuthority=>({
  authenticatedActor:'reviewer@example.test',serverAt:'2026-12-03T02:00:00.000Z',permissions,current:{
    caseId:'22222222-2222-4222-8222-222222222222',artifactId:'11111111-1111-4111-8111-111111111111',artifactVersion:3,artifactSha256:byteHash,
    preparationSelectionId:'33333333-3333-4333-8333-333333333333',preparationSelectionVersion:2,preparationSelectionHash:'b'.repeat(64),
    workspaceVersion:5,workspaceHash:'c'.repeat(64),evidenceReviewHash:'d'.repeat(64),optionScenarioReviewHash:'e'.repeat(64),
  }});

test('internal approval binds exact bytes and sources but never becomes customer release',()=>{
  const approved=reviewDeliverableArtifact(artifact(),{action:'APPROVE_INTERNAL',reason:'internal review complete',expectedVersion:3,expectedArtifactSha256:byteHash},authority(),bytes);
  assert.equal(approved.status,'INTERNALLY_APPROVED');assert.equal(approved.events.at(-1)?.actor,'reviewer@example.test');
  assert.equal(customerReleaseAllowed(approved),false);
});

test('rejects stale bytes, absent authority bindings and approval reuse after return or supersede',()=>{
  assert.throws(()=>reviewDeliverableArtifact(artifact(),{action:'APPROVE_INTERNAL',reason:null,expectedVersion:3,expectedArtifactSha256:'f'.repeat(64)},authority(),bytes),/conflict/);
  assert.throws(()=>reviewDeliverableArtifact(artifact(false),{action:'APPROVE_INTERNAL',reason:null,expectedVersion:3,expectedArtifactSha256:byteHash},authority(),bytes),/stale/);
  assert.throws(()=>reviewDeliverableArtifact(artifact(),{action:'APPROVE_INTERNAL',reason:null,expectedVersion:3,expectedArtifactSha256:byteHash},authority(),new Uint8Array([1])),/bytes/);
  assert.throws(()=>reviewDeliverableArtifact(artifact(),{action:'APPROVE_INTERNAL',reason:null,expectedVersion:3,expectedArtifactSha256:byteHash},authority([]),bytes),/permission/);
  const returned=reviewDeliverableArtifact(artifact(),{action:'RETURN',reason:'revise',expectedVersion:3,expectedArtifactSha256:byteHash},authority(),bytes);
  assert.equal(returned.status,'RETURNED');
  assert.throws(()=>reviewDeliverableArtifact(returned,{action:'APPROVE_INTERNAL',reason:null,expectedVersion:3,expectedArtifactSha256:byteHash},{...authority(),serverAt:'2026-12-03T03:00:00.000Z'},bytes),/not reviewable/);
  const superseded=supersedeDeliverableArtifact(artifact(),{...authority(),serverAt:'2026-12-03T04:00:00.000Z'},'source changed',bytes);
  assert.equal(superseded.status,'SUPERSEDED');assert.equal(customerReleaseAllowed(superseded),false);
  const approved=reviewDeliverableArtifact(artifact(),{action:'APPROVE_INTERNAL',reason:null,expectedVersion:3,expectedArtifactSha256:byteHash},authority(),bytes);
  assert.throws(()=>reviewDeliverableArtifact(approved,{action:'RETURN',reason:'revise',expectedVersion:3,expectedArtifactSha256:byteHash},{...authority(),serverAt:'2026-12-03T03:00:00.000Z'},bytes),/not reviewable/);
  assert.equal(supersedeDeliverableArtifact(approved,{...authority(),serverAt:'2026-12-03T04:00:00.000Z'},'new source version',bytes).status,'SUPERSEDED');
  assert.throws(()=>supersedeDeliverableArtifact(approved,{...authority(),serverAt:'2026-12-03T00:00:00.000Z'},'stale clock',bytes),/server time/);
  assert.throws(()=>supersedeDeliverableArtifact(approved,{...authority(),current:{...authority().current,caseId:'44444444-4444-4444-8444-444444444444'}},'wrong case',bytes),/target mismatch/);
});

test('rejects forged event order, status projection and client-like timestamps',()=>{
  const wrong={...artifact(),status:'INTERNALLY_APPROVED' as const};
  assert.throws(()=>reviewDeliverableArtifact(wrong,{action:'RETURN',reason:'x',expectedVersion:3,expectedArtifactSha256:byteHash},authority(),bytes),/status\/event/);
  const sequence=artifact();sequence.events[0]!.sequence=2;
  assert.throws(()=>reviewDeliverableArtifact(sequence,{action:'RETURN',reason:'x',expectedVersion:3,expectedArtifactSha256:byteHash},authority(),bytes),/origin/);
  assert.throws(()=>reviewDeliverableArtifact(artifact(),{action:'RETURN',reason:null,expectedVersion:3,expectedArtifactSha256:byteHash},authority(),bytes),/reason/);
});

test('SQL event serialization preserves least-privilege runtime INSERT',()=>{
  const sql=readFileSync(join(process.cwd(),'prototypes/paid-assessment-work-tool/deliverable-review.sql'),'utf8');
  assert.match(sql,/validate_assessment_deliverable_event\(\)\s*\nRETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog/);
  assert.match(sql,/pg_advisory_xact_lock\(pg_catalog\.hashtextextended\('assessment-artifact:' \|\| NEW\.artifact_id::TEXT, 0\)\)/);
  assert.match(sql,/FROM public\.paid_assessment_deliverable_artifact_v1 WHERE id=NEW\.artifact_id;/);
  assert.doesNotMatch(sql,/WHERE id=NEW\.artifact_id FOR UPDATE/);
  assert.match(sql,/REVOKE ALL ON FUNCTION public\.validate_assessment_deliverable_event\(\) FROM PUBLIC/);
  assert.match(sql,/-- No grants: R6 role\/ACL and customer release authority remain approval gates\./);
});

test('author and internal approver are separated even if a permission is presented',()=>{
  assert.throws(()=>reviewDeliverableArtifact(artifact(),{action:'APPROVE_INTERNAL',reason:null,expectedVersion:3,expectedArtifactSha256:byteHash},
    {...authority(),authenticatedActor:'Consultant@example.test'},bytes),/author cannot approve/);
});

test('authorized customer PDF self-approval requires a reason; history binds actor and reason',()=>{
  const pdf:DeliverableArtifact={...artifact(),format:'PDF'};
  const self={...authority(),authenticatedActor:pdf.generatedBy};
  const command={action:'APPROVE_INTERNAL' as const,expectedVersion:3,expectedArtifactSha256:byteHash,reason:CUSTOMER_PDF_SELF_APPROVAL_PREFIX+'責任者による確認'};
  assert.throws(()=>reviewDeliverableArtifact(pdf,{...command,reason:null},self,bytes),/author cannot approve/);
  assert.throws(()=>reviewDeliverableArtifact(pdf,{...command,reason:CUSTOMER_PDF_SELF_APPROVAL_PREFIX+' '},self,bytes),/author cannot approve/);
  assert.throws(()=>reviewDeliverableArtifact(pdf,command,{...self,permissions:[]},bytes),/permission/);
  assert.throws(()=>reviewDeliverableArtifact(pdf,command,authority(),bytes),/self-approval actor/);
  assert.throws(()=>reviewDeliverableArtifact(artifact(),command,self,bytes),/author cannot approve/);
  const approved=reviewDeliverableArtifact(pdf,command,self,bytes);
  assert.equal(approved.status,'INTERNALLY_APPROVED');
  assert.deepEqual(approved.events.at(-1),{sequence:2,action:'APPROVED_INTERNAL',actor:pdf.generatedBy,at:self.serverAt,reason:command.reason});
  assert.equal(isApprovedCustomerPdf(validateStoredDeliverableArtifact(approved)),true);
  assert.equal(customerReleaseAllowed(approved),false);
});
