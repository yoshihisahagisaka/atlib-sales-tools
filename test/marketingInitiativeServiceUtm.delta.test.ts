import assert from 'node:assert/strict';
import {test} from 'node:test';
import express from 'express';
import {createAdminMarketingInitiativeRouter} from '../src/routes/adminMarketingInitiative';
import {SecumieGeneralLeadRepo} from '../src/services/secumieGeneralLeadRepo';
import {SecumieGeneralAdminRepo} from '../src/services/secumieGeneralAdminRepo';

test('admin contract accepts all four service keys and rejects unknown keys',async()=>{
 const created:string[]=[];const repo={list:async()=>[],create:async(v:any)=>{created.push(v.serviceKey);return v;},deactivate:async()=>({})} as any;
 const app=express();app.use(express.json());app.use((req:any,_res,next)=>{req.staffEmail='staff@atlib.jp';next();});app.use(createAdminMarketingInitiativeRouter(repo,{listSalesActivities:async()=>[]} as any));
 const server=app.listen(0),base=`http://127.0.0.1:${(server.address() as any).port}`;
 try{for(const serviceKey of ['IT_KAIZEN','BUSINESS_WEB','SECUMIE_WEB','SECUMIE_INSIGHT'])assert.equal((await fetch(base,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({initiativeName:serviceKey,serviceKey,utmSource:'event'})})).status,201);assert.equal((await fetch(base,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({initiativeName:'bad',serviceKey:'UNKNOWN',utmSource:'event'})})).status,400);assert.deepEqual(created,['IT_KAIZEN','BUSINESS_WEB','SECUMIE_WEB','SECUMIE_INSIGHT']);}finally{server.close();}
});

test('SECU:MIE fixes UTM in the original idempotent payload and persists nullable legacy input',async()=>{
 const calls:any[]=[];const pool={query:async(sql:string,values:any[])=>{calls.push({sql,values});if(sql.startsWith('INSERT'))return {rows:[{id:'id',diagnosis_status:'RECEIVED'}]};return {rows:[]};}} as any;
 const repo=new SecumieGeneralLeadRepo(pool,'x'.repeat(32));
 await repo.begin('WEB',{idempotencyKey:'00000000-0000-4000-8000-000000000001',companyName:'A',personName:'B',email:'a@example.test',accepted:true,salesContactAllowed:false,utmSource:'event',utmCampaign:'flyer'},'https://example.test/');
 assert.match(calls[0].sql,/utm_source,utm_medium,utm_campaign,utm_content,utm_term/);assert.deepEqual(calls[0].values.slice(-5),['event',null,'flyer',null,null]);
});

test('SECU:MIE KPI excludes test rows, separates kind, exact-matches UTM and bounds inactive history',async()=>{
 let sql='',values:any[]=[];const pool={query:async(s:string,v:any[])=>{sql=s;values=v;return {rows:[{received:2,completed:1,consultations:1}]};}} as any;
 const repo=new SecumieGeneralAdminRepo(pool),initiative={initiativeId:'i',isActive:false,updatedAt:new Date('2026-12-11T00:00:00Z'),utmSource:'event',utmMedium:null,utmCampaign:'flyer',utmContent:null,utmTerm:null};
 const result=await repo.initiativeKpis('INSIGHT',[initiative]);
 assert.match(sql,/kind=\$1 AND NOT is_test/);assert.match(sql,/IS NOT DISTINCT FROM/);assert.match(sql,/received_at<\$8/);assert.deepEqual(values,['INSIGHT','event',null,'flyer',null,null,false,initiative.updatedAt]);assert.equal(result.get('i')?.completed,1);
});
