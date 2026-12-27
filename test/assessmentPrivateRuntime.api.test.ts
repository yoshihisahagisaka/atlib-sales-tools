import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import type {AddressInfo} from 'node:net';
import type {Pool} from 'pg';
import {loadPrivateAssessmentRuntimeConfig,createPrivateAssessmentApp} from '../src/assessmentServer';
import {StaffAuthService} from '../src/services/staffAuthService';
import type {AssessmentArtifactStore} from '../src/services/assessmentArtifactStorage';

const origin='https://assessment.example.test',host='assessment.example.test';
const staffAuth={googleClientId:'synthetic.apps.googleusercontent.com',googleClientSecret:'synthetic-oauth',jwtSecret:'synthetic-separate-session-key-00000000'};
const env={
  NODE_ENV:'production',ASSESSMENT_RUNTIME_MODE:'PRIVATE_INTERNAL_ACCEPTANCE',P2B_EXECUTION_AUTHORIZED:'false',
  ASSESSMENT_DB_SOCKET_PATH:'/cloudsql/msp-zabbix:asia-northeast1:msp-customer-portal-db',
  ASSESSMENT_DB_NAME:'sales_tools',ASSESSMENT_DB_USER:'sales_tools_assessment_login',ASSESSMENT_DB_PORT:'5432',
  ASSESSMENT_DB_PASSWORD:'synthetic-db',ASSESSMENT_ORIGIN:origin,
  ASSESSMENT_GOOGLE_OAUTH_CLIENT_ID:staffAuth.googleClientId,ASSESSMENT_GOOGLE_OAUTH_CLIENT_SECRET:staffAuth.googleClientSecret,
  ASSESSMENT_STAFF_JWT_SECRET:staffAuth.jwtSecret,PORT:'8080'
};
const caseId='11111111-1111-4111-8111-111111111111';
const base='/api/admin/it-management-kaizen';
test('private composition is opt-in and rejects production DB and credential drift',()=>{
  assert.equal(loadPrivateAssessmentRuntimeConfig(env).db.user,'sales_tools_assessment_login');
  for(const [k,v] of Object.entries({
    ASSESSMENT_RUNTIME_MODE:'commercial',P2B_EXECUTION_AUTHORIZED:'true',NODE_ENV:'test',
    ASSESSMENT_DB_NAME:'other',ASSESSMENT_DB_USER:'postgres',ASSESSMENT_DB_PORT:'5433',
    ASSESSMENT_DB_HOST:'localhost',ASSESSMENT_DB_SOCKET_PATH:'/tmp',DB_PASSWORD:'legacy',
    DB_MIGRATION_USER:'postgres',GOOGLE_APPLICATION_CREDENTIALS:'/tmp/key.json',
    STAFF_JWT_SECRET:'legacy',ASSESSMENT_ORIGIN:'http://assessment.example.test',ASSESSMENT_STAFF_JWT_SECRET:'short'
  }))assert.throws(()=>loadPrivateAssessmentRuntimeConfig({...env,[k]:v}),k);
  assert.throws(()=>loadPrivateAssessmentRuntimeConfig({...env,P2B_EXECUTION_AUTHORIZED:undefined}));
});

