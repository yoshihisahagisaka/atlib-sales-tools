import {createHash} from 'node:crypto';
import {z} from 'zod/v3';
import type {DeliverableArtifact} from '../domain/paidAssessmentDeliverableReview';

// Adapted from Secure Guard's create-only GCS transport (corporate #44,
// 72422f15da8078f1370eefce8d0fe1f676b0d7e4, typescript/src/gcs.ts).
// Do not import its bucket, service identity or JSON-specific protocol.
const formatSchema=z.enum(['DOCX','PDF','PPTX','EVIDENCE_BOOK']);
const targetSchema=z.object({caseId:z.string().uuid(),artifactId:z.string().uuid(),version:z.number().int().positive().max(2147483647),format:formatSchema}).strict();
export type AssessmentArtifactTarget=Pick<DeliverableArtifact,'caseId'|'artifactId'|'version'|'format'>;
const hashSchema=z.string().regex(/^[0-9a-f]{64}$/);
const generationSchema=z.string().regex(/^[1-9][0-9]{0,29}$/);
const MAX_ARTIFACT_BYTES=32*1024*1024;
const bucketSchema=z.string().min(3).max(63).regex(/^[a-z0-9][a-z0-9._-]*[a-z0-9]$/);
const metaSchema=z.object({bucket:bucketSchema,name:z.string(),generation:generationSchema,size:z.string().regex(/^[0-9]+$/),contentType:z.string()}).passthrough();
export const artifactLocationSchema=z.object({bucket:bucketSchema,key:z.string().min(1).max(500),generation:generationSchema,
  sizeBytes:z.number().int().positive().max(MAX_ARTIFACT_BYTES),sha256:hashSchema}).strict();
export type AssessmentArtifactLocation=z.infer<typeof artifactLocationSchema>;
const types={
  DOCX:{ext:'docx',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'},
  PPTX:{ext:'pptx',mime:'application/vnd.openxmlformats-officedocument.presentationml.presentation'},
  PDF:{ext:'pdf',mime:'application/pdf'},
  EVIDENCE_BOOK:{ext:'pdf',mime:'application/pdf'},
} as const;
export class AssessmentArtifactStorageError extends Error{
  constructor(readonly code:string){super(code);this.name='AssessmentArtifactStorageError';}
}
function stop(code:string):never{throw new AssessmentArtifactStorageError(code);}
export function assessmentArtifactKey(target:AssessmentArtifactTarget):string{
  const t=targetSchema.parse(target);
  return 'assessment/v1/'+t.caseId.toLowerCase()+'/'+t.artifactId.toLowerCase()+'/v'+t.version+'/'+t.format.toLowerCase()+'.'+types[t.format].ext;
}
function digest(bytes:Uint8Array){return createHash('sha256').update(bytes).digest('hex');}
function validateBytes(bytes:Uint8Array,format:AssessmentArtifactTarget['format']){
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<5||bytes.byteLength>MAX_ARTIFACT_BYTES)stop('ARTIFACT_SIZE_INVALID');
  const header=Buffer.from(bytes.subarray(0,5));
  if(format==='PDF'||format==='EVIDENCE_BOOK'){
    if(header.toString('ascii')!=='%PDF-')stop('ARTIFACT_FORMAT_INVALID');
  }else if(header[0]!==0x50||header[1]!==0x4b||header[2]!==0x03||header[3]!==0x04)stop('ARTIFACT_FORMAT_INVALID');
}
type TokenReader=()=>Promise<string>;
type Fetcher=(input:string,init:RequestInit)=>Promise<Response>;
export interface AssessmentArtifactStore{
  create(target:AssessmentArtifactTarget,bytes:Uint8Array):Promise<AssessmentArtifactLocation>;
  read(target:AssessmentArtifactTarget,location:AssessmentArtifactLocation):Promise<Buffer>;
}
/** Internal-only adapter. Deployment must verify a dedicated private bucket,
 * PAP/UBLA, least-privilege create/read IAM and lifecycle policy before wiring.
 * No URL signing, delete, overwrite, browser-facing path, or default bucket. */
