import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import '../src/middleware/staffAuth';
import type { AddressInfo } from 'node:net';
import { createAdminAssessmentWorkMasterRouter } from '../src/routes/adminAssessmentWorkMaster';
import { loadWorkPatternSeed, type WorkPattern } from '../src/domain/paidAssessmentWorkTool';
import { masterWriteSchema, WorkMasterError, type AssessmentWorkMasterStore, type MasterWrite } from '../src/services/assessmentWorkMasterRepo';
test('master API editor permission and draft-only consultant filtering',async()=>{
  const seed=loadWorkPatternSeed();
  const reviewed={...seed[0]!,status:'REVIEWED' as const};
  const writes:MasterWrite[]=[];
  const repo:AssessmentWorkMasterStore={list:async()=>[reviewed,...seed.slice(1)],save:async(id,write)=>{
    writes.push(write);if(write.expectedRevision!==1)throw new WorkMasterError(409,'MASTER_REVISION_CONFLICT');
    return {...write.pattern,id,revision:2} as WorkPattern;
  }};
  const app=express();app.use(express.json());app.use((req,_res,next)=>{req.staffEmail=req.get('x-test-staff')||undefined;next();});
  app.use('/master',createAdminAssessmentWorkMasterRouter(repo,new Set(['editor@example.test'])));
  const server=app.listen(0,'127.0.0.1');
  try{
    if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/master';
    assert.equal((await fetch(url+'/patterns')).status,401);
    const ordinary={'x-test-staff':'staff@example.test'};
    const data=await (await fetch(url+'/patterns',{headers:ordinary})).json() as {patterns:WorkPattern[]};
    assert.equal(data.patterns.length,1);assert.equal(data.patterns[0]!.id,reviewed.id);
    assert.equal((await fetch(url,{headers:ordinary})).status,403);
    const editor={'x-test-staff':'editor@example.test'};
    assert.equal((await fetch(url,{headers:editor})).status,200);
    const {id,revision,...pattern}=reviewed;const payload={expectedRevision:revision,pattern};
    assert.ok(masterWriteSchema.safeParse(payload).success);
    const write=(headers:Record<string,string>,body:unknown)=>fetch(url+'/'+id+'/revisions',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
    assert.equal((await write(editor,payload)).status,403);
    assert.equal((await write({...ordinary,'x-assessment-work-master':'1'},payload)).status,403);
    assert.equal((await write({...editor,'x-assessment-work-master':'1'},{...payload,expectedRevision:0})).status,409);
    assert.equal((await write({...editor,'x-assessment-work-master':'1'},payload)).status,201);
    assert.equal(writes.length,2);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
