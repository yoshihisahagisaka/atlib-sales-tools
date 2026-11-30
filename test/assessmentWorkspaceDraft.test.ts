import test from 'node:test';
import assert from 'node:assert/strict';
import {buildWorkspaceSnapshot,workspaceWriteSchema,type WorkspaceDraft,type WorkspaceWrite} from '../src/domain/paidAssessmentWorkspaceDraft';
import {buildWorkspaceReviewPreparation} from '../src/domain/paidAssessmentWorkspaceReviewPreparation';
import {buildAnnualBudgetPreview} from '../src/domain/paidAssessmentAnnualBudgetPreview';
import {loadWorkPatternSeed} from '../src/domain/paidAssessmentWorkTool';
import {AssessmentWorkspaceDraftRepo,WorkspaceDraftError} from '../src/services/assessmentWorkspaceDraftRepo';
import type {PreparationSelectionView,PaidAssessmentPreparationSelectionRepo} from '../src/services/paidAssessmentPreparationSelectionRepo';
import type {PoolClient} from 'pg';
import {contentHash} from '../src/domain/diagnosisReport';
const caseId='1a111111-1111-4111-8111-111111111111',selectionId='2a222222-2222-4222-8222-222222222222';
const source={kind:'CUSTOMER_STATEMENT' as const,id:'source',version:1};
const view:PreparationSelectionView={
  saved:{id:selectionId,sourceCaseId:caseId,handoffId:'handoff',version:2,selection:{futureEntryIndex:0,candidates:[]},selectionHash:'a'.repeat(64),createdByUserId:'synthetic',createdAt:'2026-11-29T00:00:00Z'},
  preparation:{caseId,sourceRefs:{decision:{id:'decision',version:1,contextHash:'a'.repeat(64)},report:{id:'report',version:1,contentHash:'b'.repeat(64),approvalSnapshotHash:'c'.repeat(64)}},future:{statement:'Future',source},confirmed:[],toConfirm:[{id:'item',area:'OPERATION',topic:'入退社',purpose:'確認する',state:'UNKNOWN',source}],unknownWithoutAction:[]},agenda:null
};
const pattern={...loadWorkPatternSeed()[0]!,status:'REVIEWED' as const};
const draft:WorkspaceDraft={links:[{preparationItemId:'item',targetKey:pattern.targetKey}],options:[{
  id:'draft-1',targetKey:pattern.targetKey,patternRef:{id:pattern.id,revision:pattern.revision},area:pattern.area,lens:pattern.lenses[0]!,timing:'EARLY',
  text:{...pattern.text,title:'編集済み'},why:'',initialYen:null,monthlyYen:0,taxBasis:'EXCLUDING_TAX',basis:'',
  budgetLines:[{id:'line-1',catalogId:'RESEARCH-01',name:'調査',initialYen:null,monthlyYen:0}]
}]};
const write:WorkspaceWrite={selectionId,selectionVersion:2,expectedVersion:0,draft};
test('workspace captures editable text, original pattern revision and incomplete cost lines',()=>{
  const result=buildWorkspaceSnapshot(draft,view.preparation!,[pattern]);
  assert.equal(result.draft.options[0]!.text.title,'編集済み');
  assert.equal(result.patterns[0]!.text.title,pattern.text.title);
  assert.equal(result.draft.options[0]!.budgetLines[0]!.initialYen,null);
  assert.equal(result.draft.options[0]!.monthlyYen,0);
  const changed={...pattern,revision:2,text:{...pattern.text,title:'新しい文言'}};
  assert.deepEqual(buildWorkspaceSnapshot(draft,view.preparation!,[changed],result.patterns),result);
  assert.throws(()=>buildWorkspaceSnapshot(draft,view.preparation!,[changed]),/stale pattern/);
  assert.equal(view.preparation!.toConfirm[0]!.state,'UNKNOWN');
});
test('free entry remains incomplete and duplicate IDs or unknown links are rejected',()=>{
  const item=draft.options[0]!;
  const free={...item,patternRef:null,area:null,lens:null,timing:null,text:{title:'',description:'',expectedChange:'',verificationApproach:'',conditions:'',risks:''}};
  assert.deepEqual(buildWorkspaceSnapshot({links:[],options:[free]},view.preparation!,[]).patterns,[]);
  assert.throws(()=>buildWorkspaceSnapshot({...draft,options:[item,item]},view.preparation!,[pattern]),/Duplicate option/);
  assert.throws(()=>buildWorkspaceSnapshot({...draft,links:[{preparationItemId:'foreign',targetKey:pattern.targetKey}]},view.preparation!,[pattern]));
  assert.throws(()=>buildWorkspaceSnapshot({...draft,options:[{...item,budgetLines:[item.budgetLines[0]!,item.budgetLines[0]!]}]},view.preparation!,[pattern]),/Duplicate budget/);
  assert.equal(workspaceWriteSchema.safeParse({...write,draft:{...draft,options:[{...item,initialYen:-1}]}}).success,false);
});
test('repository candidate preserves revision and rejects stale writes under supplied case transaction',async()=>{
  type StoredRow={source_case_id:string;handoff_id:string;selection_id:string;selection_version:number;version:number;draft_json:unknown;draft_hash:string};
  let row:StoredRow|undefined;
  let inserts=0;
  // This is a contract fake, not a PostgreSQL or lock rehearsal.
  const client={query:async(sql:string,params:unknown[])=>{
    if(sql.startsWith('SELECT'))return {rows:row?[row]:[]};
    if(sql.startsWith('INSERT')){
      inserts++;row={source_case_id:String(params[1]),handoff_id:String(params[2]),selection_id:String(params[3]),selection_version:Number(params[4]),version:Number(params[5]),draft_json:JSON.parse(String(params[6])),draft_hash:String(params[7])};return {rows:[row]};
    }
    throw Error('unexpected SQL');
  }} as unknown as PoolClient;
  const preparation:Pick<PaidAssessmentPreparationSelectionRepo,'withLockedLatest'>={
    withLockedLatest:async(_case,_actor,run)=>run(client,view)
  };
  const repo=new AssessmentWorkspaceDraftRepo(preparation,{list:async()=>[pattern]});
  assert.equal(await repo.latest(caseId,'staff'),null);
  const first=await repo.save(caseId,'staff',write);
  assert.equal(first.version,1);assert.deepEqual(await repo.latest(caseId,'staff'),first);
  assert.equal((await repo.save(caseId,'staff',{...write,expectedVersion:1})).version,1);
  assert.equal(inserts,1);
  const withScenario:WorkspaceWrite={...write,expectedVersion:1,draft:{...draft,scenarios:[{id:'s',title:'案A',sharedCostsReviewed:false,allocations:[{optionId:'draft-1',runningMonths:[0,null,12]}]}]}};
  const second=await repo.save(caseId,'staff',withScenario);
  assert.equal(second.version,2);assert.deepEqual((await repo.latest(caseId,'staff'))!.snapshot.draft.scenarios,withScenario.draft.scenarios);
  assert.equal((await repo.save(caseId,'staff',{...withScenario,expectedVersion:2})).version,2);
  assert.equal(inserts,2);
  await assert.rejects(repo.save(caseId,'staff',write),(e:unknown)=>e instanceof WorkspaceDraftError&&e.code==='WORKSPACE_VERSION_CONFLICT');
  await assert.rejects(repo.save(caseId,'staff',{...write,selectionVersion:1,expectedVersion:1}),(e:unknown)=>e instanceof WorkspaceDraftError&&e.code==='PREPARATION_STALE');
  const stored=():StoredRow=>{if(!row)throw Error('missing fake row');return row;};
  assert.equal(stored().draft_hash,contentHash(second.snapshot));
  stored().draft_hash='0'.repeat(64);
  await assert.rejects(repo.latest(caseId,'staff'),(e:unknown)=>e instanceof WorkspaceDraftError&&e.code==='WORKSPACE_INTEGRITY_MISMATCH');
});

