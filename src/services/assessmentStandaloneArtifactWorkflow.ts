import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod/v3';
import {contentHash} from '../domain/diagnosisReport';
import {validateStoredDeliverableArtifact,type DeliverableArtifact} from '../domain/paidAssessmentDeliverableReview';
import {withLocalAssessmentCaseAccess,type LocalAssessmentCaseAccess} from './assessmentCaseAccess';
import type {StaffVerifiedIdentity} from './staffAuthService';
import type {PaidAssessmentPreparationSelectionRepo} from './paidAssessmentPreparationSelectionRepo';
import type {AssessmentWorkspaceDraftRepo} from './assessmentWorkspaceDraftRepo';
import {AssessmentStandaloneReviewRepo} from './assessmentStandaloneReviewRepo';
import {assessmentOriginalReader,type AssessmentDocumentServices} from './assessmentLocalDocumentSourceRepo';
import {AssessmentArtifactReservationRepo} from './assessmentArtifactReservation';
import {AssessmentStoredArtifactRepo} from './assessmentStoredArtifactRepo';
import {buildStandaloneGeneratedArtifact} from './assessmentStandaloneArtifactBinding';
import type {AssessmentArtifactStore} from './assessmentArtifactStorage';
import {renderPaidAssessmentWordDraft} from './paidAssessmentWordDraft';
import {renderPaidAssessmentExecutiveSlidesDraft} from './paidAssessmentExecutiveSlidesDraft';
import {approvedDocxLineage,buildEvidenceBookProjection,renderEvidenceBookDocx,convertAssessmentPdf,
  pdfSourceCommandSchema,evidenceBookSelectionSchema,storedAssessmentPdfLineageSchema,type AssessmentPdfConverter,type StoredAssessmentPdfLineage} from './assessmentStandalonePdf';
import {AssessmentLocalEvidenceRepo} from './assessmentLocalEvidenceRepo';
import {buildCustomerDisclosure,customerDisclosureSelectionSchema,type CustomerDisclosureProjection} from '../domain/paidAssessmentCustomerDisclosure';
import {renderPaidAssessmentCustomerWordCandidate} from './paidAssessmentWordDraft';
import {buildCustomerEvidenceBookProjection,renderCustomerEvidenceBookDocx} from './assessmentStandalonePdf';
import {renderCustomerAssessmentHtml,renderApprovedCustomerReportCandidate,customerReportHtmlSha256,type AssessmentCustomerPdfRenderer} from './assessmentCustomerHtmlPdf';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const common={requestId:uuid,reviewId:uuid,reviewPayloadHash:hash};
const internalGenerateCommandSchema=z.discriminatedUnion('format',[
 z.object({...common,format:z.literal('DOCX')}).strict(),z.object({...common,format:z.literal('PPTX')}).strict(),
 z.object({...common,format:z.literal('PDF'),source:pdfSourceCommandSchema}).strict(),
 z.object({...common,format:z.literal('EVIDENCE_BOOK'),references:evidenceBookSelectionSchema}).strict()
]);
export const customerGenerateCommandSchema=z.discriminatedUnion('format',[
 z.object({...common,purpose:z.literal('CUSTOMER_CANDIDATE'),format:z.literal('DOCX'),disclosure:customerDisclosureSelectionSchema}).strict(),
 z.object({...common,purpose:z.literal('CUSTOMER_CANDIDATE'),format:z.literal('PDF'),source:pdfSourceCommandSchema,disclosure:customerDisclosureSelectionSchema}).strict(),
 z.object({...common,purpose:z.literal('CUSTOMER_CANDIDATE'),format:z.literal('EVIDENCE_BOOK'),disclosure:customerDisclosureSelectionSchema}).strict(),
]);
export const customerPdfReportCommandSchema=z.object({...common,format:z.literal('PDF'),
 purpose:z.literal('CUSTOMER_CANDIDATE'),mode:z.literal('CUSTOMER_REPORT'),disclosure:customerDisclosureSelectionSchema}).strict();
export const standaloneGenerateCommandSchema=z.union([internalGenerateCommandSchema,customerGenerateCommandSchema,customerPdfReportCommandSchema]);
type Command=z.infer<typeof standaloneGenerateCommandSchema>;
type Manifest={reservation_id:string;artifact_id:string;review_id:string;review_payload_hash:string;artifact_json:unknown;author_id:string;
 format:Command['format'];purpose:'INTERNAL'|'CUSTOMER_CANDIDATE';disclosure_hash:string|null;disclosure_json:unknown;derivation_json:unknown};
