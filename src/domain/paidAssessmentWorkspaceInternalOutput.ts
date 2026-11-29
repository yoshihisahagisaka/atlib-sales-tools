import {buildWorkspaceSnapshot,type WorkspaceSnapshot} from './paidAssessmentWorkspaceDraft';
import {buildWorkspaceReviewPreparation} from './paidAssessmentWorkspaceReviewPreparation';
import {buildAnnualBudgetPreview} from './paidAssessmentAnnualBudgetPreview';
import {buildPaidAssessmentDeliverableProjection,type DeliverableProjectionInput,type DeliverableStatement,type DeliverableSectionDraft} from './paidAssessmentDeliverableProjection';
import type {PreparationOutput} from './paidAssessmentPreparation';
import type {ExecutiveSlideSelection} from '../services/paidAssessmentExecutiveSlidesDraft';

const timingLabels={EARLY:'早期着手（1年目）',YEAR_1:'1年目',YEAR_2:'2年目',YEAR_3:'3年目'} as const;
const issueLabels:Record<string,string>={TIMING_UNASSIGNED:'着手時期未設定',COST_UNKNOWN:'費用未算定',COST_BASIS_UNCONFIRMED:'算定根拠要確認',RUNNING_PERIOD_UNCONFIRMED:'発生月数要確認',MIXED_TAX_BASIS:'税区分混在',SHARED_COSTS_UNCONFIRMED:'共通費用要確認'};
const money=(n:number|null)=>n===null?'未算定':n.toLocaleString('ja-JP')+'円';
const val=(s:string|undefined)=>s?.trim()||'未入力';
const unique=(values:string[])=>[...new Set(values.filter(v=>v.trim()))];
const taxLabel=(tax:string|null)=>tax==='EXCLUDING_TAX'?'税別':tax==='INCLUDING_TAX'?'税込':'税区分要確認';

/** Internal draft only. Do not route caller-provided evidence or review states to D1.
 * The approved free-diagnosis future is an intention. All later proposals remain unverified.
 * Numeric budget preview is separately labeled unreviewed arithmetic, NOT investment evidence.
 * A future authorized evidence resolver must use the reviewed bridge for customer deliverables.
 */