test('private runtime has one auth boundary and no fallback writes or release routes',async()=>{
  let connects=0,stores=0;
  const pool={connect:async()=>{connects++;throw Error('UNEXPECTED_DB');}} as unknown as Pool;
  const artifacts:AssessmentArtifactStore={
    create:async()=>{stores++;throw Error('UNEXPECTED_STORAGE');},
    read:async()=>{stores++;throw Error('UNEXPECTED_STORAGE');}
  };
  const app=createPrivateAssessmentApp({pool,origin,staffAuth,artifacts});
  const server=app.listen(0,'127.0.0.1');
  try{
    if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
    const port=(server.address() as AddressInfo).port;
    const token=new StaffAuthService(staffAuth.jwtSecret).issueSessionToken({email:'synthetic@atlib.jp',
      identity:{issuer:'https://accounts.google.com',subject:'synthetic-sub'}});
    const emailOnly=new StaffAuthService(staffAuth.jwtSecret).issueSessionToken({email:'synthetic@atlib.jp'});
    const legacy=new StaffAuthService('unrelated-legacy-key').issueSessionToken({email:'synthetic@atlib.jp',
      identity:{issuer:'https://accounts.google.com',subject:'synthetic-sub'}});
    const cookie={Cookie:'staff_session='+token};
    const write={...cookie,Origin:origin,'Content-Type':'application/json','X-Assessment-Formal':'1'};
    const call=(route:string,method='GET',headers:Record<string,string>={},body?:unknown)=>
      new Promise<{status:number;headers:import('node:http').IncomingHttpHeaders;body:string}>((resolve,reject)=>{
        const req=request({hostname:'127.0.0.1',port,path:route,method,headers:{Host:host,...headers}},res=>{
          const chunks:Buffer[]=[];res.on('data',c=>chunks.push(Buffer.from(c)));
          res.on('end',()=>resolve({status:res.statusCode!,headers:res.headers,body:Buffer.concat(chunks).toString()}));
          res.on('error',reject);
        });req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body));
      });
    assert.equal((await call('/healthz')).status,200);
    assert.equal((await call(base+'/workspace/'+caseId+'/context','GET',{Host:'other.example.test'})).status,421);
    assert.equal((await call(base+'/workspace/'+caseId+'/context')).status,401);
    assert.equal((await call(base+'/workspace/'+caseId+'/context','GET',{Cookie:'staff_session='+emailOnly})).status,401);
    assert.equal((await call(base+'/workspace/'+caseId+'/context','GET',{Cookie:'staff_session='+legacy})).status,401);
    assert.equal((await call('/admin/assessment-workspace.html')).status,302);
    assert.equal((await call('/admin/assessment-workspace.html','GET',cookie)).status,200);
    assert.equal((await call('/admin/estimates.html','GET',cookie)).status,404);
    assert.equal((await call(base+'/work-budget/drafts','GET',cookie)).status,404);
    assert.equal((await call(base+'/work-budget/drafts/'+caseId+'/import-preview','POST',write,{})).status,404);
    assert.equal((await call(base+'/work-master','POST',write,{})).status,404);
    assert.equal((await call(base+'/work-budget/catalog','GET',cookie)).status,200);
    assert.equal((await call(base+'/work-budget/calculate','POST',{...write,Origin:'https://other.example.test'},{})).status,403);
    assert.equal((await call(base+'/work-budget/calculate','POST',write,{})).status,400);
    const costs=await call(base+'/work-budget/calculate','POST',write,{title:'Synthetic',
      taxBasis:'EXCLUDING_TAX',firstYearMonths:null,lines:[{id:'line-1',catalogId:null,name:'Synthetic',initialYen:100,monthlyYen:20}]});
    assert.equal(costs.status,200);
    const calculated=JSON.parse(costs.body);
    assert.equal(calculated.budget.initial.totalYen,100);
    assert.equal(calculated.budget.monthly.totalYen,20);
    // Customer report generation and approved download are not mounted by default.
    const direct={requestId:caseId,reviewId:caseId,reviewPayloadHash:'a'.repeat(64),format:'PDF',purpose:'CUSTOMER_CANDIDATE',mode:'CUSTOMER_REPORT'};
    assert.equal((await call(base+'/formal/'+caseId+'/artifacts/generate','POST',write,direct)).status,404);
    assert.equal((await call(base+'/formal/'+caseId+'/artifacts/'+caseId+'/download-approved-pdf','POST',write,{expectedVersion:1,expectedArtifactSha256:'a'.repeat(64)})).status,404);
    for(const route of ['authorize-release','delivery-outcome']){
      assert.equal((await call(base+'/formal/'+caseId+'/customer-candidates/'+caseId+'/'+route,'POST',write,{})).status,404);
    }
    const login=await call('/auth/login?returnTo='+encodeURIComponent('/admin/assessment-workspace.html?caseId='+caseId),'GET',{'X-Forwarded-Host':'evil.example','X-Forwarded-Proto':'http'});
    assert.equal(login.status,302);
    const redirect=new URL(login.headers.location!);
    assert.equal(redirect.searchParams.get('redirect_uri'),origin+'/auth/callback');
    assert.equal(redirect.searchParams.get('code_challenge_method'),'S256');
    assert.equal(connects,0);assert.equal(stores,0);
  }finally{await new Promise<void>((resolve,reject)=>server.close(err=>err?reject(err):resolve()));}
});

