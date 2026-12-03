import {contentHash} from './diagnosisReport';
import {buildWorkspaceInternalOutput,type WorkspaceInternalLayout} from './paidAssessmentWorkspaceInternalOutput';
import {connectWorkspaceReview,type WorkspaceReviewInput} from './paidAssessmentWorkspaceReviewBridge';
import type {WorkspaceSnapshot} from './paidAssessmentWorkspaceDraft';
import type {PreparationOutput,PreparationSourceRef} from './paidAssessmentPreparation';
import type {DeliverableProjectionInput,DeliverableProjection} from './paidAssessmentDeliverableProjection';

const areas={TECHNOLOGY:'技術',OPERATION:'運用',MANAGEMENT:'管理'} as const;
const ratings={HIGH:'◎',SUFFICIENT:'○',PARTIAL:'△',DIFFICULT:'×',NEEDS_CONFIRMATION:'要確認'} as const;
const yen=(v:number)=>v.toLocaleString('ja-JP')+'円';
const sourceLabel=(s:PreparationSourceRef)=>s.kind+' / '+s.id+' / v'+s.version;
type ReviewedPresentation={
  assessmentHash:string;summary:string;decisionQuestions:string[];scope:string;
  context:string[];
  analysis:Array<{id:string;label:string;area:string;current:string;gap:string;causes:string[];sources:string[]}>;
  fit:{scenarios:string[];rows:Array<{title:string;values:string[]}>};
  recommendation:null|{scenarioIndex:number;title:string;rationale:string;conditions:string[];alternatives:string[]};
  deltas:Array<{from:string;to:string;added:string[];amount:string}>;
  evidence:Array<{source:string;appliesTo:string[]}>;
};
export type WorkspacePresentationLayout=WorkspaceInternalLayout&{reviewed?:ReviewedPresentation};
// Only layouts constructed in this trusted boundary may enter reviewed mode.
const reviewedLayouts=new WeakMap<WorkspacePresentationLayout,string>();

/** Trusted server-side boundary, exactly like connectWorkspaceReview. The caller
 * MUST independently authorize and resolve every evidence reference and human
 * editorial input. Hashes bind content, not authority. No HTTP endpoint here.
 * Incomplete/blocked reviews retain the ordinary unreviewed workspace output. */
