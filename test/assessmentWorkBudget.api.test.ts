import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type {AddressInfo} from 'node:net';
import '../src/middleware/staffAuth';
import {createAdminAssessmentBudgetRouter} from '../src/routes/adminAssessmentBudget';
test('budget preview API requires staff and rejects invalid payloads without persisting',async()=>{
  const app=express();app.use(express.json());
  app.use((req,_res,next)=>{if(req.get('x-test-staff')==='yes')req.staffEmail='staff@example.test';next();});
  app.use('/budget',createAdminAssessmentBudgetRouter());
  const server=app.listen(0,'127.0.0.1');
  try{
    if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/budget';
    assert.equal((await fetch(url+'/catalog')).status,401);
    const headers={'x-test-staff':'yes','Content-Type':'application/json'};
    const catalog=await fetch(url+'/catalog',{headers});assert.equal(catalog.status,200);
    assert.equal(catalog.headers.get('cache-control'),'no-store');
    const data=await catalog.json() as {groups:{items:unknown[]}[]};
    assert.equal(data.groups.reduce((n,g)=>n+g.items.length,0),34);
    const post=(body:unknown)=>fetch(url+'/calculate',{method:'POST',headers,body:JSON.stringify(body)});
    assert.equal((await post({})).status,400);
    const input={title:'synthetic',taxBasis:'EXCLUDING_TAX',firstYearMonths:12,lines:[{id:'x',catalogId:null,name:'manual',initialYen:100,monthlyYen:20}]};
    const res=await post(input);assert.equal(res.status,200);
    const result=await res.json() as {budget:{firstYearYen:number;kind:string}};
    assert.equal(result.budget.firstYearYen,340);assert.equal(result.budget.kind,'BUDGET_ESTIMATE_NOT_QUOTE');
    assert.equal((await post({...input,lines:[{...input.lines[0],monthlyYen:-1}]})).status,400);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
