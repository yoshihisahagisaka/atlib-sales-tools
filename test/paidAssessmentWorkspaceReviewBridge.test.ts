import test from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync,strFromU8} from 'fflate';
import {contentHash} from '../src/domain/diagnosisReport';
import {buildWorkspaceSnapshot,type WorkspaceDraft,type WorkspaceSnapshot} from '../src/domain/paidAssessmentWorkspaceDraft';
import {connectWorkspaceReview,type WorkspaceReviewInput} from '../src/domain/paidAssessmentWorkspaceReviewBridge';
import type {PreparationOutput} from '../src/domain/paidAssessmentPreparation';
import {renderPaidAssessmentWordDraft} from '../src/services/paidAssessmentWordDraft';
import {renderPaidAssessmentExecutiveSlidesDraft} from '../src/services/paidAssessmentExecutiveSlidesDraft';

const futureSource={kind:'MANAGEMENT_FEEDBACK' as const,id:'decision',version:1};
const factSource={kind:'CORE_VERIFIED_REFERENCE' as const,id:'synthetic-fact',version:1};
const costSource={kind:'CUSTOMER_STATEMENT' as const,id:'synthetic-estimate',version:1};
const prep:PreparationOutput={caseId:'synthetic-case',sourceRefs:{decision:{id:'decision',version:1,contextHash:'a'.repeat(64)},
  report:{id:'report',version:1,contentHash:'b'.repeat(64),approvalSnapshotHash:'c'.repeat(64)}},
  future:{statement:'安定した成長',source:futureSource},confirmed:[],toConfirm:[],unknownWithoutAction:[]};
const option={id:'a',targetKey:'IDENTITY',patternRef:null,area:'TECHNOLOGY' as const,lens:'STANDARDIZE' as const,timing:'EARLY' as const,
  text:{title:'認証の統一',description:'管理を統一する',expectedChange:'運用負担軽減',verificationApproach:'対応時間を計測',conditions:'対象範囲を確認',risks:'移行時の負荷'},
  why:'運用の負荷を低減する',initialYen:400000,monthlyYen:20000,taxBasis:'EXCLUDING_TAX' as const,basis:'架空の参考見積',budgetLines:[]};
