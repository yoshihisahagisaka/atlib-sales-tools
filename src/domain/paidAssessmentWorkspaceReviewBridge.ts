import {contentHash} from './diagnosisReport';
import type {PreparationOutput,PreparationSourceRef} from './paidAssessmentPreparation';
import {reviewPaidAssessmentGaps,type GapReviewItem} from './paidAssessmentGapReview';
import {reviewPaidAssessmentRootCauses,type RootCauseHypothesis} from './paidAssessmentRootCauseReview';
import {reviewPaidAssessmentActOptions,type ActOptionCandidate} from './paidAssessmentActOptionReview';
import {reviewPaidAssessmentScenarios,type ManagementScenarioCandidate} from './paidAssessmentScenarioComparison';
import {buildAnnualBudgetPreview} from './paidAssessmentAnnualBudgetPreview';
import {buildWorkspaceSnapshot,type WorkspaceSnapshot} from './paidAssessmentWorkspaceDraft';
import {buildPaidAssessmentDeliverableProjection,type DeliverableProjectionInput} from './paidAssessmentDeliverableProjection';
import type {ScenarioInvestmentComparisonInput,YenRange} from './paidAssessmentInvestmentComparison';
import type {ScenarioPlanYearInput,ScenarioPlansInput} from './paidAssessmentScenarioPlan';

export type OptionReviewInput=Pick<ActOptionCandidate,'gapIds'|'rootCauseHypothesisIds'|'assumptions'|'dependencies'|'actorCandidates'|'authoredBy'>&{optionId:string};
type YearText=Omit<ScenarioPlanYearInput,'year'|'optionIds'|'annualYen'|'costBasis'>;
export type ScenarioReviewInput=Pick<ManagementScenarioCandidate,'managementPriority'|'rationale'|'expectedDirection'|'tradeoffs'|'risks'|'assumptions'|'authoredBy'>&{
  scenarioId:string;
  years:readonly [YearText,YearText,YearText];
  budgetReview?:{source:PreparationSourceRef;note:string};
};
export interface WorkspaceReviewInput {
  caseId:string;
  workspaceHash:string;
  gaps:readonly GapReviewItem[];
  causes:readonly RootCauseHypothesis[];
  options:readonly OptionReviewInput[];
  scenarios:readonly ScenarioReviewInput[];
  scope:string;
  taxBasis:ScenarioInvestmentComparisonInput['taxBasis'];
  report:Pick<DeliverableProjectionInput,'reportId'|'customerLabel'|'purpose'|'statements'|'sections'>&{
    futureComparison:NonNullable<DeliverableProjectionInput['futureComparison']>;
  };
}
const startYears={EARLY:1,YEAR_1:1,YEAR_2:2,YEAR_3:3} as const;
const point=(yen:number|null):YenRange|null=>yen===null?null:{min:yen,max:yen};
function unique(values:readonly string[]):string[]{return [...new Set(values)];}
function nonblank(value:string,name:string){if(typeof value!=='string'||!value.trim())throw new TypeError(name+' required');}
function keyed<T>(values:readonly T[],id:(value:T)=>string):Map<string,T>{
  const result=new Map<string,T>();
  for(const value of values){const key=id(value);nonblank(key,'ID');if(result.has(key))throw new TypeError('Duplicate review ID');result.set(key,value);}
  return result;
}

/**
 * Internal, trusted-caller integration boundary only.
 * The source references and human review input must be independently resolved by
 * an authorized server-side workflow. The hash binds edits, not authority.
 * Do not mount as a client-asserted evidence or approval API.
 */
