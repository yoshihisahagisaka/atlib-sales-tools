import {z} from 'zod/v3';
import {contentHash} from './diagnosisReport';
import type {PreparationOutput,PreparationSourceRef} from './paidAssessmentPreparation';
import type {WorkspaceSnapshot} from './paidAssessmentWorkspaceDraft';
import type {WorkspaceReviewInput} from './paidAssessmentWorkspaceReviewBridge';
import {buildReviewedWorkspacePresentation} from './paidAssessmentWorkspacePresentation';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const refSchema=z.object({kind:z.literal('ASSESSMENT_VERIFIED_REFERENCE'),id:uuid,version:z.number().int().positive(),hash}).strict();
export type LocalAssessmentReference=z.infer<typeof refSchema>;
// Case-scoped confirmation, NOT a second enterprise registry or Core identity.
// The server must retain and verify actual source revision before confirmation.
export const localAssessmentSourceSchema=z.object({kind:z.enum(['DOCUMENT','INTERVIEW_RECORD','SYSTEM_OBSERVATION']),id:uuid,version:z.number().int().positive(),sha256:hash,
    locator:z.string().trim().min(1).max(500)}).strict();
export type LocalAssessmentSource=z.infer<typeof localAssessmentSourceSchema>;
export const localAssessmentConfirmationSchema=z.object({
  caseId:uuid,id:uuid,version:z.number().int().positive(),
  kind:z.enum(['FACT','UNKNOWN','EVIDENCE','OBSERVATION']),
  statement:z.string().trim().min(1).max(4000),
  source:localAssessmentSourceSchema,
  recordedBy:uuid,recordedAt:z.string().datetime(),
  confirmedBy:uuid.nullable(),confirmedAt:z.string().datetime().nullable(),
}).strict().superRefine((v,ctx)=>{
  const confirmed=v.kind==='FACT'||v.kind==='EVIDENCE';
  if(confirmed!==Boolean(v.confirmedBy&&v.confirmedAt)||Boolean(v.confirmedBy)!==Boolean(v.confirmedAt)||
    (v.confirmedAt!==null&&Date.parse(v.confirmedAt)<Date.parse(v.recordedAt)))
    ctx.addIssue({code:z.ZodIssueCode.custom,message:'Invalid human confirmation'});
});
export type LocalAssessmentConfirmation=z.infer<typeof localAssessmentConfirmationSchema>;
export function localAssessmentReference(input:LocalAssessmentConfirmation):LocalAssessmentReference{
  const record=localAssessmentConfirmationSchema.parse(input);
  return {kind:'ASSESSMENT_VERIFIED_REFERENCE',id:record.id,version:record.version,hash:contentHash(record)};
}
export interface LocalAssessmentConfirmationReader{
  /** Trusted case-scoped server repository, same authorized PG client.
   * Current record only; revoked, superseded, inaccessible or unverified
   * source bytes -> null/deny. Never use a body payload or fake Core receipt. */
  readCurrent(caseId:string,reference:LocalAssessmentReference):Promise<unknown>;
}
function stop(code:string):never{throw new TypeError(code);}
export function validateLocalAssessmentConfirmation(caseId:string,ref:LocalAssessmentReference,raw:unknown,now:Date=new Date()):LocalAssessmentConfirmation{
  const expected=refSchema.parse(ref),record=localAssessmentConfirmationSchema.parse(raw);
  if(record.caseId!==uuid.parse(caseId)||record.id!==expected.id||record.version!==expected.version||contentHash(record)!==expected.hash)
    stop('ASSESSMENT_LOCAL_REFERENCE_MISMATCH');
  if(!Number.isFinite(now.getTime())||Date.parse(record.recordedAt)>now.getTime()||(record.confirmedAt&&Date.parse(record.confirmedAt)>now.getTime()))
    stop('ASSESSMENT_LOCAL_CONFIRMATION_TIME_INVALID');
  return record;
}
type Claim={ref:LocalAssessmentReference;type:'ANY'|'FACT'|'EVIDENCE';statement?:string};
const key=(ref:LocalAssessmentReference)=>JSON.stringify([ref.id,ref.version,ref.hash]);
/** Re-run at formal review AND approval from stored exact input; the hash
 * is an audit binding, not a reusable authorization credential. */
