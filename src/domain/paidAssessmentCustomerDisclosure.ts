import {z} from 'zod/v3';
import {contentHash} from './diagnosisReport';
import {assertWorkspacePresentation,type WorkspacePresentationLayout} from './paidAssessmentWorkspacePresentation';
import {validateLocalAssessmentConfirmation,type LocalAssessmentConfirmationReader,type LocalAssessmentReference} from './paidAssessmentLocalEvidence';
import {buildPaidAssessmentDeliverableProjection,type DeliverableProjectionInput} from './paidAssessmentDeliverableProjection';
import type {PreparationSourceRef} from './paidAssessmentPreparation';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const ref=z.object({kind:z.literal('ASSESSMENT_VERIFIED_REFERENCE'),id:uuid,version:z.number().int().positive(),hash}).strict();
export const customerDisclosureSelectionSchema=z.array(z.object({reference:ref,sourceDescription:z.string().trim().min(1).max(200)}).strict()).min(1).max(100);
export type CustomerDisclosureSelection=z.infer<typeof customerDisclosureSelectionSchema>;
type Entry={label:string;kind:'FACT'|'EVIDENCE';statement:string;sourceDescription:string;confirmedDate:string;appliesTo:string[]};
export type CustomerDisclosureProjection={entries:Entry[];analysisLabels:string[][];disclosureHash:string};
type Review={caseId:string;reviewId:string;revision:number;payloadHash:string;assessment:DeliverableProjectionInput;layout:WorkspacePresentationLayout;
 confirmation:{caseId:string;references:LocalAssessmentReference[]}};
