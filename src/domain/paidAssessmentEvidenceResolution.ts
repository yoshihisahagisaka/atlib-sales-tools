import {randomUUID} from 'node:crypto';
import {z} from 'zod/v3';
import {contentHash} from './diagnosisReport';
import type {PreparationOutput,PreparationSourceRef} from './paidAssessmentPreparation';
import type {WorkspaceSnapshot} from './paidAssessmentWorkspaceDraft';
import type {WorkspaceReviewInput} from './paidAssessmentWorkspaceReviewBridge';
import {buildReviewedWorkspacePresentation} from './paidAssessmentWorkspacePresentation';

// Candidate server-to-server contract only. FACTACT's real typed projection and
// verified service principal / scoped authority implementation must supply the
// resolver. No endpoint, credentials, default allow, or synthetic production adapter.
const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const textId=z.string().min(1).max(200);
const refSchema=z.object({kind:z.enum(['FACT','UNKNOWN','EVIDENCE','OBSERVATION']),id:textId,version:z.number().int().positive(),hash}).strict();
export type AssessmentTypedReference=z.infer<typeof refSchema>;
const scopeSchema=z.object({caseId:uuid,tenantId:uuid,organizationId:uuid,serviceId:uuid,supportTargetId:uuid,
  actorId:uuid,servicePrincipal:textId,mappingRevision:z.number().int().positive()}).strict();
export type AssessmentResolvedScope=z.infer<typeof scopeSchema>;
const requestSchema=z.object({requestId:uuid,scope:scopeSchema,purpose:z.enum(['REVIEW','APPROVAL']),references:z.array(refSchema).min(1).max(300)}).strict();
export type AssessmentResolutionRequest=z.infer<typeof requestSchema>;
const responseSchema=z.object({requestId:uuid,scope:scopeSchema,purpose:requestSchema.shape.purpose,decisionId:textId,
  decidedAt:z.string().datetime(),validUntil:z.string().datetime(),
  references:z.array(z.object({reference:refSchema,allowed:z.literal(true),revoked:z.literal(false),
    statement:z.string().min(1).max(4000).nullable(),state:z.enum(['VERIFIED_FACT','UNKNOWN','EVIDENCE','OBSERVATION'])}).strict()).min(1).max(300)}).strict();
export type AssessmentResolutionResponse=z.infer<typeof responseSchema>;
export interface AssessmentEvidenceResolver{
  // Must authenticate the server-to-server channel and resolve real Core
  // authority for scope + purpose on every invocation, not trust echoed IDs.
  resolve(request:AssessmentResolutionRequest):Promise<unknown>;
}
const key=(r:AssessmentTypedReference)=>JSON.stringify([r.kind,r.id,r.version,r.hash]);
function stop(code:string):never{throw new TypeError(code);}
export function validateAssessmentResolution(request:AssessmentResolutionRequest,raw:unknown,now:Date):AssessmentResolutionResponse{
  const sent=requestSchema.parse(request),received=responseSchema.safeParse(raw);
  if(!received.success)stop('FACTACT_RESOLUTION_DENIED_OR_INVALID');
  const result=received.data;
  if(result.requestId!==sent.requestId||result.purpose!==sent.purpose||contentHash(result.scope)!==contentHash(sent.scope))stop('FACTACT_RESOLUTION_SCOPE_MISMATCH');
  const at=Date.parse(result.decidedAt),until=Date.parse(result.validUntil),clock=now.getTime();
  if(!Number.isFinite(clock)||at>clock||until<=clock||until<=at||until-at>300000)stop('FACTACT_RESOLUTION_EXPIRED');
  const expected=new Map(sent.references.map(ref=>[key(ref),ref]));
  if(expected.size!==sent.references.length||result.references.length!==expected.size)stop('FACTACT_RESOLUTION_REFERENCE_MISMATCH');
  for(const item of result.references){
    if(!expected.delete(key(item.reference)))stop('FACTACT_RESOLUTION_REFERENCE_MISMATCH');
    if(item.reference.kind==='FACT'&&(item.state!=='VERIFIED_FACT'||!item.statement?.trim()))stop('FACTACT_FACT_NOT_VERIFIED');
    if(item.reference.kind!=='FACT'&&item.state!==item.reference.kind)stop('FACTACT_REFERENCE_KIND_MISMATCH');
  }
  if(expected.size)stop('FACTACT_RESOLUTION_REFERENCE_MISMATCH');
  return result;
}
const approvalInputSchema=z.object({scope:scopeSchema,reviewResolutionHash:hash,
  references:z.array(refSchema).min(1).max(300),factClaims:z.array(z.object({reference:refSchema,statement:z.string().min(1).max(4000)}).strict()).max(300)}).strict();