export async function resolveLocalAssessmentReview(snapshot:WorkspaceSnapshot,preparation:PreparationOutput,input:WorkspaceReviewInput,
  reader:LocalAssessmentConfirmationReader,clock:()=>Date=()=>new Date()){
  snapshot=structuredClone(snapshot);preparation=structuredClone(preparation);input=structuredClone(input);
  if(preparation.caseId!==input.caseId||contentHash(snapshot)!==input.workspaceHash)stop('ASSESSMENT_LOCAL_REVIEW_STALE');
  const claims:Claim[]=[];
  function collect(source:PreparationSourceRef,type:Claim['type']='ANY',statement?:string){
    if(source.kind==='CORE_VERIFIED_REFERENCE')stop('ASSESSMENT_CORE_REFERENCE_REQUIRES_CORE_AUTHORITY');
    if(source.kind!=='ASSESSMENT_VERIFIED_REFERENCE'){
      if(type!=='ANY')stop('ASSESSMENT_LOCAL_VERIFIED_SOURCE_REQUIRED');
      return;
    }
    claims.push({ref:refSchema.parse(source),type,...(statement===undefined?{}:{statement})});
  }
  collect(preparation.future.source);
  for(const item of [...preparation.confirmed,...preparation.toConfirm,...preparation.unknownWithoutAction])
    collect(item.source,item.state==='VERIFIED_REFERENCE'?'FACT':'ANY');
  for(const gap of input.gaps){collect(gap.futureCriterion.source);collect(gap.current.source,gap.current.verification==='VERIFIED_REFERENCE'?'FACT':'ANY',
    gap.current.verification==='VERIFIED_REFERENCE'?gap.current.statement:undefined);}
  for(const cause of input.causes)for(const e of cause.evidence)collect(e.source,e.verification==='VERIFIED_REFERENCE'?'EVIDENCE':'ANY');
  for(const scenario of input.scenarios){collect(scenario.managementPriority.source);if(scenario.budgetReview)collect(scenario.budgetReview.source,'EVIDENCE');}
  for(const statement of input.report.statements){
    if(statement.kind==='VERIFIED_FACT_REFERENCE'){
      const local=statement.sourceRefs.filter(s=>s.kind==='ASSESSMENT_VERIFIED_REFERENCE');
      if(local.length!==1)stop('ASSESSMENT_LOCAL_FACT_REQUIRES_EXACT_SOURCE');
      collect(local[0]!,'FACT',statement.text);
    }
    for(const source of statement.sourceRefs)collect(source);
  }
  for(const evaluation of input.report.futureComparison.evaluations)for(const source of evaluation.sourceRefs)collect(source);
  const refs=new Map(claims.map(c=>[key(c.ref),c.ref]));
  if(refs.size>300||claims.length>3000)stop('ASSESSMENT_LOCAL_REFERENCE_LIMIT');
  const resolved=new Map<string,LocalAssessmentConfirmation>();
  for(const [k,ref] of [...refs].sort(([a],[b])=>a.localeCompare(b))){
    const raw=await reader.readCurrent(input.caseId,ref);
    resolved.set(k,validateLocalAssessmentConfirmation(input.caseId,ref,raw,clock()));
  }
  for(const c of claims){const record=resolved.get(key(c.ref))!;
    if(c.type==='FACT'&&record.kind!=='FACT')stop('ASSESSMENT_LOCAL_FACT_NOT_CONFIRMED');
    if(c.type==='EVIDENCE'&&record.kind!=='FACT'&&record.kind!=='EVIDENCE')stop('ASSESSMENT_LOCAL_EVIDENCE_NOT_CONFIRMED');
    if(c.statement!==undefined&&record.statement!==c.statement)stop('ASSESSMENT_LOCAL_FACT_TEXT_MISMATCH');
  }
  return {mode:'ASSESSMENT_STANDALONE' as const,caseId:input.caseId,workspaceHash:input.workspaceHash,
    reviewInputHash:contentHash(input),preparationHash:contentHash(preparation),references:[...refs.values()],
    confirmationHash:contentHash([...refs.values()])};
}
export async function buildLocalAssessmentPresentation(snapshot:WorkspaceSnapshot,preparation:PreparationOutput,version:number,input:WorkspaceReviewInput,
  editorial:{summary:string;decisionQuestions:readonly string[]},reader:LocalAssessmentConfirmationReader){
  snapshot=structuredClone(snapshot);preparation=structuredClone(preparation);input=structuredClone(input);editorial=structuredClone(editorial);
  const confirmation=await resolveLocalAssessmentReview(snapshot,preparation,input,reader);
  return {...buildReviewedWorkspacePresentation(snapshot,preparation,version,input,editorial),confirmation};
}
