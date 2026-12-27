import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod/v3';
import {validateStoredDeliverableArtifact,reviewDeliverableArtifact,supersedeDeliverableArtifact,deliverableReviewActionSchema,deliverableReviewAuthoritySchema,isApprovedCustomerPdf,sameDeliverableActor,CUSTOMER_PDF_SELF_APPROVAL_PREFIX,
  type DeliverableArtifact,type DeliverableReviewAction,type DeliverableReviewAuthority} from '../domain/paidAssessmentDeliverableReview';
import {artifactLocationSchema,assessmentArtifactKey,type AssessmentArtifactLocation,type AssessmentArtifactStore,type AssessmentArtifactTarget} from './assessmentArtifactStorage';
import {assertAssessmentCaseAccess,type AssessmentCaseAccess} from './assessmentCaseAccess';
import {customerPdfReportLineageSchema} from './assessmentStandalonePdf';

const uuid=z.string().uuid();
function stop(code:string):never{throw new TypeError(code);}
function timestamp(value:unknown):string{
  const date=value instanceof Date?value:typeof value==='string'?new Date(value):null;
  if(!date||!Number.isFinite(date.getTime()))return stop('ASSESSMENT_ARTIFACT_TIME_INVALID');
  return date.toISOString();
}
type Row={id:string;source_case_id:string;version:number;format:DeliverableArtifact['format'];artifact_sha256:string;
  preparation_selection_id:string;preparation_selection_version:number;preparation_selection_hash:string;
  workspace_version:number;workspace_hash:string;evidence_review_hash:string|null;option_scenario_review_hash:string|null;
  created_by_user_id:string;created_at:Date|string;bucket:string;object_key:string;object_generation:string;size_bytes:number};
type EventRow={sequence:number;action:DeliverableArtifact['events'][number]['action'];actor_user_id:string;reason:string|null;created_at:Date|string};
const target=(a:DeliverableArtifact):AssessmentArtifactTarget=>({caseId:a.caseId,artifactId:a.artifactId,version:a.version,format:a.format});
const artifactColumns='a.id,a.source_case_id,a.version,a.format,a.artifact_sha256,a.preparation_selection_id,a.preparation_selection_version,a.preparation_selection_hash,a.workspace_version,a.workspace_hash,a.evidence_review_hash,a.option_scenario_review_hash,a.created_by_user_id,a.created_at,s.bucket,s.object_key,s.object_generation,s.size_bytes';
const status={GENERATED:'INTERNAL_REVIEW',RETURNED:'RETURNED',APPROVED_INTERNAL:'INTERNALLY_APPROVED',SUPERSEDED:'SUPERSEDED'} as const;
export interface StoredAssessmentArtifact{artifact:DeliverableArtifact;location:AssessmentArtifactLocation}
/** Server-only repository; all methods use the caller's authorized transaction
 * client. Never mount before R6 policies and explicit operation permissions.
 * Storage and PostgreSQL are separate systems: only insert after confirmed
 * pinned readback; ambiguous/failed commit must go to audited reconciliation.
 * No deletion, overwrite, customer release or automatic retry.
 */