export type AssessmentApprovalResolutionInput=z.infer<typeof approvalInputSchema>;
/** Approval is a new authority decision, never reuse of a REVIEW receipt.
 * The resolver must authenticate the service principal and re-evaluate the
 * current Core scope. The prior review hash is an audit binding only and is
 * intentionally not sent as authority. */
export async function resolveAssessmentApproval(input:AssessmentApprovalResolutionInput,resolver:AssessmentEvidenceResolver,clock:()=>Date=()=>new Date()){
  const frozen=approvalInputSchema.parse(structuredClone(input));
  const refs=new Map(frozen.references.map(ref=>[key(ref),ref]));
  if(refs.size!==frozen.references.length)stop('FACTACT_RESOLUTION_REFERENCE_MISMATCH');
  const claims=new Map<string,string>();
  for(const claim of frozen.factClaims){
    if(claim.reference.kind!=='FACT'||!refs.has(key(claim.reference))||claims.has(key(claim.reference)))stop('FACTACT_APPROVAL_CLAIM_INVALID');
    claims.set(key(claim.reference),claim.statement);
  }
  const request=requestSchema.parse({requestId:randomUUID(),scope:frozen.scope,purpose:'APPROVAL',references:frozen.references});
  let raw:unknown;try{raw=await resolver.resolve(structuredClone(request));}catch{return stop('FACTACT_RESOLVER_UNAVAILABLE');}
  // Sample time after network await: a receipt may expire during transport.
  const resolution=validateAssessmentResolution(request,raw,clock());
  for(const item of resolution.references){
    const statement=claims.get(key(item.reference));
    if(statement!==undefined&&item.statement!==statement)stop('FACTACT_FACT_TEXT_MISMATCH');
  }
  return {reviewResolutionHash:frozen.reviewResolutionHash,approvalReceipt:{requestId:resolution.requestId,decisionId:resolution.decisionId,
    scope:resolution.scope,decidedAt:resolution.decidedAt,validUntil:resolution.validUntil,references:resolution.references.map(item=>item.reference),
    resolutionHash:contentHash(resolution)}};
}
/** Existing generic CORE_VERIFIED_REFERENCE cannot distinguish Core object
 * kinds. The trusted server must provide an explicit type-preserving binding
 * for each legacy reference. Never infer FACT from the legacy source kind.
 * Never reinterpret UNKNOWN/EVIDENCE/OBSERVATION as verified facts.
 * Codex must reconcile actual Core fact projection/typed IDs and extend with
 * type-preserving adapters, not synthesize new Core objects.
 */