export function buildWorkspaceInternalOutput(snapshot:WorkspaceSnapshot,preparation:PreparationOutput,version:number,customerLabel:string){
  if(!Number.isSafeInteger(version)||version<1||!customerLabel.trim())throw new TypeError('Invalid output identity');
  const normalized=buildWorkspaceSnapshot(snapshot.draft,preparation,[],snapshot.patterns);
  const d=normalized.draft;
  const review=buildWorkspaceReviewPreparation(normalized,preparation);
  const statements:DeliverableStatement[]=[],sections:DeliverableSectionDraft[]=[],slides:ExecutiveSlideSelection[]=[];
  let count=0;
  function section(title:string,narrative:string,items:Array<{kind:DeliverableStatement['kind'];text:string;future?:true}>,slideItems:number[]=[]){
    const sectionId='section-'+(sections.length+1);
    const ids=items.map(item=>{
      const id='statement-'+(++count);
      statements.push({id,kind:item.kind,text:item.text,sourceRefs:item.future?[structuredClone(preparation.future.source)]:[],relatedRefs:[]});
      return id;
    });
    sections.push({id:sectionId,title,narrative,statementIds:ids});
    for(const index of slideItems){
      // Whole text only; split long content into additional statement blocks later
      // in the slide-specific projection. Never silently clip or claim a summary.
      slides.push({sectionId,statementIds:[ids[index]!]});
    }
  }
  section('目指す未来','無料診断から引き継いだ経営上の意向。',[
    {kind:'FUTURE',text:preparation.future.statement,future:true},
    {kind:'PROPOSAL',text:'内部確認用・根拠審査未実施・顧客提出不可。保存版 v'+version+'。'}
  ],[0,1]);
  const optionTitles=new Map(d.options.map(o=>[o.id,val(o.text.title)]));
  const common=unique(d.options.map(o=>o.text.conditions)).filter(c=>d.options.filter(o=>o.text.conditions===c).length>1);
  if(common.length)section('共通の実現条件','同じ条件は一度記載し、適用対象を明示します。',common.map(condition=>({
    kind:'PROPOSAL',text:condition+'\n適用する改善案：'+d.options.filter(o=>o.text.conditions===condition).map(o=>val(o.text.title)).join('、')
  })));
  if(d.options.length)section('改善案一覧','編集済みの提案文言。改善の確定・ACT承認ではありません。',d.options.map(o=>({
    kind:'PROPOSAL',text:[val(o.text.title)+'｜'+(o.timing===null?'着手時期未設定':timingLabels[o.timing]),
      val(o.text.description),'採用理由：'+val(o.why),'期待する変化（未検証）：'+val(o.text.expectedChange),
      '効果確認：'+val(o.text.verificationApproach),
      ...(!common.includes(o.text.conditions)?['実現条件：'+val(o.text.conditions)]:[]),
      'リスク：'+val(o.text.risks)].join('\n')
  })));
  const analyses=new Map((d.analysis?.scenarios??[]).map(a=>[a.scenarioId,a]));
  const readyScenarios=(d.scenarios??[]).filter(s=>s.title.trim()&&s.allocations.length);
  const preview=buildAnnualBudgetPreview({options:d.options.map(({id,timing,initialYen,monthlyYen,taxBasis,basis})=>({id,timing,initialYen,monthlyYen,taxBasis,basis})),scenarios:readyScenarios});
  const previewMap=new Map(preview.scenarios.map(s=>[s.id,s]));
  if(d.scenarios?.length){
    const amount=(value:{totalYen:number|null;knownYen:number;unknownCount:number}|null|undefined)=>
      !value?'未算定':value.totalYen===null?'未算定（入力済み '+money(value.knownYen)+'）':money(value.totalYen);
    const comparison=d.scenarios.flatMap((s,index)=>{
      const budget=previewMap.get(s.id),title='案'+(index+1)+'｜'+val(s.title);
      return [
        {kind:'PROPOSAL' as const,text:title+'：内部試算・根拠未審査（'+taxLabel(budget?.taxBasis??null)+'）'},
        {kind:'PROPOSAL' as const,text:budget?budget.years.map(y=>y.year+'年目 '+amount(y.annual)).join('\n')+'\n3年間 '+money(budget.threeYearYen):'内部試算：シナリオ未完成のため未算定'},
        {kind:'UNKNOWN' as const,text:budget?.issues.length?'算定上の確認事項：'+budget.issues.map(x=>issueLabels[x]||x).join('、'):'算定根拠と実施条件の審査が必要。'},
      ];
    });
    section('シナリオ別投資予算','未審査の概算比較。異なる税区分の案を同条件として比較しません。',comparison,comparison.map((_,i)=>i));
  }
  for(const [index,s] of (d.scenarios??[]).entries()){
    const a=analyses.get(s.id);
    const title=val(s.title);
    const list=(year:number)=>s.allocations.map(x=>d.options.find(o=>o.id===x.optionId)!).filter(o=>o.timing!==null&&({EARLY:1,YEAR_1:1,YEAR_2:2,YEAR_3:3})[o.timing]===year).map(o=>optionTitles.get(o.id)!);
    const items:Array<{kind:DeliverableStatement['kind'];text:string}>=[
      {kind:'PROPOSAL',text:title+'｜'+val(a?.priority)},
      {kind:'PROPOSAL',text:'採用理由：'+val(a?.rationale)+'\n制約：'+val(a?.tradeoffs)},
      {kind:'EXPECTED_CHANGE',text:val(a?.expectedDirection)},
      ...[1,2,3].map(year=>({kind:'PROPOSAL' as const,text:year+'年目｜'+val(a?.years[year-1]?.theme)+'\n取り組み：'+(list(year).join('、')||'着手予定なし')+'\n到達状態（未検証）：'+val(a?.years[year-1]?.expectedState)+'\n再判断事項：'+val(a?.years[year-1]?.reassessment)})),
    ];
    const unplaced=s.allocations.filter(x=>d.options.find(o=>o.id===x.optionId)!.timing===null);
    if(unplaced.length)items.push({kind:'UNKNOWN',text:'未配置：'+unplaced.map(x=>optionTitles.get(x.optionId)).join('、')});
    section('案'+(index+1)+'｜年度別改善計画','着手時期に基づく計画候補。後年度は再判断。',items,items.map((_,i)=>i));
  }
  if(!d.scenarios?.length)section('シナリオ・年度計画','未作成。',[{kind:'UNKNOWN',text:'比較する改善シナリオと年度別計画を作成してください。'}],[0]);
  const pending=review.options.filter(o=>o.issues.length).map(o=>val(o.title));
  section('確認が必要な事項','内部審査のための確認事項。',[
    {kind:'UNKNOWN',text:'根拠確認、ACT審査、投資額の算定根拠、顧客判断はいずれも未承認。'},
    ...(pending.length?[{kind:'UNKNOWN' as const,text:'根拠確認対象：'+pending.join('、')}]:[]),
  ],[0]);
  const assessment:DeliverableProjectionInput={reportId:'workspace-'+preparation.caseId.slice(0,12)+'-v'+version,customerLabel,purpose:'保存版 v'+version+'｜内部検討用・顧客提出不可',
    statements,sections,gaps:{items:[],counts:{CONFIRMED_DIFFERENCE:0,NO_DIFFERENCE_IDENTIFIED:0,INSUFFICIENT_EVIDENCE:0}},
    causes:{hypotheses:[],counts:{HYPOTHESIS_WITH_VERIFIED_SUPPORT:0,HYPOTHESIS_CONTESTED:0,HYPOTHESIS_UNSUBSTANTIATED:0,BLOCKED_BY_GAP_EVIDENCE:0}},
    options:{options:[],counts:{REVIEWABLE:0,NEEDS_CONFIRMATION:0,BLOCKED_BY_GAP_EVIDENCE:0}},
    scenarios:{scenarios:[],counts:{REVIEWABLE:0,NEEDS_CONFIRMATION:0,BLOCKED_BY_OPTION_EVIDENCE:0}},
    decisions:{decisions:[],counts:{REVIEWABLE:0,NEEDS_CONFIRMATION:0,BLOCKED_BY_OPTION_EVIDENCE:0}},
    initialActions:{actions:[],counts:{REVIEWABLE_DRAFT:0,NEEDS_CONFIRMATION:0,BLOCKED_BY_DECISION_EVIDENCE:0}},
    roadmap:{items:[],counts:{REVIEWABLE_DRAFT:0,NEEDS_CONFIRMATION:0,BLOCKED_BY_EVIDENCE:0}}};
  const projection=buildPaidAssessmentDeliverableProjection(assessment);
  return {assessment,projection,slides};
}

