import {createHash} from 'node:crypto';
import {z} from 'zod/v3';
import {
  deliverableArtifactSchema,
  deliverableReviewAuthoritySchema,
  type DeliverableArtifact,
  type DeliverableReviewAuthority,
} from '../domain/paidAssessmentDeliverableReview';
import type {AssessmentPermission} from './assessmentCaseAccess';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const currentReviewSchema=z.object({
  caseId:uuid,reviewId:uuid,revision:z.number().int().positive(),payloadHash:hash,
  evidenceReviewHash:hash,optionScenarioReviewHash:hash,selectionHash:hash,
  source:z.object({selectionId:uuid,selectionVersion:z.number().int().positive(),
    workspaceVersion:z.number().int().positive(),workspaceHash:hash}).strict(),
  customerReleaseAllowed:z.literal(false),
}).passthrough();

export type CurrentStandaloneReview=z.infer<typeof currentReviewSchema>;
const format=z.enum(['DOCX','PDF','PPTX','EVIDENCE_BOOK']);
const MAX_ARTIFACT_BYTES=32*1024*1024;
function sha(bytes:Uint8Array){return createHash('sha256').update(bytes).digest('hex');}
function bytes(value:Uint8Array):Uint8Array{
  if(!(value instanceof Uint8Array)||value.byteLength<5||value.byteLength>MAX_ARTIFACT_BYTES)
    throw new TypeError('ASSESSMENT_ARTIFACT_BYTES_INVALID');
  return value;
}

/** Binds a generated immutable artifact to the current stored standalone
 * review. All hashes are server-derived; no browser-supplied provenance is
 * accepted. This is internal approval input, never customer release. */
export function buildStandaloneGeneratedArtifact(input:{
  caseId:string;artifactId:string;version:number;format:DeliverableArtifact['format'];
  actualBytes:Uint8Array;generatedBy:string;generatedAt:string;review:CurrentStandaloneReview;
}):DeliverableArtifact{
  const review=currentReviewSchema.parse(input.review),payload=bytes(input.actualBytes);
  if(review.caseId!==input.caseId)throw new TypeError('ASSESSMENT_ARTIFACT_REVIEW_CASE_MISMATCH');
  const artifact=deliverableArtifactSchema.parse({
    artifactId:uuid.parse(input.artifactId),caseId:uuid.parse(input.caseId),
    version:z.number().int().positive().parse(input.version),format:format.parse(input.format),
    artifactSha256:sha(payload),
    preparationSelection:{id:review.source.selectionId,version:review.source.selectionVersion,hash:review.selectionHash},
    workspace:{version:review.source.workspaceVersion,hash:review.source.workspaceHash},
    evidenceReviewHash:review.evidenceReviewHash,optionScenarioReviewHash:review.optionScenarioReviewHash,
    status:'INTERNAL_REVIEW',generatedBy:input.generatedBy,generatedAt:input.generatedAt,
    events:[{sequence:1,action:'GENERATED',actor:input.generatedBy,at:input.generatedAt,reason:null}],
  });
  return artifact;
}

/** Builds the authority snapshot used by the existing immutable review repo
 * after the same stored review has been re-resolved under the approver's
 * transaction. It deliberately cannot express customer-release authority. */
export function buildStandaloneReviewAuthority(input:{
  artifact:DeliverableArtifact;review:CurrentStandaloneReview;authenticatedActor:string;
  serverAt:string;permissions:readonly AssessmentPermission[];
}):DeliverableReviewAuthority{
  const artifact=deliverableArtifactSchema.parse(input.artifact),review=currentReviewSchema.parse(input.review);
  if(artifact.caseId!==review.caseId)throw new TypeError('ASSESSMENT_ARTIFACT_REVIEW_CASE_MISMATCH');
  if(artifact.preparationSelection.id!==review.source.selectionId||
    artifact.preparationSelection.version!==review.source.selectionVersion||
    artifact.preparationSelection.hash!==review.selectionHash||
    artifact.workspace.version!==review.source.workspaceVersion||artifact.workspace.hash!==review.source.workspaceHash||
    artifact.evidenceReviewHash!==review.evidenceReviewHash||artifact.optionScenarioReviewHash!==review.optionScenarioReviewHash)
    throw new TypeError('ASSESSMENT_ARTIFACT_REVIEW_BINDING_STALE');
  const permissions=input.permissions.filter((value):value is 'DELIVERABLE_RETURN'|'DELIVERABLE_APPROVE_INTERNAL'|'DELIVERABLE_SUPERSEDE'=>
    value==='DELIVERABLE_RETURN'||value==='DELIVERABLE_APPROVE_INTERNAL'||value==='DELIVERABLE_SUPERSEDE');
  return deliverableReviewAuthoritySchema.parse({authenticatedActor:input.authenticatedActor,serverAt:input.serverAt,permissions,
    current:{caseId:artifact.caseId,artifactId:artifact.artifactId,artifactVersion:artifact.version,
      artifactSha256:artifact.artifactSha256,preparationSelectionId:review.source.selectionId,
      preparationSelectionVersion:review.source.selectionVersion,preparationSelectionHash:review.selectionHash,
      workspaceVersion:review.source.workspaceVersion,workspaceHash:review.source.workspaceHash,
      evidenceReviewHash:review.evidenceReviewHash,optionScenarioReviewHash:review.optionScenarioReviewHash}});
}