export function connectWorkspaceReview(snapshot:WorkspaceSnapshot,preparation:PreparationOutput,input:WorkspaceReviewInput){
  if(input.caseId!==preparation.caseId||input.workspaceHash!==contentHash(snapshot))throw new TypeError('Workspace review source stale');
  nonblank(input.scope,'Investment scope');
  if(!['EXCLUDING_TAX','INCLUDING_TAX'].includes(input.taxBasis))throw new TypeError('Invalid tax basis');
  const normalized=buildWorkspaceSnapshot(snapshot.draft,preparation,[],snapshot.patterns);
  if(contentHash(normalized)!==input.workspaceHash)throw new TypeError('Workspace snapshot mismatch');
  const draft=normalized.draft;
  const byOption=keyed(draft.options,o=>o.id),byScenario=keyed(draft.scenarios??[],s=>s.id);
  const links=keyed(input.options,o=>o.optionId),scenarioLinks=keyed(input.scenarios,s=>s.scenarioId);
  const gaps=reviewPaidAssessmentGaps(input.gaps);
  const causes=reviewPaidAssessmentRootCauses(gaps,input.causes);
  const candidates:ActOptionCandidate[]=[...links.values()].map(link=>{
    const o=byOption.get(link.optionId);
    if(!o||!o.area||!o.lens)throw new TypeError('Unknown or incomplete option');
    return {id:o.id,title:o.text.title,description:o.text.description,why:o.why,area:o.area,lenses:[o.lens],
      future:structuredClone(preparation.future),gapIds:[...link.gapIds],rootCauseHypothesisIds:[...link.rootCauseHypothesisIds],
      expectedChange:{statement:o.text.expectedChange,verificationApproach:o.text.verificationApproach},
      assumptions:[...link.assumptions],dependencies:unique([...link.dependencies,...(o.text.conditions.trim()?[o.text.conditions]:[])]),
      risks:o.text.risks.trim()?[o.text.risks]:[],actorCandidates:[...link.actorCandidates],
      ...(link.authoredBy===undefined?{}:{authoredBy:link.authoredBy})};
  });
  const options=reviewPaidAssessmentActOptions(gaps,causes,candidates);
  const optionStates=new Map(options.options.map(o=>[o.id,o.state]));
  const selectedDrafts=[...scenarioLinks.values()].map(s=>{
    const d=byScenario.get(s.scenarioId);
    if(!d)throw new TypeError('Unknown scenario draft');
    if(d.allocations.some(a=>!optionStates.has(a.optionId)))throw new TypeError('Scenario option review required');
    if(s.years.length!==3)throw new TypeError('Three annual plan texts required');
    return d;
  });
  const comparisonIds=input.report.futureComparison.scenarioIds;
  if(comparisonIds.length!==selectedDrafts.length||new Set(comparisonIds).size!==comparisonIds.length||
    comparisonIds.some(id=>!scenarioLinks.has(id)))throw new TypeError('Comparison selection must match reviewed scenarios');
  const budget=buildAnnualBudgetPreview({
    options:draft.options.map(({id,timing,initialYen,monthlyYen,taxBasis,basis})=>({id,timing,initialYen,monthlyYen,taxBasis,basis})),
    scenarios:selectedDrafts,
  });
  const budgetById=new Map(budget.scenarios.map(s=>[s.id,s]));
  const accepted=new Set<string>();
  const budgetIssues:Array<{scenarioId:string;issues:string[]}>=[];
  const scenarioCandidates:ManagementScenarioCandidate[]=selectedDrafts.map(d=>{
    const s=scenarioLinks.get(d.id)!,p=budgetById.get(d.id)!;
    const issues=[...p.issues];
    if(p.taxBasis!==input.taxBasis)issues.push('REPORT_TAX_BASIS_MISMATCH');
    if(!s.budgetReview)issues.push('INVESTMENT_EVIDENCE_REQUIRED');
    if(s.assumptions.length||d.allocations.some(a=>optionStates.get(a.optionId)!=='REVIEWABLE'))issues.push('UPSTREAM_REVIEW_REQUIRED');
    if(p.threeYearYen===null)issues.push('ANNUAL_BUDGET_INCOMPLETE');
    if(s.budgetReview)nonblank(s.budgetReview.note,'Investment evidence note');
    const canUse=s.budgetReview!==undefined&&issues.length===0;
    if(canUse)accepted.add(d.id);
    budgetIssues.push({scenarioId:d.id,issues:unique(issues)});
    return {id:d.id,title:d.title,managementPriority:structuredClone(s.managementPriority),
      rationale:s.rationale,optionIds:d.allocations.map(a=>a.optionId),expectedDirection:s.expectedDirection,
      tradeoffs:[...s.tradeoffs],risks:[...s.risks],assumptions:[...s.assumptions],
      investmentCharacter:canUse?'EVIDENCE_BACKED_RANGE':'QUALITATIVE_ONLY',
      investmentNote:canUse?s.budgetReview!.note:'概算予算の算定条件・根拠は確認中です。',
      ...(canUse?{investmentEvidence:structuredClone(s.budgetReview!.source)}:{}),
      ...(s.authoredBy===undefined?{}:{authoredBy:s.authoredBy})};
  });
  const scenarios=reviewPaidAssessmentScenarios(options,scenarioCandidates);
  const investmentComparison:ScenarioInvestmentComparisonInput={
    scope:input.scope,taxBasis:input.taxBasis,
    entries:selectedDrafts.map(d=>{
      const p=budgetById.get(d.id)!,ok=accepted.has(d.id);
      // Staged initial costs must not be represented as an entirely year-one amount.
      const yearOneOnly=p.years.slice(1).every(y=>y.initial?.totalYen===0);
      return {scenarioId:d.id,initialYen:ok&&yearOneOnly?point(p.years[0]!.initial!.totalYen):null,
        monthlyYen:null,monthlyPattern:'VARIABLE_OR_UNCONFIRMED',
        leadTime:null,internalEffort:null,deliveryTeam:null};
    })
  };
  const scenarioPlans:ScenarioPlansInput={plans:selectedDrafts.map(d=>{
    const s=scenarioLinks.get(d.id)!,p=budgetById.get(d.id)!,ok=accepted.has(d.id);
    return {scenarioId:d.id,years:s.years.map((year,index)=>{
      const n=index+1;
      const ids=d.allocations.map(a=>byOption.get(a.optionId)!).filter(o=>o.timing!==null&&startYears[o.timing]===n).map(o=>o.id);
      return {...structuredClone(year),year:n,optionIds:ids,
        annualYen:ok?point(p.years[index]!.annual!.totalYen):null,
        costBasis:ok?s.budgetReview!.note:null,
        openQuestions:unique([...year.openQuestions,...(!ok?['概算投資額の算定条件・根拠を確認する']:[])])};
    })};
  })};
  const assessment:DeliverableProjectionInput={
    ...structuredClone(input.report),gaps,causes,options,scenarios,
    decisions:{decisions:[],counts:{REVIEWABLE:0,NEEDS_CONFIRMATION:0,BLOCKED_BY_OPTION_EVIDENCE:0}},
    initialActions:{actions:[],counts:{REVIEWABLE_DRAFT:0,NEEDS_CONFIRMATION:0,BLOCKED_BY_DECISION_EVIDENCE:0}},
    roadmap:{items:[],counts:{REVIEWABLE_DRAFT:0,NEEDS_CONFIRMATION:0,BLOCKED_BY_EVIDENCE:0}},
    investmentComparison,scenarioPlans,
  };
  const projection=buildPaidAssessmentDeliverableProjection(assessment);
  return {assessment,projection,budgetPreview:budget,budgetIssues,
    unreviewedOptionIds:draft.options.filter(o=>!links.has(o.id)).map(o=>o.id),
    unreviewedScenarioIds:(draft.scenarios??[]).filter(s=>!scenarioLinks.has(s.id)).map(s=>s.id)};
}
