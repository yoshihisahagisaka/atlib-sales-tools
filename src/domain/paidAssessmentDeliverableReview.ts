import {z} from 'zod/v3';

const hash=z.string().regex(/^[0-9a-f]{64}$/);
const identity=z.string().trim().min(1).max(200);
export const deliverableArtifactSchema=z.object({
  artifactId:z.string().uuid(),caseId:z.string().uuid(),version:z.number().int().positive(),
  format:z.enum(['DOCX','PDF','PPTX','EVIDENCE_BOOK']),artifactSha256:hash,
  preparationSelection:z.object({id:z.string().uuid(),version:z.number().int().positive(),hash}).strict(),
  workspace:z.object({version:z.number().int().positive(),hash}).strict(),
  evidenceReviewHash:hash.nullable(),optionScenarioReviewHash:hash.nullable(),
  status:z.enum(['INTERNAL_REVIEW','RETURNED','INTERNALLY_APPROVED','SUPERSEDED']),
  generatedBy:identity,generatedAt:z.string().datetime(),
  events:z.array(z.object({sequence:z.number().int().positive(),action:z.enum(['GENERATED','RETURNED','APPROVED_INTERNAL','SUPERSEDED']),
    actor:identity,at:z.string().datetime(),reason:z.string().trim().min(1).max(2000).nullable()}).strict()).max(100),
}).strict();
export type DeliverableArtifact=z.infer<typeof deliverableArtifactSchema>;
export const deliverableReviewActionSchema=z.object({
  action:z.enum(['RETURN','APPROVE_INTERNAL']),actor:identity,at:z.string().datetime(),reason:z.string().trim().min(1).max(2000).nullable(),
  expectedVersion:z.number().int().positive(),expectedArtifactSha256:hash,
}).strict();
export type DeliverableReviewAction=z.infer<typeof deliverableReviewActionSchema>;

export function reviewDeliverableArtifact(input:DeliverableArtifact,action:DeliverableReviewAction):DeliverableArtifact{
  const artifact=deliverableArtifactSchema.parse(structuredClone(input));
  const command=deliverableReviewActionSchema.parse(action);
  if(artifact.version!==command.expectedVersion||artifact.artifactSha256!==command.expectedArtifactSha256)throw new TypeError('Deliverable version conflict');
  if(artifact.status==='SUPERSEDED')throw new TypeError('Superseded deliverable cannot be reviewed');
  if(command.action==='APPROVE_INTERNAL'&&(!artifact.evidenceReviewHash||!artifact.optionScenarioReviewHash))
    throw new TypeError('Authorized review bindings required');
  if(command.action==='APPROVE_INTERNAL'&&artifact.status!=='INTERNAL_REVIEW')throw new TypeError('Deliverable is not reviewable');
  if(command.action==='RETURN'&&artifact.status==='RETURNED')throw new TypeError('Deliverable already returned');
  return {...artifact,status:command.action==='RETURN'?'RETURNED':'INTERNALLY_APPROVED',events:[...artifact.events,{
    sequence:artifact.events.length+1,action:command.action==='RETURN'?'RETURNED':'APPROVED_INTERNAL',actor:command.actor,at:command.at,reason:command.reason,
  }]};
}

export function supersedeDeliverableArtifact(input:DeliverableArtifact,actor:string,at:string,reason:string):DeliverableArtifact{
  const artifact=deliverableArtifactSchema.parse(structuredClone(input));
  if(artifact.status==='SUPERSEDED')throw new TypeError('Deliverable already superseded');
  const event={sequence:artifact.events.length+1,action:'SUPERSEDED' as const,actor,at,reason};
  deliverableArtifactSchema.shape.events.element.parse(event);
  return {...artifact,status:'SUPERSEDED',events:[...artifact.events,event]};
}

/** Internal approval is intentionally not customer release. No canonical
 * customer-delivery contract or authority resolver exists in this lane. */
export function customerReleaseAllowed(_artifact:DeliverableArtifact):false{return false;}
