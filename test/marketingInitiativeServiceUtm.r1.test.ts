import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import type {Pool} from 'pg';
import {SecumieGeneralLeadRepo,sanitizeGeneralUtm} from '../src/services/secumieGeneralLeadRepo';
import {SecumieGeneralAdminRepo} from '../src/services/secumieGeneralAdminRepo';
import {MarketingInitiativeRepo} from '../src/services/marketingInitiativeRepo';
import {BusinessWebConsultationLeadRepo} from '../src/services/businessWebConsultationLeadRepo';
const secret='synthetic-receipt-secret-not-for-production';
const key='00000000-0000-4000-8000-000000000001';
const input={idempotencyKey:key,companyName:'A',personName:'B',email:'a@example.invalid',accepted:true as const,salesContactAllowed:false};
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const legacyHash=sha(JSON.stringify({kind:'WEB',companyName:'A',personName:'B',email:'a@example.invalid',department:null,position:null,phone:null,targetUrl:'https://example.invalid/',consentVersion:'SECUMIE-GENERAL-LEAD-V1',salesContactAllowed:false}));
const receipt=createHmac('sha256',secret).update('secumie-general-lead:v1:WEB:'+key).digest('base64url');
function replayPool(storedHash:string){return {query:async(sql:string,values:unknown[])=>{if(sql.startsWith('INSERT'))return {rows:[]};return {rows:[{id:'existing',kind:'WEB',payload_hash:storedHash,receipt_hash:sha(receipt),valid:true,diagnosis_status:'RECEIVED'}]};}} as unknown as Pool;}
test('legacy hash is accepted, invalid UTM cannot block a legacy/no-UTM intake',async()=>{
 const repo=new SecumieGeneralLeadRepo(replayPool(legacyHash),secret);
 const expected={id:'existing',receipt,created:false,status:'RECEIVED'};
 assert.deepEqual(await repo.begin('WEB',input,'https://example.invalid/'),expected);
 assert.deepEqual(await repo.begin('WEB',{...input,utmSource:'event',utmCampaign:'x'.repeat(201)},'https://example.invalid/'),expected);
 assert.deepEqual(sanitizeGeneralUtm({...input,utmSource:'event',utmCampaign:123}),input);
 assert.deepEqual(sanitizeGeneralUtm({...input,utmSource:' event ',utmTerm:' '}),{...input,utmSource:'event'});
 await assert.rejects(repo.begin('WEB',{...input,utmSource:'event'},'https://example.invalid/'),/LEAD_IDEMPOTENCY_CONFLICT/);
});
test('UTM hash binds the tuple; replay cannot change it',async()=>{
 let hash='';const pool={query:async(sql:string,values:unknown[])=>{if(sql.startsWith('INSERT')){if(!hash){hash=String(values[2]);assert.deepEqual(values.slice(-5),['event','flyer','campaign','web',null]);return {rows:[{id:'new',diagnosis_status:'RECEIVED'}]};}return {rows:[]};}return {rows:[{id:'new',kind:'WEB',payload_hash:hash,receipt_hash:sha(receipt),valid:true,diagnosis_status:'RECEIVED'}]};}} as unknown as Pool;
 const repo=new SecumieGeneralLeadRepo(pool,secret),utm={...input,utmSource:'event',utmMedium:'flyer',utmCampaign:'campaign',utmContent:'web'};
 assert.equal((await repo.begin('WEB',utm,'https://example.invalid/')).created,true);
 assert.notEqual(hash,legacyHash);
 assert.equal((await repo.begin('WEB',utm,'https://example.invalid/')).created,false);
 await assert.rejects(repo.begin('WEB',{...utm,utmContent:'changed'},'https://example.invalid/'),/LEAD_IDEMPOTENCY_CONFLICT/);
});
const utm={source:'event',medium:'flyer',campaign:'campaign',content:'web',term:null,receivedBefore:'2026-12-11T00:00:00.000Z'};
test('SECU:MIE list and summary share exact filter, test exclusion and cutoff; ordinary summary stays global',async()=>{
 const queries:Array<{sql:string;values:unknown[]}>=[];
 const pool={query:async(sql:string,values:unknown[]=[])=>{queries.push({sql,values});return {rows:[{total:1,received:1}]};}} as unknown as Pool;
 const repo=new SecumieGeneralAdminRepo(pool);
 await repo.list({kind:'WEB',initiativeUtm:utm,limit:50,offset:0});
 assert.equal(queries.length,3);
 for(const q of queries){assert.match(q.sql,/NOT l\.is_test/);assert.match(q.sql,/l\.utm_term IS NOT DISTINCT FROM/);assert.match(q.sql,/l\.received_at < /);assert.deepEqual(q.values.slice(0,7),['WEB','event','flyer','campaign','web',null,utm.receivedBefore]);}
 queries.length=0;await repo.list({kind:'WEB',limit:50,offset:0});assert.match(queries[2]!.sql,/WHERE NOT l\.is_test$/);assert.deepEqual(queries[2]!.values,[]);
});
test('Business drill-down retains status and uses exact UTM/cutoff',async()=>{
 let sql='',values:unknown[]=[];const pool={query:async(s:string,v:unknown[])=>{sql=s;values=v;return {rows:[]};}} as unknown as Pool;
 await new BusinessWebConsultationLeadRepo(pool).list('new',utm);assert.match(sql,/status=\$1/);assert.match(sql,/utm_term IS NOT DISTINCT FROM/);assert.match(sql,/created_at < /);assert.deepEqual(values,['new','event','flyer','campaign','web',null,utm.receivedBefore]);
});
function businessPool(fail:'anonymous'|'consultations'|'none'='none'){
 let anonymousCalls=0;
 const pool={query:async(sql:string)=>{if(sql.includes('FROM marketing_initiative i'))return {rows:[{initiative_id:'i',service_key:'BUSINESS_WEB',is_active:true,utm_source:'event',utm_medium:null,utm_campaign:null,utm_content:null,utm_term:null}]};if(sql.includes('business_kaizen_anonymous_kpi_daily')){anonymousCalls++;if(fail==='anonymous')throw Error('fixture');return {rows:[{starts:'0',completes:'0'}]};}if(fail==='consultations')throw Error('fixture');return {rows:[{consultations:7}]};}} as unknown as Pool;
 return {pool,calls:()=>anonymousCalls};
}
for(const [ready,fail,expected] of [[false,'none',['UNKNOWN','AVAILABLE',7]],[true,'none',['AVAILABLE','AVAILABLE',7]],[true,'anonymous',['ERROR','AVAILABLE',7]],[true,'consultations',['AVAILABLE','ERROR',undefined]]] as const){
 test('Business metric availability '+ready+'/'+fail,async()=>{const {pool,calls}=businessPool(fail);const [item]=await new MarketingInitiativeRepo(pool,undefined,ready).list();const m=item.serviceKpi.metrics;assert.equal(m.diagnosisStarts.status,expected[0]);assert.equal(m.consultations.status,expected[1]);assert.equal(m.consultations.value,expected[2]);if(ready&&fail!=='anonymous')assert.equal(m.diagnosisStarts.value,0);if(!ready)assert.equal(calls(),0);});
}
test('actual inline UI helpers select service-specific metrics and deep links',()=>{
 const html=readFileSync('public/admin/marketing-initiatives.html','utf8');const a=html.indexOf('function displayMetric('),b=html.indexOf('async function load(){',a);assert.ok(a>=0&&b>a);
 const context=vm.createContext({URLSearchParams,encodeURIComponent});vm.runInContext(html.slice(a,b),context);
 const fixture={serviceKey:'BUSINESS_WEB',isActive:false,updatedAt:utm.receivedBefore,utmSource:'event',utmMedium:'flyer',utmCampaign:'campaign',utmContent:'web',utmTerm:null,serviceKpi:{metrics:{diagnosisStarts:{status:'UNKNOWN'},diagnosisCompletes:{status:'AVAILABLE',value:0},consultations:{status:'ERROR'}}}};
 Object.assign(context,{fixture});const metrics=JSON.parse(vm.runInContext('JSON.stringify(serviceMetrics(fixture))',context));assert.deepEqual(metrics.map((x:unknown[])=>x[1]),['未確認',0,'取得エラー']);
 const link=vm.runInContext('initiativeLink(fixture)[0]',context);assert.match(link,/business-web-consultation-leads/);assert.match(link,/utmMedium=flyer/);assert.match(link,/receivedBefore=/);assert.doesNotMatch(link,/utmTerm=/);
 for(const kind of ['SECUMIE_WEB','SECUMIE_INSIGHT']){Object.assign(context,{fixture:{...fixture,serviceKey:kind,serviceKpi:{status:'AVAILABLE',received:3,completed:2,consultations:1}}});assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(serviceMetrics(fixture).map(x=>x[1]))',context)),[3,2,1]);assert.match(vm.runInContext('initiativeLink(fixture)[0]',context),new RegExp('kind='+(kind==='SECUMIE_WEB'?'WEB':'INSIGHT')));}
});
