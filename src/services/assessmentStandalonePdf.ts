import {createHash} from 'node:crypto';
import {z} from 'zod/v3';
import {Document,Packer,Paragraph,TextRun,HeadingLevel} from 'docx';
import {contentHash} from '../domain/diagnosisReport';
import {validateLocalAssessmentConfirmation,type LocalAssessmentConfirmationReader,type LocalAssessmentReference} from '../domain/paidAssessmentLocalEvidence';
import {buildStandaloneReviewAuthority,type CurrentStandaloneReview} from './assessmentStandaloneArtifactBinding';
import type {StoredAssessmentArtifact} from './assessmentStoredArtifactRepo';
import {assertCustomerDisclosure,type CustomerDisclosureProjection} from '../domain/paidAssessmentCustomerDisclosure';
import type {DeliverableProjectionInput} from '../domain/paidAssessmentDeliverableProjection';
import type {WorkspacePresentationLayout} from '../domain/paidAssessmentWorkspacePresentation';

const hash=z.string().regex(/^[0-9a-f]{64}$/),uuid=z.string().uuid();
const max=32*1024*1024;
const ref=z.object({kind:z.literal('ASSESSMENT_VERIFIED_REFERENCE'),id:uuid,version:z.number().int().positive(),hash}).strict();
export const pdfSourceCommandSchema=z.object({artifactId:uuid,version:z.number().int().positive(),sha256:hash}).strict();
export const evidenceBookSelectionSchema=z.array(ref).min(1).max(100);
const converterIdentitySchema=z.object({imageDigest:z.string().regex(/^sha256:[0-9a-f]{64}$/),
 version:z.string().min(1).max(100),fontManifestHash:hash}).strict();
export type AssessmentPdfConverterIdentity=z.infer<typeof converterIdentitySchema>;
/** Inject only the explicitly accepted isolated converter composition.
 * It must use exact input bytes, fixed image, nonroot, no network, bounded
 * execution and fresh profile. No production default or arbitrary shell input. */