export function buildReviewedWorkspacePresentation(snapshot:WorkspaceSnapshot,preparation:PreparationOutput,version:number,
  input:WorkspaceReviewInput,editorial:{summary:string;decisionQuestions:readonly string[]}){
  const result=connectWorkspaceReview(snapshot,preparation,input);
  if(result.projection.readiness!=='REVIEWABLE_DRAFT'||result.unreviewedOptionIds.length||result.unreviewedScenarioIds.length||
    result.budgetIssues.some(x=>x.issues.length)||result.assessment.scenarios.scenarios.some(s=>s.state!=='REVIEWABLE')||
    result.assessment.options.options.some(o=>o.state!=='REVIEWABLE'))
    throw new TypeError('Reviewed presentation requires complete review and investment evidence');
  if(!editorial.summary.trim()||editorial.summary.length>4000||editorial.decisionQuestions.length<1||editorial.decisionQuestions.length>20||
    editorial.decisionQuestions.some(x=>!x.trim()||x.length>4000))throw new TypeError('Human editorial inputs required');
  const {layout:base}=buildWorkspaceInternalOutput(snapshot,preparation,version,input.report.customerLabel);
  const {assessment,projection}=result;
  const comparison=projection.futureComparison;
  if(!comparison||!projection.scenarioPlans)throw new TypeError('Reviewed comparison required');
  const optionLabels=new Map(snapshot.draft.options.map((o,i)=>[o.id,base.options[i]!.id+' '+base.options[i]!.title]));
  const scenarioIndex=new Map((snapshot.draft.scenarios??[]).map((s,i)=>[s.id,i]));
  const scenarioName=(id:string)=>{const i=scenarioIndex.get(id);if(i===undefined)throw new TypeError('Unknown reviewed scenario');return base.scenarios[i]!.id+' '+base.scenarios[i]!.title;};
  const evidence=new Map<string,Set<string>>();
  function record(ref:PreparationSourceRef,label:string){const key=sourceLabel(ref);const set=evidence.get(key)??new Set<string>();set.add(label);evidence.set(key,set);}
  record(preparation.future.source,'目指す未来');
  for(const s of assessment.statements)for(const ref of s.sourceRefs)record(ref,s.id+'（'+s.kind+'）'+s.relatedRefs.map(r=>' '+r.id).join(''));
  const analysis=assessment.gaps.items.map(g=>{
    record(g.current.source,g.id+' 現状');record(g.futureCriterion.source,g.id+' 目指す未来');
    const causes=assessment.causes.hypotheses.filter(c=>c.gapId===g.id);
    for(const c of causes)for(const e of c.evidence)record(e.source,c.id+' '+e.relation);
    const state=g.current.verification==='VERIFIED_REFERENCE'?'確認済み事実への参照':g.current.verification==='UNVERIFIED_STATEMENT'?'未検証の申告':'未確認';
    const linked=assessment.options.options.find(o=>o.gapIds.includes(g.id));
    const label=linked?optionLabels.get(linked.id)?.replace(/^改善\d+\s+/,'')??g.comparison.statement:g.comparison.statement;
    return {id:g.id,label,area:areas[g.area],current:state+'：'+g.current.statement,gap:(g.state==='CONFIRMED_DIFFERENCE'?'差分確認：':g.state==='NO_DIFFERENCE_IDENTIFIED'?'差分なし：':'差分要確認：')+g.comparison.statement,
      causes:causes.map(c=>c.statement+'（'+(c.state==='HYPOTHESIS_WITH_VERIFIED_SUPPORT'?'裏付けあり・仮説':'要確認の仮説')+'）'),
      sources:[sourceLabel(g.current.source),...causes.flatMap(c=>c.evidence.map(e=>sourceLabel(e.source)))]};
  });
  for(const row of comparison.rows)for(const cell of row.cells)for(const ref of cell.evaluation?.sourceRefs??[])record(ref,row.criterion.title+' / '+scenarioName(cell.scenarioId));
  for(const s of assessment.scenarios.scenarios){if(s.investmentEvidence)record(s.investmentEvidence,scenarioName(s.id)+' 投資条件');}
  // Never replace an evidence-backed plan with arbitrary preview arithmetic.
  // All point amounts must match the independently reviewed plan.
  const scenarios=base.scenarios.map((s,index)=>{
    const id=snapshot.draft.scenarios![index]!.id;
    const p=result.budgetPreview.scenarios.find(x=>x.id===id);
    const plan=projection.scenarioPlans!.plans.find(x=>x.scenarioId===id)?.plan;
    const reviewedScenario=assessment.scenarios.scenarios.find(x=>x.id===id);
    const source=input.scenarios.find(x=>x.scenarioId===id);
    if(!p||!plan||!reviewedScenario||!source||p.threeYearYen===null||
      plan.threeYearYen?.min!==p.threeYearYen||plan.threeYearYen?.max!==p.threeYearYen||
      plan.years.some((y,i)=>y.annualYen?.min!==p.years[i]!.annual?.totalYen||y.annualYen?.max!==p.years[i]!.annual?.totalYen))
      throw new TypeError('Reviewed budget mismatch');
    return {...s,priority:reviewedScenario.managementPriority.statement,rationale:reviewedScenario.rationale,
      direction:reviewedScenario.expectedDirection,tradeoffs:reviewedScenario.tradeoffs.join('、')||'追加記載なし',
      budgetIssues:[],years:s.years.map((y,i)=>({...y,theme:plan.years[i]!.title,
        activities:[...plan.years[i]!.activities],expected:plan.years[i]!.expectedChange,reassessment:plan.years[i]!.reassessmentTrigger}))};
  });
  const deltas:ReviewedPresentation['deltas']=[];
  for(let i=1;i<scenarios.length;i++){
    const prev=snapshot.draft.scenarios![i-1]!,next=snapshot.draft.scenarios![i]!;
    const previous=result.budgetPreview.scenarios.find(x=>x.id===prev.id)!,current=result.budgetPreview.scenarios.find(x=>x.id===next.id)!;
    if(previous.threeYearYen===null||current.threeYearYen===null||previous.taxBasis!==current.taxBasis||current.threeYearYen<previous.threeYearYen||
      !prev.allocations.every(a=>next.allocations.some(b=>a.optionId===b.optionId&&JSON.stringify(a.runningMonths)===JSON.stringify(b.runningMonths))))continue;
    const added=next.allocations.filter(a=>!prev.allocations.some(b=>b.optionId===a.optionId)).map(a=>optionLabels.get(a.optionId)!);
    if(added.length)deltas.push({from:scenarioName(prev.id),to:scenarioName(next.id),added,amount:yen(current.threeYearYen-previous.threeYearYen)});
  }
  const rec=comparison.recommendation;
  const reviewed:ReviewedPresentation={
    assessmentHash:contentHash(assessment),summary:editorial.summary,decisionQuestions:[...editorial.decisionQuestions],scope:input.scope,
    context:assessment.statements.filter(s=>['CUSTOMER_STATEMENT','OBSERVATION','UNKNOWN'].includes(s.kind)).map(s=>(s.kind==='CUSTOMER_STATEMENT'?'申告：':s.kind==='UNKNOWN'?'未確認：':'観察：')+s.text),
    analysis,
    fit:{scenarios:comparison.scenarios.map(s=>scenarioName(s.id)),rows:comparison.rows.map(r=>({title:r.criterion.title,values:r.cells.map(c=>c.evaluation?ratings[c.evaluation.rating]+' '+c.evaluation.rationale:'未評価')}))},
    recommendation:rec?{scenarioIndex:scenarioIndex.get(rec.scenarioId)!,title:scenarioName(rec.scenarioId),rationale:rec.rationale,conditions:[...rec.conditions],alternatives:[...rec.alternativeConditions]}:null,
    deltas,evidence:[...evidence.entries()].map(([source,labels])=>({source,appliesTo:[...labels]})),
  };
  const layout:WorkspacePresentationLayout={...base,scenarios,pending:[],reviewed};
  reviewedLayouts.set(layout,contentHash(layout));
  return {assessment,projection,layout};
}

/** Renderer entry check. The optional presentation is an internal value, not
 * a request schema. A reviewed layout must be bound to the same projection. */
export function assertWorkspacePresentation(input:DeliverableProjectionInput,projection:DeliverableProjection,layout:WorkspacePresentationLayout):void{
  if(layout.kind!=='WORKSPACE_INTERNAL_LAYOUT'||JSON.stringify(layout).length>1_000_000)throw new TypeError('Invalid internal workspace layout');
  if(layout.reviewed){
    if(projection.readiness!=='REVIEWABLE_DRAFT'||!projection.futureComparison||layout.reviewed.assessmentHash!==contentHash(input)||reviewedLayouts.get(layout)!==contentHash(layout))
      throw new TypeError('Reviewed presentation source mismatch');
  }else if(projection.readiness!=='NEEDS_CONFIRMATION'||projection.futureComparison!==undefined)throw new TypeError('Invalid unreviewed workspace layout');
}