test('document scanner is explicit opt-in; partial pin or PDF deployment config rejects',()=>{
 assert.equal(loadPrivateAssessmentRuntimeConfig(env).scanner,undefined);
 assert.equal(loadPrivateAssessmentRuntimeConfig(env).customerPdf,false);
 assert.equal(loadPrivateAssessmentRuntimeConfig({...env,ASSESSMENT_CUSTOMER_PDF_MODE:'PRIVATE_HTML_ACCEPTANCE'}).customerPdf,true);
 assert.throws(()=>loadPrivateAssessmentRuntimeConfig({...env,ASSESSMENT_CUSTOMER_PDF_MODE:'PUBLIC'}));
 assert.throws(()=>loadPrivateAssessmentRuntimeConfig({...env,ASSESSMENT_SCANNER_ORIGIN:'https://scanner.run.app'}));
 assert.throws(()=>loadPrivateAssessmentRuntimeConfig({...env,ASSESSMENT_DOCUMENT_SUPPORT_MODE:'PRIVATE_SCANNER_ACCEPTANCE'}));
 assert.throws(()=>loadPrivateAssessmentRuntimeConfig({...env,ASSESSMENT_PDF_ORIGIN:'https://pdf.run.app'}));
 const scanner=loadPrivateAssessmentRuntimeConfig({...env,ASSESSMENT_DOCUMENT_SUPPORT_MODE:'PRIVATE_SCANNER_FRESHCLAM_V1',
  ASSESSMENT_SCANNER_ORIGIN:'https://scanner.run.app',ASSESSMENT_SCANNER_IMAGE_DIGEST:'sha256:'+'a'.repeat(64)}).scanner;
 assert.equal(scanner?.imageDigest,'sha256:'+'a'.repeat(64));
 assert.throws(()=>loadPrivateAssessmentRuntimeConfig({...env,ASSESSMENT_DOCUMENT_SUPPORT_MODE:'PRIVATE_SCANNER_FRESHCLAM_V1'}));
 assert.throws(()=>loadPrivateAssessmentRuntimeConfig({...env,ASSESSMENT_DOCUMENT_SUPPORT_MODE:'PRIVATE_SCANNER_FRESHCLAM_V1',
  ASSESSMENT_SCANNER_ORIGIN:'https://scanner.run.app',ASSESSMENT_SCANNER_IMAGE_DIGEST:'sha256:'+'a'.repeat(64),
  ASSESSMENT_SCANNER_SIGNATURE_SHA256:'b'.repeat(64)}));
});

test('binary document route denies anonymous, cross-origin and malformed requests before DB/storage/scan',async()=>{
 let invoked=0;
 const unavailable=async()=>{invoked++;throw Error('UNEXPECTED_SERVICE');};
 const pool={connect:unavailable} as unknown as Pool;
 const artifacts:AssessmentArtifactStore={create:unavailable,read:unavailable};
 const documents={store:{create:unavailable,read:unavailable},inspector:{inspect:unavailable}};
 const app=createPrivateAssessmentApp({pool,origin,staffAuth,artifacts,documents});
 const server=app.listen(0,'127.0.0.1');
 try{
  if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
  const port=(server.address() as AddressInfo).port;
  const token=new StaffAuthService(staffAuth.jwtSecret).issueSessionToken({email:'synthetic@atlib.jp',
   identity:{issuer:'https://accounts.google.com',subject:'synthetic-sub'}});
  const cookie={Cookie:'staff_session='+token};
  const route=base+'/formal/'+caseId+'/evidence/document/upload';
  const call=(headers:Record<string,string>)=>new Promise<number>((resolve,reject)=>{
   const req=request({hostname:'127.0.0.1',port,path:route,method:'POST',headers:{Host:host,...headers}},res=>{
    res.resume();res.on('end',()=>resolve(res.statusCode!));res.on('error',reject);
   });req.on('error',reject);req.end('%PDF-test');
  });
  const binary={'Content-Type':'application/octet-stream','X-Assessment-Formal':'1',Origin:origin};
  assert.equal(await call(binary),401);
  assert.equal(await call({...binary,...cookie,Origin:'https://other.example.test'}),403);
  assert.equal(await call({...binary,...cookie,'X-Assessment-Formal':'0'}),403);
  assert.equal(await call({...binary,...cookie,'Content-Type':'text/plain'}),415);
  assert.equal(await call({...binary,...cookie}),400);
  assert.equal(invoked,0);
 }finally{await new Promise<void>((resolve,reject)=>server.close(err=>err?reject(err):resolve()));}
});
