import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod/v3';
import {contentHash} from '../domain/diagnosisReport';
import {validateStoredDeliverableArtifact,type DeliverableArtifact} from '../domain/paidAssessmentDeliverableReview';
import {withLocalAssessmentCaseAccess,type LocalAssessmentCaseAccess} from './assessmentCaseAccess';
import type {StaffVerifiedIdentity} from './staffAuthService';
import type {PaidAssessmentPreparationSelectionRepo} from './paidAssessmentPreparationSelectionRepo';
import type {AssessmentWorkspaceDraftRepo} from './assessmentWorkspaceDraftRepo';
import {AssessmentStandaloneReviewRepo} from './assessmentStandaloneReviewRepo';
import {AssessmentLocalTextSourceRepo} from './assessmentLocalTextSourceRepo';
import {AssessmentArtifactReservationRepo} from './assessmentArtifactReservation';
import {AssessmentStoredArtifactRepo} from './assessmentStoredArtifactRepo';
import {buildStandaloneGeneratedArtifact} from './assessmentStandaloneArtifactBinding';
import type {AssessmentArtifactStore} from './assessmentArtifactStorage';
import {renderPaidAssessmentWordDraft} from './paidAssessmentWordDraft';
import {renderPaidAssessmentExecutiveSlidesDraft} from './paidAssessmentExecutiveSlidesDraft';
import {approvedDocxLineage,buildEvidenceBookProjection,renderEvidenceBookDocx,convertAssessmentPdf,assessmentPdfLineageSchema,
  pdfSourceCommandSchema,evidenceBookSelectionSchema,type AssessmentPdfConverter,type AssessmentPdfLineage} from './assessmentStandalonePdf';
import {AssessmentLocalEvidenceRepo} from './assessmentLocalEvidenceRepo';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const common={requestId:uuid,reviewId:uuid,reviewPayloadHash:hash};
export const standaloneGenerateCommandSchema=z.discriminatedUnion('format',[
 z.object({...common,format:z.literal('DOCX')}).strict(),z.object({...common,format:z.literal('PPTX')}).strict(),
 z.object({...common,format:z.literal('PDF'),source:pdfSourceCommandSchema}).strict(),
 z.object({...common,format:z.literal('EVIDENCE_BOOK'),references:evidenceBookSelectionSchema}).strict()
]);
type Command=z.infer<typeof standaloneGenerateCommandSchema>;
type Manifest={reservation_id:string;artifact_id:string;review_id:string;review_payload_hash:string;artifact_json:unknown;author_id:string;format:Command['format'];derivation_json:unknown};
type Dependencies={pool:Pick<Pool,'connect'>;preparation:Pick<PaidAssessmentPreparationSelectionRepo,'readAuthorizedLatest'>;
  workspace:Pick<AssessmentWorkspaceDraftRepo,'readAuthorizedSnapshot'>;store:AssessmentArtifactStore;converter?:AssessmentPdfConverter};
function stop(code:string):never{throw new TypeError(code);}
function reviews(deps:Dependencies,client:PoolClient,access:LocalAssessmentCaseAccess){
  return new AssessmentStandaloneReviewRepo(client,access,deps.preparation,deps.workspace,new AssessmentLocalTextSourceRepo(client,access));
}
async function find(client:PoolClient,caseId:string,requestId:string):Promise<Manifest|null>{
  const rows=await client.query<Manifest>(`SELECT reservation_id,artifact_id,review_id,review_payload_hash,artifact_json,author_id,format,derivation_json
    FROM public.paid_assessment_standalone_artifact_command_v1 WHERE case_id=$1 AND request_id=$2`,[caseId,requestId]);
  if(rows.rows.length>1)stop('ASSESSMENT_GENERATION_COMMAND_INTEGRITY');
  return rows.rows[0]??null;
}
function matches(row:Manifest,cmd:Command,actor:string){
  if(row.review_id!==cmd.reviewId||row.review_payload_hash!==cmd.reviewPayloadHash||row.format!==cmd.format||row.author_id!==actor)
    stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
  if(cmd.format==='PDF'||cmd.format==='EVIDENCE_BOOK'){
    const lineage=assessmentPdfLineageSchema.parse(row.derivation_json);
    if(lineage.format!==cmd.format)stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
    if(cmd.format==='PDF'&&(lineage.format!=='PDF'||lineage.sourceArtifactId!==cmd.source.artifactId||lineage.sourceVersion!==cmd.source.version||lineage.sourceSha256!==cmd.source.sha256))
      stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
    if(cmd.format==='EVIDENCE_BOOK'&&(lineage.format!=='EVIDENCE_BOOK'||contentHash(lineage.references)!==contentHash(cmd.references)))
      stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
  }else if(row.derivation_json!=null)stop('ASSESSMENT_GENERATION_COMMAND_INTEGRITY');
}
type WorkflowStatus='FINALIZED'|'PENDING_RECONCILIATION';
const response=(reservationId:string,artifactId:string,status:WorkflowStatus)=>
  ({reservationId,artifactId,status,customerReleaseAllowed:false as const});