export class AssessmentStoredArtifactRepo{
  constructor(private readonly client:PoolClient,private readonly access:AssessmentCaseAccess,private readonly store:AssessmentArtifactStore){}
  private checkCase(caseId:string){
    if(caseId!==this.access.case_id)stop('ASSESSMENT_ARTIFACT_CASE_MISMATCH');
  }
  async latest(caseId:string,artifactId:string):Promise<StoredAssessmentArtifact>{
    assertAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_READ');
    return this.load(caseId,artifactId);
  }
  /** Only the active approval transaction may obtain the exact stored
   * artifact for re-resolving its review authority; not a public read grant. */
  async forInternalApproval(caseId:string,artifactId:string):Promise<StoredAssessmentArtifact>{
    assertAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_APPROVE_INTERNAL');
    return this.load(caseId,artifactId);
  }
  /** Exact immutable bytes for the customer package transaction. Customer
   * candidate creation, approval and release remain distinct operations. */
  async forCustomerPackage(caseId:string,artifactId:string){
    const permission=this.access.permission;
    if(permission!=='DELIVERABLE_RECONCILE'&&permission!=='DELIVERABLE_APPROVE_INTERNAL'&&permission!=='DELIVERABLE_RELEASE')
      stop('ASSESSMENT_CUSTOMER_ARTIFACT_ACCESS_DENIED');
    assertAssessmentCaseAccess(this.client,this.access,permission);
    this.checkCase(caseId);
    await this.client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-artifact:' || $1::uuid::text, 0))",[uuid.parse(artifactId)]);
    const current=await this.load(caseId,artifactId);
    const bytes=await this.store.read(target(current.artifact),current.location);
    return {...current,bytes};
  }
  /** Manifest binding is authoritative for the exact review revision, even
   * when two review revisions have identical source/analysis hashes. */
  async assertStandaloneApprovalBinding(artifactId:string,reviewId:string,payloadHash:string){
    assertAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_APPROVE_INTERNAL');
    const result=await this.client.query<{review_id:string;review_payload_hash:string}>(`SELECT review_id,review_payload_hash
      FROM public.paid_assessment_standalone_artifact_command_v1 WHERE case_id=$1 AND artifact_id=$2`,[this.access.case_id,uuid.parse(artifactId)]);
    if(result.rows.length!==1||result.rows[0]?.review_id!==uuid.parse(reviewId)||result.rows[0]?.review_payload_hash!==payloadHash)
      stop('ASSESSMENT_ARTIFACT_REVIEW_BINDING_STALE');
  }
  /** Exact approved DOCX, read only under an active derivative operation.
   * Lock its event sequence so a concurrent supersession cannot race the
   * revalidation/finalization transaction. No additional public read grant. */
  async approvedDocxForDerivative(artifactId:string,reviewId:string,payloadHash:string){
    const op=this.access.permission;
    if(op!=='DELIVERABLE_GENERATE'&&op!=='DELIVERABLE_RECONCILE'&&op!=='DELIVERABLE_APPROVE_INTERNAL')stop('ASSESSMENT_DERIVATIVE_ACCESS_DENIED');
    assertAssessmentCaseAccess(this.client,this.access,op);
    const id=uuid.parse(artifactId);
    await this.client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-artifact:' || $1::uuid::text, 0))",[id]);
    const manifest=await this.client.query<{review_id:string;review_payload_hash:string}>(`SELECT review_id,review_payload_hash
      FROM public.paid_assessment_standalone_artifact_command_v1 WHERE case_id=$1 AND artifact_id=$2`,[this.access.case_id,id]);
    if(manifest.rows.length!==1||manifest.rows[0]?.review_id!==uuid.parse(reviewId)||manifest.rows[0]?.review_payload_hash!==payloadHash)
      stop('ASSESSMENT_DERIVATIVE_REVIEW_MISMATCH');
    const current=await this.load(this.access.case_id,id);
    if(current.artifact.format!=='DOCX'||current.artifact.status!=='INTERNALLY_APPROVED')stop('ASSESSMENT_DERIVATIVE_SOURCE_NOT_APPROVED');
    const bytes=await this.store.read(target(current.artifact),current.location);
    return {...current,bytes};
  }
  async listStandalone(){
    assertAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_READ');
    const result=await this.client.query<{artifact_id:string;review_id:string;review_payload_hash:string;purpose:string;derivation_json:unknown}>(`SELECT m.artifact_id,m.review_id,m.review_payload_hash,m.purpose,m.derivation_json
      FROM public.paid_assessment_standalone_artifact_command_v1 m
      JOIN public.paid_assessment_deliverable_artifact_v1 a ON a.id=m.artifact_id AND a.source_case_id=m.case_id
      WHERE m.case_id=$1 ORDER BY m.created_at DESC,m.artifact_id LIMIT 101`,[this.access.case_id]);
    if(result.rows.length>100)stop('ASSESSMENT_ARTIFACT_LIST_LIMIT');
    const items=[];
    for(const row of result.rows){
      const {artifact}=await this.load(this.access.case_id,row.artifact_id);
      const customerReport=row.purpose==='CUSTOMER_CANDIDATE'&&artifact.format==='PDF'&&customerPdfReportLineageSchema.safeParse(row.derivation_json).success;
      items.push({artifactId:artifact.artifactId,version:artifact.version,format:artifact.format,sha256:artifact.artifactSha256,
        status:artifact.status,reviewId:row.review_id,reviewPayloadHash:row.review_payload_hash,generatedAt:artifact.generatedAt,
        ...(customerReport?{customerReport:true,customerPdfApproved:isApprovedCustomerPdf(artifact),generatedByMe:sameDeliverableActor(artifact.generatedBy,this.access.principal_id)}:{})});
    }
    return items;
  }
  private async load(caseId:string,artifactId:string):Promise<StoredAssessmentArtifact>{
    this.checkCase(caseId);uuid.parse(artifactId);
    const rows=await this.client.query<Row>(`SELECT ${artifactColumns}
      FROM public.paid_assessment_deliverable_artifact_v1 a
      JOIN public.paid_assessment_deliverable_storage_v1 s ON s.artifact_id=a.id
      WHERE a.source_case_id=$1 AND a.id=$2`,[caseId,artifactId]);
    const r=rows.rows[0];if(!r||rows.rows.length!==1)return stop('ASSESSMENT_ARTIFACT_NOT_FOUND');
    const history=await this.client.query<EventRow>(`SELECT sequence,action,actor_user_id,reason,created_at
      FROM public.paid_assessment_deliverable_review_event_v1 WHERE artifact_id=$1 ORDER BY sequence LIMIT 101`,[artifactId]);
    const last=history.rows.at(-1);if(!last||history.rows.length>100)return stop('ASSESSMENT_ARTIFACT_HISTORY_INVALID');
    const artifact=validateStoredDeliverableArtifact({artifactId:r.id,caseId:r.source_case_id,version:r.version,format:r.format,
      artifactSha256:r.artifact_sha256,preparationSelection:{id:r.preparation_selection_id,version:r.preparation_selection_version,hash:r.preparation_selection_hash},
      workspace:{version:r.workspace_version,hash:r.workspace_hash},evidenceReviewHash:r.evidence_review_hash,
      optionScenarioReviewHash:r.option_scenario_review_hash,status:status[last.action],generatedBy:r.created_by_user_id,generatedAt:timestamp(r.created_at),
      events:history.rows.map(e=>({sequence:e.sequence,action:e.action,actor:e.actor_user_id,reason:e.reason,at:timestamp(e.created_at)}))});
    const location=artifactLocationSchema.parse({bucket:r.bucket,key:r.object_key,generation:r.object_generation,sizeBytes:r.size_bytes,sha256:r.artifact_sha256});
    if(location.key!==assessmentArtifactKey(target(artifact)))stop('ASSESSMENT_ARTIFACT_STORAGE_MISMATCH');
    return {artifact,location};
  }
  /** Generation and source authorization must already have occurred on the
   * same locked case. The storage adapter must read back the exact generation.
   * Reserve/reconcile the object ID before calling store.create in the caller. */
  async insertGenerated(input:DeliverableArtifact,locationInput:AssessmentArtifactLocation,reservationIdInput:string):Promise<StoredAssessmentArtifact>{
    assertAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_RECONCILE');
    const a=validateStoredDeliverableArtifact(input),l=artifactLocationSchema.parse(locationInput);
    const reservationId=uuid.parse(reservationIdInput);this.checkCase(a.caseId);
    await this.client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-reservation:' || $1::uuid::text, 0))",[reservationId]);
    const reserved=await this.client.query<{reserved_by_principal_id:string;action:string;bucket:string;object_key:string;object_generation:string;size_bytes:number;artifact_sha256:string}>(`SELECT r.reserved_by_principal_id,e.action,e.bucket,e.object_key,e.object_generation,e.size_bytes,e.artifact_sha256 FROM public.paid_assessment_deliverable_reservation_v1 r
      JOIN LATERAL(SELECT action,bucket,object_key,object_generation,size_bytes,artifact_sha256 FROM public.paid_assessment_deliverable_reservation_event_v1 WHERE reservation_id=r.id ORDER BY sequence DESC LIMIT 1)e ON true
      WHERE r.id=$1 AND r.case_id=$2 AND r.artifact_id=$3 AND r.artifact_version=$4 AND r.format=$5 AND r.expected_sha256=$6 AND r.expected_size_bytes=$7
        AND r.preparation_selection_hash=$8 AND r.workspace_hash=$9`,[reservationId,a.caseId,a.artifactId,a.version,a.format,a.artifactSha256,l.sizeBytes,a.preparationSelection.hash,a.workspace.hash]);
    const reservation=reserved.rows[0];
    if(!reservation||reserved.rows.length!==1||reservation.action!=='UPLOAD_CONFIRMED'||a.generatedBy!==reservation.reserved_by_principal_id||
      reservation.bucket!==l.bucket||reservation.object_key!==l.key||reservation.object_generation!==l.generation||reservation.size_bytes!==l.sizeBytes||reservation.artifact_sha256!==l.sha256||
      a.status!=='INTERNAL_REVIEW'||a.events.length!==1||
      l.sha256!==a.artifactSha256||l.key!==assessmentArtifactKey(target(a)))stop('ASSESSMENT_GENERATED_ARTIFACT_INVALID');
    await this.store.read(target(a),l);
    await this.client.query(`INSERT INTO public.paid_assessment_deliverable_artifact_v1
      (id,source_case_id,version,preparation_selection_id,preparation_selection_version,preparation_selection_hash,
      workspace_version,workspace_hash,evidence_review_hash,option_scenario_review_hash,format,artifact_sha256,created_by_user_id,created_at,reservation_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,[a.artifactId,a.caseId,a.version,
      a.preparationSelection.id,a.preparationSelection.version,a.preparationSelection.hash,a.workspace.version,a.workspace.hash,
      a.evidenceReviewHash,a.optionScenarioReviewHash,a.format,a.artifactSha256,a.generatedBy,a.generatedAt,reservationId]);
    await this.client.query(`INSERT INTO public.paid_assessment_deliverable_storage_v1
      (artifact_id,reservation_id,bucket,object_key,object_generation,size_bytes) VALUES($1,$2,$3,$4,$5,$6)`,[a.artifactId,reservationId,l.bucket,l.key,l.generation,l.sizeBytes]);
    await this.append(a.artifactId,a.events[0]!);
    await this.client.query(`INSERT INTO public.paid_assessment_deliverable_reservation_event_v1
      (id,reservation_id,sequence,action,actor_principal_id,bucket,object_key,object_generation,size_bytes,artifact_sha256,created_at)
      SELECT $1,$2,MAX(sequence)+1,'FINALIZED',$3,$4,$5,$6,$7,$8,$9 FROM public.paid_assessment_deliverable_reservation_event_v1 WHERE reservation_id=$2`,
      [randomUUID(),reservationId,this.access.principal_id,l.bucket,l.key,l.generation,l.sizeBytes,l.sha256,new Date().toISOString()]);
    return {artifact:a,location:l};
  }
  private async append(id:string,event:DeliverableArtifact['events'][number]){
    await this.client.query(`INSERT INTO public.paid_assessment_deliverable_review_event_v1
      (id,artifact_id,sequence,action,actor_user_id,reason,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [randomUUID(),id,event.sequence,event.action,event.actor,event.reason,event.at]);
  }
  /** Re-resolve all current review sources/permissions server-side immediately
   * before calling. The SQL sequence trigger rejects concurrent stale appends.
   * The authority's principal must be the same local stable principal. */
  async review(caseId:string,artifactId:string,action:DeliverableReviewAction,authority:DeliverableReviewAuthority):Promise<StoredAssessmentArtifact>{
    const command=deliverableReviewActionSchema.parse(action);
    assertAssessmentCaseAccess(this.client,this.access,command.action==='RETURN'?'DELIVERABLE_RETURN':'DELIVERABLE_APPROVE_INTERNAL');
    const verifiedAuthority=deliverableReviewAuthoritySchema.parse(authority);
    if(verifiedAuthority.authenticatedActor!==this.access.principal_id)stop('ASSESSMENT_ARTIFACT_ACTOR_MISMATCH');
    const current=await this.load(caseId,artifactId);
    if(command.action==='APPROVE_INTERNAL'&&command.reason?.startsWith(CUSTOMER_PDF_SELF_APPROVAL_PREFIX)){
      const manifest=await this.client.query<{purpose:string;derivation_json:unknown}>(`SELECT purpose,derivation_json
        FROM public.paid_assessment_standalone_artifact_command_v1 WHERE case_id=$1 AND artifact_id=$2`,[caseId,artifactId]);
      if(manifest.rows.length!==1||manifest.rows[0]?.purpose!=='CUSTOMER_CANDIDATE'||
        !customerPdfReportLineageSchema.safeParse(manifest.rows[0]?.derivation_json).success)
        stop('ASSESSMENT_CUSTOMER_PDF_APPROVAL_REQUIRED');
    }
    const bytes=await this.store.read(target(current.artifact),current.location);
    const result=reviewDeliverableArtifact(current.artifact,command,verifiedAuthority,bytes);
    await this.append(artifactId,result.events.at(-1)!);
    return {artifact:result,location:current.location};
  }
  async supersede(caseId:string,artifactId:string,authority:DeliverableReviewAuthority,reason:string):Promise<StoredAssessmentArtifact>{
    assertAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_SUPERSEDE');
    const verifiedAuthority=deliverableReviewAuthoritySchema.parse(authority);
    if(verifiedAuthority.authenticatedActor!==this.access.principal_id)stop('ASSESSMENT_ARTIFACT_ACTOR_MISMATCH');
    const current=await this.load(caseId,artifactId);
    const bytes=await this.store.read(target(current.artifact),current.location);
    const result=supersedeDeliverableArtifact(current.artifact,verifiedAuthority,reason,bytes);
    await this.append(artifactId,result.events.at(-1)!);
    return {artifact:result,location:current.location};
  }
}
