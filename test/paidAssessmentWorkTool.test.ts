import test from 'node:test';
import assert from 'node:assert/strict';
import {loadWorkPatternSeed, listWorkPatterns, expandWorkPattern, createFreeWorkOption,
  copyReferenceCost, suggestWorkThemes, buildWorkPlacement, workTargets} from '../src/domain/paidAssessmentWorkTool';
import type {ActOptionReviewResult} from '../src/domain/paidAssessmentActOptionReview';
import type {ManagementScenarioReview} from '../src/domain/paidAssessmentScenarioComparison';
import type {PreparationOutput} from '../src/domain/paidAssessmentPreparation';

test('seed retains 24 draft patterns, 12 targets, and unknown prices',()=>{
  const seed=loadWorkPatternSeed();
  assert.equal(seed.length,24); assert.equal(workTargets.length,12);
  assert.equal(new Set(seed.map(p=>p.id)).size,24);
  assert.ok(seed.every(p=>p.status==='DRAFT'&&p.referenceCost.initialYen===null&&p.referenceCost.monthlyYen===null));
  assert.equal(listWorkPatterns(seed,'IDENTITY').length,0);
  assert.equal(listWorkPatterns(seed,'IDENTITY',undefined,undefined,true).length,6);
});
test('template selection filters by domain and lens and does not set rationale or timing',()=>{
  const p=listWorkPatterns(loadWorkPatternSeed(),'IDENTITY','OPERATION','STANDARDIZE',true)[0]!;
  const d=expandWorkPattern(p,true);
  assert.equal(d.patternRef?.revision,1); assert.equal(d.why,''); assert.equal(d.timing,null);
  d.text.title='edited'; d.lenses.length=0;
  assert.notEqual(p.text.title,'edited'); assert.equal(p.lenses.length,1);
  assert.notEqual(loadWorkPatternSeed().find(s=>s.id===p.id)!.text.title,'edited');
  assert.throws(()=>expandWorkPattern(p),/not selectable/);
});
test('other starts blank and does not invent a seventh lens or zero cost',()=>{
  const d=createFreeWorkOption('IDENTITY');
  assert.equal(d.patternRef,null); assert.equal(d.area,null); assert.deepEqual(d.lenses,[]);
  assert.ok(Object.values(d.text).every(v=>v===''));
  assert.equal(d.referenceCost.initialYen,null);
  assert.throws(()=>createFreeWorkOption('invalid'),/Unknown/);
});
test('current master revision and deactivation do not change existing snapshot',()=>{
  const p=loadWorkPatternSeed()[0]!;
  const d=expandWorkPattern(p,true);
  const next={...p,revision:2,active:false,text:{...p.text,title:'next'}};
  assert.ok(!listWorkPatterns([p,next],p.targetKey,undefined,undefined,true).length);
  assert.equal(d.patternRef!.revision,1); assert.equal(d.text.title,p.text.title);
  assert.throws(()=>listWorkPatterns([p,p],p.targetKey,undefined,undefined,true),/Duplicate/);
});
test('cost preserves zero separately from null and rejects unsupported ranges',()=>{
  const empty=createFreeWorkOption('ASSET').referenceCost;
  assert.equal(copyReferenceCost(empty).initialYen,null);
  assert.throws(()=>copyReferenceCost({...empty,initialYen:{min:0,max:0}}),/requires/);
  const backed={...empty,initialYen:{min:0,max:0},basis:'confirmed no charge',source:'synthetic quote',taxBasis:'EXCLUDING_TAX' as const};
  assert.deepEqual(copyReferenceCost(backed).initialYen,{min:0,max:0});
  assert.throws(()=>copyReferenceCost({...backed,initialYen:{min:10,max:1}}),/Invalid/);
});
test('themes preserve unknown and use only explicit item references',()=>{
  const preparation: PreparationOutput={caseId:'case',sourceRefs:{decision:{id:'decision',version:1,contextHash:'a'.repeat(64)},report:{id:'report',version:1,contentHash:'b'.repeat(64),approvalSnapshotHash:'c'.repeat(64)}},future:{statement:'future',source:{kind:'CUSTOMER_STATEMENT',id:'future',version:1}},confirmed:[],toConfirm:[{id:'q',area:'OPERATION',topic:'example',purpose:'check',state:'UNKNOWN',source:{kind:'CUSTOMER_STATEMENT',id:'s',version:1}}],unknownWithoutAction:[]};
  const links=[{preparationItemId:'q',targetKey:'IDENTITY'}];
  const result=suggestWorkThemes(preparation,links);
  assert.equal(result[0]!.items[0]!.state,'UNKNOWN');
  assert.deepEqual(suggestWorkThemes(preparation,[]),[]);
  assert.throws(()=>suggestWorkThemes(preparation,[{preparationItemId:'missing',targetKey:'IDENTITY'}]),/Unknown/);
});
function fixture(){
  const source={kind:'CUSTOMER_STATEMENT' as const,id:'future',version:1};
  const common={description:'activity',why:'reason',area:'OPERATION' as const,lenses:['STANDARDIZE' as const],
    future:{statement:'future',source},gapIds:['gap'],rootCauseHypothesisIds:[],
    expectedChange:{statement:'change',verificationApproach:'measure'},assumptions:[],dependencies:[],
    risks:[],actorCandidates:['CUSTOMER' as const],reviewReasons:[]};
  const options:ActOptionReviewResult={options:[
    {...common,id:'a',title:'A',state:'BLOCKED_BY_GAP_EVIDENCE'},
    {...common,id:'b',title:'B',state:'REVIEWABLE'},
    {...common,id:'c',title:'C',state:'NEEDS_CONFIRMATION'}],
    counts:{BLOCKED_BY_GAP_EVIDENCE:1,REVIEWABLE:1,NEEDS_CONFIRMATION:1}};
  const scenario:ManagementScenarioReview['scenarios'][number]={id:'scenario',title:'Scenario',
    managementPriority:{statement:'priority',source},rationale:'reason',optionIds:['a','b','c'],
    expectedDirection:'change',tradeoffs:[],risks:[],assumptions:[],investmentCharacter:'NOT_ASSESSED',
    state:'BLOCKED_BY_OPTION_EVIDENCE',reviewReasons:[]};
  return {options,scenario};
}
test('early is in year one and unassigned is explicit; no change to review state',()=>{
  const {options,scenario}=fixture();const before=structuredClone({options,scenario});
  const plan=buildWorkPlacement(scenario,options,[{optionId:'a',timing:'EARLY'},{optionId:'b',timing:'YEAR_1'}]);
  assert.equal(plan.years[0]!.early[0]!.id,'a');assert.equal(plan.years[0]!.activities[0]!.id,'b');
  assert.equal(plan.years[0]!.early[0]!.state,'BLOCKED_BY_GAP_EVIDENCE');
  assert.equal(plan.unassigned[0]!.id,'c'); assert.equal(plan.scenarioState,'BLOCKED_BY_OPTION_EVIDENCE');
  assert.deepEqual({options,scenario},before);
});
test('scenario placements are independent and reject duplicate or foreign ACT',()=>{
  const {options,scenario}=fixture();
  const a=buildWorkPlacement(scenario,options,[{optionId:'a',timing:'YEAR_2'}]);
  const b=buildWorkPlacement(scenario,options,[{optionId:'a',timing:'YEAR_3'}]);
  assert.equal(a.years[1]!.activities[0]!.id,'a'); assert.equal(b.years[2]!.activities[0]!.id,'a');
  assert.throws(()=>buildWorkPlacement(scenario,options,[{optionId:'a',timing:'YEAR_1'},{optionId:'a',timing:'EARLY'}]),/Duplicate/);
  assert.throws(()=>buildWorkPlacement(scenario,options,[{optionId:'foreign',timing:'YEAR_1'}]),/outside/);
});
