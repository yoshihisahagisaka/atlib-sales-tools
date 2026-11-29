import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type {AddressInfo} from 'node:net';
import '../src/middleware/staffAuth';
import {createAdminAssessmentWorkspaceRouter} from '../src/routes/adminAssessmentWorkspace';
import {buildWorkspaceSnapshot} from '../src/domain/paidAssessmentWorkspaceDraft';
import {loadWorkPatternSeed} from '../src/domain/paidAssessmentWorkTool';
import type {PreparationSelectionView} from '../src/services/paidAssessmentPreparationSelectionRepo';
const caseId='1a111111-1111-4111-8111-111111111111',selectionId='2a222222-2222-4222-8222-222222222222';
test('workspace exposes only eligible prepared context, reviewed patterns and explicit source links',async()=>{
  const source={kind:'CUSTOMER_STATEMENT' as const,id:'source',version:1};
  const view:PreparationSelectionView={
    saved:{id:selectionId,sourceCaseId:caseId,handoffId:'handoff',version:2,selection:{futureEntryIndex:0,candidates:[]},selectionHash:'a'.repeat(64),createdByUserId:'synthetic',createdAt:'2026-11-29T00:00:00Z'},
    preparation:{caseId,sourceRefs:{decision:{id:'decision',version:1,contextHash:'a'.repeat(64)},report:{id:'report',version:1,contentHash:'b'.repeat(64),approvalSnapshotHash:'c'.repeat(64)}},future:{statement:'Future',source},confirmed:[],toConfirm:[{id:'item',area:'OPERATION',topic:'入退社',purpose:'確認する',state:'UNKNOWN',source,confirmation:{question:'手順はありますか'}}],unknownWithoutAction:[]},
    agenda:null,customerLabel:'Synthetic Output Company',
  };
  let current:PreparationSelectionView=view;
  const seed=loadWorkPatternSeed();
  const reviewed={...seed[0]!,status:'REVIEWED' as const};
  const app=express();app.use(express.json());app.use((req,_res,next)=>{if(req.get('x-test-staff')==='yes')req.staffEmail='staff@example.test';next();});
  app.use('/work',createAdminAssessmentWorkspaceRouter({latest:async(id,actor)=>{assert.equal(id,caseId);assert.equal(actor,'staff@example.test');return current;}},{list:async()=>[reviewed,...seed.slice(1)]},{
    latest:async(id,actor)=>{assert.equal(id,caseId);assert.equal(actor,'staff@example.test');return {version:3,selectionId,selectionVersion:2,
      snapshot:buildWorkspaceSnapshot({links:[],options:[]},view.preparation!,[])};},
    save:async()=>{throw Error('unexpected write');}
  }));
  const server=app.listen(0,'127.0.0.1');
  try{
    if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/work/'+caseId;
    assert.equal((await fetch(url+'/context')).status,401);
    const headers={'x-test-staff':'yes','Content-Type':'application/json'};
    const response=await fetch(url+'/context',{headers});assert.equal(response.status,200);
    const data=await response.json() as {kind:string;patterns:{id:string}[];preparation:PreparationSelectionView['preparation'];budgetCatalog:{items:unknown[]}[]};
    assert.equal(data.kind,'UNSAVED_INTERNAL_WORKSPACE_PREVIEW');assert.equal(data.patterns.length,1);assert.equal(data.patterns[0]!.id,reviewed.id);
    assert.equal(data.preparation!.toConfirm[0]!.state,'UNKNOWN');assert.equal(data.budgetCatalog.reduce((n,g)=>n+g.items.length,0),34);
    const post=(body:unknown)=>fetch(url+'/themes',{method:'POST',headers,body:JSON.stringify(body)});
    const body={selectionId,selectionVersion:2,links:[{preparationItemId:'item',targetKey:'IDENTITY'}]};
    const ok=await post(body);assert.equal(ok.status,200);
    const result=await ok.json() as {themes:{targetKey:string;items:{state:string}[]}[]};
    assert.equal(result.themes[0]!.targetKey,'IDENTITY');assert.equal(result.themes[0]!.items[0]!.state,'UNKNOWN');
    assert.equal((await post({...body,selectionVersion:1})).status,409);
    assert.equal((await post({...body,links:[{preparationItemId:'absent',targetKey:'IDENTITY'}]})).status,400);
    const previewBody={selectionId,selectionVersion:2,input:{options:[{id:'a',timing:'EARLY',initialYen:100,monthlyYen:10,taxBasis:'EXCLUDING_TAX',basis:'synthetic'}],scenarios:[{id:'s',title:'S',sharedCostsReviewed:true,allocations:[{optionId:'a',runningMonths:[6,12,12]}]}]}};
    const budgetPost=(payload:unknown,authorized=true)=>fetch(url+'/annual-budget-preview',{method:'POST',headers:authorized?headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    assert.equal((await budgetPost(previewBody,false)).status,401);
    const previewResponse=await budgetPost(previewBody);assert.equal(previewResponse.status,200);
    const previewData=await previewResponse.json() as {preview:{kind:string;scenarios:{threeYearYen:number}[]}};
    assert.equal(previewData.preview.kind,'INTERNAL_BUDGET_PREVIEW_NOT_QUOTE');
    assert.equal(previewData.preview.scenarios[0]!.threeYearYen,400);
    assert.equal((await budgetPost({...previewBody,selectionVersion:1})).status,409);
    assert.equal((await budgetPost({...previewBody,input:{...previewBody.input,scenarios:[{...previewBody.input.scenarios[0],allocations:[{optionId:'foreign',runningMonths:[6,12,12]}]}]}})).status,400);
    const reviewBody={selectionId,selectionVersion:2,expectedVersion:3};
    const reviewPost=(payload:unknown,authorized=true)=>fetch(url+'/review-preparation',{method:'POST',headers:authorized?headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    assert.equal((await reviewPost(reviewBody,false)).status,401);
    const reviewResponse=await reviewPost(reviewBody);assert.equal(reviewResponse.status,200);
    const reviewData=await reviewResponse.json() as {version:number;review:{customerReleaseAllowed:boolean;options:unknown[]}};
    assert.equal(reviewData.version,3);assert.equal(reviewData.review.customerReleaseAllowed,false);assert.deepEqual(reviewData.review.options,[]);
    assert.equal((await reviewPost({...reviewBody,expectedVersion:2})).status,409);
    assert.equal((await reviewPost({...reviewBody,selectionVersion:1})).status,409);
    assert.equal((await reviewPost({...reviewBody,customerReleaseAllowed:true})).status,400);
    const outputBody={...reviewBody,format:'docx'};
    const outputPost=(payload:unknown,authorized=true,writeContext=true)=>fetch(url+'/internal-output',{
      method:'POST',headers:authorized?{...headers,...(writeContext?{'X-Assessment-Workspace':'1'}:{})}:{'Content-Type':'application/json'},
      body:JSON.stringify(payload)});
    assert.equal((await outputPost(outputBody,false)).status,401);
    assert.equal((await outputPost(outputBody,true,false)).status,403);
    assert.equal((await outputPost({...outputBody,expectedVersion:2})).status,409);
    assert.equal((await outputPost({...outputBody,customerReleaseAllowed:true})).status,400);
    for(const format of ['docx','pptx']){
      const out=await outputPost({...outputBody,format});
      assert.equal(out.status,200);assert.equal(out.headers.get('X-Assessment-Output-Status'),'INTERNAL_REVIEW_DRAFT');
      assert.equal(out.headers.get('X-Assessment-Workspace-Version'),'3');
      assert.equal(out.headers.get('Cache-Control'),'no-store');
      assert.equal(Buffer.from(await out.arrayBuffer()).subarray(0,2).toString(),'PK');
    }
    current={saved:null,preparation:null,agenda:null};
    assert.equal((await outputPost(outputBody)).status,409);
    assert.equal((await reviewPost(reviewBody)).status,409);
    assert.equal((await fetch(url+'/context',{headers})).status,409);
    assert.equal((await post(body)).status,409);
    assert.equal((await budgetPost(previewBody)).status,409);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