export function standaloneGenerationStatus(action:string):WorkflowStatus{
  if(action==='FINALIZED')return 'FINALIZED';
  if(['RESERVED','RECONCILIATION_REQUIRED','UPLOAD_CONFIRMED'].includes(action))return 'PENDING_RECONCILIATION';
  return stop('ASSESSMENT_GENERATION_STATUS_INVALID');
}
async function discoverStatus(client:PoolClient,reservationId:string):Promise<WorkflowStatus>{
  const rows=await client.query<{action:string}>(`SELECT action FROM public.paid_assessment_deliverable_reservation_event_v1
    WHERE reservation_id=$1 ORDER BY sequence DESC LIMIT 1`,[uuid.parse(reservationId)]);
  if(rows.rows.length!==1||!rows.rows[0])stop('ASSESSMENT_GENERATION_STATUS_INVALID');
  return standaloneGenerationStatus(rows.rows[0].action);
}
type Review=Awaited<ReturnType<AssessmentStandaloneReviewRepo['readForArtifact']>>;
function localReader(client:PoolClient,access:LocalAssessmentCaseAccess){
 return new AssessmentLocalEvidenceRepo(client,access,new AssessmentLocalTextSourceRepo(client,access));
}
/** Recheck original approval or selected local evidence in the same active
 * transaction. The stored manifest, not the caller, supplies provenance. */
export async function assertStandaloneDerivativeCurrent(client:PoolClient,access:LocalAssessmentCaseAccess,store:AssessmentArtifactStore,
 artifact:DeliverableArtifact,review:Review,lineageInput:unknown){
 if(artifact.format!=='PDF'&&artifact.format!=='EVIDENCE_BOOK'){
   if(lineageInput!=null)stop('ASSESSMENT_DERIVATIVE_UNEXPECTED');return;
 }
 const lineage=assessmentPdfLineageSchema.parse(lineageInput);
 if(lineage.format!==artifact.format||lineage.outputSha256!==artifact.artifactSha256)stop('ASSESSMENT_DERIVATIVE_OUTPUT_MISMATCH');
 if(lineage.format==='PDF'){
   const parent=await new AssessmentStoredArtifactRepo(client,access,store).approvedDocxForDerivative(lineage.sourceArtifactId,review.reviewId,review.payloadHash);
   const now=approvedDocxLineage(parent,{artifactId:lineage.sourceArtifactId,version:lineage.sourceVersion,sha256:lineage.sourceSha256},review);
   const expected={...now,converter:lineage.converter,outputSha256:lineage.outputSha256};
   if(contentHash(expected)!==contentHash(lineage))stop('ASSESSMENT_DERIVATIVE_SOURCE_CHANGED');
 }else{
   const p=await buildEvidenceBookProjection(access.case_id,review.confirmation.references,lineage.references,localReader(client,access));
   if(p.projectionHash!==lineage.projectionHash)stop('ASSESSMENT_EVIDENCE_BOOK_SOURCE_CHANGED');
 }
}
/** Internal standalone normal path. Every DB step has its own operation
 * capability. No external write in a DB transaction. A committed command
 * prevents replay from re-uploading even after an uncertain response.
 * Recovery of a pending command is a separate operator workflow. */
