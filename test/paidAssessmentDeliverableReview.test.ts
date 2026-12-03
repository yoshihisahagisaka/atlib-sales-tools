import test from 'node:test';
import assert from 'node:assert/strict';
import {customerReleaseAllowed,reviewDeliverableArtifact,supersedeDeliverableArtifact,type DeliverableArtifact} from '../src/domain/paidAssessmentDeliverableReview';

const artifact=(reviewed=true):DeliverableArtifact=>({artifactId:'11111111-1111-4111-8111-111111111111',caseId:'22222222-2222-4222-8222-222222222222',version:3,
  format:'DOCX',artifactSha256:'a'.repeat(64),preparationSelection:{id:'33333333-3333-4333-8333-333333333333',version:2,hash:'b'.repeat(64)},
  workspace:{version:5,hash:'c'.repeat(64)},evidenceReviewHash:reviewed?'d'.repeat(64):null,optionScenarioReviewHash:reviewed?'e'.repeat(64):null,
  status:'INTERNAL_REVIEW',generatedBy:'consultant@example.test',generatedAt:'2026-12-03T01:00:00.000Z',
  events:[{sequence:1,action:'GENERATED',actor:'consultant@example.test',at:'2026-12-03T01:00:00.000Z',reason:null}]});

test('internal approval binds exact bytes and sources but never becomes customer release',()=>{
  const approved=reviewDeliverableArtifact(artifact(),{action:'APPROVE_INTERNAL',actor:'reviewer@example.test',at:'2026-12-03T02:00:00.000Z',reason:'internal review complete',expectedVersion:3,expectedArtifactSha256:'a'.repeat(64)});
  assert.equal(approved.status,'INTERNALLY_APPROVED');assert.equal(approved.events.at(-1)?.actor,'reviewer@example.test');
  assert.equal(customerReleaseAllowed(approved),false);
});

test('rejects stale bytes, absent authority bindings and approval reuse after return or supersede',()=>{
  assert.throws(()=>reviewDeliverableArtifact(artifact(),{action:'APPROVE_INTERNAL',actor:'reviewer@example.test',at:'2026-12-03T02:00:00.000Z',reason:null,expectedVersion:3,expectedArtifactSha256:'f'.repeat(64)}),/conflict/);
  assert.throws(()=>reviewDeliverableArtifact(artifact(false),{action:'APPROVE_INTERNAL',actor:'reviewer@example.test',at:'2026-12-03T02:00:00.000Z',reason:null,expectedVersion:3,expectedArtifactSha256:'a'.repeat(64)}),/bindings/);
  const returned=reviewDeliverableArtifact(artifact(),{action:'RETURN',actor:'reviewer@example.test',at:'2026-12-03T02:00:00.000Z',reason:'revise',expectedVersion:3,expectedArtifactSha256:'a'.repeat(64)});
  assert.equal(returned.status,'RETURNED');
  assert.throws(()=>reviewDeliverableArtifact(returned,{action:'APPROVE_INTERNAL',actor:'reviewer@example.test',at:'2026-12-03T03:00:00.000Z',reason:null,expectedVersion:3,expectedArtifactSha256:'a'.repeat(64)}),/not reviewable/);
  const superseded=supersedeDeliverableArtifact(artifact(),'consultant@example.test','2026-12-03T04:00:00.000Z','source changed');
  assert.equal(superseded.status,'SUPERSEDED');assert.equal(customerReleaseAllowed(superseded),false);
});