export async function buildAuthorizedAssessmentPresentation(
  snapshot:WorkspaceSnapshot,preparation:PreparationOutput,version:number,input:WorkspaceReviewInput,
  editorial:{summary:string;decisionQuestions:readonly string[]},
  scope:AssessmentResolvedScope,resolver:AssessmentEvidenceResolver,typedBindings:readonly AssessmentTypedReference[]){
  // Freeze the caller's authored inputs across the network await.
  snapshot=structuredClone(snapshot);preparation=structuredClone(preparation);input=structuredClone(input);editorial=structuredClone(editorial);
  const trustedScope=scopeSchema.parse(scope);
  const bindings=new Map<string,AssessmentTypedReference>();
  for(const ref of z.array(refSchema).min(1).max(300).parse(typedBindings)){
    const k=JSON.stringify([ref.id,ref.version,ref.hash]);
    if(bindings.has(k))stop('FACTACT_REFERENCE_TYPE_AMBIGUOUS');
    bindings.set(k,ref);
  }
  if(trustedScope.caseId!==preparation.caseId||trustedScope.caseId!==input.caseId||input.workspaceHash!==contentHash(snapshot))stop('FACTACT_REVIEW_SOURCE_MISMATCH');
  const refs=new Map<string,AssessmentTypedReference>();
  const exactFacts:Array<{reference:AssessmentTypedReference;statement:string}>=[];
  function collect(s:PreparationSourceRef,statement?:string){
    if(s.kind==='ASSESSMENT_VERIFIED_REFERENCE')stop('ASSESSMENT_LOCAL_REFERENCE_REQUIRES_LOCAL_AUTHORITY');
    if(s.kind!=='CORE_VERIFIED_REFERENCE')return;
    if(!s.hash)stop('FACTACT_REFERENCE_HASH_REQUIRED');
    const ref=bindings.get(JSON.stringify([s.id,s.version,s.hash]));
    if(!ref)stop('FACTACT_EXPLICIT_TYPED_BINDING_REQUIRED');
    refs.set(key(ref),ref);
    if(statement!==undefined){if(ref.kind!=='FACT')stop('FACTACT_FACT_TYPE_REQUIRED');exactFacts.push({reference:ref,statement});}
  }
  collect(preparation.future.source);
  for(const item of [...preparation.confirmed,...preparation.toConfirm,...preparation.unknownWithoutAction])collect(item.source);
  for(const gap of input.gaps){collect(gap.futureCriterion.source);collect(gap.current.source,gap.current.verification==='VERIFIED_REFERENCE'?gap.current.statement:undefined);}
  for(const cause of input.causes)for(const e of cause.evidence)collect(e.source);
  for(const scenario of input.scenarios){collect(scenario.managementPriority.source);if(scenario.budgetReview)collect(scenario.budgetReview.source);}
  for(const statement of input.report.statements){
    if(statement.kind==='VERIFIED_FACT_REFERENCE'){
      const core=statement.sourceRefs.filter(s=>s.kind==='CORE_VERIFIED_REFERENCE');
      if(core.length!==1)stop('FACTACT_FACT_STATEMENT_REQUIRES_EXACT_SOURCE');
      collect(core[0]!,statement.text);
    }
    for(const source of statement.sourceRefs)collect(source);
  }
  for(const evaluation of input.report.futureComparison.evaluations)for(const source of evaluation.sourceRefs)collect(source);
  if(!refs.size)stop('FACTACT_RESOLUTION_REQUIRED');
  if(refs.size!==bindings.size)stop('FACTACT_UNUSED_TYPED_BINDING');
  const request=requestSchema.parse({requestId:randomUUID(),scope:trustedScope,purpose:'REVIEW',references:[...refs.values()]});
  let raw:unknown;
  try{raw=await resolver.resolve(structuredClone(request));}catch{return stop('FACTACT_RESOLVER_UNAVAILABLE');}
  const resolution=validateAssessmentResolution(request,raw,new Date());
  const resolved=new Map(resolution.references.map(item=>[key(item.reference),item]));
  for(const claim of exactFacts)if(resolved.get(key(claim.reference))?.statement!==claim.statement)stop('FACTACT_FACT_TEXT_MISMATCH');
  const reviewed=buildReviewedWorkspacePresentation(snapshot,preparation,version,input,editorial);
  // Hash binds this review to the resolved, authenticated evidence receipt;
  // must be stored server-side with the exact snapshot and re-resolved for
  // approval. It is not a replacement for Core authorization.
  return {...reviewed,resolutionReceipt:{requestId:resolution.requestId,decisionId:resolution.decisionId,
    scope:trustedScope,decidedAt:resolution.decidedAt,validUntil:resolution.validUntil,
    references:resolution.references.map(item=>item.reference),resolutionHash:contentHash(resolution)}};
}
