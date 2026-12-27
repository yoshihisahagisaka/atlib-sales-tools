'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {cvdHeader,fresh,signatureManifest}=require('../scripts/assessment/supportWorker.cjs');
const built='2026-12-23T00:00:00.000Z',epoch=Date.parse(built)/1000;
const header=(version=28219,seconds=epoch)=>Buffer.from(('ClamAV-VDB:23 Dec 2026 00-00 +0000:'+version+':1:100:md5:signature:builder:'+seconds).padEnd(512,' '),'ascii');
test('daily header and exact real-time 24 hour bound, no file mtime substitution',()=>{
 assert.deepEqual(cvdHeader(header()),{dailyVersion:28219,dailyBuiltAt:built});
 assert.doesNotThrow(()=>fresh(built,Date.parse(built)+86399999));
 assert.throws(()=>fresh(built,Date.parse(built)+86400000));
 assert.throws(()=>fresh(built,Date.parse(built)-1));
 assert.throws(()=>fresh('invalid',Date.parse(built)));
 assert.throws(()=>cvdHeader(Buffer.alloc(512)));
 assert.throws(()=>cvdHeader(header(0)));
 assert.throws(()=>cvdHeader(header().subarray(0,511)));
});
test('manifest is bound to exact three CVD bytes and metadata, rejects unknown and linked files',async(t)=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'assessment-unit-definitions-'));
 // Windows has no POSIX getuid or directory permission bits. Model only those
 // metadata fields in this synthetic test; file names and bytes remain real.
 const synthetic=typeof process.getuid!=='function';
 const originalUid=Object.getOwnPropertyDescriptor(process,'getuid');
 let linked=false,wrongUid=false,wrongMode=false;
 try{
  if(synthetic){
   Object.defineProperty(process,'getuid',{configurable:true,value:()=>65532});
   const lstat=fs.lstat;
   t.mock.method(fs,'lstat',async(fp,...args)=>{
    const st=await lstat(fp,...args);
    if(fp===dir||path.dirname(fp)===dir){
     st.uid=wrongUid?65533:65532;
     if(fp===dir)st.mode=(st.mode&~0o777)|(wrongMode?0o755:0o700);
     else{
      st.nlink=1;
      if(linked&&fp===path.join(dir,'daily.cvd')){
       st.isFile=()=>false;st.isSymbolicLink=()=>true;
      }
     }
    }
    return st;
   });
  }
  for(const name of ['bytecode.cvd','daily.cvd','main.cvd'])await fs.writeFile(path.join(dir,name),Buffer.concat([header(),Buffer.from(name)]));
  const before=await signatureManifest(dir);
  assert.equal(before.definitionPolicy,'OFFICIAL_CVD_FRESHCLAM_V1');
  assert.equal(before.dailyBuiltAt,built);
  await fs.appendFile(path.join(dir,'main.cvd'),'tamper');
  assert.notEqual((await signatureManifest(dir)).signatureVersion,before.signatureVersion);
  const extra=path.join(dir,'custom.ndb');await fs.writeFile(extra,'custom');
  await assert.rejects(signatureManifest(dir));await fs.unlink(extra);
  await fs.rename(path.join(dir,'main.cvd'),path.join(dir,'main.cld'));
  await assert.rejects(signatureManifest(dir));await fs.rename(path.join(dir,'main.cld'),path.join(dir,'main.cvd'));
  if(synthetic){
   wrongUid=true;await assert.rejects(signatureManifest(dir),{message:'ASSESSMENT_SUPPORT_REJECTED'});wrongUid=false;
   wrongMode=true;await assert.rejects(signatureManifest(dir),{message:'ASSESSMENT_SUPPORT_REJECTED'});wrongMode=false;
   linked=true;
  }else{
   await fs.unlink(path.join(dir,'daily.cvd'));await fs.symlink('main.cvd',path.join(dir,'daily.cvd'));
  }
  await assert.rejects(signatureManifest(dir),{message:'ASSESSMENT_SUPPORT_REJECTED'});
 }finally{
  if(synthetic){
   t.mock.restoreAll();
   if(originalUid)Object.defineProperty(process,'getuid',originalUid);
   else delete process.getuid;
  }
  await fs.rm(dir,{recursive:true,force:true});
 }
});
