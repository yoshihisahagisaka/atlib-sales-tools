import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type {AddressInfo} from 'node:net';
import type {Pool,PoolClient} from 'pg';
import '../src/middleware/staffAuth';
import {contentHash} from '../src/domain/diagnosisReport';
import {createAdminAssessmentFormalRouter} from '../src/routes/adminAssessmentFormal';
import {assertAssessmentCaseAccess,type AssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
import type {PreparationSelectionView} from '../src/services/paidAssessmentPreparationSelectionRepo';
import type {StoredWorkspaceDraft} from '../src/services/assessmentWorkspaceDraftRepo';

const caseId='11111111-1111-4111-8111-111111111111';
const selectionId='22222222-2222-4222-8222-222222222222';
const ids={tenant_id:'33333333-3333-4333-8333-333333333333',organization_id:'44444444-4444-4444-8444-444444444444',
  service_id:'55555555-5555-4555-8555-555555555555',support_target_id:'66666666-6666-4666-8666-666666666666',
  principal_id:'77777777-7777-4777-8777-777777777777',factact_actor_id:'88888888-8888-4888-8888-888888888888'};
const identity={issuer:'https://accounts.google.com' as const,subject:'formal-subject'};
const source={kind:'CUSTOMER_STATEMENT' as const,id:'source',version:1};
const preparation={caseId,sourceRefs:{decision:{id:'decision',version:1,contextHash:'a'.repeat(64)},
  report:{id:'report',version:1,contentHash:'b'.repeat(64),approvalSnapshotHash:'c'.repeat(64)}},
  future:{statement:'Future',source},confirmed:[],toConfirm:[],unknownWithoutAction:[]};
const snapshot={draft:{links:[],options:[]},patterns:[]};
const workspace:StoredWorkspaceDraft={version:4,selectionId,selectionVersion:3,snapshot};
const view:PreparationSelectionView={customerLabel:'Synthetic Formal Company',saved:{id:selectionId,sourceCaseId:caseId,
  handoffId:'handoff',version:3,selection:{futureEntryIndex:0,candidates:[]},selectionHash:'d'.repeat(64),
  createdByUserId:'staff',createdAt:'2026-12-05T00:00:00.000Z'},preparation,agenda:null};
const expected={selectionId,selectionVersion:3,workspaceVersion:4,workspaceHash:contentHash(snapshot)};

test('formal source requires verified session, exact origin/CSRF and one transaction capability',async()=>{
  const trace:string[]=[];let sourceReads=0;
  const accessRow={case_id:caseId,tenant_id:null,organization_id:null,service_id:null,support_target_id:null,
    principal_id:ids.principal_id,factact_actor_id:null,mapping_revision:1};
  const client={query:async(sql:string)=>{trace.push(sql);return {rows:sql.startsWith('SELECT * FROM public.resolve_')?[accessRow]:[]};},
    release:()=>trace.push('RELEASE')} as unknown as PoolClient;
  const pool={connect:async()=>{trace.push('CONNECT');return client;}} as unknown as Pick<Pool,'connect'>;
  const preparationReader={readAuthorizedLatest:async(c:PoolClient,a:AssessmentCaseAccess)=>{
    assert.equal(c,client);assertAssessmentCaseAccess(c,a,'WORK_READ');sourceReads++;return view;
  }};
  const workspaceReader={readAuthorizedSnapshot:async(c:PoolClient,a:AssessmentCaseAccess,p:typeof preparationReader,e:typeof expected)=>{
    assert.equal(c,client);assertAssessmentCaseAccess(c,a,'WORK_READ');assert.equal(p,preparationReader);assert.deepEqual(e,expected);
    const current=await p.readAuthorizedLatest(c,a);assert.equal(current,view);return {view,workspace};
  }};
  const app=express();app.use(express.json());app.use((req,_res,next)=>{
    if(req.get('x-test-identity')==='yes')req.staffIdentity=identity;next();
  });
  app.use('/formal',createAdminAssessmentFormalRouter({pool,preparation:preparationReader,workspace:workspaceReader,
    expectedOrigin:'https://staff.example.test'}));
  const server=app.listen(0,'127.0.0.1');
  try{
    if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/formal/'+caseId+'/source-snapshot';
    const call=(headers:Record<string,string>,body:unknown=expected)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
    assert.equal((await call({'Origin':'https://evil.example','X-Assessment-Formal':'1','x-test-identity':'yes'})).status,403);
    assert.equal((await call({'Origin':'https://staff.example.test','x-test-identity':'yes'})).status,403);
    assert.equal(trace.length,0);
    const noIdentity=await call({'Origin':'https://staff.example.test','X-Assessment-Formal':'1'});
    assert.equal(noIdentity.status,401);assert.equal(trace.length,0);
    const ok=await call({'Origin':'https://staff.example.test','X-Assessment-Formal':'1','x-test-identity':'yes'});
    assert.equal(ok.status,200);const data=await ok.json() as {kind:string;customerReleaseAllowed:boolean;workspace:{hash:string}};
    assert.equal(data.kind,'FORMAL_SOURCE_SNAPSHOT');assert.equal(data.customerReleaseAllowed,false);
    assert.equal(data.workspace.hash,expected.workspaceHash);assert.equal(sourceReads,1);
    assert.deepEqual(trace.filter(x=>['BEGIN','COMMIT','ROLLBACK','RELEASE'].includes(x)),['BEGIN','COMMIT','RELEASE']);
    const invalid=await call({'Origin':'https://staff.example.test','X-Assessment-Formal':'1','x-test-identity':'yes'},
      {...expected,workspaceHash:'client-asserted'});
    assert.equal(invalid.status,400);assert.equal(sourceReads,1);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});

test('formal source does not accept a forged, escaped or wrong-operation capability',async()=>{
  let io=0;
  const reader={readAuthorizedLatest:async()=>{io++;return view;}};
  const workspaceReader={readAuthorizedSnapshot:async(client:PoolClient,access:AssessmentCaseAccess)=>{
    assertAssessmentCaseAccess(client,access,'WORK_READ');
    assert.throws(()=>assertAssessmentCaseAccess(client,{...access},'WORK_READ'),/OPERATION_ACCESS_DENIED/);
    assert.throws(()=>assertAssessmentCaseAccess(client,access,'EVIDENCE_REVIEW'),/OPERATION_ACCESS_DENIED/);
    return {view,workspace};
  }};
  const forged={case_id:caseId,...ids,mapping_revision:1,permission:'WORK_READ' as const};
  await assert.rejects(workspaceReader.readAuthorizedSnapshot({} as PoolClient,forged),/OPERATION_ACCESS_DENIED/);
  assert.equal(io,0);
});

test('customer release routes are absent unless explicitly enabled with a verifier',async()=>{
  let io=0;
  const pool={connect:async()=>{io++;throw Error('unexpected DB');}};
  const preparation={readAuthorizedLatest:async()=>view};
  const reader={readAuthorizedSnapshot:async()=>({view,workspace})};
  const store={create:async()=>{throw Error('unexpected write');},read:async()=>{throw Error('unexpected read');}};
  const verifier=async()=>{throw Error('unexpected verifier');};
  const app=express();app.use(express.json());
  for(const [path,enableCustomerRelease,customerDeliveryEvidenceVerifier] of [
    ['/default',undefined,undefined],['/no-verifier',true,undefined],['/disabled',false,verifier],['/enabled',true,verifier],
  ] as const){
    app.use(path,createAdminAssessmentFormalRouter({pool,preparation,workspace:reader,expectedOrigin:'https://staff.example.test',
      enableStandaloneReview:true,standaloneArtifactStore:store,enableCustomerRelease,customerDeliveryEvidenceVerifier}));
  }
  const server=app.listen(0,'127.0.0.1');
  try{
    if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
    const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
    for(const path of ['/default','/no-verifier','/disabled','/enabled']){
      for(const command of ['authorize-release','delivery-outcome']){
        const result=await fetch(base+path+'/'+caseId+'/customer-candidates/'+selectionId+'/'+command,{
          method:'POST',headers:{'Content-Type':'application/json',Origin:'https://staff.example.test','X-Assessment-Formal':'1'},body:'{}'});
        assert.equal(result.status,path==='/enabled'?400:404);
      }
    }
    assert.equal(io,0);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