type Dependencies={pool:Pick<Pool,'connect'>;preparation:Pick<PaidAssessmentPreparationSelectionRepo,'readAuthorizedLatest'>;
  workspace:Pick<AssessmentWorkspaceDraftRepo,'readAuthorizedSnapshot'>;store:AssessmentArtifactStore;converter?:AssessmentPdfConverter;customerPdfRenderer?:AssessmentCustomerPdfRenderer;documents?:AssessmentDocumentServices};
function stop(code:string):never{throw new TypeError(code);}
function reviews(deps:Dependencies,client:PoolClient,access:LocalAssessmentCaseAccess){
  return new AssessmentStandaloneReviewRepo(client,access,deps.preparation,deps.workspace,assessmentOriginalReader(client,access,deps.documents));
}
async function find(client:PoolClient,caseId:string,requestId:string):Promise<Manifest|null>{
  const rows=await client.query<Manifest>(`SELECT reservation_id,artifact_id,review_id,review_payload_hash,artifact_json,author_id,format,purpose,disclosure_hash,disclosure_json,derivation_json
    FROM public.paid_assessment_standalone_artifact_command_v1 WHERE case_id=$1 AND request_id=$2`,[caseId,requestId]);
  if(rows.rows.length>1)stop('ASSESSMENT_GENERATION_COMMAND_INTEGRITY');
  return rows.rows[0]??null;
}
function matches(row:Manifest,cmd:Command,actor:string){
  if(row.review_id!==cmd.reviewId||row.review_payload_hash!==cmd.reviewPayloadHash||row.format!==cmd.format||row.author_id!==actor)
    stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
  const customer='purpose' in cmd;
  if(row.purpose!==(customer?'CUSTOMER_CANDIDATE':'INTERNAL')||(!customer&&row.disclosure_hash!==null))stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
  if(contentHash(row.disclosure_json??null)!==contentHash(customer?cmd.disclosure:null))stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
  if(cmd.format==='PDF'||cmd.format==='EVIDENCE_BOOK'){
    const lineage=storedAssessmentPdfLineageSchema.parse(row.derivation_json);
    if(lineage.format!==cmd.format)stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
    if(cmd.format==='PDF'){
      if(lineage.format!=='PDF')stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
      if('mode' in cmd){
        if(!('source' in lineage)||lineage.source!=='CUSTOMER_REPORT'||lineage.reviewPayloadHash!==cmd.reviewPayloadHash||
          lineage.disclosureHash!==row.disclosure_hash)stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
      }else if(!('sourceArtifactId' in lineage)||lineage.sourceArtifactId!==cmd.source.artifactId||
        lineage.sourceVersion!==cmd.source.version||lineage.sourceSha256!==cmd.source.sha256)stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
    }
    if(cmd.format==='EVIDENCE_BOOK'&&'references' in cmd&&(lineage.format!=='EVIDENCE_BOOK'||contentHash(lineage.references)!==contentHash(cmd.references)))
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
function localReader(client:PoolClient,access:LocalAssessmentCaseAccess,documents?:AssessmentDocumentServices){
 return new AssessmentLocalEvidenceRepo(client,access,assessmentOriginalReader(client,access,documents));
}
async function customerDisclosureFor(client:PoolClient,access:LocalAssessmentCaseAccess,review:Review,cmd:Command,documents?:AssessmentDocumentServices){
 if(!('purpose' in cmd))return null;
 return (await buildCustomerDisclosure(review,cmd.disclosure,localReader(client,access,documents))).projection;
}
async function assertCustomerParent(client:PoolClient,caseId:string,artifactId:string,reviewHash:string,disclosureHash:string){
 const result=await client.query<{purpose:string;review_payload_hash:string;disclosure_hash:string|null}>(`SELECT purpose,review_payload_hash,disclosure_hash
   FROM public.paid_assessment_standalone_artifact_command_v1 WHERE case_id=$1 AND artifact_id=$2`,[caseId,artifactId]);
 const row=result.rows[0];
 if(result.rows.length!==1||!row||row.purpose!=='CUSTOMER_CANDIDATE'||row.review_payload_hash!==reviewHash||row.disclosure_hash!==disclosureHash)
  stop('ASSESSMENT_CUSTOMER_DERIVATIVE_SOURCE_MISMATCH');
}
/** Recheck original approval or selected local evidence in the same active
 * transaction. The stored manifest, not the caller, supplies provenance. */
export async function assertStandaloneDerivativeCurrent(client:PoolClient,access:LocalAssessmentCaseAccess,store:AssessmentArtifactStore,
 artifact:DeliverableArtifact,review:Review,lineageInput:unknown,origin?:{purpose:string;disclosure_hash:string|null;disclosure_json:unknown},documents?:AssessmentDocumentServices){
 let disclosure:CustomerDisclosureProjection|null=null;
 if(origin?.purpose==='CUSTOMER_CANDIDATE'){
   disclosure=(await buildCustomerDisclosure(review,customerDisclosureSelectionSchema.parse(origin.disclosure_json),localReader(client,access,documents))).projection;
   if(origin.disclosure_hash!==disclosure.disclosureHash)stop('ASSESSMENT_CUSTOMER_DISCLOSURE_INTEGRITY_MISMATCH');
 }else if(origin&&(origin.purpose!=='INTERNAL'||origin.disclosure_hash!==null||origin.disclosure_json!==null))stop('ASSESSMENT_GENERATION_COMMAND_INTEGRITY');
 if(artifact.format!=='PDF'&&artifact.format!=='EVIDENCE_BOOK'){
   if(lineageInput!=null)stop('ASSESSMENT_DERIVATIVE_UNEXPECTED');return;
 }
 const lineage=storedAssessmentPdfLineageSchema.parse(lineageInput);
 if(lineage.format!==artifact.format||lineage.outputSha256!==artifact.artifactSha256)stop('ASSESSMENT_DERIVATIVE_OUTPUT_MISMATCH');
 if(lineage.format==='PDF'){
   if('source' in lineage){
     if(!disclosure||lineage.reviewPayloadHash!==review.payloadHash||lineage.disclosureHash!==disclosure.disclosureHash||
       lineage.sourceSha256!==customerReportHtmlSha256(renderCustomerAssessmentHtml(review.assessment,review.layout,disclosure)))
       stop('ASSESSMENT_CUSTOMER_PDF_SOURCE_CHANGED');
     return;
   }
   const parent=await new AssessmentStoredArtifactRepo(client,access,store).approvedDocxForDerivative(lineage.sourceArtifactId,review.reviewId,review.payloadHash);
   const now=approvedDocxLineage(parent,{artifactId:lineage.sourceArtifactId,version:lineage.sourceVersion,sha256:lineage.sourceSha256},review);
   const expected={...now,converter:lineage.converter,outputSha256:lineage.outputSha256};
   if(contentHash(expected)!==contentHash(lineage))stop('ASSESSMENT_DERIVATIVE_SOURCE_CHANGED');
   if(disclosure)await assertCustomerParent(client,access.case_id,lineage.sourceArtifactId,review.payloadHash,disclosure.disclosureHash);
 }else{
   if(disclosure){
     const projection=buildCustomerEvidenceBookProjection(review.assessment,review.layout,disclosure);
     // DOCX ZIP metadata is not byte-deterministic across independent renders.
     // The converter receipt already binds the exact source bytes used for this
     // immutable PDF; current review/disclosure validity is re-established by
     // the deterministic projection hash. Never compare against a fresh DOCX.
     if(lineage.projectionHash!==contentHash(projection))
       stop('ASSESSMENT_EVIDENCE_BOOK_SOURCE_CHANGED');
     return;
   }
   const p=await buildEvidenceBookProjection(access.case_id,review.confirmation.references,lineage.references,localReader(client,access,documents));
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
    matches(old,cmd,access.principal_id);
    return {row:old,status:await discoverStatus(client,old.reservation_id)};
  });
  if(existing){
    // Review resolution is not permitted under DELIVERABLE_RESERVE.
    // Reuse the existing GENERATE operation when replaying customer commands.
    if('purpose' in cmd)await withLocalAssessmentCaseAccess(deps.pool,caseId,identity,'DELIVERABLE_GENERATE',async(client,access)=>{
      const review=await reviews(deps,client,access).readForArtifact({id:cmd.reviewId,payloadHash:cmd.reviewPayloadHash});
      const disclosure=await customerDisclosureFor(client,access,review,cmd,deps.documents);
      if(!disclosure||existing.row.disclosure_hash!==disclosure.disclosureHash||existing.row.author_id!==access.principal_id)
        stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
    });
    return response(existing.row.reservation_id,existing.row.artifact_id,existing.status);
  }
  if('mode' in cmd){if(!deps.customerPdfRenderer)stop('ASSESSMENT_CUSTOMER_PDF_RENDERER_UNAVAILABLE');}
  else if((cmd.format==='PDF'||cmd.format==='EVIDENCE_BOOK')&&!deps.converter)stop('ASSESSMENT_PDF_CONVERTER_UNAVAILABLE');
  const prepared=await withLocalAssessmentCaseAccess(deps.pool,caseId,identity,'DELIVERABLE_GENERATE',async(client,access)=>{
    const review=await reviews(deps,client,access).readForArtifact({id:cmd.reviewId,payloadHash:cmd.reviewPayloadHash});
    const disclosure=await customerDisclosureFor(client,access,review,cmd,deps.documents);
    const common={review,author:access.principal_id,disclosure};
    if(cmd.format==='PDF'){
      if('mode' in cmd){
        if(!disclosure)stop('ASSESSMENT_CUSTOMER_DISCLOSURE_REQUIRED');
        const html=renderCustomerAssessmentHtml(review.assessment,review.layout,disclosure);
        return {...common,kind:'CUSTOMER_REPORT' as const,html,disclosure};
      }
      const source=await new AssessmentStoredArtifactRepo(client,access,deps.store).approvedDocxForDerivative(cmd.source.artifactId,review.reviewId,review.payloadHash);
      if(disclosure)await assertCustomerParent(client,caseId,cmd.source.artifactId,review.payloadHash,disclosure.disclosureHash);
      return {...common,kind:'PDF' as const,bytes:Buffer.from(source.bytes),source:approvedDocxLineage(source,cmd.source,review)};
    }
    if(cmd.format==='EVIDENCE_BOOK'){
      if(disclosure){
        const projection=buildCustomerEvidenceBookProjection(review.assessment,review.layout,disclosure);
        return {...common,kind:'CUSTOMER_EVIDENCE_BOOK' as const,bytes:await renderCustomerEvidenceBookDocx(projection),projection};
      }
      if(!('references' in cmd))stop('ASSESSMENT_GENERATION_COMMAND_INTEGRITY');
      const projection=await buildEvidenceBookProjection(caseId,review.confirmation.references,cmd.references,localReader(client,access,deps.documents));
      return {...common,kind:'EVIDENCE_BOOK' as const,bytes:await renderEvidenceBookDocx(projection),projection};
    }
    const output=cmd.format==='DOCX'?(disclosure?await renderPaidAssessmentCustomerWordCandidate(review.assessment,review.layout,disclosure):await renderPaidAssessmentWordDraft(review.assessment,review.layout)):
      await renderPaidAssessmentExecutiveSlidesDraft({assessment:review.assessment,slides:[]},review.layout);
    return {...common,kind:'OFFICE' as const,bytes:Buffer.from(output.bytes)};
  });
  // Slow conversion outside the database transaction. Exact sources are
  // revalidated under the current case authority before upload/finalization.
  let derivation:StoredAssessmentPdfLineage|null=null,outputBytes:Buffer;
  if(prepared.kind==='CUSTOMER_REPORT'){
    const rendered=await renderApprovedCustomerReportCandidate(deps.customerPdfRenderer,prepared.html);
    outputBytes=rendered.bytes;
    derivation=storedAssessmentPdfLineageSchema.parse({format:'PDF',source:'CUSTOMER_REPORT',reviewPayloadHash:prepared.review.payloadHash,
      disclosureHash:prepared.disclosure.disclosureHash,sourceSha256:rendered.sourceSha256,renderer:'HTML_PLAYWRIGHT_V1',outputSha256:rendered.outputSha256});
  }else if(prepared.kind==='OFFICE')outputBytes=Buffer.from(prepared.bytes);
  else{
    const converted=await convertAssessmentPdf(deps.converter,prepared.bytes);
    outputBytes=Buffer.from(converted.bytes);
    derivation=storedAssessmentPdfLineageSchema.parse(prepared.kind==='PDF'?
      {...prepared.source,converter:converted.converter,outputSha256:converted.outputSha256}:
      {format:'EVIDENCE_BOOK',references:prepared.kind==='CUSTOMER_EVIDENCE_BOOK'&&'disclosure' in cmd?cmd.disclosure.map(x=>x.reference):
        prepared.kind==='EVIDENCE_BOOK'?prepared.projection.references:stop('ASSESSMENT_GENERATION_COMMAND_INTEGRITY'),
        projectionHash:prepared.kind==='CUSTOMER_EVIDENCE_BOOK'?contentHash(prepared.projection):prepared.projection.projectionHash,
        sourceSha256:converted.sourceSha256,converter:converted.converter,outputSha256:converted.outputSha256});
  }
  const generated={review:prepared.review,author:prepared.author,bytes:outputBytes,disclosure:prepared.disclosure};
  const reserved=await withLocalAssessmentCaseAccess(deps.pool,caseId,identity,'DELIVERABLE_RESERVE',async(client,access)=>{
    // Serialize request replay and version allocation for all standalone
    // generators of this case; existing append-only reservation remains canonical.
    await client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-standalone-generation:' || $1::uuid::text,0))",[caseId]);
    if(access.principal_id!==generated.author)stop('ASSESSMENT_GENERATION_ACTOR_CHANGED');
    const old=await find(client,caseId,cmd.requestId);
    if(old){
      matches(old,cmd,access.principal_id);
      if(old.disclosure_hash!==(generated.disclosure?.disclosureHash??null))stop('ASSESSMENT_GENERATION_REQUEST_CONFLICT');
      return {kind:'EXISTING' as const,row:old,status:await discoverStatus(client,old.reservation_id)};
    }
    const versions=await client.query<{version:number}>(`SELECT COALESCE(MAX(artifact_version),0)+1 AS version
      FROM public.paid_assessment_deliverable_reservation_v1 WHERE case_id=$1 AND format=$2`,[caseId,cmd.format]);
    const version=z.number().int().positive().max(2147483647).parse(versions.rows[0]?.version);
    const artifact=buildStandaloneGeneratedArtifact({caseId,artifactId:randomUUID(),version,format:cmd.format,
      actualBytes:generated.bytes,generatedBy:access.principal_id,generatedAt:new Date().toISOString(),review:generated.review});
    const reservation=await new AssessmentArtifactReservationRepo(client,access,deps.store).reserve({
      target:{caseId,artifactId:artifact.artifactId,version,format:cmd.format},expectedSha256:artifact.artifactSha256,
      expectedSizeBytes:generated.bytes.length,preparationSelectionHash:artifact.preparationSelection.hash,workspaceHash:artifact.workspace.hash});
    const purpose='purpose' in cmd?'CUSTOMER_CANDIDATE':'INTERNAL',disclosureHash=generated.disclosure?.disclosureHash??null,
      disclosureJson='purpose' in cmd?cmd.disclosure:null;
    await client.query(`INSERT INTO public.paid_assessment_standalone_artifact_command_v1
      (case_id,request_id,reservation_id,artifact_id,review_id,review_payload_hash,format,purpose,disclosure_hash,disclosure_json,artifact_json,author_id,derivation_json)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13::jsonb)`,[caseId,cmd.requestId,reservation.reservationId,artifact.artifactId,
      cmd.reviewId,cmd.reviewPayloadHash,cmd.format,purpose,disclosureHash,disclosureJson===null?null:JSON.stringify(disclosureJson),JSON.stringify(artifact),access.principal_id,derivation===null?null:JSON.stringify(derivation)]);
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
    const disclosure=await customerDisclosureFor(client,access,review,cmd,deps.documents);
    if(manifest.purpose!==(disclosure?'CUSTOMER_CANDIDATE':'INTERNAL')||manifest.disclosure_hash!==(disclosure?.disclosureHash??null))
      stop('ASSESSMENT_GENERATION_REVIEW_CHANGED');
    const rebuilt=buildStandaloneGeneratedArtifact({caseId,artifactId:saved.artifactId,version:saved.version,format:saved.format,
      actualBytes:generated.bytes,generatedBy:saved.generatedBy,generatedAt:saved.generatedAt,review});
    if(contentHash(saved)!==contentHash(rebuilt)||contentHash(artifact)!==contentHash(saved)||contentHash(manifest.derivation_json??null)!==contentHash(derivation))
      stop('ASSESSMENT_GENERATION_REVIEW_CHANGED');
    await assertStandaloneDerivativeCurrent(client,access,deps.store,saved,review,manifest.derivation_json,manifest,deps.documents);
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
