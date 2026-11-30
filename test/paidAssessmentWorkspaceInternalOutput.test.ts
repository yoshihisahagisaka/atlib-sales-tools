import test from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync,strFromU8} from 'fflate';
import {buildWorkspaceInternalOutput,buildWorkspaceInternalSlides} from '../src/domain/paidAssessmentWorkspaceInternalOutput';
import {buildWorkspaceSnapshot,type WorkspaceDraft} from '../src/domain/paidAssessmentWorkspaceDraft';
import {renderPaidAssessmentWordDraft} from '../src/services/paidAssessmentWordDraft';
import {renderPaidAssessmentExecutiveSlidesDraft} from '../src/services/paidAssessmentExecutiveSlidesDraft';
import type {PreparationOutput} from '../src/domain/paidAssessmentPreparation';
const source={kind:'FREE_DIAGNOSIS_REPORT' as const,id:'report',version:1};
const prep:PreparationOutput={caseId:'synthetic-case',sourceRefs:{decision:{id:'decision',version:1,contextHash:'a'.repeat(64)},report:{id:'report',version:1,contentHash:'b'.repeat(64),approvalSnapshotHash:'c'.repeat(64)}},future:{statement:'安定した成長',source},confirmed:[],toConfirm:[{id:'item',area:'OPERATION',topic:'調査対象',purpose:'確認',source,state:'UNKNOWN'}],unknownWithoutAction:[]};
const option:WorkspaceDraft['options'][number]={id:'a',targetKey:'IDENTITY',patternRef:null,area:'OPERATION',lens:'STANDARDIZE',timing:'EARLY',text:{title:'手順統一',description:'手順を整える',expectedChange:'負担軽減',verificationApproach:'計測',conditions:'共通の条件',risks:'移行負荷'},why:'管理を整える',initialYen:400000,monthlyYen:20000,taxBasis:'EXCLUDING_TAX',basis:'内部試算',budgetLines:[]};
const year={theme:'整備',expectedState:'安定運用',reassessment:'年度末に確認'};
const draft:WorkspaceDraft={links:[],options:[option,{...option,id:'b',timing:'YEAR_2',initialYen:300000,monthlyYen:10000}],researchNotes:[{preparationItemId:'item',progress:'ORGANIZED',summary:'PRIVATE_RESEARCH_SENTINEL',referenceNote:'PRIVATE_REFERENCE_SENTINEL',gapMemo:'内部メモ',nextCheck:''}],scenarios:[{id:'s',title:'段階改善',sharedCostsReviewed:true,allocations:[{optionId:'a',runningMonths:[6,12,12]},{optionId:'b',runningMonths:[0,3,12]}]}],analysis:{options:[],scenarios:[{scenarioId:'s',priority:'運用安定',rationale:'段階的に進める',expectedDirection:'負担軽減',tradeoffs:'移行負担',years:[year,year,year]}]}};
const snap=buildWorkspaceSnapshot(draft,prep,[]);
const xml=(bytes:Buffer)=>Object.entries(unzipSync(new Uint8Array(bytes))).filter(([k])=>k.endsWith('.xml')).map(([,v])=>strFromU8(v)).join('\n');
test('internal output includes saved proposal and explicitly provisional budgets without evidence promotion',()=>{
  const result=buildWorkspaceInternalOutput(snap,prep,2,'架空企業');
  const all=result.assessment.statements.map(s=>s.text).join('\n');
  assert.ok(all.includes('1,450,000円'));assert.ok(all.includes('内部試算・根拠未審査'));
  assert.equal(all.split('共通の条件').length,2);
  assert.ok(!JSON.stringify(result).includes('PRIVATE_RESEARCH_SENTINEL'));
  assert.equal(result.assessment.investmentComparison,undefined);
  assert.equal(result.projection.readiness,'NEEDS_CONFIRMATION');
  assert.equal(result.assessment.statements.filter(s=>s.sourceRefs.length).length,1);
  assert.ok(result.assessment.statements.every(s=>s.kind!=='VERIFIED_FACT_REFERENCE'));
});
test('unknown and unplaced costs stay unknown; incomplete scenario still produces internal draft',()=>{
  const d=structuredClone(draft);d.options[0]!.timing=null;
  d.scenarios!.push({id:'unfinished',title:'',sharedCostsReviewed:false,allocations:[]});
  const result=buildWorkspaceInternalOutput(buildWorkspaceSnapshot(d,prep,[]),prep,3,'架空企業');
  const all=result.assessment.statements.map(s=>s.text).join('\n');
  assert.ok(all.includes('3年間 未算定'));assert.ok(all.includes('未配置'));assert.ok(all.includes('シナリオ未完成'));
});
test('both existing real renderers generate internal drafts from saved input',async()=>{
  const result=buildWorkspaceInternalOutput(snap,prep,2,'架空企業');
  const word=await renderPaidAssessmentWordDraft(result.assessment);
  const ppt=await renderPaidAssessmentExecutiveSlidesDraft(buildWorkspaceInternalSlides(result));
  for(const f of [word,ppt]){
    assert.equal(f.status,'INTERNAL_REVIEW_DRAFT');assert.equal(f.readiness,'NEEDS_CONFIRMATION');
    assert.ok(xml(f.bytes).includes('1,450,000円'));
    assert.ok(!xml(f.bytes).includes('PRIVATE_RESEARCH_SENTINEL'));
  }
});

test('multiple scenario output groups comparison once and keeps shared condition applicability',()=>{
  const d=structuredClone(draft);d.options[1]!.text={...d.options[1]!.text,title:'追加整備'};d.scenarios!.push({id:'second',title:'現状活用',sharedCostsReviewed:true,allocations:[{optionId:'a',runningMonths:[6,0,0]}]});
  const output=buildWorkspaceInternalOutput(buildWorkspaceSnapshot(d,prep,[]),prep,4,'架空企業');
  const comparison=output.assessment.sections.find(s=>s.title==='シナリオ別投資予算')!;
  const rows=output.assessment.statements.filter(s=>comparison.statementIds.includes(s.id)).map(s=>s.text).join('\n');
  assert.ok(rows.includes('案1｜段階改善'));assert.ok(rows.includes('案2｜現状活用'));
  assert.ok(rows.includes('1,450,000円'));assert.ok(rows.includes('520,000円'));
  const all=output.assessment.statements.map(s=>s.text).join('\n');
  assert.equal(all.split('1,450,000円').length,2);
  assert.ok(all.includes('適用する改善案：手順統一、追加整備'));
  const ppt=buildWorkspaceInternalSlides(output);
  assert.ok(ppt.slides.some(s=>s.statementIds.length>1));
  assert.ok(ppt.slides.every(s=>s.statementIds.length<=4));
});
