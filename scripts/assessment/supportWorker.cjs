'use strict';
// Source candidate only. No production authorization is conveyed by this file.
const {createServer}=require('node:http');
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const {createReadStream}=require('node:fs');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const MAX=32*1024*1024,sha=b=>createHash('sha256').update(b).digest('hex');
const HASH=/^[0-9a-f]{64}$/,DIGEST=/^sha256:[0-9a-f]{64}$/;
const ORIGIN='msp-zabbix-assessment-production-originals-an1';
const SA='assessment-scanner-production@msp-zabbix.iam.gserviceaccount.com';
const SEED='/opt/assessment-signatures';
const NAMES=['bytecode.cvd','daily.cvd','main.cvd'];
const POLICY='OFFICIAL_CVD_FRESHCLAM_V1',DAY=86400000,REFRESH=6*3600000,COOLDOWN=3600000;
const CONFIG='/usr/local/etc/freshclam-assessment.conf';
const project='msp-zabbix';
function reject(){throw Error('ASSESSMENT_SUPPORT_REJECTED');}
function needs(v,pattern){if(typeof v!=='string'||!pattern.test(v))reject();return v;}
function exactKeys(o,keys){if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).sort().join(',')!==[...keys].sort().join(','))reject();}
async function bounded(body,limit){
 if(!body)reject();let n=0;const chunks=[];
 for await(const chunk of body){const b=Buffer.from(chunk);n+=b.length;if(n>limit)reject();chunks.push(b);}
 if(n===0)reject();return Buffer.concat(chunks,n);
}
async function metadata(resource){
 const r=await fetch('http://metadata.google.internal/computeMetadata/v1/'+resource,{
  headers:{'Metadata-Flavor':'Google'},redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!r.ok||r.headers.get('metadata-flavor')!=='Google')reject();
 return (await bounded(r.body,8192)).toString('utf8');
}
async function token(){
 const v=JSON.parse(await metadata('instance/service-accounts/default/token'));
 if(typeof v.access_token!=='string'||v.token_type!=='Bearer'||v.expires_in<=0)reject();
 return v.access_token;
}
function location(v){
 exactKeys(v,['bucket','key','generation','sizeBytes','sha256']);
 if(v.bucket!==ORIGIN)reject();
 const uuid='[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
 needs(v.key,new RegExp('^assessment/source/v1/'+uuid+'/'+uuid+'/v1/original\\.(pdf|xlsx)$'));
 needs(v.generation,/^[1-9][0-9]{0,29}$/);needs(v.sha256,HASH);
 if(!Number.isInteger(v.sizeBytes)||v.sizeBytes<5||v.sizeBytes>MAX)reject();
 return v;
}
async function getBytes(l){
 const query='https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(l.bucket)+'/o/'+encodeURIComponent(l.key)+'?generation='+l.generation;
 const headers={Authorization:'Bearer '+await token()};
 const get=u=>fetch(u,{headers,redirect:'error',signal:AbortSignal.timeout(15000)});
 const meta=await get(query+'&fields=bucket%2Cname%2Cgeneration%2Csize%2CcontentType');
 if(meta.status!==200)reject();
 const m=JSON.parse((await bounded(meta.body,65536)).toString('utf8'));
 const mime=l.key.endsWith('.pdf')?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
 if(m.bucket!==l.bucket||m.name!==l.key||m.generation!==l.generation||m.size!==String(l.sizeBytes)||m.contentType!==mime)reject();
 const data=await get(query+'&alt=media');if(data.status!==200)reject();
 const bytes=await bounded(data.body,l.sizeBytes);
 if(bytes.length!==l.sizeBytes||sha(bytes)!==l.sha256)reject();return bytes;
}
const command=async(bin,args,timeout,cwd)=>exec(bin,args,{cwd,env:{PATH:'/usr/bin:/bin',HOME:'/tmp',LANG:'C.UTF-8',TZ:'UTC',CURL_CA_BUNDLE:'/etc/ssl/certs/ca-certificates.crt'},
 timeout,maxBuffer:1024*1024,encoding:'utf8',killSignal:'SIGKILL'});
// CVD only: FreshClam authenticates the vendor download and sigtool checks
// the three archives. Never accept a locally supplied/custom signature DB.
function fresh(builtAt,now){
 const at=Date.parse(builtAt);
 if(!Number.isFinite(now)||!Number.isFinite(at)||new Date(at).toISOString()!==builtAt||at>now||now-at>=DAY)reject();
}
function cvdHeader(header){
 if(header.length!==512)reject();
 const fields=header.toString('ascii').split('\0',1)[0].trim().split(':');
 if(fields.length!==9||fields[0]!=='ClamAV-VDB'||! /^[1-9][0-9]{0,9}$/.test(fields[2])||! /^[1-9][0-9]{9}$/.test(fields[8]))reject();
 return {dailyVersion:Number(fields[2]),dailyBuiltAt:new Date(Number(fields[8])*1000).toISOString()};
}
async function fileHash(file){
 const h=createHash('sha256');for await(const chunk of createReadStream(file))h.update(chunk);return h.digest('hex');
}
async function signatureManifest(dir,verify=false){
 const ds=await fs.lstat(dir);
 if(!ds.isDirectory()||ds.isSymbolicLink()||ds.uid!==process.getuid()||(ds.mode&0o777)!==0o700)reject();
 const names=(await fs.readdir(dir)).sort();
 if(!NAMES.every(n=>names.includes(n))||names.some(n=>!NAMES.includes(n)&&n!=='freshclam.dat'))reject();
 if(names.includes('freshclam.dat')){
  const st=await fs.lstat(path.join(dir,'freshclam.dat'));
  if(!st.isFile()||st.isSymbolicLink()||st.uid!==process.getuid()||st.nlink!==1)reject();
 }
 const entries=[];let daily;
 for(const name of NAMES){
  const fp=path.join(dir,name),st=await fs.lstat(fp);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.uid!==process.getuid()||st.size<=512||st.size>512*1024*1024)reject();
  if(verify){
   const result=await command('/usr/local/bin/sigtool',['--info',fp],15000,dir);
   if(result.stderr.trim()||!result.stdout.split(/\r?\n/).includes('Verification OK.'))reject();
  }
  if(name==='daily.cvd'){
   const h=await fs.open(fp,'r');try{
    const header=Buffer.alloc(512),r=await h.read(header,0,512,0);if(r.bytesRead!==512)reject();daily=cvdHeader(header);
   }finally{await h.close();}
  }
  entries.push(name+' '+await fileHash(fp));
 }
 const canonical=[...entries,'daily-version '+daily.dailyVersion,'daily-built-at '+daily.dailyBuiltAt].join('\n');
 return {definitionPolicy:POLICY,signatureManifest:entries,...daily,signatureVersion:sha(Buffer.from(canonical,'utf8'))};
}
async function createDefinitions(){
 // One private, ephemeral directory per nonroot instance; no new volume,
 // shared store, daemon, cron or customer data in the updater directory.
 const dir=await fs.mkdtemp('/tmp/assessment-definitions-');
 await fs.chmod(dir,0o700);
 let accepted=null,lastAttempt=-Infinity,latest=null;
 try{
  for(const name of NAMES){
   const source=path.join(SEED,name);
   let st;try{st=await fs.lstat(source);}catch(e){if(e.code==='ENOENT')continue;throw e;}
   if(!st.isFile()||st.isSymbolicLink()||st.uid!==0||(st.mode&0o222)!==0)reject();
   const target=path.join(dir,name);await fs.copyFile(source,target);await fs.chmod(target,0o600);
  }
 }catch(e){await fs.rm(dir,{recursive:true,force:true});throw e;}
 return {dir,async current(){
  const now=Date.now();
  const due=!accepted||now-lastAttempt>=REFRESH||now>=Date.parse(accepted.dailyBuiltAt)+DAY;
  if(due){
   if(now-lastAttempt<COOLDOWN){accepted=null;console.error('ASSESSMENT_SIGNATURE_REFRESH_DEFERRED');reject();}
   accepted=null;lastAttempt=now;
   try{
    await command('/usr/local/bin/freshclam',['--config-file='+CONFIG,'--datadir='+dir],90000,dir);
    const next=await signatureManifest(dir,true);fresh(next.dailyBuiltAt,Date.now());
    if(latest&&(next.dailyVersion<latest.dailyVersion||Date.parse(next.dailyBuiltAt)<Date.parse(latest.dailyBuiltAt)))reject();
    latest=next;accepted=next;
    console.info('ASSESSMENT_SIGNATURE_REFRESH_PASS',JSON.stringify(next));
   }catch{console.error('ASSESSMENT_SIGNATURE_REFRESH_FAILED');reject();}
  }
  try{
   const observed=await signatureManifest(dir);
   if(observed.signatureVersion!==accepted.signatureVersion)reject();
   fresh(observed.dailyBuiltAt,Date.now());return observed;
  }catch{accepted=null;console.error('ASSESSMENT_SIGNATURE_INTEGRITY_FAILED');reject();}
 },async close(){await fs.rm(dir,{recursive:true,force:true});}};
}
async function scanOriginal(bytes,loc,definitions,manifest,imageDigest){
 try{fresh(manifest.dailyBuiltAt,Date.now());}catch{console.error('ASSESSMENT_SIGNATURE_FRESHNESS_FAILED');reject();}
 if(bytes.length!==loc.sizeBytes||sha(bytes)!==loc.sha256)reject();
 const root=await fs.mkdtemp('/tmp/assessment-scan-');
 try{
  const file=path.join(root,'original');
  await fs.writeFile(file,bytes,{flag:'wx',mode:0o400});
  // Exit 0 AND the actual single-file OK result are required. Exit 1 (including
  // limits/encryption alerts), exit 2, stale signatures, timeout: reject.
  const output=await command('/usr/bin/clamscan',[
   '--database='+definitions.dir,'--official-db-only=yes','--fail-if-cvd-older-than=1',
   '--alert-exceeds-max=yes','--alert-encrypted=yes','--alert-macros=yes',
   '--max-filesize=32M','--max-scansize=128M','--max-files=2000','--max-recursion=16',
   '--max-scantime=45000','--no-summary','--stdout',file],60000,root);
  if(output.stderr.trim()||output.stdout.trim()!==file+': OK'||sha(await fs.readFile(file))!==loc.sha256)reject();
  try{
   const observed=await signatureManifest(definitions.dir);
   if(observed.signatureVersion!==manifest.signatureVersion)reject();
   const scannedAt=new Date().toISOString();fresh(observed.dailyBuiltAt,Date.parse(scannedAt));
   return {...loc,decision:'CLEAN',engine:'ClamAV',...observed,imageDigest,scannedAt};
  }catch{console.error('ASSESSMENT_SIGNATURE_INTEGRITY_FAILED');reject();}
 }finally{await fs.rm(root,{recursive:true,force:true});}
}
async function start(){
 if(process.getuid?.()!==65532||process.getgid?.()!==65532)reject();
 const mode=process.env.ASSESSMENT_SUPPORT_WORKER_MODE,imageDigest=needs(process.env.ASSESSMENT_IMAGE_DIGEST,DIGEST);
 const port=Number(process.env.PORT||8080);if(!Number.isInteger(port)||port<1||port>65535)reject();
 if(mode!=='SCANNER_PRIVATE_FRESHCLAM_V1'||process.env.ASSESSMENT_SIGNATURE_MANIFEST_SHA256!==undefined)reject();
 if(await metadata('project/project-id')!==project||await metadata('instance/service-accounts/default/email')!==SA)reject();
 const definitions=await createDefinitions();
 let busy=false;
 const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method==='GET'&&req.url==='/healthz'){res.statusCode=200;res.end('ok');return;}
  if(req.method!=='POST'||req.url!=='/scan'){res.statusCode=404;res.end();return;}
  if(busy){res.statusCode=503;res.end();return;}busy=true;
  try{
   if(req.headers['content-type']!=='application/json')reject();
   const loc=location(JSON.parse((await bounded(req,8192)).toString('utf8')));
   const manifest=await definitions.current();
   const receipt=await scanOriginal(await getBytes(loc),loc,definitions,manifest,imageDigest);
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify(receipt));
  }catch{res.statusCode=422;res.end('ASSESSMENT_SUPPORT_REJECTED');}
  finally{busy=false;}
 });
 server.requestTimeout=120000;server.headersTimeout=10000;
 // Scanner relies on platform IAM before requests hit the process and must
 // have only the runtime SA as invoker.
 server.listen(port,'0.0.0.0',()=>console.info('ASSESSMENT_SUPPORT_READY'));
}
if(require.main===module)start().catch(()=>{console.error('ASSESSMENT_SUPPORT_START_REJECTED');process.exitCode=1;});
module.exports={location,signatureManifest,createDefinitions,scanOriginal,cvdHeader,fresh};