/** PPTX size guards are preserved. Explicitly choose scenario for slides at next stage
 * if the complete preview is too large; do not drop text. */
export function buildWorkspaceInternalSlides(output:ReturnType<typeof buildWorkspaceInternalOutput>){
  const original=new Map(output.assessment.statements.map(s=>[s.id,s]));
  const statements:DeliverableStatement[]=[],sections:DeliverableSectionDraft[]=[],slides:ExecutiveSlideSelection[]=[];
  const sectionMap=new Map<string,DeliverableSectionDraft>();
  for(const selection of output.slides){
    let section=sectionMap.get(selection.sectionId);
    if(!section){
      const source=output.assessment.sections.find(s=>s.id===selection.sectionId)!;
      section={...source,statementIds:[]};sectionMap.set(source.id,section);sections.push(section);
    }
    for(const id of selection.statementIds){
      const s=original.get(id)!;
      // Prefer original line boundaries; keep each fragment within the existing
      // renderer limit. No content is silently dropped.
      const parts:string[]=[];
      for(const line of s.text.split(/\r?\n/)){
        const chars=Array.from(line);
        for(let i=0;i<chars.length;i+=85){
          const part=chars.slice(i,i+85).join('');
          if(part.trim())parts.push(part);
        }
      }
      for(const [i,part] of parts.entries()){
        const statement={...structuredClone(s),id:s.id+'-part-'+i,text:part};
        statements.push(statement);section.statementIds=[...section.statementIds,statement.id];
        const last=slides[slides.length-1];
        const size=last?.statementIds.reduce((n,id)=>n+Array.from(statements.find(x=>x.id===id)!.text).length,0)??0;
        if(last&&last.sectionId===section.id&&last.statementIds.length<4&&size+Array.from(part).length<=240){
          last.statementIds=[...last.statementIds,statement.id];
        }else slides.push({sectionId:section.id,statementIds:[statement.id]});
      }
    }
  }
  if(slides.length>40)throw new TypeError('Internal slides exceed 40 selections; shorten scenario narratives');
  return {assessment:{...output.assessment,statements,sections},slides};
}
