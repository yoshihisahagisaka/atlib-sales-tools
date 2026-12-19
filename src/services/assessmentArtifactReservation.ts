import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod/v3';
import {artifactLocationSchema,assessmentArtifactKey,type AssessmentArtifactLocation,type AssessmentArtifactStore,type AssessmentArtifactTarget} from './assessmentArtifactStorage';
import {assertAssessmentCaseAccess,type AssessmentCaseAccess} from './assessmentCaseAccess';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const targetSchema=z.object({caseId:uuid,artifactId:uuid,version:z.number().int().positive(),format:z.enum(['DOCX','PDF','PPTX','EVIDENCE_BOOK'])}).strict();
export const assessmentArtifactReservationSchema=z.object({
  reservationId:uuid,target:targetSchema,expectedSha256:hash,expectedSizeBytes:z.number().int().positive().max(32*1024*1024),
  preparationSelectionHash:hash,workspaceHash:hash,reservedBy:uuid,reservedAt:z.string().datetime(),
}).strict();
export type AssessmentArtifactReservation=z.infer<typeof assessmentArtifactReservationSchema>;
type ReservationRow={id:string;case_id:string;artifact_id:string;artifact_version:number;format:AssessmentArtifactTarget['format'];expected_sha256:string;
  expected_size_bytes:number;preparation_selection_hash:string;workspace_hash:string;reserved_by_principal_id:string;reserved_at:Date|string};
type EventRow={action:'RESERVED'|'UPLOAD_CONFIRMED'|'RECONCILIATION_REQUIRED'|'FINALIZED';bucket:string|null;object_key:string|null;
  object_generation:string|null;size_bytes:number|null;artifact_sha256:string|null};
function stop(code:string):never{throw new TypeError(code);}
function iso(value:Date|string){const d=value instanceof Date?value:new Date(value);if(!Number.isFinite(d.getTime()))stop('ASSESSMENT_RESERVATION_TIME_INVALID');return d.toISOString();}

/** Append-only reservation ledger. Upload happens after reserve commits and is
 * never retried blindly. Reconciliation uses a fresh, separately authorized
 * transaction and accepts only the exact generation, size and SHA. */
export class AssessmentArtifactReservationRepo{
  constructor(private readonly client:PoolClient,private readonly access:AssessmentCaseAccess,private readonly store:AssessmentArtifactStore){}
  async reserve(input:Omit<AssessmentArtifactReservation,'reservationId'|'reservedBy'|'reservedAt'>):Promise<AssessmentArtifactReservation>{
    assertAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_RESERVE');
    const parsed=assessmentArtifactReservationSchema.omit({reservationId:true,reservedBy:true,reservedAt:true}).parse(input);
    if(parsed.target.caseId!==this.access.case_id)stop('ASSESSMENT_RESERVATION_CASE_MISMATCH');
    const reservation=assessmentArtifactReservationSchema.parse({...parsed,reservationId:randomUUID(),reservedBy:this.access.principal_id,reservedAt:new Date().toISOString()});
    await this.client.query(`INSERT INTO public.paid_assessment_deliverable_reservation_v1
      (id,case_id,artifact_id,artifact_version,format,expected_sha256,expected_size_bytes,preparation_selection_hash,workspace_hash,reserved_by_principal_id,reserved_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[reservation.reservationId,reservation.target.caseId,reservation.target.artifactId,
      reservation.target.version,reservation.target.format,reservation.expectedSha256,reservation.expectedSizeBytes,reservation.preparationSelectionHash,
      reservation.workspaceHash,reservation.reservedBy,reservation.reservedAt]);
    await this.append(reservation.reservationId,'RESERVED',null);
    return reservation;
  }
  async requireReconciliation(reservationId:string):Promise<void>{
    assertAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_RECONCILE');
    const reservation=await this.load(reservationId);
    await this.assertLatest(reservation.reservationId,['RESERVED']);
    await this.append(reservation.reservationId,'RECONCILIATION_REQUIRED',null);
  }
  async reconcile(reservationId:string,locationInput:AssessmentArtifactLocation):Promise<{reservation:AssessmentArtifactReservation;location:AssessmentArtifactLocation}>{
    assertAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_RECONCILE');
    const reservation=await this.load(reservationId),location=artifactLocationSchema.parse(locationInput);
    await this.assertLatest(reservation.reservationId,['RESERVED','RECONCILIATION_REQUIRED']);
    if(reservation.target.caseId!==this.access.case_id||location.key!==assessmentArtifactKey(reservation.target)||
      location.sha256!==reservation.expectedSha256||location.sizeBytes!==reservation.expectedSizeBytes)stop('ASSESSMENT_RECONCILIATION_MISMATCH');
    await this.store.read(reservation.target,location);
    await this.append(reservation.reservationId,'UPLOAD_CONFIRMED',location);
    return {reservation,location};
  }
  private async load(idInput:string):Promise<AssessmentArtifactReservation>{
    const id=uuid.parse(idInput);
    // Same lock as the SQL event trigger; no runtime UPDATE on immutable rows.
    await this.client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-reservation:' || $1::uuid::text, 0))",[id]);
    const result=await this.client.query<ReservationRow>(`SELECT id,case_id,artifact_id,artifact_version,format,expected_sha256,
      expected_size_bytes,preparation_selection_hash,workspace_hash,reserved_by_principal_id,reserved_at
      FROM public.paid_assessment_deliverable_reservation_v1 WHERE id=$1 AND case_id=$2`,[id,this.access.case_id]);
    const row=result.rows[0];if(!row||result.rows.length!==1)stop('ASSESSMENT_RESERVATION_NOT_FOUND');
    return assessmentArtifactReservationSchema.parse({reservationId:row.id,target:{caseId:row.case_id,artifactId:row.artifact_id,version:row.artifact_version,format:row.format},
      expectedSha256:row.expected_sha256,expectedSizeBytes:row.expected_size_bytes,preparationSelectionHash:row.preparation_selection_hash,
      workspaceHash:row.workspace_hash,reservedBy:row.reserved_by_principal_id,reservedAt:iso(row.reserved_at)});
  }
  private async assertLatest(id:string,allowed:EventRow['action'][]){
    const result=await this.client.query<Pick<EventRow,'action'>>(`SELECT action FROM public.paid_assessment_deliverable_reservation_event_v1
      WHERE reservation_id=$1 ORDER BY sequence DESC LIMIT 1`,[id]);
    if(result.rows.length!==1||!allowed.includes(result.rows[0]!.action))stop('ASSESSMENT_RESERVATION_STATE_CONFLICT');
  }
  private async append(id:string,action:EventRow['action'],location:AssessmentArtifactLocation|null){
    await this.client.query(`INSERT INTO public.paid_assessment_deliverable_reservation_event_v1
      (id,reservation_id,sequence,action,actor_principal_id,bucket,object_key,object_generation,size_bytes,artifact_sha256,created_at)
      SELECT $1,$2,COALESCE(MAX(sequence),0)+1,$3,$4,$5,$6,$7,$8,$9,clock_timestamp()
      FROM public.paid_assessment_deliverable_reservation_event_v1 WHERE reservation_id=$2`,[randomUUID(),id,action,this.access.principal_id,
      location?.bucket??null,location?.key??null,location?.generation??null,location?.sizeBytes??null,location?.sha256??null]);
  }
}