export interface AssessmentPdfConverter{
 identity:AssessmentPdfConverterIdentity;
 convert(input:Buffer):Promise<{bytes:Uint8Array;sourceSha256:string;identity:AssessmentPdfConverterIdentity}>;
}
const lineageSchema=z.discriminatedUnion('format',[
 z.object({format:z.literal('PDF'),sourceArtifactId:uuid,sourceVersion:z.number().int().positive(),
   sourceGeneration:z.string().regex(/^[1-9][0-9]{0,29}$/),sourceSha256:hash,sourceLocationHash:hash,
   sourceApprovalHash:hash,converter:converterIdentitySchema,outputSha256:hash}).strict(),
 z.object({format:z.literal('EVIDENCE_BOOK'),references:evidenceBookSelectionSchema,projectionHash:hash,
   sourceSha256:hash,converter:converterIdentitySchema,outputSha256:hash}).strict()
]);
export type AssessmentPdfLineage=z.infer<typeof lineageSchema>;
export const assessmentPdfLineageSchema=lineageSchema;
// Customer PDF is rendered directly from server-reviewed static HTML.
// The existing internal/legacy approved-DOCX lineage remains unchanged.
export const customerPdfReportLineageSchema=z.object({
 format:z.literal('PDF'),source:z.literal('CUSTOMER_REPORT'),reviewPayloadHash:hash,disclosureHash:hash,
 sourceSha256:hash,renderer:z.literal('HTML_PLAYWRIGHT_V1'),outputSha256:hash
}).strict();
export const storedAssessmentPdfLineageSchema=z.union([lineageSchema,customerPdfReportLineageSchema]);
export type StoredAssessmentPdfLineage=z.infer<typeof storedAssessmentPdfLineageSchema>;
export {CUSTOMER_PDF_APPROVAL_REASON} from '../domain/paidAssessmentDeliverableReview';
function stop(code:string):never{throw new TypeError(code);}
function sha(value:Uint8Array){return createHash('sha256').update(value).digest('hex');}
function checkBytes(b:Uint8Array,kind:'DOCX'|'PDF'){
 if(!(b instanceof Uint8Array)||b.length<5||b.length>max)stop('ASSESSMENT_PDF_BYTES_INVALID');
 if(kind==='PDF'?Buffer.from(b.subarray(0,5)).toString('ascii')!=='%PDF-':!Buffer.from(b.subarray(0,4)).equals(Buffer.from([80,75,3,4])))stop('ASSESSMENT_PDF_FORMAT_INVALID');
}
export function approvedDocxLineage(current:StoredAssessmentArtifact&{bytes:Uint8Array},expected:z.infer<typeof pdfSourceCommandSchema>,review:CurrentStandaloneReview){
 const source=pdfSourceCommandSchema.parse(expected),a=current.artifact,l=current.location;
 if(a.caseId!==review.caseId||a.format!=='DOCX'||a.status!=='INTERNALLY_APPROVED'||a.artifactId!==source.artifactId||
    a.version!==source.version||a.artifactSha256!==source.sha256||l.sha256!==source.sha256||l.sizeBytes!==current.bytes.length)
   stop('ASSESSMENT_PDF_SOURCE_MISMATCH');
 checkBytes(current.bytes,'DOCX');if(sha(current.bytes)!==source.sha256)stop('ASSESSMENT_PDF_SOURCE_BYTES_MISMATCH');
 // Reuse existing case and review binding checks, not a new approval decision.
 buildStandaloneReviewAuthority({artifact:a,review,authenticatedActor:a.generatedBy,serverAt:a.generatedAt,permissions:[]});
 return {format:'PDF' as const,sourceArtifactId:a.artifactId,sourceVersion:a.version,sourceGeneration:l.generation,
   sourceSha256:a.artifactSha256,sourceLocationHash:contentHash(l),sourceApprovalHash:contentHash(a.events)};
}
export async function convertAssessmentPdf(converter:AssessmentPdfConverter|undefined,docx:Uint8Array){
 if(!converter)stop('ASSESSMENT_PDF_CONVERTER_UNAVAILABLE');
 const input=Buffer.from(docx);checkBytes(input,'DOCX');const sourceSha256=sha(input);
 const identity=converterIdentitySchema.parse(converter.identity);
 const output=await converter.convert(Buffer.from(input));
 if(output.sourceSha256!==sourceSha256||contentHash(converterIdentitySchema.parse(output.identity))!==contentHash(identity))
   stop('ASSESSMENT_PDF_CONVERTER_RECEIPT_MISMATCH');
 checkBytes(output.bytes,'PDF');const bytes=Buffer.from(output.bytes);
 return {bytes,sourceSha256,converter:identity,outputSha256:sha(bytes)};
}
/** No raw original, private notes, internal IDs, staff IDs or source locators
 * in the output projection. A human explicitly selects current reviewed
 * references for inclusion; separate artifact approval/release is still required. */
