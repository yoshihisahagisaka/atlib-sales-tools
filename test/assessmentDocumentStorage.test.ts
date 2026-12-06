import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {GcsAssessmentDocumentStore,assessmentDocumentKey,assessmentArtifactKey,type AssessmentDocumentTarget} from '../src/services/assessmentArtifactStorage';
const caseId='11111111-1111-4111-8111-111111111111',sourceId='22222222-2222-4222-8222-222222222222';
const target:AssessmentDocumentTarget={caseId,sourceId,version:1,format:'PDF'};
const bytes=Buffer.from('%PDF-1.7\nsynthetic transport fixture');
const bucket='isolated-assessment-source-test',key=assessmentDocumentKey(target);
test('private document original reuses exact generation, SHA and create-only transport without artifact-key collision',async()=>{
 const calls:string[]=[];
 const meta={bucket,name:key,generation:'123',size:String(bytes.length),contentType:'application/pdf'};
 const store=new GcsAssessmentDocumentStore(bucket,async()=>'synthetic-token',async(url,init)=>{
   calls.push(url);assert.equal(init.redirect,'error');
   if(init.method==='POST'){assert.match(url,/ifGenerationMatch=0/);assert.deepEqual(Buffer.from(init.body as Uint8Array),bytes);return Response.json(meta);}
   assert.match(url,/generation=123/);
   return url.includes('alt=media')?new Response(new Uint8Array(bytes)):Response.json(meta);
 });
 assert.notEqual(key,assessmentArtifactKey({caseId,artifactId:sourceId,version:1,format:'PDF'}));
 const location=await store.create(target,bytes);
 assert.equal(location.sha256,createHash('sha256').update(bytes).digest('hex'));
 assert.deepEqual(await store.read(target,location),bytes);
 const count=calls.length;
 await assert.rejects(store.read({...target,caseId:sourceId},location),/TARGET_MISMATCH/);
 await assert.rejects(store.create({...target,format:'XLSX'},bytes),/HEADER_INVALID/);
 assert.equal(calls.length,count);
});
test('document write conflict stops without retry',async()=>{
 let calls=0;
 const store=new GcsAssessmentDocumentStore(bucket,async()=>'token',async()=>{calls++;return new Response(null,{status:412});});
 await assert.rejects(store.create(target,bytes),/RECONCILE_NO_RETRY/);
 assert.equal(calls,1);
});