export class GcsAssessmentArtifactStore implements AssessmentArtifactStore{
  readonly bucket:string;
  constructor(bucket:string,private readonly tokenReader:TokenReader,private readonly transport:Fetcher=(url,init)=>fetch(url,init)){
    this.bucket=bucketSchema.parse(bucket);
  }
  private async request(method:'GET'|'POST',url:string,body?:Uint8Array,mime?:string):Promise<Response>{
    let token:string;
    try{token=await this.tokenReader();}catch{return stop('ARTIFACT_STORAGE_AUTH_UNAVAILABLE');}
    if(typeof token!=='string'||!token.trim())stop('ARTIFACT_STORAGE_AUTH_UNAVAILABLE');
    try{return await this.transport(url,{method,headers:{Authorization:'Bearer '+token,...(mime?{'Content-Type':mime}:{})},
      ...(body?{body:new Uint8Array(body)}:{}),redirect:'error',signal:AbortSignal.timeout(15000)});}
    catch{return stop(method==='POST'?'ARTIFACT_WRITE_OUTCOME_UNKNOWN_NO_RETRY':'ARTIFACT_STORAGE_READ_FAILED');}
  }
  private async bounded(response:Response,limit:number):Promise<Buffer>{
    if(!response.body)stop('ARTIFACT_STORAGE_EMPTY_RESPONSE');
    const reader=response.body.getReader(),parts:Buffer[]=[];
    let length=0;
    try{
      while(true){const next=await reader.read();if(next.done)break;
        length+=next.value.byteLength;if(length>limit)stop('ARTIFACT_STORAGE_RESPONSE_TOO_LARGE');
        parts.push(Buffer.from(next.value));}
      return Buffer.concat(parts,length);
    }finally{await reader.cancel().catch(()=>undefined);}
  }
  private async metadata(response:Response){
    try{return metaSchema.parse(JSON.parse((await this.bounded(response,65536)).toString('utf8')));}
    catch{return stop('ARTIFACT_STORAGE_METADATA_INVALID');}
  }
  async create(target:AssessmentArtifactTarget,bytes:Uint8Array):Promise<AssessmentArtifactLocation>{
    const t=targetSchema.parse(target),key=assessmentArtifactKey(t),mime=types[t.format].mime;
    validateBytes(bytes,t.format);const payload=Buffer.from(bytes);
    const url='https://storage.googleapis.com/upload/storage/v1/b/'+encodeURIComponent(this.bucket)+'/o?uploadType=media&ifGenerationMatch=0&name='+encodeURIComponent(key);
    const response=await this.request('POST',url,payload,mime);
    if(response.status===412)stop('ARTIFACT_ALREADY_EXISTS_RECONCILE_NO_RETRY');
    if(response.status!==200&&response.status!==201)stop('ARTIFACT_WRITE_OUTCOME_UNKNOWN_NO_RETRY');
    const meta=await this.metadata(response);
    if(meta.bucket!==this.bucket||meta.name!==key||Number(meta.size)!==payload.byteLength||meta.contentType!==mime)stop('ARTIFACT_STORAGE_METADATA_MISMATCH');
    const location=artifactLocationSchema.parse({bucket:this.bucket,key,generation:meta.generation,sizeBytes:payload.byteLength,sha256:digest(payload)});
    // Object has been created; a later failure requires audited reconciliation,
    // not another upload. Only a successful exact generation readback returns.
    await this.read(t,location);
    return location;
  }
  async read(target:AssessmentArtifactTarget,input:AssessmentArtifactLocation):Promise<Buffer>{
    const t=targetSchema.parse(target),location=artifactLocationSchema.parse(input);
    if(location.bucket!==this.bucket||location.key!==assessmentArtifactKey(t))stop('ARTIFACT_STORAGE_TARGET_MISMATCH');
    const url='https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(this.bucket)+'/o/'+encodeURIComponent(location.key)+'?generation='+location.generation;
    const metaResponse=await this.request('GET',url+'&fields=bucket%2Cname%2Cgeneration%2Csize%2CcontentType');
    if(metaResponse.status!==200)stop('ARTIFACT_GENERATION_UNAVAILABLE');
    const meta=await this.metadata(metaResponse);
    if(meta.bucket!==location.bucket||meta.name!==location.key||meta.generation!==location.generation||
      Number(meta.size)!==location.sizeBytes||meta.contentType!==types[t.format].mime)stop('ARTIFACT_STORAGE_METADATA_MISMATCH');
    const media=await this.request('GET',url+'&alt=media');
    if(media.status!==200)stop('ARTIFACT_GENERATION_UNAVAILABLE');
    const bytes=await this.bounded(media,location.sizeBytes);
    if(bytes.byteLength!==location.sizeBytes||digest(bytes)!==location.sha256)stop('ARTIFACT_STORAGE_BYTES_MISMATCH');
    validateBytes(bytes,t.format);return bytes;
  }
}