test('legacy workspace snapshots retain their exact shape and hash without scenario defaults',()=>{
  const legacy=buildWorkspaceSnapshot(draft,view.preparation!,[pattern]);
  assert.equal(Object.prototype.hasOwnProperty.call(legacy.draft,'scenarios'),false);
  const raw=JSON.parse(JSON.stringify(legacy));
  const roundTrip=buildWorkspaceSnapshot(raw.draft,view.preparation!,[],raw.patterns);
  assert.equal(contentHash(roundTrip),contentHash(legacy));
  assert.deepEqual(roundTrip,legacy);
});
test('scenario draft preserves explicit zero, unknown months, incomplete alternatives and recalculates without storing totals',()=>{
  const input:WorkspaceDraft={...draft,options:[{...draft.options[0]!,initialYen:400000,monthlyYen:20000,basis:'synthetic'}],
    scenarios:[{id:'s',title:'案A',sharedCostsReviewed:true,allocations:[{optionId:'draft-1',runningMonths:[6,12,0]}]},
      {id:'unfinished',title:'',sharedCostsReviewed:false,allocations:[]}]};
  const snap=buildWorkspaceSnapshot(input,view.preparation!,[pattern]);
  assert.deepEqual(snap.draft.scenarios,input.scenarios);
  const preview=buildAnnualBudgetPreview({options:snap.draft.options.map(({id,timing,initialYen,monthlyYen,taxBasis,basis})=>({id,timing,initialYen,monthlyYen,taxBasis,basis})),scenarios:[snap.draft.scenarios![0]!]});
  assert.equal(preview.scenarios[0]!.threeYearYen,760000);
  const unknown=structuredClone(input);unknown.scenarios![0]!.allocations[0]!.runningMonths[1]=null;
  assert.equal(buildWorkspaceSnapshot(unknown,view.preparation!,[pattern]).draft.scenarios![0]!.allocations[0]!.runningMonths[1],null);
  assert.equal(input.scenarios![0]!.allocations[0]!.runningMonths[1],12);
  assert.equal(workspaceWriteSchema.safeParse({...write,draft:{...input,scenarios:[{...input.scenarios![0]!,threeYearYen:1}]}}).success,false);
});
test('scenario persistence rejects dangling and duplicate refs and pre-start running costs',()=>{
  const scenario={id:'s',title:'案',sharedCostsReviewed:false,allocations:[{optionId:'draft-1',runningMonths:[1,0,null] as [number,number,null]}]};
  const verify=(d:WorkspaceDraft)=>buildWorkspaceSnapshot(d,view.preparation!,[pattern]);
  assert.throws(()=>verify({...draft,scenarios:[scenario,scenario]}),/Duplicate scenario ID/);
  assert.throws(()=>verify({...draft,scenarios:[{...scenario,allocations:[scenario.allocations[0]!,scenario.allocations[0]!]}]}),/Duplicate scenario option/);
  assert.throws(()=>verify({...draft,scenarios:[{...scenario,allocations:[{...scenario.allocations[0]!,optionId:'foreign'}]}]}),/Unknown scenario option/);
  assert.throws(()=>verify({...draft,options:[{...draft.options[0]!,timing:'YEAR_2'}],scenarios:[scenario]}),/Running costs before planned start/);
});

