import {buildWorkspaceSnapshot,type WorkspaceSnapshot,type WorkspaceDraft} from './paidAssessmentWorkspaceDraft';
import type {PreparationOutput} from './paidAssessmentPreparation';
import {reviewPaidAssessmentGaps,type GapReviewItem} from './paidAssessmentGapReview';
import {reviewPaidAssessmentRootCauses} from './paidAssessmentRootCauseReview';
import {reviewPaidAssessmentActOptions,type ActOptionCandidate} from './paidAssessmentActOptionReview';

const nonblank=(s:string)=>s.trim().length>0;
/**
 * Internal readiness checklist on a saved workspace only.
 * Preparation is context, never proof of the content of a later working note.
 * This adapter can show insufficient-evidence GAP/ACT review, but cannot assert
 * a confirmed difference, authenticated Core reference, or customer decision.
 */
export function buildWorkspaceReviewPreparation(snapshot:WorkspaceSnapshot,preparation:PreparationOutput){
  const {draft}=buildWorkspaceSnapshot(snapshot.draft,preparation,[],snapshot.patterns);
  const sources=new Map([...preparation.confirmed,...preparation.toConfirm,...preparation.unknownWithoutAction].map(i=>[i.id,i]));
  const notes=new Map((draft.researchNotes??[]).map(n=>[n.preparationItemId,n]));
  const optionInputs=new Map((draft.analysis?.options??[]).map(a=>[a.optionId,a]));
  const scenarioInputs=new Map((draft.analysis?.scenarios??[]).map(a=>[a.scenarioId,a]));
  const gapsById=new Map<string,GapReviewItem>();
  const candidates:ActOptionCandidate[]=[];
  const optionChecks=draft.options.map(o=>{
    const a=optionInputs.get(o.id),issues:string[]=[];
    if(!o.area||!o.lens)issues.push('CLASSIFICATION_REQUIRED');
    if(![o.text.title,o.text.description,o.why,o.text.expectedChange,o.text.verificationApproach].every(nonblank))issues.push('OPTION_TEXT_REQUIRED');
    if(o.timing===null)issues.push('TIMING_REQUIRED');
    const ids=a?.preparationItemIds??[];
    if(!ids.length)issues.push('SOURCE_LINK_REQUIRED');
    const linked=ids.map(id=>{
      const source=sources.get(id)!,note=notes.get(id);
      const complete=!!note&&nonblank(note.summary)&&nonblank(note.gapMemo);
      if(complete&&!gapsById.has(id)){
        gapsById.set(id,{id,area:source.area,futureCriterion:structuredClone(preparation.future),
          current:{statement:'調査メモ（未検証）：'+note.summary,source:structuredClone(source.source),verification:'UNKNOWN'},
          comparison:{statement:note.gapMemo,rationale:'担当者が関連する確認対象として指定した検討メモ。差分の確定は未実施。',
            sourceIds:[...new Set([preparation.future.source.id,source.source.id])],assessment:'UNDETERMINED'}});
      }
      return {preparationItemId:id,topic:source.topic,originalState:source.state,analysisMemoPresent:complete};
    });
    if(linked.some(i=>!i.analysisMemoPresent))issues.push('RESEARCH_MEMO_REQUIRED');
    issues.push('EVIDENCE_REVIEW_REQUIRED');
    if(o.area&&o.lens&&linked.length&&linked.every(i=>i.analysisMemoPresent)&&
      [o.text.title,o.text.description,o.why,o.text.expectedChange,o.text.verificationApproach].every(nonblank)){
      candidates.push({id:o.id,title:o.text.title,description:o.text.description,why:o.why,area:o.area,lenses:[o.lens],
        future:structuredClone(preparation.future),gapIds:[...ids],rootCauseHypothesisIds:[],
        expectedChange:{statement:o.text.expectedChange,verificationApproach:o.text.verificationApproach},
        assumptions:a?.remainingAssumptions.trim()?[a.remainingAssumptions]:[],
        dependencies:o.text.conditions.trim()?[o.text.conditions]:[],risks:o.text.risks.trim()?[o.text.risks]:[],actorCandidates:[]});
    }
    return {optionId:o.id,title:o.text.title,linked,issues};
  });
  const gaps=reviewPaidAssessmentGaps([...gapsById.values()]);
  const causes=reviewPaidAssessmentRootCauses(gaps,[]);
  const reviewed=reviewPaidAssessmentActOptions(gaps,causes,candidates);
  const state=new Map(reviewed.options.map(o=>[o.id,o.state]));
  const scenarios=(draft.scenarios??[]).map(s=>{
    const a=scenarioInputs.get(s.id),issues:string[]=[];
    if(!s.title.trim()||!s.allocations.length)issues.push('SCENARIO_SELECTION_REQUIRED');
    if(!a||![a.priority,a.rationale,a.expectedDirection].every(nonblank))issues.push('SCENARIO_TEXT_REQUIRED');
    if(!a||a.years.some(y=>![y.theme,y.expectedState,y.reassessment].every(nonblank)))issues.push('ANNUAL_TEXT_REQUIRED');
    if(s.allocations.some(x=>state.get(x.optionId)!=='REVIEWABLE'))issues.push('ACT_REVIEW_REQUIRED');
    issues.push('EVIDENCE_REVIEW_REQUIRED');
    return {scenarioId:s.id,title:s.title,issues};
  });
  return {kind:'INTERNAL_REVIEW_PREPARATION' as const,customerReleaseAllowed:false,
    options:optionChecks.map(o=>({...o,reviewState:state.get(o.optionId)??'NOT_REVIEWED'})),scenarios};
}
