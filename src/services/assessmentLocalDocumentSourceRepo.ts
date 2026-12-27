import {createHash,randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod/v3';
import {localAssessmentSourceSchema,type LocalAssessmentSource} from '../domain/paidAssessmentLocalEvidence';
import {assertLocalAssessmentCaseAccess,type LocalAssessmentCaseAccess} from './assessmentCaseAccess';
import type {LocalAssessmentSourceReader} from './assessmentLocalEvidenceRepo';
import {AssessmentLocalTextSourceRepo} from './assessmentLocalTextSourceRepo';
import {artifactLocationSchema,assessmentDocumentKey,validateAssessmentDocumentBytes,type AssessmentDocumentStore,
  type AssessmentDocumentTarget,type AssessmentArtifactLocation} from './assessmentArtifactStorage';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const format=z.enum(['PDF','XLSX']);
const inspectionSchema=z.object({sha256:hash,format,decision:z.literal('ACCEPTED'),
  inspector:z.string().trim().min(1).max(200),policyVersion:z.string().trim().min(1).max(100),
  inspectedAt:z.string().datetime()}).strict();
export type AssessmentDocumentInspection=z.infer<typeof inspectionSchema>;
/** Independently configured server-side bounded format inspection and malware
 * scanning. Do not accept browser verdicts, header-only tests, arbitrary URLs
 * or production stubs. */
export interface AssessmentDocumentInspector{
  inspect(bytes:Uint8Array,format:AssessmentDocumentTarget['format'],location?:AssessmentArtifactLocation):Promise<unknown>;
}
const reservationSchema=z.object({caseId:uuid,requestId:uuid,sourceId:uuid,version:z.literal(1),format,
  expectedSha256:hash,expectedSize:z.number().int().min(5).max(32*1024*1024),
  reservedBy:uuid}).strict();
export type AssessmentDocumentReservation=z.infer<typeof reservationSchema>;
type Row={case_id:string;request_id:string;source_id:string;source_format:AssessmentDocumentTarget['format'];expected_sha256:string;expected_size:number;reserved_by:string;
  bucket?:string|null;object_key?:string|null;object_generation?:string|null;inspection_json?:unknown};
function stop(code:string):never{throw new TypeError(code);}
function digest(bytes:Uint8Array){return createHash('sha256').update(bytes).digest('hex');}
function target(r:AssessmentDocumentReservation):AssessmentDocumentTarget{return {caseId:r.caseId,sourceId:r.sourceId,version:1,format:r.format};}
function rowReservation(r:Row){return reservationSchema.parse({caseId:r.case_id,requestId:r.request_id,sourceId:r.source_id,version:1,format:r.source_format,
  expectedSha256:r.expected_sha256,expectedSize:r.expected_size,reservedBy:r.reserved_by});}
function checkBytes(r:AssessmentDocumentReservation,bytes:Uint8Array){
  validateAssessmentDocumentBytes(bytes,r.format);
  if(bytes.byteLength!==r.expectedSize||digest(bytes)!==r.expectedSha256)stop('ASSESSMENT_DOCUMENT_BYTES_MISMATCH');
}
/** Upload only once after reservation transaction has committed. Caller must
 * verify commit; no external write in case authorization callback. Ambiguous
 * result -> reconcile exact reserved object, never call upload again blindly.
 * This helper is not an HTTP handler and accepts only server-owned reservation. */
export async function uploadReservedAssessmentDocument(reservation:AssessmentDocumentReservation,bytes:Uint8Array,store:AssessmentDocumentStore){
  const r=reservationSchema.parse(reservation),copy=Buffer.from(bytes);
  checkBytes(r,copy);
  return store.create(target(r),copy);
}
export class AssessmentLocalDocumentSourceRepo implements LocalAssessmentSourceReader{
  constructor(private readonly client:PoolClient,private readonly access:LocalAssessmentCaseAccess,
    private readonly store:AssessmentDocumentStore,private readonly inspector:AssessmentDocumentInspector){}
  private async lock(id:string){
    await this.client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-source:' || $1::uuid::text,0))",[uuid.parse(id)]);
  }
  private async lockRequest(id:string){
    await this.client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-source-request:' || $1::uuid::text,0))",[uuid.parse(id)]);
  }
  private async load(id:string):Promise<Row>{
    const result=await this.client.query<Row>(`SELECT r.case_id,r.request_id,r.source_id,r.source_format,r.expected_sha256,r.expected_size,r.reserved_by,
      o.bucket,o.object_key,o.object_generation,o.inspection_json
      FROM public.paid_assessment_document_reservation_v1 r LEFT JOIN public.paid_assessment_document_original_v1 o
      ON o.case_id=r.case_id AND o.source_id=r.source_id WHERE r.case_id=$1 AND r.source_id=$2`,[this.access.case_id,uuid.parse(id)]);
    if(result.rows.length!==1||!result.rows[0])stop('ASSESSMENT_DOCUMENT_NOT_FOUND');
    return result.rows[0]!;
  }
  async reserve(requestIdInput:string,formatInput:AssessmentDocumentTarget['format'],bytes:Uint8Array):Promise<AssessmentDocumentReservation>{
    return (await this.reserveOnce(requestIdInput,formatInput,bytes)).reservation;
  }
  async reserveOnce(requestIdInput:string,formatInput:AssessmentDocumentTarget['format'],bytes:Uint8Array){
    assertLocalAssessmentCaseAccess(this.client,this.access,'EVIDENCE_RECORD');
    const requestId=uuid.parse(requestIdInput),f=format.parse(formatInput);validateAssessmentDocumentBytes(bytes,f);
    const copy=Buffer.from(bytes),expectedSha256=digest(copy),expectedSize=copy.length;
    await this.lockRequest(requestId);
    const prior=await this.client.query<Row>(`SELECT case_id,request_id,source_id,source_format,expected_sha256,expected_size,reserved_by
      FROM public.paid_assessment_document_reservation_v1 WHERE case_id=$1 AND request_id=$2`,[this.access.case_id,requestId]);
    if(prior.rows.length>1)stop('ASSESSMENT_DOCUMENT_RESERVATION_INTEGRITY');
    if(prior.rows[0]){
      const existing=rowReservation(prior.rows[0]);
      if(existing.format!==f||existing.expectedSha256!==expectedSha256||existing.expectedSize!==expectedSize||
        existing.reservedBy!==this.access.principal_id)stop('ASSESSMENT_DOCUMENT_IDEMPOTENCY_CONFLICT');
      return {reservation:existing,created:false};
    }
    const r=reservationSchema.parse({caseId:this.access.case_id,requestId,sourceId:randomUUID(),version:1,format:f,
      expectedSha256,expectedSize,reservedBy:this.access.principal_id});
    await this.client.query(`INSERT INTO public.paid_assessment_document_reservation_v1
      (case_id,request_id,source_id,source_format,expected_sha256,expected_size,reserved_by) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [r.caseId,r.requestId,r.sourceId,r.format,r.expectedSha256,r.expectedSize,r.reservedBy]);
    return {reservation:r,created:true};
  }
  async finalize(sourceId:string,locationInput:AssessmentArtifactLocation):Promise<LocalAssessmentSource>{
    assertLocalAssessmentCaseAccess(this.client,this.access,'EVIDENCE_RECORD');
    await this.lock(sourceId);
    const row=await this.load(sourceId),r=rowReservation(row),location=artifactLocationSchema.parse(locationInput);
    if(r.caseId!==this.access.case_id||r.reservedBy!==this.access.principal_id||row.object_generation||
      location.key!==assessmentDocumentKey(target(r))||location.sha256!==r.expectedSha256||location.sizeBytes!==r.expectedSize)
      stop('ASSESSMENT_DOCUMENT_FINALIZATION_MISMATCH');
    const bytes=await this.store.read(target(r),location);checkBytes(r,bytes);
    const result=inspectionSchema.parse(await this.inspector.inspect(Buffer.from(bytes),r.format,location));
    if(result.sha256!==r.expectedSha256||result.format!==r.format||Date.parse(result.inspectedAt)>Date.now())
      stop('ASSESSMENT_DOCUMENT_INSPECTION_MISMATCH');
    await this.client.query(`INSERT INTO public.paid_assessment_document_original_v1
      (case_id,source_id,bucket,object_key,object_generation,inspection_json,registered_by)
      VALUES($1,$2,$3,$4,$5,$6::jsonb,$7)`,[r.caseId,r.sourceId,location.bucket,location.key,location.generation,JSON.stringify(result),this.access.principal_id]);
    return localAssessmentSourceSchema.parse({kind:'DOCUMENT',id:r.sourceId,version:1,sha256:r.expectedSha256,locator:'全文'});
  }
  async readOriginal(caseId:string,sourceInput:LocalAssessmentSource):Promise<Buffer>{
    const op=this.access.permission;
    if(!['EVIDENCE_RECORD','EVIDENCE_CONFIRM','EVIDENCE_REVIEW','WORK_READ','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE'].includes(op))stop('ASSESSMENT_DOCUMENT_READ_DENIED');
    assertLocalAssessmentCaseAccess(this.client,this.access,op);
    const source=localAssessmentSourceSchema.parse(sourceInput);
    if(caseId!==this.access.case_id||source.kind!=='DOCUMENT'||source.version!==1)stop('ASSESSMENT_DOCUMENT_SCOPE_INVALID');
    const row=await this.load(source.id),r=rowReservation(row);
    if(r.caseId!==caseId||r.expectedSha256!==source.sha256||!row.object_generation)stop('ASSESSMENT_DOCUMENT_NOT_REGISTERED');
    const result=inspectionSchema.parse(row.inspection_json);
    if(result.sha256!==r.expectedSha256||result.format!==r.format)stop('ASSESSMENT_DOCUMENT_INSPECTION_MISMATCH');
    const location=artifactLocationSchema.parse({bucket:row.bucket,key:row.object_key,generation:row.object_generation,
      sha256:r.expectedSha256,sizeBytes:r.expectedSize});
    const bytes=await this.store.read(target(r),location);checkBytes(r,bytes);return bytes;
  }
}
/** Single existing evidence reader port, no duplicate original registry. */
export class AssessmentLocalOriginalReader implements LocalAssessmentSourceReader{
  constructor(private readonly text:AssessmentLocalTextSourceRepo,private readonly documents:AssessmentLocalDocumentSourceRepo){}
  readOriginal(caseId:string,source:LocalAssessmentSource){
    return source.kind==='DOCUMENT'?this.documents.readOriginal(caseId,source):this.text.readOriginal(caseId,source);
  }
}

/** Optional only in the private document-enabled composition. Every existing
 * textual route continues to use the original same-client source repository. */
export type AssessmentDocumentServices={store:AssessmentDocumentStore;inspector:AssessmentDocumentInspector};
export function assessmentOriginalReader(client:PoolClient,access:LocalAssessmentCaseAccess,documents?:AssessmentDocumentServices):LocalAssessmentSourceReader{
  const text=new AssessmentLocalTextSourceRepo(client,access);
  return documents?new AssessmentLocalOriginalReader(text,new AssessmentLocalDocumentSourceRepo(client,access,documents.store,documents.inspector)):text;
}
