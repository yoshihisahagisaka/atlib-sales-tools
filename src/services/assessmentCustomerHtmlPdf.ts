import {createHash} from 'node:crypto';
import type {DeliverableProjectionInput} from '../domain/paidAssessmentDeliverableProjection';
import type {WorkspacePresentationLayout} from '../domain/paidAssessmentWorkspacePresentation';
import type {CustomerDisclosureProjection} from '../domain/paidAssessmentCustomerDisclosure';
import {buildCustomerAssessmentReportBlocks} from './paidAssessmentWordDraft';
import {DesignV2PdfConcurrencyLimiter,renderApprovedDesignV2ReportPdf} from './freeDiagnosisDesignV2ReportPdf';

export type AssessmentCustomerPdfRenderer=(html:string)=>Promise<Buffer>;
const limit=new DesignV2PdfConcurrencyLimiter(1);
const sha=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
const entities:Record<string,string>={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const escape=(v:string)=>v.replace(/[&<>"']/g,c=>entities[c]!);
const css=`
@page{size:A4;margin:20mm}
*{box-sizing:border-box}
body{font:11pt/1.55 "Noto Sans CJK JP",sans-serif;color:#171e25;margin:0;overflow-wrap:anywhere}
.cover{break-after:page;text-align:center;padding-top:45mm}
.cover h1{font-size:25pt;color:#31566f;margin:0 0 18mm}
.cover .customer{font-weight:bold;font-size:17pt}
.cover p{margin:8mm 0;white-space:pre-wrap}
h2{font-size:16pt;color:#31566f;border-bottom:1px solid #a8bbca;margin:8mm 0 4mm;break-after:avoid}
h3{font-size:12pt;color:#31566f;margin:5mm 0 3mm;break-after:avoid}
p{white-space:pre-wrap;margin:0 0 3mm}
table{border-collapse:collapse;table-layout:fixed;width:100%;margin:2mm 0 5mm;font-size:10pt}
thead{display:table-header-group} th,td{border:1px solid #bdcbd4;padding:2mm;vertical-align:top;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere}
th{background:#e8eff5;color:#31566f} tr.short{break-inside:avoid}
`;

/** Build only static HTML from the existing server-validated disclosure.
 * Every dynamic value is text-escaped; no raw markup, file or URL input. */
export function renderCustomerAssessmentHtml(input:DeliverableProjectionInput,layout:WorkspacePresentationLayout,disclosure:CustomerDisclosureProjection):string{
 const blocks=buildCustomerAssessmentReportBlocks<string>(input,layout,disclosure,{
   heading:t=>'<h2>'+escape(t)+'</h2>',sub:t=>'<h3>'+escape(t)+'</h3>',paragraph:t=>'<p>'+escape(t)+'</p>',
   table:(headers,rows,widths)=>{
     const total=widths.reduce((a,b)=>a+b,0);
     if(widths.length!==headers.length||total<=0||rows.some(r=>r.length!==headers.length))throw new TypeError('ASSESSMENT_HTML_TABLE_INVALID');
     return '<table><colgroup>'+widths.map(w=>'<col style="width:'+(100*w/total).toFixed(4)+'%">').join('')+
       '</colgroup><thead><tr>'+headers.map(t=>'<th scope="col">'+escape(t)+'</th>').join('')+'</tr></thead><tbody>'+
       rows.map(row=>'<tr'+(row.every(v=>v.length<=240)?' class="short"':'')+'>'+row.map(t=>'<td>'+escape(t)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
   }
 });
 const html='<!doctype html><html lang="ja"><head><meta charset="utf-8">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'+
  '<title>IT経営KAIZEN 改善計画書</title><style>'+css+'</style></head><body>'+
  '<section class="cover"><h1>IT経営KAIZEN 改善計画書</h1><p class="customer">'+escape(input.customerLabel)+'</p>'+
  '<p>経営判断に向けた改善方針と投資計画</p><p>経営判断の候補は承認済みの判断ではありません。期待する変化は実測済みの変化ではありません。</p></section>'+
  '<main>'+blocks.join('')+'</main></body></html>';
 if(Buffer.byteLength(html,'utf8')>8*1024*1024)throw new TypeError('ASSESSMENT_HTML_SIZE_INVALID');
 return html;
}

/** Existing Sales Tools Playwright A4 renderer, restricted for static HTML.
 * No customer-provided Office/PDF is parsed and no converter host is used. */
export const renderAssessmentCustomerPdf:AssessmentCustomerPdfRenderer=html=>limit.run(()=>renderApprovedDesignV2ReportPdf(html,{staticOffline:true}));

export async function renderApprovedCustomerReportCandidate(renderer:AssessmentCustomerPdfRenderer|undefined,html:string){
 if(!renderer)throw new TypeError('ASSESSMENT_CUSTOMER_PDF_RENDERER_UNAVAILABLE');
 const bytes=Buffer.from(await renderer(html));
 if(bytes.length<1000||bytes.length>32*1024*1024||bytes.subarray(0,5).toString('ascii')!=='%PDF-')
   throw new TypeError('ASSESSMENT_PDF_BYTES_INVALID');
 return {bytes,sourceSha256:sha(html),outputSha256:sha(bytes)};
}
export function customerReportHtmlSha256(html:string){return sha(html);}
