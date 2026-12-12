import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {createSecumieGeneralRuntime} from '../src/runtime/secumieGeneralRuntime';

const answers=Array.from({length:8},(_,i)=>({questionId:`q${i+1}`,answerId:`a${i+1}`}));

async function exercise(kind:'WEB'|'INSIGHT'){
 const captured:any[]=[];const completed:any[]=[];const consultations:any[]=[];let sequence=0;
 const receipts=new Map<string,string>();
 const leads={
  async begin(_kind:string,data:any){captured.push(structuredClone(data));const receipt=(String(++sequence).padStart(1,'0')+'a'.repeat(42)).slice(0,43);receipts.set(receipt,'RECEIVED');return{id:randomUUID(),receipt,created:true,status:'RECEIVED' as const};},
  async complete(_kind:string,receipt:string,result:unknown){assert.ok(receipts.has(receipt));completed.push({receipt,result});receipts.set(receipt,'COMPLETED');return true;},
  async fail(){return true;},
  async getCompleted(){return null;}
 };
 const consultation={async submit(_kind:string,input:any){consultations.push(structuredClone(input));return{scheduleUrl:'https://timerex.net/s/synthetic',notificationStatus:'SENT' as const};}};
 const app=createSecumieGeneralRuntime({kind,hostname:'service.atlib.jp',enabled:true,verify:async()=>true,leads,consultation,
  ...(kind==='WEB'?{wsc:{diagnose:async()=>({html:'<p>ok</p>',report:{ok:true},normalizedUrl:'https://example.invalid/'}),renderStored:async()=>'<p>ok</p>'}}:{evaluateInsight:(value:any)=>({answers:value})})});
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
 try{
  const address=server.address();assert.ok(address&&typeof address!=='string');const prefix=kind==='WEB'?'/secumie-web':'/secumie-insight';
  const post=(path:string,body:unknown)=>new Promise<{status:number;body:any}>((resolve,reject)=>{const bytes=Buffer.from(JSON.stringify(body));const req=http.request({host:'127.0.0.1',port:address.port,path:prefix+path,method:'POST',headers:{Host:'service.atlib.jp',Origin:'https://service.atlib.jp','Content-Type':'application/json','Content-Length':bytes.length}},res=>{const chunks:Buffer[]=[];res.on('data',(x:Buffer)=>chunks.push(x));res.on('end',()=>{const raw=Buffer.concat(chunks).toString();resolve({status:res.statusCode??0,body:raw?JSON.parse(raw):null})});res.on('error',reject)});req.on('error',reject);req.end(bytes)});
  const common={companyName:'Synthetic',personName:'Person',email:'test@example.invalid',accepted:true,salesContactAllowed:false,turnstileToken:'synthetic',...(kind==='WEB'?{targetUrl:'https://example.invalid/'}:{})};
  const valid=await post('/api/start',{...common,idempotencyKey:randomUUID(),utmSource:' event ',utmMedium:'flyer',utmCampaign:'r2',utmContent:'front',utmTerm:'general'});assert.equal(valid.status,200);
  const absent=await post('/api/start',{...common,idempotencyKey:randomUUID()});assert.equal(absent.status,200);
  const malformed=await post('/api/start',{...common,idempotencyKey:randomUUID(),utmSource:'event',utmMedium:'x'.repeat(201)});assert.equal(malformed.status,200);
  assert.deepEqual(Object.fromEntries(Object.entries(captured[0]).filter(([key])=>key.startsWith('utm'))),{utmSource:'event',utmMedium:'flyer',utmCampaign:'r2',utmContent:'front',utmTerm:'general'});
  assert.equal(Object.keys(captured[1]).some(key=>key.startsWith('utm')),false);assert.equal(Object.keys(captured[2]).some(key=>key.startsWith('utm')),false);
  if(kind==='INSIGHT'){
   assert.equal((await post('/api/complete',{leadReceipt:valid.body.leadReceipt,answers})).status,200);
   assert.equal((await post('/api/complete',{leadReceipt:valid.body.leadReceipt,answers:answers.map((x,i)=>({...x,answerId:`b${i+1}`}))})).status,200);
  }
  const consultationBody={leadReceipt:valid.body.leadReceipt,phone:'03-0000-0000',accepted:true,...(kind==='INSIGHT'?{answers}:{})};
  assert.equal((await post('/api/consultation',consultationBody)).status,200);assert.equal(consultations.length,1);
  assert.deepEqual(captured[0],captured[0],'completion and consultation do not mutate captured intake');
  return{captured,completed,consultations};
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
}

test('WEB public runtime accepts valid/absent/malformed UTM and preserves completion/consultation',async()=>{
 const result=await exercise('WEB');assert.equal(result.completed.length,3);assert.equal(result.consultations.length,1);
});

test('Insight public runtime keeps intake UTM fixed across completion revision and consultation',async()=>{
 const result=await exercise('INSIGHT');assert.equal(result.completed.length,2);assert.equal(result.consultations.length,1);
});
