import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod/v3';
import {contentHash} from '../domain/diagnosisReport';
import type {WorkspaceReviewInput} from '../domain/paidAssessmentWorkspaceReviewBridge';
import {buildLocalAssessmentPresentation} from '../domain/paidAssessmentLocalEvidence';
import {assertLocalAssessmentCaseAccess,type LocalAssessmentCaseAccess} from './assessmentCaseAccess';
import {AssessmentLocalEvidenceRepo,type LocalAssessmentSourceReader} from './assessmentLocalEvidenceRepo';
import type {AssessmentWorkspaceDraftRepo} from './assessmentWorkspaceDraftRepo';
import type {PaidAssessmentPreparationSelectionRepo} from './paidAssessmentPreparationSelectionRepo';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const sourceSchema=z.object({selectionId:uuid,selectionVersion:z.number().int().positive(),
  workspaceVersion:z.number().int().positive(),workspaceHash:hash}).strict();
const editorialSchema=z.object({summary:z.string().trim().min(1).max(4000),
  decisionQuestions:z.array(z.string().trim().min(1).max(4000)).min(1).max(20)}).strict();
export type StandaloneReviewSource=z.infer<typeof sourceSchema>;
export type StandaloneReviewEditorial=z.infer<typeof editorialSchema>;
type Payload={source:StandaloneReviewSource;selectionHash:string;input:WorkspaceReviewInput;editorial:StandaloneReviewEditorial};
type Row={id:string;case_id:string;revision:number;payload_json:unknown;payload_hash:string;evidence_review_hash:string;option_scenario_review_hash:string;reviewed_by:string};
function stop(code:string):never{throw new TypeError(code);}
function boundedJson<T>(value:T):T{
  const json=JSON.stringify(value);
  if(typeof json!=='string'||Buffer.byteLength(json,'utf8')>512*1024)stop('ASSESSMENT_LOCAL_REVIEW_SIZE_INVALID');
  return JSON.parse(json) as T;
}
const envelopeSchema=z.object({source:sourceSchema,selectionHash:hash,input:z.unknown(),editorial:editorialSchema}).strict();
const inputEnvelope=z.object({caseId:uuid,workspaceHash:hash,gaps:z.array(z.unknown()).max(300),
  causes:z.array(z.unknown()).max(300),options:z.array(z.unknown()).max(300),scenarios:z.array(z.unknown()).max(40),
  scope:z.string().trim().min(1).max(4000),taxBasis:z.enum(['EXCLUDING_TAX','INCLUDING_TAX']),report:z.object({
    reportId:z.string().min(1).max(200),customerLabel:z.string().min(1).max(200),purpose:z.string().min(1).max(4000),
    statements:z.array(z.unknown()).max(1000),sections:z.array(z.unknown()).max(200),futureComparison:z.object({
      criteria:z.array(z.unknown()).max(300),scenarioIds:z.array(z.unknown()).max(40),evaluations:z.array(z.unknown()).max(3000),
      recommendation:z.unknown().optional()
    }).strict()
  }).strict()}).strict();
function checkedInput(value:unknown):WorkspaceReviewInput{
  // Bounded top-level envelope; the existing domain review validators and
  // exact source resolution validate nested semantics. This is an internal
  // typed editor boundary, not yet an arbitrary client JSON route.
  return inputEnvelope.parse(boundedJson(value)) as WorkspaceReviewInput;
}
function readPayload(value:unknown):Payload{
  const p=envelopeSchema.parse(boundedJson(value));
  return {source:p.source,selectionHash:p.selectionHash,input:checkedInput(p.input),editorial:p.editorial};
}
/** Reuses the approved case lock, existing review and renderer projections.
 * Construct only inside the local authorized transaction. A review revision
 * is NOT artifact approval or customer release. No HTTP mount here. */
