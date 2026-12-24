import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reviewDeliverableArtifact} from '../src/domain/paidAssessmentDeliverableReview';
import {buildStandaloneGeneratedArtifact,buildStandaloneReviewAuthority} from '../src/services/assessmentStandaloneArtifactBinding';

const caseId='11111111-1111-4111-8111-111111111111',artifactId='22222222-2222-4222-8222-222222222222';
const generator='33333333-3333-4333-8333-333333333333',approver='44444444-4444-4444-8444-444444444444';
const generatedAt='2026-12-06T01:00:00.000Z',approvedAt='2026-12-06T02:00:00.000Z';
const payload=Buffer.from('%PDF-1.7\nstandalone internal artifact','utf8');
const review={caseId,reviewId:'55555555-5555-4555-8555-555555555555',revision:2,payloadHash:'1'.repeat(64),
  evidenceReviewHash:'2'.repeat(64),optionScenarioReviewHash:'3'.repeat(64),selectionHash:'4'.repeat(64),
  source:{selectionId:'66666666-6666-4666-8666-666666666666',selectionVersion:3,
    workspaceVersion:7,workspaceHash:'5'.repeat(64)},customerReleaseAllowed:false as const};

test('server binds actual bytes and the current stored review into an immutable artifact',()=>{
  const artifact=buildStandaloneGeneratedArtifact({caseId,artifactId,version:1,format:'PDF',actualBytes:payload,
    generatedBy:generator,generatedAt,review});
  assert.equal(artifact.artifactSha256,createHash('sha256').update(payload).digest('hex'));
  assert.deepEqual(artifact.preparationSelection,{id:review.source.selectionId,version:3,hash:review.selectionHash});
  assert.deepEqual(artifact.workspace,{version:7,hash:review.source.workspaceHash});
  assert.equal(artifact.evidenceReviewHash,review.evidenceReviewHash);
  assert.equal(artifact.optionScenarioReviewHash,review.optionScenarioReviewHash);
  assert.equal(artifact.status,'INTERNAL_REVIEW');
});

test('internal approval reuses re-resolved review hashes and actual bytes',()=>{
  const artifact=buildStandaloneGeneratedArtifact({caseId,artifactId,version:1,format:'PDF',actualBytes:payload,
    generatedBy:generator,generatedAt,review});
  const authority=buildStandaloneReviewAuthority({artifact,review,authenticatedActor:approver,serverAt:approvedAt,
    permissions:['DELIVERABLE_APPROVE_INTERNAL']});
  const approved=reviewDeliverableArtifact(artifact,{action:'APPROVE_INTERNAL',reason:null,expectedVersion:1,
    expectedArtifactSha256:artifact.artifactSha256},authority,payload);
  assert.equal(approved.status,'INTERNALLY_APPROVED');
  assert.equal(approved.events.at(-1)?.actor,approver);
});

test('changed bytes, stale review, same-person approval and invented release fields fail closed',()=>{
  const artifact=buildStandaloneGeneratedArtifact({caseId,artifactId,version:1,format:'PDF',actualBytes:payload,
    generatedBy:generator,generatedAt,review});
  assert.throws(()=>buildStandaloneGeneratedArtifact({...{caseId,artifactId,version:1,format:'PDF' as const,actualBytes:payload,
    generatedBy:generator,generatedAt,review},review:{...review,customerReleaseAllowed:true as false}}));
  assert.throws(()=>buildStandaloneReviewAuthority({artifact,review:{...review,evidenceReviewHash:'9'.repeat(64)},
    authenticatedActor:approver,serverAt:approvedAt,permissions:['DELIVERABLE_APPROVE_INTERNAL']}),/BINDING_STALE/);
  const authority=buildStandaloneReviewAuthority({artifact,review,authenticatedActor:generator,serverAt:approvedAt,
    permissions:['DELIVERABLE_APPROVE_INTERNAL']});
  assert.throws(()=>reviewDeliverableArtifact(artifact,{action:'APPROVE_INTERNAL',reason:null,expectedVersion:1,
    expectedArtifactSha256:artifact.artifactSha256},authority,payload),/author cannot approve/i);
  const good=buildStandaloneReviewAuthority({artifact,review,authenticatedActor:approver,serverAt:approvedAt,
    permissions:['DELIVERABLE_APPROVE_INTERNAL']});
  assert.throws(()=>reviewDeliverableArtifact(artifact,{action:'APPROVE_INTERNAL',reason:null,expectedVersion:1,
    expectedArtifactSha256:artifact.artifactSha256},good,Buffer.from('%PDF-changed')),/bytes mismatch/i);
});

test('stored review case must equal artifact case even when all hashes match',()=>{
  const artifact=buildStandaloneGeneratedArtifact({caseId,artifactId,version:1,format:'PDF',actualBytes:payload,generatedBy:generator,generatedAt,review});
  assert.throws(()=>buildStandaloneGeneratedArtifact({caseId:artifactId,artifactId,version:1,format:'PDF',actualBytes:payload,generatedBy:generator,generatedAt,review}),/REVIEW_CASE_MISMATCH/);
  assert.throws(()=>buildStandaloneReviewAuthority({artifact,review:{...review,caseId:artifactId},authenticatedActor:approver,serverAt:approvedAt,permissions:['DELIVERABLE_APPROVE_INTERNAL']}),/REVIEW_CASE_MISMATCH/);
});