test('research notes stay linked to preparation items and do not promote source states',()=>{
  const note={preparationItemId:'item',progress:'ORGANIZED' as const,summary:'架空のヒアリング記録',
    referenceNote:'資料A p.2',gapMemo:'管理手順を比較する',nextCheck:'対象範囲を確認'};
  const input:WorkspaceDraft={...draft,researchNotes:[note]};
  const before=contentHash(view.preparation);
  const snap=buildWorkspaceSnapshot(input,view.preparation!,[pattern]);
  assert.deepEqual(snap.draft.researchNotes,[note]);
  assert.equal(view.preparation!.toConfirm[0]!.state,'UNKNOWN');
  assert.equal(contentHash(view.preparation),before);
  const detached=structuredClone(input);detached.researchNotes![0]!.summary='変更';
  assert.notEqual(snap.draft.researchNotes![0]!.summary,detached.researchNotes![0]!.summary);
  const legacy=buildWorkspaceSnapshot(draft,view.preparation!,[pattern]);
  assert.equal(Object.prototype.hasOwnProperty.call(legacy.draft,'researchNotes'),false);
  assert.equal(contentHash(legacy),contentHash(buildWorkspaceSnapshot(JSON.parse(JSON.stringify(legacy.draft)),view.preparation!,[],legacy.patterns)));
});
test('reject orphan or duplicate research notes and any attempted verification or authority field',()=>{
  const note={preparationItemId:'item',progress:'COLLECTING' as const,summary:'',referenceNote:'',gapMemo:'',nextCheck:''};
  assert.throws(()=>buildWorkspaceSnapshot({...draft,researchNotes:[{...note,preparationItemId:'foreign'}]},view.preparation!,[pattern]),/Unknown research item/);
  assert.throws(()=>buildWorkspaceSnapshot({...draft,researchNotes:[note,note]},view.preparation!,[pattern]),/Duplicate research item/);
  for(const forged of [{...note,state:'VERIFIED_REFERENCE'},{...note,source:{kind:'CORE_VERIFIED_REFERENCE',id:'fake',version:1}},{...note,progress:'VERIFIED'}]){
    assert.equal(workspaceWriteSchema.safeParse({...write,draft:{...draft,researchNotes:[forged]}}).success,false);
  }
});

