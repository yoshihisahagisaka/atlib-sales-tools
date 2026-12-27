import {createHash} from 'node:crypto';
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
export const CUSTOMER_PDF_APPROVAL_REASON='顧客向けPDFの内容・開示範囲・表示を確認済み';
export const CUSTOMER_PDF_SELF_APPROVAL_PREFIX=CUSTOMER_PDF_APPROVAL_REASON+' / SELF_APPROVAL: ';
export function sameDeliverableActor(a:string,b:string):boolean{return a.trim().toLowerCase()===b.trim().toLowerCase();}
export function isCustomerPdfSelfApprovalReason(reason:string|null|undefined):boolean{
  return typeof reason==='string'&&reason.length<=2000&&reason.startsWith(CUSTOMER_PDF_SELF_APPROVAL_PREFIX)&&
    reason.slice(CUSTOMER_PDF_SELF_APPROVAL_PREFIX.length).trim().length>0;
}
export function isApprovedCustomerPdf(artifact:DeliverableArtifact):boolean{
  const approval=artifact.events.at(-1);
  return artifact.format==='PDF'&&artifact.status==='INTERNALLY_APPROVED'&&approval?.action==='APPROVED_INTERNAL'&&
    (sameDeliverableActor(approval.actor,artifact.generatedBy)?isCustomerPdfSelfApprovalReason(approval.reason):approval.reason===CUSTOMER_PDF_APPROVAL_REASON);
}
export const deliverableReviewActionSchema=z.object({
  action:z.enum(['RETURN','APPROVE_INTERNAL']),reason:z.string().trim().min(1).max(2000).nullable(),
  expectedVersion:z.number().int().positive(),expectedArtifactSha256:hash,
}).strict();
export type DeliverableReviewAction=z.infer<typeof deliverableReviewActionSchema>;
export const deliverableReviewAuthoritySchema=z.object({
  authenticatedActor:identity,serverAt:z.string().datetime(),permissions:z.array(z.enum(['DELIVERABLE_RETURN','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_SUPERSEDE'])).max(3),
  current:z.object({caseId:z.string().uuid(),artifactId:z.string().uuid(),artifactVersion:z.number().int().positive(),artifactSha256:hash,
    preparationSelectionId:z.string().uuid(),preparationSelectionVersion:z.number().int().positive(),preparationSelectionHash:hash,
    workspaceVersion:z.number().int().positive(),workspaceHash:hash,evidenceReviewHash:hash,optionScenarioReviewHash:hash}).strict(),
}).strict();
export type DeliverableReviewAuthority=z.infer<typeof deliverableReviewAuthoritySchema>;

function stateFromEvents(artifact:DeliverableArtifact):DeliverableArtifact['status']{
  if(artifact.events.length<1||artifact.events[0]?.sequence!==1||artifact.events[0]?.action!=='GENERATED')throw new TypeError('Invalid deliverable event origin');
  let state:DeliverableArtifact['status']='INTERNAL_REVIEW',last=-Infinity;
  artifact.events.forEach((event,index)=>{
    if(event.sequence!==index+1||Date.parse(event.at)<last)throw new TypeError('Invalid deliverable event order');
    last=Date.parse(event.at);
    if(index===0){if(event.actor!==artifact.generatedBy||event.at!==artifact.generatedAt)throw new TypeError('Generated event mismatch');return;}
    if(event.action==='GENERATED')throw new TypeError('Duplicate generated event');
    if(state==='SUPERSEDED')throw new TypeError('Event after supersede');
    if(event.action==='RETURNED'){
      if(state!=='INTERNAL_REVIEW'||!event.reason)throw new TypeError('Invalid return transition');state='RETURNED';
    }else if(event.action==='APPROVED_INTERNAL'){
      if(state!=='INTERNAL_REVIEW'||!artifact.evidenceReviewHash||!artifact.optionScenarioReviewHash||
         (sameDeliverableActor(event.actor,artifact.generatedBy)&&(artifact.format!=='PDF'||!isCustomerPdfSelfApprovalReason(event.reason)))||
         (!sameDeliverableActor(event.actor,artifact.generatedBy)&&event.reason?.startsWith(CUSTOMER_PDF_SELF_APPROVAL_PREFIX)))throw new TypeError('Invalid approval transition');state='INTERNALLY_APPROVED';
    }else state='SUPERSEDED';
  });
  if(state!==artifact.status)throw new TypeError('Deliverable status/event mismatch');
  return state;
}
export function validateStoredDeliverableArtifact(input:unknown):DeliverableArtifact{
  const artifact=deliverableArtifactSchema.parse(input);stateFromEvents(artifact);return artifact;
}
function verifyArtifactBinding(artifact:DeliverableArtifact,authority:DeliverableReviewAuthority,bytes:Uint8Array){
  if(createHash('sha256').update(bytes).digest('hex')!==artifact.artifactSha256)throw new TypeError('Deliverable bytes mismatch');
  const c=authority.current;
  if(c.caseId!==artifact.caseId||c.artifactId!==artifact.artifactId||c.artifactVersion!==artifact.version||c.artifactSha256!==artifact.artifactSha256)
    throw new TypeError('Deliverable authority target mismatch');
}
function verifyCurrent(artifact:DeliverableArtifact,authority:DeliverableReviewAuthority,bytes:Uint8Array){
  verifyArtifactBinding(artifact,authority,bytes);
  const c=authority.current,p=artifact.preparationSelection,w=artifact.workspace;
  if(p.id!==c.preparationSelectionId||p.version!==c.preparationSelectionVersion||p.hash!==c.preparationSelectionHash||
    w.version!==c.workspaceVersion||w.hash!==c.workspaceHash||artifact.evidenceReviewHash!==c.evidenceReviewHash||artifact.optionScenarioReviewHash!==c.optionScenarioReviewHash)
    throw new TypeError('Deliverable source is stale');
}
function verifyNextEventTime(artifact:DeliverableArtifact,serverAt:string){
  const last=artifact.events.at(-1);
  if(!last||Date.parse(serverAt)<Date.parse(last.at))throw new TypeError('Deliverable server time is stale');
}