export async function generateStandaloneAssessmentArtifact(deps:Dependencies,caseInput:string,identity:StaffVerifiedIdentity|undefined,command:Command){
  const caseId=uuid.parse(caseInput),cmd=standaloneGenerateCommandSchema.parse(command);
  const existing=await withLocalAssessmentCaseAccess(deps.pool,caseId,identity,'DELIVERABLE_RESERVE',async(client,access)=>{
    const old=await find(client,caseId,cmd.requestId);if(!old)return null;
    matches(old,cmd,access.principal_id);return {row:old,status:await discoverStatus(client,old.reservation_id)};
  });
  if(existing)return response(existing.row.reservation_id,existing.row.artifact_id,existing.status);
  if((cmd.format==='PDF'||cmd.format==='EVIDENCE_BOOK')&&!deps.converter)stop('ASSESSMENT_PDF_CONVERTER_UNAVAILABLE');
  const prepared=await withLocalAssessmentCaseAccess(deps.pool,caseId,identity,'DELIVERABLE_GENERATE',async(client,access)=>{
    const review=await reviews(deps,client,access).readForArtifact({id:cmd.reviewId,payloadHash:cmd.reviewPayloadHash});
    const common={review,author:access.principal_id};
    if(cmd.format==='PDF'){
      const source=await new AssessmentStoredArtifactRepo(client,access,deps.store).approvedDocxForDerivative(cmd.source.artifactId,review.reviewId,review.payloadHash);
      return {...common,kind:'PDF' as const,bytes:Buffer.from(source.bytes),source:approvedDocxLineage(source,cmd.source,review)};
    }
    if(cmd.format==='EVIDENCE_BOOK'){
      const projection=await buildEvidenceBookProjection(caseId,review.confirmation.references,cmd.references,localReader(client,access));
      return {...common,kind:'EVIDENCE_BOOK' as const,bytes:await renderEvidenceBookDocx(projection),projection};
    }
    const output=cmd.format==='DOCX'?await renderPaidAssessmentWordDraft(review.assessment,review.layout):
      await renderPaidAssessmentExecutiveSlidesDraft({assessment:review.assessment,slides:[]},review.layout);
    return {...common,kind:'OFFICE' as const,bytes:Buffer.from(output.bytes)};
  });
  // Slow conversion outside the database transaction. Exact sources are
  // revalidated under the current case authority before upload/finalization.
  let derivation:AssessmentPdfLineage|null=null,outputBytes=Buffer.from(prepared.bytes);
  if(prepared.kind!=='OFFICE'){
    const converted=await convertAssessmentPdf(deps.converter,prepared.bytes);
    outputBytes=Buffer.from(converted.bytes);
    derivation=assessmentPdfLineageSchema.parse(prepared.kind==='PDF'?
      {...prepared.source,converter:converted.converter,outputSha256:converted.outputSha256}:
      {format:'EVIDENCE_BOOK',references:prepared.projection.references,projectionHash:prepared.projection.projectionHash,
        sourceSha256:converted.sourceSha256,converter:converted.converter,outputSha256:converted.outputSha256});
  }
  const generated={review:prepared.review,author:prepared.author,bytes:outputBytes};
  const reserved=await withLocalAssessmentCaseAccess(deps.pool,caseId,identity,'DELIVERABLE_RESERVE',async(client,access)=>{
    // Serialize request replay and version allocation for all standalone
    // generators of this case; existing append-only reservation remains canonical.
    await client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-standalone-generation:' || $1::uuid::text,0))",[caseId]);
    if(access.principal_id!==generated.author)stop('ASSESSMENT_GENERATION_ACTOR_CHANGED');
    const old=await find(client,caseId,cmd.requestId);
    if(old){matches(old,cmd,access.principal_id);return {kind:'EXISTING' as const,row:old,status:await discoverStatus(client,old.reservation_id)};}
    const versions=await client.query<{version:number}>(`SELECT COALESCE(MAX(artifact_version),0)+1 AS version
      FROM public.paid_assessment_deliverable_reservation_v1 WHERE case_id=$1 AND format=$2`,[caseId,cmd.format]);
    const version=z.number().int().positive().max(2147483647).parse(versions.rows[0]?.version);
    const artifact=buildStandaloneGeneratedArtifact({caseId,artifactId:randomUUID(),version,format:cmd.format,
      actualBytes:generated.bytes,generatedBy:access.principal_id,generatedAt:new Date().toISOString(),review:generated.review});
    const reservation=await new AssessmentArtifactReservationRepo(client,access,deps.store).reserve({
      target:{caseId,artifactId:artifact.artifactId,version,format:cmd.format},expectedSha256:artifact.artifactSha256,
      expectedSizeBytes:generated.bytes.length,preparationSelectionHash:artifact.preparationSelection.hash,workspaceHash:artifact.workspace.hash});
    await client.query(`INSERT INTO public.paid_assessment_standalone_artifact_command_v1
      (case_id,request_id,reservation_id,artifact_id,review_id,review_payload_hash,format,artifact_json,author_id,derivation_json)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb)`,[caseId,cmd.requestId,reservation.reservationId,artifact.artifactId,
      cmd.reviewId,cmd.reviewPayloadHash,cmd.format,JSON.stringify(artifact),access.principal_id,derivation===null?null:JSON.stringify(derivation)]);
    return {kind:'NEW' as const,reservation,artifact};
  });
  if(reserved.kind==='EXISTING')return response(reserved.row.reservation_id,reserved.row.artifact_id,reserved.status);
  const {reservation,artifact}=reserved;
  async function current(client:PoolClient,access:LocalAssessmentCaseAccess):Promise<DeliverableArtifact>{
    const manifest=await find(client,caseId,cmd.requestId);
    if(!manifest||manifest.reservation_id!==reservation.reservationId||manifest.artifact_id!==artifact.artifactId)
      stop('ASSESSMENT_GENERATION_COMMAND_INTEGRITY');
    matches(manifest,cmd,generated.author);
    const saved=validateStoredDeliverableArtifact(manifest.artifact_json);
    const review=await reviews(deps,client,access).readForArtifact({id:manifest.review_id,payloadHash:manifest.review_payload_hash});
    const rebuilt=buildStandaloneGeneratedArtifact({caseId,artifactId:saved.artifactId,version:saved.version,format:saved.format,
      actualBytes:generated.bytes,generatedBy:saved.generatedBy,generatedAt:saved.generatedAt,review});
    if(contentHash(saved)!==contentHash(rebuilt)||contentHash(artifact)!==contentHash(saved)||contentHash(manifest.derivation_json??null)!==contentHash(derivation))
      stop('ASSESSMENT_GENERATION_REVIEW_CHANGED');
    await assertStandaloneDerivativeCurrent(client,access,deps.store,saved,review,manifest.derivation_json);
    return saved;
  }
  try{
    // Preflight reconcile capability and current review before external IO.
    await withLocalAssessmentCaseAccess(deps.pool,caseId,identity,'DELIVERABLE_RECONCILE',current);
    const location=await deps.store.create(reservation.target,generated.bytes);
    await withLocalAssessmentCaseAccess(deps.pool,caseId,identity,'DELIVERABLE_RECONCILE',async(client,access)=>{
      const saved=await current(client,access);
      const ledger=new AssessmentArtifactReservationRepo(client,access,deps.store);
      await ledger.reconcile(reservation.reservationId,location);
      await new AssessmentStoredArtifactRepo(client,access,deps.store).insertGenerated(saved,location,reservation.reservationId);
    });
    return response(reservation.reservationId,artifact.artifactId,'FINALIZED');
  }catch{
    // A committed reservation remains discoverable even if permission was
    // revoked or the final commit outcome is unknown. Never retry upload.
    try{await withLocalAssessmentCaseAccess(deps.pool,caseId,identity,'DELIVERABLE_RECONCILE',(client,access)=>
      new AssessmentArtifactReservationRepo(client,access,deps.store).requireReconciliation(reservation.reservationId));}catch{/* durable reservation remains; operator reconciliation required */}
    return response(reservation.reservationId,artifact.artifactId,'PENDING_RECONCILIATION');
  }
}
