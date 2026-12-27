import {createHash} from 'node:crypto';
import {z} from 'zod/v3';
import type {AssessmentDocumentInspector,AssessmentDocumentInspection} from './assessmentLocalDocumentSourceRepo';
import type {AssessmentDocumentTarget,AssessmentArtifactLocation} from './assessmentArtifactStorage';

const hash=z.string().regex(/^[0-9a-f]{64}$/);
const verdictSchema=z.object({sha256:hash,decision:z.literal('CLEAN'),engine:z.string().trim().min(1).max(100),
  signatureVersion:z.string().trim().min(1).max(100),scannedAt:z.string().datetime()}).strict();
export type AssessmentMalwareVerdict=z.infer<typeof verdictSchema>;
export interface AssessmentMalwareScanner{scan(bytes:Uint8Array,location?:AssessmentArtifactLocation):Promise<unknown>}
const MAX_BYTES=32*1024*1024,MAX_XLSX_ENTRIES=2000,MAX_XLSX_UNCOMPRESSED=64*1024*1024,MAX_RATIO=100;
function stop(code:string):never{throw new TypeError(code);}
function digest(bytes:Uint8Array){return createHash('sha256').update(bytes).digest('hex');}
function u16(b:Buffer,n:number){return b.readUInt16LE(n);}
function u32(b:Buffer,n:number){return b.readUInt32LE(n);}

function inspectPdf(bytes:Buffer){
  if(bytes.subarray(0,5).toString('ascii')!=='%PDF-')stop('ASSESSMENT_PDF_FORMAT_INVALID');
  const tail=bytes.subarray(Math.max(0,bytes.length-2048)).toString('latin1');
  if(!tail.includes('%%EOF')||!tail.includes('startxref'))stop('ASSESSMENT_PDF_STRUCTURE_INVALID');
  const text=bytes.toString('latin1');
  if(/\/(?:Encrypt|JavaScript|JS|Launch|EmbeddedFile|OpenAction|AA)\b/i.test(text))
    stop('ASSESSMENT_PDF_ACTIVE_OR_ENCRYPTED');
  if(!/\/Type\s*\/Page\b/.test(text))stop('ASSESSMENT_PDF_PAGE_REQUIRED');
}

function inspectXlsx(bytes:Buffer){
  const start=Math.max(0,bytes.length-65557),eocd=bytes.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06]));
  if(eocd<start||eocd+22>bytes.length)stop('ASSESSMENT_XLSX_DIRECTORY_INVALID');
  const entries=u16(bytes,eocd+10),centralSize=u32(bytes,eocd+12),centralOffset=u32(bytes,eocd+16);
  if(entries<3||entries>MAX_XLSX_ENTRIES||centralOffset+centralSize>eocd)stop('ASSESSMENT_XLSX_DIRECTORY_INVALID');
  let cursor=centralOffset,total=0;const names=new Set<string>();
  for(let i=0;i<entries;i++){
    if(cursor+46>bytes.length||u32(bytes,cursor)!==0x02014b50)stop('ASSESSMENT_XLSX_DIRECTORY_INVALID');
    const flags=u16(bytes,cursor+8),method=u16(bytes,cursor+10),compressed=u32(bytes,cursor+20),uncompressed=u32(bytes,cursor+24);
    const nameLength=u16(bytes,cursor+28),extraLength=u16(bytes,cursor+30),commentLength=u16(bytes,cursor+32);
    const end=cursor+46+nameLength+extraLength+commentLength;if(end>bytes.length)stop('ASSESSMENT_XLSX_DIRECTORY_INVALID');
    if((flags&1)!==0||![0,8].includes(method))stop('ASSESSMENT_XLSX_ENCRYPTED_OR_UNSUPPORTED');
    const name=bytes.subarray(cursor+46,cursor+46+nameLength).toString('utf8').replace(/\\/g,'/');
    if(!name||name.startsWith('/')||name.split('/').includes('..')||names.has(name))stop('ASSESSMENT_XLSX_PATH_INVALID');
    names.add(name);total+=uncompressed;
    if(total>MAX_XLSX_UNCOMPRESSED||(uncompressed>0&&compressed===0)||(compressed>0&&uncompressed/compressed>MAX_RATIO))
      stop('ASSESSMENT_XLSX_EXPANSION_INVALID');
    if(/(?:^|\/)(?:xl\/vbaProject\.bin|xl\/externalLinks\/|embeddings\/|oleObject)/i.test(name)||/\.xlsm$/i.test(name))
      stop('ASSESSMENT_XLSX_ACTIVE_CONTENT');
    cursor=end;
  }
  if(cursor!==centralOffset+centralSize||!names.has('[Content_Types].xml')||!names.has('_rels/.rels')||
    !names.has('xl/workbook.xml')||![...names].some(n=>/^xl\/worksheets\/sheet[^/]*\.xml$/i.test(n)))
    stop('ASSESSMENT_XLSX_REQUIRED_PART_MISSING');
}

/** Bounded structural inspection plus an independently configured malware
 * scanner. Neither structural validity nor a missing scanner defaults to
 * acceptance. The result is bound to the exact SHA consumed by registration. */
export class BoundedAssessmentDocumentInspector implements AssessmentDocumentInspector{
  constructor(private readonly scanner:AssessmentMalwareScanner,private readonly policyVersion:string,
    private readonly now:()=>Date=()=>new Date()){}
  async inspect(input:Uint8Array,format:AssessmentDocumentTarget['format'],location?:AssessmentArtifactLocation):Promise<AssessmentDocumentInspection>{
    if(!(input instanceof Uint8Array)||input.byteLength<5||input.byteLength>MAX_BYTES)stop('ASSESSMENT_DOCUMENT_SIZE_INVALID');
    const bytes=Buffer.from(input),sha256=digest(bytes);
    if(format==='PDF')inspectPdf(bytes);else if(format==='XLSX')inspectXlsx(bytes);else stop('ASSESSMENT_DOCUMENT_FORMAT_INVALID');
    const verdict=verdictSchema.parse(await this.scanner.scan(Buffer.from(bytes),location));
    if(verdict.sha256!==sha256)stop('ASSESSMENT_DOCUMENT_SCAN_HASH_MISMATCH');
    const now=this.now().getTime(),scanned=Date.parse(verdict.scannedAt);
    if(!Number.isFinite(now)||!Number.isFinite(scanned)||scanned>now+60_000||now-scanned>24*60*60*1000)
      stop('ASSESSMENT_DOCUMENT_SCAN_EXPIRED');
    const policy=z.string().trim().min(1).max(100).parse(this.policyVersion);
    return {sha256,format,decision:'ACCEPTED',inspector:verdict.engine,policyVersion:policy+':'+verdict.signatureVersion,
      inspectedAt:new Date(scanned).toISOString()};
  }
}
