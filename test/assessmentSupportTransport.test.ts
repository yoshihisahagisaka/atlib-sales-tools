import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createAssessmentRemoteScanner} from '../src/services/assessmentSupportTransport';
import {BoundedAssessmentDocumentInspector} from '../src/services/assessmentDocumentInspector';

const bucket='msp-zabbix-assessment-production-originals-an1';
const origin='https://assessment-scanner-example.run.app';
const imageDigest='sha256:'+'a'.repeat(64),signatureVersion='b'.repeat(64);
const bytes=Buffer.from('%PDF-1.4\n1 0 obj\n<</Type /Page>>\nendobj\nstartxref\n0\n%%EOF\n');
const loc={bucket,key:'assessment/source/v1/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002/v1/original.pdf',
 generation:'1234',sizeBytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
const scannedAt='2026-12-20T00:00:00.000Z';
const good={...loc,decision:'CLEAN',engine:'ClamAV',signatureVersion,imageDigest,scannedAt};
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
const scanner=(fetcher:(url:string,init:RequestInit)=>Promise<Response>)=>createAssessmentRemoteScanner({
 origin,bucket,imageDigest,signatureVersion,token:async(aud)=>{assert.equal(aud,origin);return 'fixture-token';},fetcher});
test('scanner binds the entire immutable GCS location, image and signatures; inspector accepts exact fresh SHA',async()=>{
 let calls=0;
 const remote=scanner(async(url,init)=>{
  calls++;assert.equal(url,origin+'/scan');assert.equal(init.method,'POST');assert.equal(init.redirect,'error');
  assert.equal((init.headers as Record<string,string>).Authorization,'Bearer fixture-token');
  assert.deepEqual(JSON.parse(Buffer.from(init.body as Uint8Array).toString()),loc);
  return response(good);
 });
 const result=await new BoundedAssessmentDocumentInspector(remote,'fixture',()=>new Date(scannedAt)).inspect(bytes,'PDF',loc);
 assert.equal(result.sha256,loc.sha256);assert.equal(result.policyVersion,'fixture:'+signatureVersion);assert.equal(calls,1);
});
test('scanner refuses missing or mismatched source before external calls',async()=>{
 const remote=scanner(async()=>{assert.fail('unexpected fetch');});
 await assert.rejects(remote.scan(bytes));
 await assert.rejects(remote.scan(bytes,{...loc,bucket:'other-bucket'}));
 await assert.rejects(remote.scan(bytes,{...loc,sha256:'0'.repeat(64)}));
 await assert.rejects(remote.scan(bytes,{...loc,sizeBytes:1}));
});
test('scanner rejects verdict or any binding mismatch',async()=>{
 for(const altered of [
  {...good,bucket:'other-bucket'}, {...good,key:'other-key'}, {...good,generation:'1235'}, {...good,sizeBytes:1},
  {...good,sha256:'0'.repeat(64)}, {...good,imageDigest:'sha256:'+'0'.repeat(64)},
  {...good,signatureVersion:'0'.repeat(64)}, {...good,decision:'INFECTED'},
  {...good,extra:true},{...good,scannedAt:'invalid'}
 ])await assert.rejects(scanner(async()=>response(altered)).scan(bytes,loc));
});
test('scanner refuses redirect, auth failure, wrong content type and oversized receipt, without retry',async()=>{
 for(const make of [
  ()=>response(good,302),()=>response(good,403),
  ()=>new Response(JSON.stringify(good),{headers:{'content-type':'text/plain'}}),
  ()=>response({...good,extra:'x'.repeat(9000)})
 ]){
  let calls=0;await assert.rejects(scanner(async()=>{calls++;return make();}).scan(bytes,loc));assert.equal(calls,1);
 }
});
test('scanner requires a fixed HTTPS Cloud Run origin, never a caller path or alternate host',()=>{
 for(const bad of ['http://scanner.run.app','https://scanner.run.app/a','https://scanner.run.app:444','https://scanner.example.com','https://user@scanner.run.app'])
  assert.throws(()=>createAssessmentRemoteScanner({origin:bad,bucket,imageDigest,signatureVersion,token:async()=>''}));
});
