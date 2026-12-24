import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createAssessmentRemoteScanner} from '../src/services/assessmentSupportTransport';
import {BoundedAssessmentDocumentInspector} from '../src/services/assessmentDocumentInspector';

const bucket='msp-zabbix-assessment-production-originals-an1';
const origin='https://assessment-scanner-example.run.app';
const imageDigest='sha256:'+'a'.repeat(64);
const bytes=Buffer.from('%PDF-1.4\n1 0 obj\n<</Type /Page>>\nendobj\nstartxref\n0\n%%EOF\n');
const loc={bucket,key:'assessment/source/v1/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002/v1/original.pdf',
 generation:'1234',sizeBytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
const scannedAt='2026-12-20T00:00:00.000Z';
const dailyBuiltAt='2026-12-19T18:00:00.000Z',dailyVersion=28219;
const signatureManifest:[string,string,string]=['bytecode.cvd '+'b'.repeat(64),'daily.cvd '+'c'.repeat(64),'main.cvd '+'d'.repeat(64)];
const manifestHash=(entries:string[],version:number,built:string)=>createHash('sha256').update([...entries,'daily-version '+version,'daily-built-at '+built].join('\n')).digest('hex');
const signatureVersion=manifestHash(signatureManifest,dailyVersion,dailyBuiltAt);
const good={...loc,decision:'CLEAN',engine:'ClamAV',definitionPolicy:'OFFICIAL_CVD_FRESHCLAM_V1',signatureManifest,dailyVersion,dailyBuiltAt,signatureVersion,imageDigest,scannedAt};
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
const scanner=(fetcher:(url:string,init:RequestInit)=>Promise<Response>)=>createAssessmentRemoteScanner({
 origin,bucket,imageDigest,now:()=>new Date(scannedAt),token:async(aud)=>{assert.equal(aud,origin);return 'fixture-token';},fetcher});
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
  {...good,extra:true},{...good,scannedAt:'invalid'}, {...good,engine:'other'},
  {...good,definitionPolicy:'legacy'}, {...good,signatureManifest:signatureManifest.slice().reverse()},
  {...good,signatureManifest:[signatureManifest[0],signatureManifest[1],signatureManifest[1]]},
  {...good,dailyVersion:dailyVersion+1}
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
  assert.throws(()=>createAssessmentRemoteScanner({origin:bad,bucket,imageDigest,token:async()=>''}));
});

test('scanner accepts a rotated official manifest without redeploying, rejects stale/future definitions even with coherent hashes',async()=>{
 const rotated=[signatureManifest[0],'daily.cvd '+'e'.repeat(64),signatureManifest[2]];
 const next={...good,signatureManifest:rotated,dailyVersion:dailyVersion+1,signatureVersion:manifestHash(rotated,dailyVersion+1,dailyBuiltAt)};
 let result=await scanner(async()=>response(next)).scan(bytes,loc) as {signatureVersion:string};
 assert.equal(result.signatureVersion,next.signatureVersion);
 for(const built of ['2026-12-19T00:00:00.000Z','2026-12-20T00:00:01.000Z']){
  const altered={...good,dailyBuiltAt:built,signatureVersion:manifestHash(signatureManifest,dailyVersion,built)};
  await assert.rejects(scanner(async()=>response(altered)).scan(bytes,loc));
 }
 await assert.rejects(scanner(async()=>response({...good,scannedAt:'2026-12-20T00:02:00.000Z'})).scan(bytes,loc));
});
