import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {GcsAssessmentArtifactStore,assessmentArtifactKey,type AssessmentArtifactTarget} from '../src/services/assessmentArtifactStorage';
import {resolveAssessmentApproval,validateAssessmentResolution,type AssessmentResolutionRequest} from '../src/domain/paidAssessmentEvidenceResolution';
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const target:AssessmentArtifactTarget={caseId:id,artifactId:other,version:1,format:'PDF'};
const bytes=Buffer.from('%PDF-1.7\nsynthetic\n'),bucket='isolated-assessment-test';
const meta={bucket,name:assessmentArtifactKey(target),generation:'12345678901234567',size:String(bytes.length),contentType:'application/pdf'};
test('create only and generation-pinned verified readback, no names or public URLs',async()=>{
  const calls:Array<{url:string;method:string}>=[];
  const store=new GcsAssessmentArtifactStore(bucket,async()=>'synthetic-token',async(url,init)=>{
    calls.push({url,method:init.method!});assert.equal(init.redirect,'error');
    if(init.method==='POST'){assert.match(url,/ifGenerationMatch=0/);assert.deepEqual(Buffer.from(init.body as Uint8Array),bytes);return Response.json(meta,{status:200});}
    assert.match(url,/generation=12345678901234567/);
    return url.includes('alt=media')?new Response(new Uint8Array(bytes)):Response.json(meta);
  });
  const saved=await store.create(target,bytes);
  assert.equal(saved.sha256,createHash('sha256').update(bytes).digest('hex'));
  assert.equal(saved.key,assessmentArtifactKey(target));assert.equal(calls.length,3);
  assert.deepEqual(await store.read(target,saved),bytes);
  await assert.rejects(store.read({...target,caseId:other},saved),/TARGET_MISMATCH/);
  assert.equal(calls.length,5);
});
test('storage rejects conflicts, ambiguous write, wrong generation and byte mismatch without retry',async()=>{
  let calls=0;
  const conflict=new GcsAssessmentArtifactStore(bucket,async()=>'token',async()=>{calls++;return new Response(null,{status:412});});
  await assert.rejects(conflict.create(target,bytes),/RECONCILE_NO_RETRY/);assert.equal(calls,1);
  const failed=new GcsAssessmentArtifactStore(bucket,async()=>'token',async()=>{calls++;throw Error('network');});
  await assert.rejects(failed.create(target,bytes),/OUTCOME_UNKNOWN_NO_RETRY/);assert.equal(calls,2);
  const corrupt=new GcsAssessmentArtifactStore(bucket,async()=>'token',async(url)=>url.includes('alt=media')?new Response(new Uint8Array(Buffer.from('%PDF-1.7\ncorrupted\n'))):Response.json(meta));
  await assert.rejects(corrupt.create(target,bytes),/BYTES_MISMATCH|TOO_LARGE/);
  const wrong=new GcsAssessmentArtifactStore(bucket,async()=>'token',async(_url,init)=>Response.json({...meta,generation:init.method==='POST'?meta.generation:'99'}));
  await assert.rejects(wrong.create(target,bytes),/METADATA_MISMATCH/);
});
const clock=new Date('2026-12-05T01:00:00Z');
const request:AssessmentResolutionRequest={requestId:id,scope:{caseId:id,tenantId:id,organizationId:id,serviceId:id,supportTargetId:id,actorId:other,
  servicePrincipal:'isolated-principal',mappingRevision:1},purpose:'REVIEW',references:[{kind:'FACT',id:'synthetic',version:1,hash:'a'.repeat(64)}]};
const response={requestId:id,scope:request.scope,purpose:'REVIEW',decisionId:'synthetic-decision',decidedAt:'2026-12-05T00:59:00Z',
  validUntil:'2026-12-05T01:03:00Z',references:[{reference:request.references[0],allowed:true,revoked:false,statement:'架空の確認事実',state:'VERIFIED_FACT'}]};
test('resolution requires exact scope, purpose, version, fresh decision and verified typed state',()=>{
  assert.equal(validateAssessmentResolution(request,response,clock).decisionId,'synthetic-decision');
  for(const raw of [
    {...response,scope:{...response.scope,organizationId:other}},
    {...response,purpose:'APPROVAL'},
    {...response,validUntil:'2026-12-05T00:59:30Z'},
    {...response,references:[{...response.references[0],revoked:true}]},
    {...response,references:[{...response.references[0],reference:{...request.references[0],version:2}}]},
    {...response,references:[{...response.references[0],state:'UNKNOWN'}]},
    {...response,references:[]},
  ])assert.throws(()=>validateAssessmentResolution(request,raw,clock),/FACTACT_/);
});
test('approval obtains a fresh purpose-specific decision and rejects changed FACT text',async()=>{
  const resolver={resolve:async(sent:AssessmentResolutionRequest)=>({...response,requestId:sent.requestId,purpose:'APPROVAL',scope:sent.scope,references:[{...response.references[0],reference:sent.references[0]}]})};
  const input={scope:request.scope,reviewResolutionHash:'f'.repeat(64),references:request.references,
    factClaims:[{reference:request.references[0]!,statement:response.references[0]!.statement}]};
  const approved=await resolveAssessmentApproval(input,resolver,()=>clock);
  assert.equal(approved.reviewResolutionHash,'f'.repeat(64));assert.equal(approved.approvalReceipt.decisionId,'synthetic-decision');
  await assert.rejects(resolveAssessmentApproval({...input,factClaims:[{reference:request.references[0]!,statement:'changed'}]},resolver,()=>clock),/FACT_TEXT_MISMATCH/);
});

test('approval validates receipt expiry at response time, not request start',async()=>{
  let now=clock;
  const resolver={resolve:async(sent:AssessmentResolutionRequest)=>{now=new Date('2026-12-05T01:04:00Z');return {...response,requestId:sent.requestId,purpose:'APPROVAL',scope:sent.scope};}};
  await assert.rejects(resolveAssessmentApproval({scope:request.scope,reviewResolutionHash:'f'.repeat(64),references:request.references,
    factClaims:[{reference:request.references[0]!,statement:response.references[0]!.statement}]},resolver,()=>now),/FACTACT_RESOLUTION_EXPIRED/);
});
