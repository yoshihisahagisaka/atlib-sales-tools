import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import path from 'node:path';
import {chromium} from 'playwright';
test('service KPI cards and staff drill-down on desktop/mobile',async()=>{
 const app=express();const common={initiativeName:'交流会テスト',isActive:false,updatedAt:'2026-12-11T00:00:00.000Z',utmSource:'event',utmMedium:'flyer',utmCampaign:'campaign',utmContent:'front',utmTerm:null};
 const items=[{...common,initiativeId:'it',serviceKey:'IT_KAIZEN',kpi:{applications:8,customerSelf:7,staffProxy:1,hearingCompleted:5,reportCreated:4,reportApproved:3}},{...common,initiativeId:'biz',serviceKey:'BUSINESS_WEB',serviceKpi:{metrics:{diagnosisStarts:{status:'UNKNOWN'},diagnosisCompletes:{status:'AVAILABLE',value:0},consultations:{status:'AVAILABLE',value:7}}}},{...common,initiativeId:'web',serviceKey:'SECUMIE_WEB',serviceKpi:{status:'AVAILABLE',received:3,completed:2,consultations:1}},{...common,initiativeId:'insight',serviceKey:'SECUMIE_INSIGHT',serviceKpi:{status:'ERROR'}}];
 app.get('/api/admin/marketing-initiatives',(_req,res)=>res.json({items}));
 app.use('/admin',express.static(path.resolve('public/admin')));app.use('/css',express.static(path.resolve('public/css')));
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
 try{const addr=server.address();assert.ok(addr&&typeof addr==='object');const base='http://127.0.0.1:'+addr.port;const browser=await chromium.launch({headless:true});
 try{for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){const page=await browser.newPage({viewport});const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));try{
 await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
 await page.goto(base+'/admin/marketing-initiatives.html');await page.locator('[data-initiative-id="insight"]').waitFor();
 const values=(id:string)=>page.locator('[data-initiative-id="'+id+'"] .kpi-value').allTextContents();
 assert.deepEqual(await values('it'),['8','7','1','5','4','3']);assert.deepEqual(await values('biz'),['未確認','0','7']);assert.deepEqual(await values('web'),['3','2','1']);assert.deepEqual(await values('insight'),['取得エラー','取得エラー','取得エラー']);
 const href=await page.locator('[data-initiative-id="web"] a').getAttribute('href');assert.ok(href);const target=new URL(href,base);assert.equal(target.pathname,'/admin/secumie-general-leads.html');assert.equal(target.searchParams.get('kind'),'WEB');assert.equal(target.searchParams.get('utmMedium'),'flyer');assert.equal(target.searchParams.get('utmTerm'),null);assert.equal(target.searchParams.get('receivedBefore'),common.updatedAt);
 let captured:URL|undefined;await page.route('**/api/admin/secumie-general/v1/leads?*',route=>{captured=new URL(route.request().url());return route.fulfill({json:{items:[],total:0,summary:{received:0,web_completed:0,insight_completed:0,consultations:0,new_leads:0}}});});
 await page.locator('[data-initiative-id="web"] a').click();await page.waitForFunction("document.getElementById('status').textContent==='0件'");assert.equal(captured?.searchParams.get('utmContent'),'front');assert.equal(captured?.searchParams.get('receivedBefore'),common.updatedAt);
 assert.equal(await page.locator('[name="utmMedium"]').inputValue(),'flyer');await page.locator('#clear-initiative').click();await page.waitForFunction("document.getElementById('status').textContent==='0件'");assert.equal(captured?.searchParams.has('receivedBefore'),false);assert.deepEqual(errors,[]);
 }finally{await page.close();}}}finally{await browser.close();}
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