const draft:WorkspaceDraft={links:[],options:[option,{...option,id:'b',timing:'YEAR_2',initialYen:300000,monthlyYen:10000}],scenarios:[
  {id:'s',title:'段階的改善',sharedCostsReviewed:true,allocations:[{optionId:'a',runningMonths:[6,12,12]},{optionId:'b',runningMonths:[0,3,12]}]}
]};
const snap=buildWorkspaceSnapshot(draft,prep,[]);
const reboundSnapshot=():WorkspaceSnapshot=>({...structuredClone(snap),rebindHistory:[{
  from:{selectionId:'11111111-1111-4111-8111-111111111111',selectionVersion:1,workspaceVersion:4,snapshotHash:'1'.repeat(64)},
  to:{selectionId:'22222222-2222-4222-8222-222222222222',selectionVersion:2,preparationHash:'2'.repeat(64)},
  actor:'operator@example.test',recordedAt:'2026-12-05T00:00:00.000Z',
  mappings:[{fromPreparationItemId:'removed-item',disposition:'KEEP_UNLINKED',toPreparationItemId:null}],
  issues:[{fromPreparationItemId:'removed-item',code:'UNLINKED',affected:['RESEARCH_NOTE']}],
  detached:{links:[],researchNotes:[{preparationItemId:'removed-item',progress:'ORGANIZED',summary:'PRIVATE_DETACHED_SENTINEL',referenceNote:'PRIVATE_REFERENCE_SENTINEL',gapMemo:'PRIVATE_GAP_SENTINEL',nextCheck:'PRIVATE_NEXT_SENTINEL'}],analysisReferences:[]},
}]});
function fixture():WorkspaceReviewInput{
  const text={title:'運用整備',purpose:'改善する',activities:['確認と整備'],expectedChange:'負担軽減',verificationApproach:'計測',
    prerequisites:['対象範囲確認'],risks:['負荷'],reassessmentTrigger:'年度末に再評価',openQuestions:[]};
  return {caseId:prep.caseId,workspaceHash:contentHash(snap),gaps:[{id:'gap',area:'TECHNOLOGY',
    futureCriterion:prep.future,current:{statement:'運用が分散',source:factSource,verification:'VERIFIED_REFERENCE'},
    comparison:{statement:'差分',rationale:'対象を照合した',sourceIds:[futureSource.id,factSource.id],assessment:'DIFFERENCE'}}],
    causes:[],options:['a','b'].map(optionId=>({optionId,gapIds:['gap'],rootCauseHypothesisIds:[],assumptions:[],dependencies:[],actorCandidates:['CUSTOMER']})),
    scenarios:[{scenarioId:'s',managementPriority:prep.future,rationale:'段階導入',expectedDirection:'負担軽減',tradeoffs:[],risks:[],assumptions:[],
      years:[structuredClone(text),structuredClone(text),structuredClone(text)],budgetReview:{source:costSource,note:'架空見積と発生期間を確認'}}],
    scope:'追加IT投資',taxBasis:'EXCLUDING_TAX',
    report:{reportId:'synthetic-workspace',customerLabel:'架空企業',purpose:'改善計画',statements:[
      {id:'future',kind:'FUTURE',text:prep.future.statement,sourceRefs:[futureSource],relatedRefs:[]},
      {id:'proposal',kind:'PROPOSAL',text:option.text.description,sourceRefs:[factSource],relatedRefs:[{kind:'ACT_OPTION',id:'a'}]}
    ],sections:[{id:'summary',title:'改善計画',narrative:'検討案',statementIds:['future','proposal']}],
      futureComparison:{criteria:[{id:'c',futureStatementId:'future',title:'成長',rationale:'運用負荷低減'}],scenarioIds:['s'],
        evaluations:[{criterionId:'c',scenarioId:'s',rating:'SUFFICIENT',rationale:'対象範囲に適合',sourceRefs:[factSource]}]}}
  };
}
test('saved workspace maps into existing review and stage-specific annual investment without double count',()=>{
  const before=contentHash(snap),input=fixture(),result=connectWorkspaceReview(snap,prep,input);
  assert.equal(result.assessment.options.options[0]!.state,'REVIEWABLE');
  assert.equal(result.assessment.scenarios.scenarios[0]!.investmentCharacter,'EVIDENCE_BACKED_RANGE');
  assert.equal(result.assessment.investmentComparison!.entries[0]!.initialYen,null);
  const plan=result.projection.scenarioPlans!.plans[0]!.plan!;
  assert.deepEqual(plan.years.map(y=>y.annualYen?.max),[520000,570000,360000]);
  assert.deepEqual(plan.years.map(y=>y.optionIds),[['a'],['b'],[]]);
  assert.deepEqual(plan.threeYearYen,{min:1450000,max:1450000});
  assert.equal(result.projection.readiness,'REVIEWABLE_DRAFT');
  assert.equal(contentHash(snap),before);
  assert.equal(result.assessment.decisions.decisions.length,0);
});
test('missing budget review or unresolved gaps cannot become evidence-backed monetary claims',()=>{
  const input=fixture();delete input.scenarios[0]!.budgetReview;
  const result=connectWorkspaceReview(snap,prep,input);
  assert.equal(result.projection.scenarioPlans!.plans[0]!.plan!.threeYearYen,null);
  assert.equal(result.budgetPreview.scenarios[0]!.threeYearYen,1450000);
  assert.equal(result.projection.readiness,'NEEDS_CONFIRMATION');
  const blocked=fixture();blocked.gaps=blocked.gaps.map(g=>({...g,current:{...g.current,verification:'UNKNOWN'}}));
  const b=connectWorkspaceReview(snap,prep,blocked);
  assert.equal(b.assessment.options.options[0]!.state,'BLOCKED_BY_GAP_EVIDENCE');
  assert.equal(b.projection.readiness,'BLOCKED_BY_EVIDENCE');
  assert.equal(b.projection.scenarioPlans!.plans[0]!.plan!.threeYearYen,null);
});
test('stale snapshots, missing linked ACT reviews and mismatched comparison rejected',()=>{
  assert.throws(()=>connectWorkspaceReview(snap,prep,{...fixture(),workspaceHash:'0'.repeat(64)}),/source stale/);
  const i=fixture();i.options=i.options.slice(0,1);
  assert.throws(()=>connectWorkspaceReview(snap,prep,i),/Scenario option review required/);
  const j=fixture();j.report.futureComparison.scenarioIds=['foreign'];
  assert.throws(()=>connectWorkspaceReview(snap,prep,j),/Comparison selection/);
  const changed=structuredClone(draft);changed.scenarios![0]!.sharedCostsReviewed=false;
  const next=buildWorkspaceSnapshot(changed,prep,[]);
  const result=connectWorkspaceReview(next,prep,{...fixture(),workspaceHash:contentHash(next)});
  assert.equal(result.projection.scenarioPlans!.plans[0]!.plan!.threeYearYen,null);
  assert.ok(result.budgetIssues[0]!.issues.includes('SHARED_COSTS_UNCONFIRMED'));
});
test('review bridge feeds existing real Word and PowerPoint draft renderers',async()=>{
  const result=connectWorkspaceReview(snap,prep,fixture());
  const word=await renderPaidAssessmentWordDraft(result.assessment);
  const slides=await renderPaidAssessmentExecutiveSlidesDraft({assessment:result.assessment,slides:[{sectionId:'summary',statementIds:['future','proposal']}]});
  for(const doc of [word,slides]){
    assert.equal(doc.status,'INTERNAL_REVIEW_DRAFT');
    const xml=Object.entries(unzipSync(new Uint8Array(doc.bytes))).filter(([k])=>k.endsWith('.xml')).map(([,v])=>strFromU8(v)).join('\n');
    assert.ok(xml.includes('1,450,000円'));
    assert.ok(xml.includes('段階的改善'));
  }
});

test('rebind history remains hash-bound through review while detached notes stay out of deliverables',async()=>{
  const source=reboundSnapshot(),input={...fixture(),workspaceHash:contentHash(source)};
  const result=connectWorkspaceReview(source,prep,input);
  assert.equal(result.projection.readiness,'REVIEWABLE_DRAFT');
  const word=await renderPaidAssessmentWordDraft(result.assessment);
  const slides=await renderPaidAssessmentExecutiveSlidesDraft({assessment:result.assessment,slides:[{sectionId:'summary',statementIds:['future','proposal']}]});
  for(const output of [word,slides]){
    const all=Object.entries(unzipSync(new Uint8Array(output.bytes))).filter(([name])=>name.endsWith('.xml')).map(([,value])=>strFromU8(value)).join('\n');
    assert.ok(!all.includes('PRIVATE_DETACHED_SENTINEL'));assert.ok(!all.includes('PRIVATE_REFERENCE_SENTINEL'));
  }
  const tampered=structuredClone(source);tampered.rebindHistory![0]!.detached.researchNotes[0]!.summary='changed';
  assert.throws(()=>connectWorkspaceReview(tampered,prep,input),/source stale/);
});
