import {createHash} from 'node:crypto';
import {z} from 'zod/v3';
import type {AssessmentMalwareScanner} from './assessmentDocumentInspector';
import {artifactLocationSchema,type AssessmentArtifactLocation} from './assessmentArtifactStorage';

const max=32*1024*1024,hash=z.string().regex(/^[0-9a-f]{64}$/),image=z.string().regex(/^sha256:[0-9a-f]{64}$/);
const definitionPolicy=z.literal('OFFICIAL_CVD_FRESHCLAM_V1');
const definitionNames=['bytecode.cvd','daily.cvd','main.cvd'];
const scanReceipt=z.object({bucket:z.string(),key:z.string(),generation:z.string(),sizeBytes:z.number().int().positive(),
 sha256:hash,decision:z.literal('CLEAN'),engine:z.literal('ClamAV'),signatureVersion:hash,
 definitionPolicy,signatureManifest:z.array(z.string()).length(3),dailyVersion:z.number().int().positive().max(9999999999),dailyBuiltAt:z.string().datetime(),
 imageDigest:image,scannedAt:z.string().datetime()}).strict();
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
function stop():never{throw new TypeError('ASSESSMENT_SUPPORT_RESPONSE_REJECTED');}
function origin(input:string){
 const url=new URL(input);
 if(url.protocol!=='https:'||url.origin!==input||url.port||!url.hostname.endsWith('.run.app')||
   !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app$/.test(url.hostname))return stop();
 return url.origin;
}
type TokenReader=(audience:string)=>Promise<string>;
type Fetcher=(url:string,init:RequestInit)=>Promise<Response>;
type Transport={origin:string;token:TokenReader;fetcher?:Fetcher};
async function call(config:Transport,path:'/scan',body:Uint8Array,mime:string,timeout:number){
 const target=origin(config.origin),token=await config.token(target);
 if(typeof token!=='string'||!token.trim()||/[\r\n]/.test(token))return stop();
 const response=await (config.fetcher??fetch)(target+path,{
  method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':mime},
  body:new Uint8Array(body),redirect:'error',signal:AbortSignal.timeout(timeout)});
 if(response.status!==200)return stop();
 return response;
}
async function readBounded(response:Response,maxBytes:number){
 if(!response.body)return stop();
 const parts:Buffer[]=[];let size=0;
 const reader=response.body.getReader();
 try{
  while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;
   if(size>maxBytes)return stop();parts.push(Buffer.from(part.value));}
  if(!size)return stop();return Buffer.concat(parts,size);
 }finally{await reader.cancel().catch(()=>undefined);}
}
/** Token is from the already verified attached runtime identity, never user
 * input. Deployment readback must bind each origin to its accepted revision,
 * digest and restricted invoker IAM. An echoed digest is not attestation. */
export function createAssessmentRemoteScanner(config:Transport&{bucket:string;imageDigest:string;now?:()=>Date}):AssessmentMalwareScanner{
 origin(config.origin);image.parse(config.imageDigest);
 return {async scan(bytes:Uint8Array,location?:AssessmentArtifactLocation){
  const loc=artifactLocationSchema.parse(location);
  if(loc.bucket!==config.bucket||bytes.byteLength!==loc.sizeBytes||bytes.byteLength>max||sha(bytes)!==loc.sha256)return stop();
  const response=await call(config,'/scan',Buffer.from(JSON.stringify(loc)),'application/json',300000);
  if(response.headers.get('content-type')?.split(';')[0]!=='application/json')return stop();
  const receipt=scanReceipt.parse(JSON.parse((await readBounded(response,8192)).toString('utf8')));
  if(receipt.bucket!==loc.bucket||receipt.key!==loc.key||receipt.generation!==loc.generation||receipt.sizeBytes!==loc.sizeBytes||
   receipt.sha256!==loc.sha256||receipt.imageDigest!==config.imageDigest)return stop();
  if(!definitionNames.every((name,i)=>receipt.signatureManifest[i]!.startsWith(name+' ')&&
    hash.safeParse(receipt.signatureManifest[i]!.slice(name.length+1)).success))return stop();
  const binding=[...receipt.signatureManifest,'daily-version '+receipt.dailyVersion,'daily-built-at '+receipt.dailyBuiltAt].join('\n');
  const built=Date.parse(receipt.dailyBuiltAt),scanned=Date.parse(receipt.scannedAt),now=(config.now??(()=>new Date()))().getTime();
  if(sha(Buffer.from(binding,'utf8'))!==receipt.signatureVersion||!Number.isFinite(built)||!Number.isFinite(scanned)||!Number.isFinite(now)||
    new Date(built).toISOString()!==receipt.dailyBuiltAt||new Date(scanned).toISOString()!==receipt.scannedAt||
    built>scanned||built>now||now-built>=86400000||scanned-built>=86400000||scanned>now+60000||now-scanned>=86400000)return stop();
  return {sha256:receipt.sha256,decision:receipt.decision,engine:receipt.engine,
   signatureVersion:receipt.signatureVersion,scannedAt:receipt.scannedAt};
 }};
}
