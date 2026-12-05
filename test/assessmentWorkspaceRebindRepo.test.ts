import test from 'node:test';
import assert from 'node:assert/strict';
import type {PoolClient} from 'pg';
import {contentHash} from '../src/domain/diagnosisReport';
import type {WorkspaceSnapshot} from '../src/domain/paidAssessmentWorkspaceDraft';
import {AssessmentWorkspaceDraftRepo,WorkspaceDraftError} from '../src/services/assessmentWorkspaceDraftRepo';
import type {PaidAssessmentPreparationSelectionRepo,PreparationSelectionView} from '../src/services/paidAssessmentPreparationSelectionRepo';

const caseId='11111111-1111-4111-8111-111111111111';
const oldSelection='22222222-2222-4222-8222-222222222222',newSelection='33333333-3333-4333-8333-333333333333';
const source={kind:'CUSTOMER_STATEMENT' as const,id:'source',version:1};
const oldSnapshot:WorkspaceSnapshot={patterns:[],draft:{links:[{preparationItemId:'old-note',targetKey:'IDENTITY'}],options:[],
  researchNotes:[{preparationItemId:'old-note',progress:'ORGANIZED',summary:'旧版で整理したメモ',referenceNote:'資料A',gapMemo:'未確認',nextCheck:'再確認'}]}};
const view:PreparationSelectionView={saved:{id:newSelection,sourceCaseId:caseId,handoffId:'handoff',version:2,selection:{futureEntryIndex:0,candidates:[]},selectionHash:'a'.repeat(64),createdByUserId:'staff',createdAt:'2026-12-04T00:00:00Z'},
  preparation:{caseId,sourceRefs:{decision:{id:'decision',version:1,contextHash:'a'.repeat(64)},report:{id:'report',version:1,contentHash:'b'.repeat(64),approvalSnapshotHash:'c'.repeat(64)}},future:{statement:'Future',source},confirmed:[],toConfirm:[{id:'new-note',area:'OPERATION',topic:'入退社管理',purpose:'手順と証跡を再確認',state:'UNKNOWN',source}],unknownWithoutAction:[]},agenda:null};
const historyRecord=(analysisReferences:Array<{optionId:string;preparationItemId:string}>=[])=>({
  from:{selectionId:oldSelection,selectionVersion:1,workspaceVersion:1,snapshotHash:'1'.repeat(64)},
  to:{selectionId:newSelection,selectionVersion:2,preparationHash:'2'.repeat(64)},actor:'reviewer@example.test',recordedAt:'2026-12-04T01:02:03.000Z',
  mappings:[],issues:[],detached:{links:[],researchNotes:[],analysisReferences},
});

test('repository appends auditable rebind history and retains detached notes without trusting client actor or time',async()=>{
  type Row={source_case_id:string;handoff_id:string;selection_id:string;selection_version:number;version:number;draft_json:unknown;draft_hash:string};
  let row:Row={source_case_id:caseId,handoff_id:'handoff',selection_id:oldSelection,selection_version:1,version:4,draft_json:oldSnapshot,draft_hash:contentHash(oldSnapshot)};
  const client={query:async(sql:string,params?:unknown[])=>{
    if(sql==='SELECT now() AS now')return {rows:[{now:'2026-12-04T01:02:03.000Z'}]};
    if(sql.startsWith('SELECT'))return {rows:[row]};
    if(sql.startsWith('INSERT')){row={source_case_id:String(params![1]),handoff_id:String(params![2]),selection_id:String(params![3]),selection_version:Number(params![4]),version:Number(params![5]),draft_json:JSON.parse(String(params![6])),draft_hash:String(params![7])};return {rows:[row]};}
    throw Error('unexpected SQL');
  }} as unknown as PoolClient;
  const preparation:Pick<PaidAssessmentPreparationSelectionRepo,'withLockedLatest'>={withLockedLatest:async(_case,_actor,run)=>run(client,view)};
  const repo=new AssessmentWorkspaceDraftRepo(preparation,{list:async()=>[]});
  const candidate=await repo.rebindCandidate(caseId,'reviewer@example.test');
  assert.equal(candidate?.priorItems[0]?.summary,'旧版で整理したメモ');
  assert.equal(candidate?.currentPreparationItems[0]?.topic,'入退社管理');
  const result=await repo.rebind(caseId,'reviewer@example.test',{selectionId:newSelection,selectionVersion:2,expectedVersion:4,mappings:[
    {fromPreparationItemId:'old-note',disposition:'KEEP_UNLINKED',toPreparationItemId:null,confirmedByUser:true},
  ]});
  const record=result.saved.snapshot.rebindHistory?.[0];
  assert.equal(result.saved.version,5);assert.equal(record?.actor,'reviewer@example.test');assert.equal(record?.recordedAt,'2026-12-04T01:02:03.000Z');
  assert.equal(record?.from.workspaceVersion,4);assert.equal(record?.to.selectionVersion,2);
  assert.equal(record?.detached.researchNotes[0]?.summary,'旧版で整理したメモ');
  assert.equal(result.reviewCarryForward,false);assert.equal(result.issues[0]?.code,'UNLINKED');
  const savedAgain=await repo.save(caseId,'reviewer@example.test',{selectionId:newSelection,selectionVersion:2,expectedVersion:5,draft:{...result.saved.snapshot.draft,viewTarget:'IDENTITY'}});
  assert.equal(savedAgain.version,6);assert.deepEqual(savedAgain.snapshot.rebindHistory,result.saved.snapshot.rebindHistory);
  await assert.rejects(repo.rebind(caseId,'reviewer@example.test',{selectionId:newSelection,selectionVersion:2,expectedVersion:4,mappings:[]}),
    (error:unknown)=>error instanceof WorkspaceDraftError&&error.code==='WORKSPACE_VERSION_CONFLICT');
});

