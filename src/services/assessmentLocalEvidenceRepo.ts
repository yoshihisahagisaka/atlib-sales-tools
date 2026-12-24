import {createHash,randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod/v3';
import {localAssessmentConfirmationSchema,localAssessmentSourceSchema,localAssessmentReference,validateLocalAssessmentConfirmation,
  type LocalAssessmentConfirmation,type LocalAssessmentSource,type LocalAssessmentReference,type LocalAssessmentConfirmationReader} from '../domain/paidAssessmentLocalEvidence';
import {assertLocalAssessmentCaseAccess,type LocalAssessmentCaseAccess} from './assessmentCaseAccess';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const referenceSchema=z.object({kind:z.literal('ASSESSMENT_VERIFIED_REFERENCE'),id:uuid,version:z.number().int().positive(),hash}).strict();
const recordSchema=z.object({kind:z.enum(['OBSERVATION','UNKNOWN']),statement:z.string().trim().min(1).max(4000),source:localAssessmentSourceSchema}).strict();
const confirmationKind=z.enum(['FACT','EVIDENCE']);
const maxSourceBytes=32*1024*1024;
/** Server-owned source repository adapter. Must independently authorize
 * exact case/source ID/version and retrieve the immutable original bytes.
 * No browser-supplied URL, bytes-as-proof, or direct public document access.
 * Actual private object adapter and ingest route are a separate acceptance gate. */
export interface LocalAssessmentSourceReader{
  readOriginal(caseId:string,source:LocalAssessmentSource):Promise<Uint8Array>;
}
type Row={case_id:string;evidence_id:string;revision:number;action:'RECORDED'|'CONFIRMED'|'REVOKED';record_json:unknown;record_hash:string|null;actor_id:string;recorded_at:Date|string};
function stop(code:string):never{throw new TypeError(code);}
export class AssessmentLocalEvidenceRepo implements LocalAssessmentConfirmationReader{
  constructor(private readonly client:PoolClient,private readonly access:LocalAssessmentCaseAccess,private readonly sources:LocalAssessmentSourceReader){}
  private check(permission:LocalAssessmentCaseAccess['permission']){
    assertLocalAssessmentCaseAccess(this.client,this.access,permission);
  }
  private async lock(id:string){
    await this.client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assessment-local-evidence:' || $1::uuid::text,0))",[uuid.parse(id)]);
  }
  private async now():Promise<string>{
    const result=await this.client.query<{at:Date|string}>('SELECT clock_timestamp() AS at');
    const raw=result.rows[0]?.at,date=raw instanceof Date?raw:new Date(raw??'');
    if(!Number.isFinite(date.getTime()))stop('ASSESSMENT_LOCAL_CLOCK_INVALID');
    return date.toISOString();
  }
  private async readSource(source:LocalAssessmentSource){
    const bytes=await this.sources.readOriginal(this.access.case_id,structuredClone(source));
    if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>maxSourceBytes||
      createHash('sha256').update(bytes).digest('hex')!==source.sha256)stop('ASSESSMENT_LOCAL_SOURCE_BYTES_MISMATCH');
  }
  private async latest(id:string):Promise<Row|null>{
    const result=await this.client.query<Row>(`SELECT case_id,evidence_id,revision,action,record_json,record_hash,actor_id,recorded_at
      FROM public.paid_assessment_local_evidence_revision_v1 WHERE case_id=$1 AND evidence_id=$2 ORDER BY revision DESC LIMIT 1`,[this.access.case_id,id]);
    return result.rows[0]??null;
  }
  private decode(row:Row|null,ref:LocalAssessmentReference):LocalAssessmentConfirmation{
    if(!row||row.action==='REVOKED'||row.case_id!==this.access.case_id||row.evidence_id!==ref.id||
      row.revision!==ref.version||row.record_hash!==ref.hash)stop('ASSESSMENT_LOCAL_REFERENCE_NOT_CURRENT');
    return validateLocalAssessmentConfirmation(this.access.case_id,ref,row.record_json);
  }
  private async append(record:LocalAssessmentConfirmation,action:'RECORDED'|'CONFIRMED',at:string){
    const reference=localAssessmentReference(record);
    await this.client.query(`INSERT INTO public.paid_assessment_local_evidence_revision_v1
      (case_id,evidence_id,revision,action,record_json,record_hash,actor_id,recorded_at)
      VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8)`,[record.caseId,record.id,record.version,action,JSON.stringify(record),reference.hash,this.access.principal_id,at]);
    return reference;
  }
  async record(input:unknown){
    this.check('EVIDENCE_RECORD');
    const value=recordSchema.parse(input),id=randomUUID();
    await this.lock(id);await this.readSource(value.source);
    const at=await this.now();
    const record=localAssessmentConfirmationSchema.parse({...value,caseId:this.access.case_id,id,version:1,
      recordedBy:this.access.principal_id,recordedAt:at,confirmedBy:null,confirmedAt:null});
    return this.append(record,'RECORDED',at);
  }
  async confirm(reference:LocalAssessmentReference,kind:'FACT'|'EVIDENCE'){
    this.check('EVIDENCE_CONFIRM');
    const ref=referenceSchema.parse(reference),target=confirmationKind.parse(kind);
    await this.lock(ref.id);
    const prior=this.decode(await this.latest(ref.id),ref);
    if(prior.kind!=='OBSERVATION'&&prior.kind!=='UNKNOWN')stop('ASSESSMENT_LOCAL_ALREADY_CONFIRMED');
    // UNKNOWN is not evidence of a FACT. Record an actual observation first.
    if(prior.kind==='UNKNOWN')stop('ASSESSMENT_LOCAL_UNKNOWN_NOT_CONFIRMABLE');
    await this.readSource(prior.source);
    const at=await this.now();
    const next=localAssessmentConfirmationSchema.parse({...prior,version:prior.version+1,kind:target,confirmedBy:this.access.principal_id,confirmedAt:at});
    return this.append(next,'CONFIRMED',at);
  }
  async revoke(reference:LocalAssessmentReference,reason:string){
    this.check('EVIDENCE_REVOKE');
    const ref=referenceSchema.parse(reference),why=z.string().trim().min(1).max(2000).parse(reason);
    await this.lock(ref.id);
    const current=this.decode(await this.latest(ref.id),ref),at=await this.now();
    await this.client.query(`INSERT INTO public.paid_assessment_local_evidence_revision_v1
      (case_id,evidence_id,revision,action,record_json,record_hash,actor_id,recorded_at,reason)
      VALUES($1,$2,$3,'REVOKED',NULL,NULL,$4,$5,$6)`,[current.caseId,current.id,current.version+1,this.access.principal_id,at,why]);
  }
  /** Return exact text original only to the authorized human confirmer.
   * No browser-supplied bytes or URL. Confirmation independently rechecks. */
  async originalForConfirmation(reference:LocalAssessmentReference){
    this.check('EVIDENCE_CONFIRM');
    const ref=referenceSchema.parse(reference);
    await this.lock(ref.id);
    const record=this.decode(await this.latest(ref.id),ref);
    if(record.kind!=='OBSERVATION'||!['INTERVIEW_RECORD','SYSTEM_OBSERVATION'].includes(record.source.kind))
      stop('ASSESSMENT_LOCAL_ORIGINAL_NOT_CONFIRMABLE');
    const bytes=await this.sources.readOriginal(this.access.case_id,structuredClone(record.source));
    if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>65536||createHash('sha256').update(bytes).digest('hex')!==record.source.sha256)
      stop('ASSESSMENT_LOCAL_SOURCE_BYTES_MISMATCH');
    const text=Buffer.from(bytes).toString('utf8');
    if(!Buffer.from(text,'utf8').equals(Buffer.from(bytes)))stop('ASSESSMENT_LOCAL_TEXT_ENCODING_INVALID');
    return {reference:ref,statement:record.statement,original:text};
  }
  /** Exact immutable accepted document; never an inline/public URL. */
  async documentForConfirmation(reference:LocalAssessmentReference){
    this.check('EVIDENCE_CONFIRM');
    const ref=referenceSchema.parse(reference);
    await this.lock(ref.id);
    const record=this.decode(await this.latest(ref.id),ref);
    if(record.kind!=='OBSERVATION'||record.source.kind!=='DOCUMENT')stop('ASSESSMENT_LOCAL_ORIGINAL_NOT_CONFIRMABLE');
    const bytes=await this.sources.readOriginal(this.access.case_id,structuredClone(record.source));
    if(!(bytes instanceof Uint8Array)||bytes.length<5||bytes.length>maxSourceBytes||
      createHash('sha256').update(bytes).digest('hex')!==record.source.sha256)stop('ASSESSMENT_LOCAL_SOURCE_BYTES_MISMATCH');
    return Buffer.from(bytes);
  }
  /** Metadata-only current case list for the existing editor. The review
   * still re-reads original bytes under its own permission and locks. */
  async listCurrent(){
    this.check('WORK_READ');
    const result=await this.client.query<Row>(`SELECT DISTINCT ON (evidence_id) case_id,evidence_id,revision,action,record_json,record_hash,actor_id,recorded_at
      FROM public.paid_assessment_local_evidence_revision_v1 WHERE case_id=$1 ORDER BY evidence_id,revision DESC LIMIT 301`,[this.access.case_id]);
    if(result.rows.length>300)stop('ASSESSMENT_LOCAL_REFERENCE_LIMIT');
    return result.rows.filter(row=>row.action!=='REVOKED').map(row=>{
      const reference=referenceSchema.parse({kind:'ASSESSMENT_VERIFIED_REFERENCE',id:row.evidence_id,version:row.revision,hash:row.record_hash});
      const record=this.decode(row,reference);
      return {reference,kind:record.kind,statement:record.statement,sourceKind:record.source.kind,locator:record.source.locator,
        recordedAt:record.recordedAt,confirmedAt:record.confirmedAt};
    });
  }
  async readCurrent(caseId:string,reference:LocalAssessmentReference):Promise<LocalAssessmentConfirmation>{
    const permission=this.access.permission;
    if(!['WORK_READ','EVIDENCE_REVIEW','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE'].includes(permission))stop('ASSESSMENT_LOCAL_READ_DENIED');
    this.check(permission);
    if(caseId!==this.access.case_id)stop('ASSESSMENT_LOCAL_CASE_MISMATCH');
    const ref=referenceSchema.parse(reference);
    await this.lock(ref.id);
    const record=this.decode(await this.latest(ref.id),ref);
    await this.readSource(record.source);
    return record;
  }
}
