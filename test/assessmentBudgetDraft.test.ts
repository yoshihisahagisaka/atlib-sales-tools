import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type {AddressInfo} from 'node:net';
import type {Pool} from 'pg';
import '../src/middleware/staffAuth';
import {AssessmentBudgetDraftRepo,BudgetDraftError,type BudgetDraftStore,type SavedBudgetDraft} from '../src/services/assessmentBudgetDraftRepo';
import {createAdminAssessmentBudgetRouter} from '../src/routes/adminAssessmentBudget';
import type {BudgetInput} from '../src/domain/paidAssessmentBudget';
import {contentHash} from '../src/domain/diagnosisReport';
const input:BudgetInput={title:'架空予算',taxBasis:'EXCLUDING_TAX',firstYearMonths:6,lines:[{id:'a',catalogId:'RESEARCH-01',name:'調査',initialYen:0,monthlyYen:null}]};
const actor='staff@example.test';
test('standalone budget repository contract: owner isolation, revisions, duplicate, unknown and zero',async()=>{
  type Row={budget_id:string;version:number;owner_email:string;input_json:unknown;input_hash:string;copied_from_id:string|null;copied_from_version:number|null;created_at:string};
  const rows:Row[]=[];
  // Contract fake only: not a real transaction or ACL test.
  const query=async(sql:string,args:unknown[]=[])=>{
    if(sql.startsWith('INSERT')){
      const r:Row={budget_id:String(args[0]),version:Number(args[1]),owner_email:String(args[2]),input_json:JSON.parse(String(args[3])),input_hash:String(args[4]),copied_from_id:args[5]===null?null:String(args[5]),copied_from_version:args[6]===null?null:Number(args[6]),created_at:'2026-11-29T00:00:00Z'};
      rows.push(r);return {rows:[r]};
    }
    if(sql.includes('pg_advisory_xact_lock')||['BEGIN','COMMIT','ROLLBACK'].includes(sql))return {rows:[]};
    if(sql.includes('DISTINCT ON')){
      const latest=new Map<string,Row>();
      for(const r of rows.filter(r=>r.owner_email===args[0]))latest.set(r.budget_id,r);
      return {rows:[...latest.values()]};
    }
    if(sql.includes('WHERE owner_email=$1 AND budget_id=$2'))return {rows:rows.filter(r=>r.owner_email===args[0]&&r.budget_id===args[1]).sort((a,b)=>b.version-a.version).slice(0,1)};
    throw Error('unexpected SQL');
  };
  const pool={query,connect:async()=>({query,release(){}})} as unknown as Pool;
  const repo=new AssessmentBudgetDraftRepo(pool);
  const first=await repo.create(actor.toUpperCase(),input);
  assert.equal(first.version,1);assert.deepEqual(first.input,input);
  assert.equal(first.input.lines[0]!.initialYen,0);assert.equal(first.input.lines[0]!.monthlyYen,null);
  assert.equal((await repo.list(actor)).length,1);
  assert.equal((await repo.list('other@example.test')).length,0);
  await assert.rejects(repo.latest('other@example.test',first.id),(e:unknown)=>e instanceof BudgetDraftError&&e.status===404);
  await assert.rejects(repo.duplicate('other@example.test',first.id,1,'Other'),(e:unknown)=>e instanceof BudgetDraftError&&e.status===404);
  const same=await repo.save(actor,first.id,1,input);assert.equal(same.version,1);
  const second=await repo.save(actor,first.id,1,{...input,title:'更新'});assert.equal(second.version,2);
  await assert.rejects(repo.save(actor,first.id,1,input),(e:unknown)=>e instanceof BudgetDraftError&&e.code==='BUDGET_VERSION_CONFLICT');
  const copy=await repo.duplicate(actor,first.id,2,'複製');
  assert.notEqual(copy.id,first.id);assert.equal(copy.version,1);assert.deepEqual(copy.copiedFrom,{id:first.id,version:2});
  assert.deepEqual(copy.input.lines,second.input.lines);
  assert.equal((await repo.latest(actor,first.id)).input.title,'更新');
  assert.equal(rows.length,3);assert.equal(rows[2]!.input_hash,contentHash(copy.input));
  rows[2]!.input_hash='0'.repeat(64);
  await assert.rejects(repo.latest(actor,copy.id),(e:unknown)=>e instanceof BudgetDraftError&&e.code==='BUDGET_INTEGRITY_MISMATCH');
});
test('standalone budget write API rejects anonymous, cross-site, malformed and stale input',async()=>{
  const id='1a111111-1111-4111-8111-111111111111';
  const record:SavedBudgetDraft={id,version:1,input,copiedFrom:null,updatedAt:'2026-11-29T00:00:00Z'};
  const calls:string[]=[];
  const store:BudgetDraftStore={
    list:async(a)=>{assert.equal(a,actor);return [{id,version:1,title:input.title,updatedAt:record.updatedAt}];},
    latest:async(a)=>{assert.equal(a,actor);return record;},
    create:async(a,v)=>{assert.equal(a,actor);calls.push('create');return {...record,input:v};},
    save:async(a,_id,v,data)=>{assert.equal(a,actor);if(v!==1)throw new BudgetDraftError(409,'BUDGET_VERSION_CONFLICT');calls.push('save');return {...record,version:2,input:data};},
    duplicate:async(a,_id,v,title)=>{assert.equal(a,actor);assert.equal(v,1);calls.push('duplicate');return {...record,input:{...input,title}};}
  };
  const app=express();app.use(express.json());app.use((req,_res,next)=>{if(req.get('x-test-staff')==='yes')req.staffEmail=actor;next();});
  app.use('/budget',createAdminAssessmentBudgetRouter(store));
  app.use('/disabled',createAdminAssessmentBudgetRouter());
  const server=app.listen(0,'127.0.0.1');
  try{
    if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
    const headers={'x-test-staff':'yes','Content-Type':'application/json','X-Assessment-Budget':'1'};
    const post=(suffix:string,body:unknown,extra:Record<string,string>={})=>fetch(base+'/budget/drafts'+suffix,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
    assert.equal((await fetch(base+'/budget/drafts')).status,401);
    assert.equal((await fetch(base+'/disabled/drafts',{headers})).status,404);
    assert.equal((await fetch(base+'/budget/drafts',{headers})).status,200);
    assert.equal((await fetch(base+'/budget/drafts/'+id,{headers})).status,200);
    assert.equal((await post('',input,{'X-Assessment-Budget':''})).status,403);
    assert.equal((await post('',input,{'Sec-Fetch-Site':'cross-site'})).status,403);
    assert.equal((await post('',{...input,owner_email:'other@example.test'})).status,400);
    assert.equal((await post('',input)).status,201);
    assert.equal((await post('/'+id+'/revisions',{expectedVersion:2,input})).status,409);
    assert.equal((await post('/'+id+'/revisions',{expectedVersion:1,input})).status,200);
    assert.equal((await post('/'+id+'/duplicate',{expectedVersion:1,title:'複製'})).status,201);
    const preview=await post('/'+id+'/import-preview',{expectedVersion:1});
    assert.equal(preview.status,200);
    const imported=await preview.json() as {source:{id:string;version:number};budget:{initial:{totalYen:number|null};monthly:{totalYen:number|null}}};
    assert.equal(imported.source.id,id);assert.equal(imported.source.version,1);
    assert.equal(imported.budget.initial.totalYen,0);assert.equal(imported.budget.monthly.totalYen,null);
    assert.equal((await post('/'+id+'/import-preview',{expectedVersion:2})).status,409);
    assert.equal((await post('/'+id+'/import-preview',{expectedVersion:1,owner:actor})).status,400);
    assert.deepEqual(calls,['create','save','duplicate']);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