test('decodes legacy history with more than 100 detached analysis references without changing its content hash',async()=>{
  const refs=Array.from({length:101},(_,index)=>({optionId:'option-'+index,preparationItemId:'item-'+index}));
  const snapshot:WorkspaceSnapshot={...structuredClone(oldSnapshot),rebindHistory:[historyRecord(refs)]};
  const hash=contentHash(snapshot);
  const row={source_case_id:caseId,handoff_id:'handoff',selection_id:newSelection,selection_version:2,version:5,draft_json:snapshot,draft_hash:hash};
  const client={query:async()=>({rows:[row]})} as unknown as PoolClient;
  const preparation:Pick<PaidAssessmentPreparationSelectionRepo,'withLockedLatest'>={withLockedLatest:async(_case,_actor,run)=>run(client,view)};
  const saved=await new AssessmentWorkspaceDraftRepo(preparation,{list:async()=>[]}).latest(caseId,'reviewer@example.test');
  assert.equal(saved?.snapshot.rebindHistory?.[0]?.detached.analysisReferences.length,101);
  assert.equal(contentHash(saved!.snapshot),hash);
});

test('validates complete history before insert and leaves the transaction to roll back on history overflow',async()=>{
  const snapshot:WorkspaceSnapshot={...structuredClone(oldSnapshot),rebindHistory:Array.from({length:100},()=>historyRecord())};
  const row={source_case_id:caseId,handoff_id:'handoff',selection_id:oldSelection,selection_version:1,version:4,draft_json:snapshot,draft_hash:contentHash(snapshot)};
  let inserts=0;
  const client={query:async(sql:string)=>{
    if(sql==='SELECT now() AS now')return {rows:[{now:'2026-12-04T01:02:03.000Z'}]};
    if(sql.startsWith('SELECT'))return {rows:[row]};
    if(sql.startsWith('INSERT')){inserts++;return {rows:[]};}
    throw Error('unexpected SQL');
  }} as unknown as PoolClient;
  let rolledBack=false;
  const preparation:Pick<PaidAssessmentPreparationSelectionRepo,'withLockedLatest'>={withLockedLatest:async(_case,_actor,run)=>{
    try{return await run(client,view);}catch(error){rolledBack=true;throw error;}
  }};
  const repo=new AssessmentWorkspaceDraftRepo(preparation,{list:async()=>[]});
  await assert.rejects(repo.rebind(caseId,'reviewer@example.test',{selectionId:newSelection,selectionVersion:2,expectedVersion:4,mappings:[
    {fromPreparationItemId:'old-note',disposition:'KEEP_UNLINKED',toPreparationItemId:null,confirmedByUser:true},
  ]}),(error:unknown)=>error instanceof WorkspaceDraftError&&error.code==='INVALID_WORKSPACE_SNAPSHOT');
  assert.equal(inserts,0);assert.equal(rolledBack,true);
});
