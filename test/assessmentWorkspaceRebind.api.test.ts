import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type {AddressInfo} from 'node:net';
import '../src/middleware/staffAuth';
import {createAdminAssessmentWorkspaceRouter} from '../src/routes/adminAssessmentWorkspace';
import type {WorkspaceDraftStore} from '../src/services/assessmentWorkspaceDraftRepo';

const caseId='11111111-1111-4111-8111-111111111111',selectionId='22222222-2222-4222-8222-222222222222';
test('rebind API requires staff, same-site write context and explicit confirmed mapping',async()=>{
  let called=0;
  const saved={version:4,selectionId:'33333333-3333-4333-8333-333333333333',selectionVersion:1,snapshot:{patterns:[],draft:{links:[],options:[]}}};
  const drafts:WorkspaceDraftStore={latest:async()=>null,save:async()=>{throw Error('unexpected');},
    rebindCandidate:async()=>({saved,priorItems:[{id:'old-item',sections:['RESEARCH_NOTE'],summary:'memo'}],currentPreparationItems:[{id:'new-item',topic:'topic',purpose:'purpose',state:'NEEDS_CONFIRMATION'}]}),
    rebind:async(_case,_actor,input)=>{called++;assert.equal(input.mappings[0]?.confirmedByUser,true);return {saved:{...saved,version:5,selectionId,selectionVersion:2},issues:[],reviewCarryForward:false};}};
  const preparation={latest:async()=>({saved:{id:selectionId,sourceCaseId:caseId,handoffId:'handoff',version:2,selection:{futureEntryIndex:0,candidates:[]},selectionHash:'a'.repeat(64),createdByUserId:'staff',createdAt:'2026-12-03T00:00:00Z'},preparation:null,agenda:null})};
  const app=express();app.use(express.json());app.use((req,_res,next)=>{if(req.get('x-test-staff')==='yes')req.staffEmail='staff@example.test';next();});
  app.use('/work',createAdminAssessmentWorkspaceRouter(preparation,{list:async()=>[]},drafts));
  const server=app.listen(0,'127.0.0.1');if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/work/'+caseId+'/draft';
  try{
    assert.equal((await fetch(url+'/rebind-candidate')).status,401);
    const headers={'x-test-staff':'yes','Content-Type':'application/json'};
    const candidate=await fetch(url+'/rebind-candidate',{headers});assert.equal(candidate.status,200);
    const body={selectionId,selectionVersion:2,expectedVersion:4,mappings:[{fromPreparationItemId:'old-item',disposition:'REMAP',toPreparationItemId:'new-item',confirmedByUser:true}]};
    assert.equal((await fetch(url+'/rebind',{method:'POST',headers,body:JSON.stringify(body)})).status,403);
    assert.equal((await fetch(url+'/rebind',{method:'POST',headers:{...headers,'X-Assessment-Workspace':'1'},body:JSON.stringify({...body,mappings:[{...body.mappings[0],confirmedByUser:false}]})})).status,400);
    const response=await fetch(url+'/rebind',{method:'POST',headers:{...headers,'X-Assessment-Workspace':'1'},body:JSON.stringify(body)});
    assert.equal(response.status,201);assert.equal((await response.json() as {reviewCarryForward:boolean}).reviewCarryForward,false);assert.equal(called,1);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