const trusted=new WeakMap<CustomerDisclosureProjection,{layout:WorkspacePresentationLayout;input:DeliverableProjectionInput;hash:string}>();
const key=(r:LocalAssessmentReference)=>contentHash(r);
function fail(code:string):never{throw new TypeError(code);}
// Supplementary guard only: exact-byte human disclosure review remains mandatory.
// Do not mutate text to make it pass or silently hide material claims.
function checkText(v:string){
 if(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b[0-9a-f]{64}\b|CORE_VERIFIED_REFERENCE|ASSESSMENT_VERIFIED_REFERENCE|内部追跡|PRIVATE_RESEARCH_SENTINEL|PRIVATE_LOCATOR/i.test(v))
  fail('ASSESSMENT_CUSTOMER_DISCLOSURE_TEXT_REVIEW_REQUIRED');
}
function checkStrings(v:unknown){
 if(typeof v==='string')checkText(v);else if(Array.isArray(v))v.forEach(checkStrings);
 else if(v&&typeof v==='object')Object.values(v).forEach(checkStrings);
}
export async function buildCustomerDisclosure(review:Review,selection:CustomerDisclosureSelection,reader:LocalAssessmentConfirmationReader){
 const caseId=uuid.parse(review.caseId);uuid.parse(review.reviewId);hash.parse(review.payloadHash);
 if(review.confirmation.caseId!==caseId||!review.layout.reviewed)fail('ASSESSMENT_CUSTOMER_REVIEW_REQUIRED');
 assertWorkspacePresentation(review.assessment,buildPaidAssessmentDeliverableProjection(review.assessment),review.layout);
 const chosen=customerDisclosureSelectionSchema.parse(selection),allowed=new Map(review.confirmation.references.map(r=>[key(ref.parse(r)),r]));
 const selected=new Map(chosen.map(s=>[key(s.reference),s]));
 if(selected.size!==chosen.length||chosen.some(s=>!allowed.has(key(s.reference))))fail('ASSESSMENT_CUSTOMER_DISCLOSURE_SELECTION_INVALID');
 const entries:Entry[]=[],crosswalk:Array<{label:string;reference:LocalAssessmentReference;sourceDescription:string}>=[];
 const labels=new Map<string,string>(),uses=new Map<string,Set<string>>();
 // Initial release deliberately blocks if a referenced confirmed record is
 // not disclosed. A later reviewed redacted explanation may be supported,
 // but never silently omit material support or elevate UNKNOWN.
 for(const [k,r] of [...allowed.entries()].sort(([a],[b])=>a.localeCompare(b))){
  const record=validateLocalAssessmentConfirmation(caseId,r,await reader.readCurrent(caseId,r));
  const pick=selected.get(k);
  if(record.kind!=='FACT'&&record.kind!=='EVIDENCE'){
   if(pick)fail('ASSESSMENT_CUSTOMER_DISCLOSURE_NOT_CONFIRMED');
   continue;
  }
  if(!pick)fail('ASSESSMENT_CUSTOMER_DISCLOSURE_MATERIAL_REFERENCE_MISSING');
  const label='根拠'+String(entries.length+1).padStart(2,'0');
  checkText(record.statement);checkText(pick.sourceDescription);
  entries.push({label,kind:record.kind,statement:record.statement,sourceDescription:pick.sourceDescription,
   confirmedDate:record.confirmedAt!.slice(0,10),appliesTo:[]});
  crosswalk.push({label,reference:r,sourceDescription:pick.sourceDescription});
  labels.set(k,label);
 }
 if(!entries.length)fail('ASSESSMENT_CUSTOMER_DISCLOSURE_EMPTY');
 function cite(s:PreparationSourceRef,usage:string){
  if(s.kind==='CORE_VERIFIED_REFERENCE')fail('ASSESSMENT_CUSTOMER_CORE_REFERENCE_UNAVAILABLE');
  if(s.kind!=='ASSESSMENT_VERIFIED_REFERENCE')return null;
  const label=labels.get(key(ref.parse(s)));
  if(!label)return null;
  const set=uses.get(label)??new Set<string>();set.add(usage);uses.set(label,set);return label;
 }
 const reviewed=review.layout.reviewed;if(!reviewed)fail('ASSESSMENT_CUSTOMER_REVIEW_REQUIRED');
 const analysisLabels=reviewed.analysis.map(display=>{
  const g=review.assessment.gaps.items.find(item=>item.id===display.id);
  if(!g)fail('ASSESSMENT_CUSTOMER_ANALYSIS_MISMATCH');
  const refs=[g.current.source,...review.assessment.causes.hypotheses.filter(c=>c.gapId===g.id).flatMap(c=>c.evidence.map(e=>e.source))];
  return [...new Set(refs.map(s=>cite(s,display!.label)).filter((s):s is string=>s!==null))];
 });
 for(const [i,s] of review.assessment.scenarios.scenarios.entries())if(s.investmentEvidence)
  cite(s.investmentEvidence,'投資条件：案'+(i+1)+' '+s.title);
 for(const c of review.assessment.futureComparison?.evaluations??[]){
  const title=review.assessment.futureComparison!.criteria.find(x=>x.id===c.criterionId)?.title;
  const scenario=review.assessment.scenarios.scenarios.find(x=>x.id===c.scenarioId)?.title;
  if(!title||!scenario)fail('ASSESSMENT_CUSTOMER_COMPARISON_MISMATCH');
  for(const s of c.sourceRefs)cite(s,'適合度：'+title+'／'+scenario);
 }
 for(const e of entries)e.appliesTo=[...(uses.get(e.label)??new Set(['審査で確認した関連情報']))];
 // Explicitly inspect the fields actually displayed by the shared Word layout;
 // do not render or expose internal layout evidence/trace metadata.
 checkStrings({customer:review.assessment.customerLabel,goal:review.layout.goal,options:review.layout.options,common:review.layout.common,
  scenarios:review.layout.scenarios,summary:reviewed.summary,context:reviewed.context,scope:reviewed.scope,
  analysis:reviewed.analysis.map(({label,area,current,gap,causes})=>({label,area,current,gap,causes})),
  fit:reviewed.fit,recommendation:reviewed.recommendation,deltas:reviewed.deltas,questions:reviewed.decisionQuestions,entries});
 const disclosureHash=contentHash({caseId,reviewId:review.reviewId,revision:review.revision,payloadHash:review.payloadHash,crosswalk,entries});
 const projection={entries,analysisLabels,disclosureHash};
 trusted.set(projection,{layout:review.layout,input:review.assessment,hash:contentHash(projection)});
 return {projection,crosswalk,customerReleaseAllowed:false as const};
}
export function assertCustomerDisclosure(input:DeliverableProjectionInput,layout:WorkspacePresentationLayout,p:CustomerDisclosureProjection){
 const stored=trusted.get(p);
 if(!stored||stored.input!==input||stored.layout!==layout||stored.hash!==contentHash(p))fail('ASSESSMENT_CUSTOMER_DISCLOSURE_NOT_BOUND');
 assertWorkspacePresentation(input,buildPaidAssessmentDeliverableProjection(input),layout);
}
