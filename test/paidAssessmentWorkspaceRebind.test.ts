import test from 'node:test';
import assert from 'node:assert/strict';
import {contentHash} from '../src/domain/diagnosisReport';
import {rebindWorkspaceDraft} from '../src/domain/paidAssessmentWorkspaceRebind';
import type {PreparationOutput} from '../src/domain/paidAssessmentPreparation';
import type {WorkspaceSnapshot} from '../src/domain/paidAssessmentWorkspaceDraft';

const source={kind:'CORE_VERIFIED_REFERENCE' as const,id:'source',version:2};
const preparation=(ids:string[]):PreparationOutput=>({caseId:'11111111-1111-4111-8111-111111111111',
  sourceRefs:{decision:{id:'decision',version:2,contextHash:'a'.repeat(64)},report:{id:'report',version:2,contentHash:'b'.repeat(64),approvalSnapshotHash:'c'.repeat(64)}},
  future:{statement:'Future',source},confirmed:ids.map(id=>({id,area:'OPERATION' as const,topic:id,purpose:'confirm',state:'VERIFIED_REFERENCE' as const,source})),toConfirm:[],unknownWithoutAction:[]});
const snapshot:WorkspaceSnapshot={patterns:[],draft:{
  links:[{preparationItemId:'old-a',targetKey:'IDENTITY'},{preparationItemId:'old-b',targetKey:'KNOWLEDGE'}],
  researchNotes:[{preparationItemId:'old-a',progress:'ORGANIZED',summary:'memo',referenceNote:'ref',gapMemo:'gap',nextCheck:'next'}],
  options:[{id:'option',targetKey:'IDENTITY',patternRef:null,area:'OPERATION',lens:'STANDARDIZE',timing:'YEAR_1',
    text:{title:'Title',description:'Description',expectedChange:'Expected',verificationApproach:'Verify',conditions:'Conditions',risks:'Risks'},why:'Why',initialYen:null,monthlyYen:0,taxBasis:'EXCLUDING_TAX',basis:'Unknown',budgetLines:[]}],
  scenarios:[{id:'scenario',title:'Scenario',sharedCostsReviewed:false,allocations:[{optionId:'option',runningMonths:[null,null,null]}]}],
  analysis:{options:[{optionId:'option',preparationItemIds:['old-a','old-b'],causeHypothesis:'Hypothesis',remainingAssumptions:'Unknown'}],scenarios:[]},
}};

test('explicitly rebinds reusable work while resetting every review or approval carry-forward',()=>{
  const before=contentHash(snapshot);
  const result=rebindWorkspaceDraft(snapshot,preparation(['new-a','new-b']),[
    {fromPreparationItemId:'old-a',disposition:'REMAP',toPreparationItemId:'new-a',confirmedByUser:true},
    {fromPreparationItemId:'old-b',disposition:'REMAP',toPreparationItemId:'new-b',confirmedByUser:true},
  ]);
  assert.deepEqual(result.draft.links.map(x=>x.preparationItemId),['new-a','new-b']);
  assert.equal(result.draft.researchNotes?.[0]?.preparationItemId,'new-a');
  assert.deepEqual(result.draft.analysis?.options[0]?.preparationItemIds,['new-a','new-b']);
  assert.equal(result.draft.options[0]?.text.title,'Title');
  assert.equal(result.draft.scenarios?.[0]?.id,'scenario');
  assert.equal(result.reviewCarryForward,false);
  assert.ok(result.issues.every(issue=>issue.code==='RECONFIRM_REQUIRED'));
  assert.equal(contentHash(snapshot),before);
});

test('keeps removed preparation references as explicit issues without deleting options or scenarios',()=>{
  const result=rebindWorkspaceDraft(snapshot,preparation(['new-a']),[
    {fromPreparationItemId:'old-a',disposition:'REMAP',toPreparationItemId:'new-a',confirmedByUser:true},
    {fromPreparationItemId:'old-b',disposition:'KEEP_UNLINKED',toPreparationItemId:null,confirmedByUser:true},
  ]);
  assert.deepEqual(result.draft.links.map(x=>x.preparationItemId),['new-a']);
  assert.deepEqual(result.draft.analysis?.options[0]?.preparationItemIds,['new-a']);
  assert.equal(result.draft.options.length,1);assert.equal(result.draft.scenarios?.length,1);
  assert.equal(result.issues.find(x=>x.fromPreparationItemId==='old-b')?.code,'UNLINKED');
});

test('rejects automatic identity matching and invalid or duplicate human mappings',()=>{
  assert.throws(()=>rebindWorkspaceDraft(snapshot,preparation(['old-a','old-b']),[]),/Explicit mapping/);
  assert.throws(()=>rebindWorkspaceDraft(snapshot,preparation(['new-a']),[
    {fromPreparationItemId:'old-a',disposition:'REMAP',toPreparationItemId:'new-a',confirmedByUser:true},
    {fromPreparationItemId:'old-a',disposition:'REMAP',toPreparationItemId:'new-a',confirmedByUser:true},
  ]),/Duplicate/);
  assert.throws(()=>rebindWorkspaceDraft(snapshot,preparation(['new-a']),[
    {fromPreparationItemId:'old-a',disposition:'REMAP',toPreparationItemId:'absent',confirmedByUser:true},
    {fromPreparationItemId:'old-b',disposition:'EXCLUDE',toPreparationItemId:null,confirmedByUser:true},
  ]),/Unknown/);
  assert.throws(()=>rebindWorkspaceDraft(snapshot,preparation(['new-a']),[
    {fromPreparationItemId:'old-a',disposition:'REMAP',toPreparationItemId:'new-a',confirmedByUser:true},
    {fromPreparationItemId:'old-b',disposition:'REMAP',toPreparationItemId:'new-a',confirmedByUser:true},
  ]),/Many-to-one/);
});