export async function buildEvidenceBookProjection(caseId:string,reviewRefs:readonly LocalAssessmentReference[],selected:readonly LocalAssessmentReference[],reader:LocalAssessmentConfirmationReader){
 const refs=evidenceBookSelectionSchema.parse(selected),keys=new Set(reviewRefs.map(x=>contentHash(x)));
 if(new Set(refs.map(x=>contentHash(x))).size!==refs.length||refs.some(x=>!keys.has(contentHash(x))))stop('ASSESSMENT_EVIDENCE_BOOK_SELECTION_INVALID');
 const entries=[];
 for(const [i,r] of refs.entries()){
   const record=validateLocalAssessmentConfirmation(caseId,r,await reader.readCurrent(caseId,r));
   if(record.kind!=='FACT'&&record.kind!=='EVIDENCE')stop('ASSESSMENT_EVIDENCE_BOOK_NOT_CONFIRMED');
   entries.push({number:i+1,kind:record.kind,statement:record.statement,sourceKind:record.source.kind,confirmedDate:record.confirmedAt!.slice(0,10)});
 }
 return {entries,projectionHash:contentHash(entries),references:refs};
}
export async function renderEvidenceBookDocx(projection:Awaited<ReturnType<typeof buildEvidenceBookProjection>>){
 const run={font:{ascii:'Noto Sans CJK JP',hAnsi:'Noto Sans CJK JP',eastAsia:'Noto Sans CJK JP',cs:'Noto Sans CJK JP'},language:{value:'ja-JP',eastAsia:'ja-JP'}};
 const children:Paragraph[]=[new Paragraph({text:'設計Assessment｜根拠資料集',heading:HeadingLevel.HEADING_1}),
   new Paragraph({text:'内部確認用・未承認。選択された確認済み情報の要約です。原本全体や未確認情報を証明するものではありません。'})];
 const names={DOCUMENT:'提供資料',INTERVIEW_RECORD:'ヒアリング記録',SYSTEM_OBSERVATION:'システム調査記録'};
 for(const e of projection.entries){
   const indent={left:720,right:720};
   children.push(new Paragraph({heading:HeadingLevel.HEADING_2,keepNext:true,keepLines:true,indent,pageBreakBefore:e.number>1&&(e.number-1)%8===0,
       text:'根拠 '+e.number+'｜'+(e.kind==='FACT'?'確認済み事実':'確認済み根拠')}),
     new Paragraph({keepNext:true,keepLines:true,indent,children:[new TextRun({text:e.statement,...run})]}),
     new Paragraph({keepLines:true,indent,text:'取得元：'+names[e.sourceKind]+'　確認日：'+e.confirmedDate}));
 }
 return Packer.toBuffer(new Document({styles:{default:{document:{run:{...run,size:22}},heading1:{run},heading2:{run}}},
   sections:[{properties:{page:{size:{width:11906,height:16838},margin:{top:1134,right:1134,bottom:1134,left:1134}}},children}]}));
}

/** Customer candidate Evidence Book. It uses only the already reviewed
 * disclosure projection and never exposes the internal reference crosswalk. */
export function buildCustomerEvidenceBookProjection(input:DeliverableProjectionInput,layout:WorkspacePresentationLayout,
  disclosure:CustomerDisclosureProjection){
  assertCustomerDisclosure(input,layout,disclosure);
  return {disclosureHash:disclosure.disclosureHash,entries:disclosure.entries.map(entry=>({
    label:entry.label,kind:entry.kind,statement:entry.statement,sourceDescription:entry.sourceDescription,
    confirmedDate:entry.confirmedDate,appliesTo:[...entry.appliesTo],
  }))};
}

export async function renderCustomerEvidenceBookDocx(projection:ReturnType<typeof buildCustomerEvidenceBookProjection>){
 const run={font:{ascii:'Noto Sans CJK JP',hAnsi:'Noto Sans CJK JP',eastAsia:'Noto Sans CJK JP',cs:'Noto Sans CJK JP'},language:{value:'ja-JP',eastAsia:'ja-JP'}};
 const children:Paragraph[]=[new Paragraph({text:'設計Assessment｜根拠資料集',heading:HeadingLevel.HEADING_1}),
   new Paragraph({text:'顧客共有候補・提出未承認。選択された確認済み情報の要約です。期待する変化や改善案の実施結果を証明するものではありません。'})];
 for(const entry of projection.entries){
   const indent={left:720,right:720};
   children.push(new Paragraph({heading:HeadingLevel.HEADING_2,keepNext:true,keepLines:true,indent,
       text:`${entry.label}｜${entry.kind==='FACT'?'確認済み事実':'確認済み根拠'}`}),
     new Paragraph({keepNext:true,keepLines:true,indent,children:[new TextRun({text:entry.statement,...run})]}),
     new Paragraph({keepNext:true,keepLines:true,indent,text:`取得元：${entry.sourceDescription}　確認日：${entry.confirmedDate}`}),
     new Paragraph({keepLines:true,indent,text:`関連する検討項目：${entry.appliesTo.join('、')}`}));
 }
 return Packer.toBuffer(new Document({styles:{default:{document:{run:{...run,size:22}},heading1:{run},heading2:{run}}},
   sections:[{properties:{page:{size:{width:11906,height:16838},margin:{top:1134,right:1134,bottom:1134,left:1134}}},children}]}));
}