export function reviewDeliverableArtifact(input:DeliverableArtifact,action:DeliverableReviewAction,authorityInput:DeliverableReviewAuthority,actualBytes:Uint8Array):DeliverableArtifact{
  const artifact=deliverableArtifactSchema.parse(structuredClone(input));
  const command=deliverableReviewActionSchema.parse(action);
  const authority=deliverableReviewAuthoritySchema.parse(authorityInput);
  stateFromEvents(artifact);verifyCurrent(artifact,authority,actualBytes);
  if(artifact.version!==command.expectedVersion||artifact.artifactSha256!==command.expectedArtifactSha256)throw new TypeError('Deliverable version conflict');
  if(artifact.status==='SUPERSEDED')throw new TypeError('Superseded deliverable cannot be reviewed');
  const permission=command.action==='RETURN'?'DELIVERABLE_RETURN':'DELIVERABLE_APPROVE_INTERNAL';
  if(!authority.permissions.includes(permission))throw new TypeError('Deliverable review permission denied');
  if(command.action==='APPROVE_INTERNAL'){
    const self=sameDeliverableActor(authority.authenticatedActor,artifact.generatedBy);
    if(self&&(artifact.format!=='PDF'||!isCustomerPdfSelfApprovalReason(command.reason)))
      throw new TypeError('Deliverable author cannot approve own artifact without customer PDF self-approval reason');
    if(!self&&command.reason?.startsWith(CUSTOMER_PDF_SELF_APPROVAL_PREFIX))throw new TypeError('Invalid self-approval actor');
  }
  if(command.action==='RETURN'&&!command.reason)throw new TypeError('Return reason required');
  if(artifact.status!=='INTERNAL_REVIEW')throw new TypeError('Deliverable is not reviewable');
  verifyNextEventTime(artifact,authority.serverAt);
  if(artifact.events.length>=100)throw new TypeError('Deliverable event limit reached');
  const event:DeliverableArtifact['events'][number]={
    sequence:artifact.events.length+1,action:command.action==='RETURN'?'RETURNED':'APPROVED_INTERNAL',actor:authority.authenticatedActor,at:authority.serverAt,reason:command.reason,
  };
  const result:DeliverableArtifact={...artifact,status:command.action==='RETURN'?'RETURNED':'INTERNALLY_APPROVED',events:[...artifact.events,event]};
  stateFromEvents(result);return result;
}

export function supersedeDeliverableArtifact(input:DeliverableArtifact,authorityInput:DeliverableReviewAuthority,reason:string,actualBytes:Uint8Array):DeliverableArtifact{
  const artifact=deliverableArtifactSchema.parse(structuredClone(input));
  const authority=deliverableReviewAuthoritySchema.parse(authorityInput);stateFromEvents(artifact);
  verifyArtifactBinding(artifact,authority,actualBytes);verifyNextEventTime(artifact,authority.serverAt);
  if(artifact.status==='SUPERSEDED')throw new TypeError('Deliverable already superseded');
  if(!authority.permissions.includes('DELIVERABLE_SUPERSEDE'))throw new TypeError('Deliverable supersede permission denied');
  if(artifact.events.length>=100)throw new TypeError('Deliverable event limit reached');
  const event={sequence:artifact.events.length+1,action:'SUPERSEDED' as const,actor:authority.authenticatedActor,at:authority.serverAt,reason};
  deliverableArtifactSchema.shape.events.element.parse(event);
  const result={...artifact,status:'SUPERSEDED' as const,events:[...artifact.events,event]};stateFromEvents(result);return result;
}

/** Internal approval is intentionally not customer release. No canonical
 * customer-delivery contract or authority resolver exists in this lane. */
export function customerReleaseAllowed(_artifact:DeliverableArtifact):false{return false;}
