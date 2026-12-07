import {createHash,randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod/v3';
import {localAssessmentSourceSchema,type LocalAssessmentSource} from '../domain/paidAssessmentLocalEvidence';
import type {LocalAssessmentSourceReader} from './assessmentLocalEvidenceRepo';
import {assertLocalAssessmentCaseAccess,type LocalAssessmentCaseAccess} from './assessmentCaseAccess';

const kindSchema=z.enum(['INTERVIEW_RECORD','SYSTEM_OBSERVATION']);
const uuid=z.string().uuid();
const MAX_BYTES=65536;
type Row={case_id:string;source_id:string;source_version:number;source_kind:'INTERVIEW_RECORD'|'SYSTEM_OBSERVATION';source_bytes:Buffer;source_sha256:string};
function stop(code:string):never{throw new TypeError(code);}
function sha(bytes:Uint8Array){return createHash('sha256').update(bytes).digest('hex');}
/** Narrow first-release original record store for text entered during work.
 * No duplication in a second registry. Binary document uploads must use the
 * separate private GCS source adapter; never convert a document to a text
 * source to bypass file controls. Same case transaction and no public path. */
export class AssessmentLocalTextSourceRepo implements LocalAssessmentSourceReader{
  constructor(private readonly client:PoolClient,private readonly access:LocalAssessmentCaseAccess){}
  async recordOriginal(input:{kind:'INTERVIEW_RECORD'|'SYSTEM_OBSERVATION';text:string}):Promise<LocalAssessmentSource>{
    assertLocalAssessmentCaseAccess(this.client,this.access,'EVIDENCE_RECORD');
    const value=z.object({kind:kindSchema,text:z.string().min(1).max(MAX_BYTES)}).strict().parse(input);
    const bytes=Buffer.from(value.text,'utf8');
    if(!value.text.trim()||bytes.length>MAX_BYTES||bytes.toString('utf8')!==value.text)stop('ASSESSMENT_LOCAL_TEXT_SIZE_OR_ENCODING_INVALID');
    const id=randomUUID(),digest=sha(bytes);
    await this.client.query(`INSERT INTO public.paid_assessment_local_text_source_v1
      (case_id,source_id,source_version,source_kind,source_bytes,source_sha256,recorded_by)
      VALUES($1,$2,1,$3,$4,$5,$6)`,[this.access.case_id,id,value.kind,bytes,digest,this.access.principal_id]);
    return localAssessmentSourceSchema.parse({kind:value.kind,id,version:1,sha256:digest,locator:'全文'});
  }
  async readOriginal(caseId:string,sourceInput:LocalAssessmentSource):Promise<Buffer>{
    const operation=this.access.permission;
    if(!['EVIDENCE_RECORD','EVIDENCE_CONFIRM','EVIDENCE_REVIEW','WORK_READ','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE'].includes(operation))stop('ASSESSMENT_LOCAL_SOURCE_READ_DENIED');
    assertLocalAssessmentCaseAccess(this.client,this.access,operation);
    const source=localAssessmentSourceSchema.parse(sourceInput);
    if(caseId!==this.access.case_id||!kindSchema.safeParse(source.kind).success)stop('ASSESSMENT_LOCAL_TEXT_SOURCE_SCOPE_INVALID');
    const result=await this.client.query<Row>(`SELECT case_id,source_id,source_version,source_kind,source_bytes,source_sha256
      FROM public.paid_assessment_local_text_source_v1 WHERE case_id=$1 AND source_id=$2 AND source_version=$3`,[caseId,uuid.parse(source.id),source.version]);
    const row=result.rows[0];
    if(result.rows.length!==1||!row||row.case_id!==caseId||row.source_id!==source.id||row.source_version!==source.version||row.source_kind!==source.kind||
      row.source_sha256!==source.sha256||!Buffer.isBuffer(row.source_bytes)||row.source_bytes.length<1||row.source_bytes.length>MAX_BYTES||sha(row.source_bytes)!==source.sha256)
      stop('ASSESSMENT_LOCAL_TEXT_SOURCE_MISMATCH');
    return Buffer.from(row.source_bytes);
  }
}