function analysisFixture():WorkspaceDraft{
  const year={theme:'整備',expectedState:'運用を標準化',reassessment:'年度末に確認'};
  return {...structuredClone(draft),options:[{...draft.options[0]!,why:'顧客の負荷を減らす'}],
    researchNotes:[{preparationItemId:'item',progress:'ORGANIZED',summary:'架空の調査記録',referenceNote:'資料A',gapMemo:'手順の差分を確認する',nextCheck:'追加調査'}],
    scenarios:[{id:'s',title:'段階改善',sharedCostsReviewed:false,allocations:[{optionId:'draft-1',runningMonths:[null,null,null]}]}],
    analysis:{options:[{optionId:'draft-1',preparationItemIds:['item'],causeHypothesis:'原因仮説',remainingAssumptions:''}],
      scenarios:[{scenarioId:'s',priority:'運用を安定化',rationale:'段階的に進める',expectedDirection:'負荷を低減',tradeoffs:'移行負担',years:[{...year},{...year},{...year}]}]}};
}
test('analysis inputs roundtrip and legacy snapshots retain original optional-field shape',()=>{
  const input=analysisFixture(),snap=buildWorkspaceSnapshot(input,view.preparation!,[pattern]);
  assert.deepEqual(snap.draft.analysis,input.analysis);
  assert.equal(contentHash(snap),contentHash(buildWorkspaceSnapshot(JSON.parse(JSON.stringify(snap.draft)),view.preparation!,[],snap.patterns)));
  const legacy=buildWorkspaceSnapshot(draft,view.preparation!,[pattern]);
  assert.equal(Object.prototype.hasOwnProperty.call(legacy.draft,'analysis'),false);
  assert.equal(contentHash(legacy),contentHash(buildWorkspaceSnapshot(JSON.parse(JSON.stringify(legacy.draft)),view.preparation!,[],legacy.patterns)));
});
test('even an original verified reference cannot authenticate later working notes; existing ACT gate blocks',()=>{
  const prep=structuredClone(view.preparation!);
  prep.confirmed=[{...prep.toConfirm[0]!,state:'VERIFIED_REFERENCE',source:{kind:'CORE_VERIFIED_REFERENCE',id:'synthetic-core',version:1}}];prep.toConfirm=[];
  const input=analysisFixture(),snap=buildWorkspaceSnapshot(input,prep,[pattern]);
  const before=contentHash(snap),result=buildWorkspaceReviewPreparation(snap,prep);
  assert.equal(result.customerReleaseAllowed,false);
  assert.equal(result.options[0]!.linked[0]!.originalState,'VERIFIED_REFERENCE');
  assert.equal(result.options[0]!.reviewState,'BLOCKED_BY_GAP_EVIDENCE');
  assert.deepEqual(result.options[0]!.issues,['EVIDENCE_REVIEW_REQUIRED']);
  assert.deepEqual(result.scenarios[0]!.issues,['ACT_REVIEW_REQUIRED','EVIDENCE_REVIEW_REQUIRED']);
  assert.equal(contentHash(snap),before);
  const incomplete=analysisFixture();incomplete.analysis!.options[0]!.preparationItemIds=[];
  incomplete.analysis!.scenarios[0]!.years[1]!.theme='';
  const check=buildWorkspaceReviewPreparation(buildWorkspaceSnapshot(incomplete,prep,[pattern]),prep);
  assert.equal(check.options[0]!.reviewState,'NOT_REVIEWED');
  assert.ok(check.options[0]!.issues.includes('SOURCE_LINK_REQUIRED'));
  assert.ok(check.scenarios[0]!.issues.includes('ANNUAL_TEXT_REQUIRED'));
});
test('analysis rejects foreign and duplicate references and any asserted review state',()=>{
  const input=analysisFixture(),verify=(value:WorkspaceDraft)=>buildWorkspaceSnapshot(value,view.preparation!,[pattern]);
  const foreign=structuredClone(input);foreign.analysis!.options[0]!.preparationItemIds=['foreign'];
  assert.throws(()=>verify(foreign),/Unknown analysis source/);
  const duplicate=structuredClone(input);duplicate.analysis!.options[0]!.preparationItemIds=['item','item'];
  assert.throws(()=>verify(duplicate),/Duplicate analysis source/);
  const orphan=structuredClone(input);orphan.analysis!.scenarios[0]!.scenarioId='foreign';
  assert.throws(()=>verify(orphan),/Unknown analysis scenario/);
  const option=input.analysis!.options[0]!;
  assert.equal(workspaceWriteSchema.safeParse({...write,draft:{...input,analysis:{...input.analysis,options:[{...option,reviewState:'REVIEWABLE'}]}}}).success,false);
});

test('workspace resume target is optional, validated and does not change legacy snapshots',()=>{
  const legacy=buildWorkspaceSnapshot(draft,view.preparation!,[pattern]);
  assert.equal(Object.prototype.hasOwnProperty.call(legacy.draft,'viewTarget'),false);
  const next=buildWorkspaceSnapshot({...draft,viewTarget:'IDENTITY'},view.preparation!,[pattern]);
  assert.equal(next.draft.viewTarget,'IDENTITY');
  assert.deepEqual(buildWorkspaceSnapshot(JSON.parse(JSON.stringify(next.draft)),view.preparation!,[],next.patterns),next);
  assert.equal(workspaceWriteSchema.safeParse({...write,draft:{...draft,viewTarget:'invalid'}}).success,false);
});