export class AssessmentStandaloneReviewRepo{
  constructor(private readonly client:PoolClient,private readonly access:LocalAssessmentCaseAccess,
    private readonly preparation:Pick<PaidAssessmentPreparationSelectionRepo,'readAuthorizedLatest'>,
    private readonly workspace:Pick<AssessmentWorkspaceDraftRepo,'readAuthorizedSnapshot'>,
    private readonly sources:LocalAssessmentSourceReader){}
  private async build(payload:Payload){
    const {view,workspace}=await this.workspace.readAuthorizedSnapshot(this.client,this.access,this.preparation,payload.source);
    if(!view.saved||!view.preparation||!view.customerLabel||view.saved.selectionHash!==payload.selectionHash||
      payload.input.caseId!==this.access.case_id||payload.input.workspaceHash!==payload.source.workspaceHash||
      payload.input.report.customerLabel!==view.customerLabel)stop('ASSESSMENT_LOCAL_REVIEW_SOURCE_MISMATCH');
    const evidence=new AssessmentLocalEvidenceRepo(this.client,this.access,this.sources);
    const result=await buildLocalAssessmentPresentation(workspace.snapshot,view.preparation,workspace.version,payload.input,payload.editorial,evidence);
    const evidenceReviewHash=contentHash(result.confirmation);
    const optionScenarioReviewHash=contentHash({payloadHash:contentHash(payload),assessment:result.assessment,
      evidenceReviewHash,selectionHash:view.saved.selectionHash,workspaceHash:payload.source.workspaceHash});
    return {...result,evidenceReviewHash,optionScenarioReviewHash};
  }
  private async latest():Promise<Row|null>{
    const result=await this.client.query<Row>(`SELECT id,case_id,revision,payload_json,payload_hash,evidence_review_hash,option_scenario_review_hash,reviewed_by
      FROM public.paid_assessment_standalone_review_v1 WHERE case_id=$1 ORDER BY revision DESC LIMIT 1`,[this.access.case_id]);
    return result.rows[0]??null;
  }
  /** Latest review metadata for reopening the case, not reusable authority. */
  async currentMetadata(){
    assertLocalAssessmentCaseAccess(this.client,this.access,'WORK_READ');
    const row=await this.latest();
    if(!row)return null;
    const payload=readPayload(row.payload_json);
    if(row.case_id!==this.access.case_id||contentHash(payload)!==row.payload_hash)stop('ASSESSMENT_LOCAL_REVIEW_INTEGRITY_MISMATCH');
    return {id:row.id,revision:row.revision,payloadHash:row.payload_hash,source:payload.source,selectionHash:payload.selectionHash};
  }
  async record(sourceInput:StandaloneReviewSource,input:WorkspaceReviewInput,editorial:StandaloneReviewEditorial){
    assertLocalAssessmentCaseAccess(this.client,this.access,'EVIDENCE_REVIEW');
    const source=sourceSchema.parse(sourceInput),review=checkedInput(input),edit=editorialSchema.parse(editorial);
    // The local reviewer is the author of this review revision. Do not use
    // unverified actor IDs from an editor payload as historical provenance.
    const authored:WorkspaceReviewInput={...review,
      gaps:review.gaps.map(g=>({...g,comparison:{...g.comparison,reviewedBy:this.access.principal_id}})),
      causes:review.causes.map(c=>({...c,proposedBy:this.access.principal_id})),
      options:review.options.map(o=>({...o,authoredBy:this.access.principal_id})),
      scenarios:review.scenarios.map(s=>({...s,authoredBy:this.access.principal_id}))};
    const current=await this.workspace.readAuthorizedSnapshot(this.client,this.access,this.preparation,source);
    if(!current.view.saved)stop('ASSESSMENT_LOCAL_REVIEW_SOURCE_MISMATCH');
    const payload=readPayload({source,selectionHash:current.view.saved.selectionHash,input:authored,editorial:edit});
    const built=await this.build(payload); // same client, same held case lock
    const old=await this.latest(),id=randomUUID(),revision=(old?.revision??0)+1,payloadHash=contentHash(payload);
    await this.client.query(`INSERT INTO public.paid_assessment_standalone_review_v1
      (id,case_id,revision,payload_json,payload_hash,evidence_review_hash,option_scenario_review_hash,reviewed_by)
      VALUES($1,$2,$3,$4::jsonb,$5,$6,$7,$8)`,[id,this.access.case_id,revision,JSON.stringify(payload),payloadHash,
      built.evidenceReviewHash,built.optionScenarioReviewHash,this.access.principal_id]);
    return {id,revision,payloadHash,evidenceReviewHash:built.evidenceReviewHash,
      optionScenarioReviewHash:built.optionScenarioReviewHash,customerReleaseAllowed:false as const};
  }
  /** Generation and approval use the actual stored revision, not client
   * evidence, hashes or a previously returned layout as authority. */
  async readForArtifact(expected:{id:string;payloadHash:string}){
    const permission=this.access.permission;
    if(permission!=='DELIVERABLE_GENERATE'&&permission!=='DELIVERABLE_APPROVE_INTERNAL'&&permission!=='DELIVERABLE_RECONCILE'&&permission!=='DELIVERABLE_RELEASE')
      stop('ASSESSMENT_LOCAL_REVIEW_OPERATION_DENIED');
    assertLocalAssessmentCaseAccess(this.client,this.access,permission);
    const ref=z.object({id:uuid,payloadHash:hash}).strict().parse(expected);
    // Locate the immutable candidate first; build then locks the current
    // source case and evidence. Recheck latest after acquiring the case lock.
    const row=await this.latest();
    if(!row||row.case_id!==this.access.case_id||row.id!==ref.id||row.payload_hash!==ref.payloadHash)
      stop('ASSESSMENT_LOCAL_REVIEW_NOT_CURRENT');
    const payload=readPayload(row.payload_json);
    if(contentHash(payload)!==row.payload_hash)stop('ASSESSMENT_LOCAL_REVIEW_INTEGRITY_MISMATCH');
    const built=await this.build(payload),latest=await this.latest();
    if(!latest||latest.id!==row.id||latest.payload_hash!==row.payload_hash||
      built.evidenceReviewHash!==row.evidence_review_hash||built.optionScenarioReviewHash!==row.option_scenario_review_hash)
      stop('ASSESSMENT_LOCAL_REVIEW_NOT_CURRENT');
    return {...built,caseId:row.case_id,reviewId:row.id,revision:row.revision,payloadHash:row.payload_hash,
      source:payload.source,selectionHash:payload.selectionHash,customerReleaseAllowed:false as const};
  }
}
