'use strict';
// Source candidate only. No production authorization is conveyed by this file.
const {createServer}=require('node:http');
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const MAX=32*1024*1024,sha=b=>createHash('sha256').update(b).digest('hex');
const HASH=/^[0-9a-f]{64}$/,DIGEST=/^sha256:[0-9a-f]{64}$/;
const ORIGIN='msp-zabbix-assessment-production-originals-an1';
const SA='assessment-scanner-production@msp-zabbix.iam.gserviceaccount.com';
const SIGDIR='/opt/assessment-signatures';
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
const command=async(bin,args,timeout,cwd)=>exec(bin,args,{cwd,env:{PATH:'/usr/bin:/bin',HOME:'/tmp',LANG:'C.UTF-8',TZ:'UTC'},
 timeout,maxBuffer:1024*1024,encoding:'utf8',killSignal:'SIGKILL'});
async function signatureManifest(){
 const names=(await fs.readdir(SIGDIR)).sort();
 if(names.length!==3||!['main','daily','bytecode'].every(prefix=>names.filter(n=>new RegExp('^'+prefix+'\\.(cvd|cld)$').test(n)).length===1))reject();
 const entries=[];
 for(const name of names){
  const fp=path.join(SIGDIR,name),stat=await fs.lstat(fp);
  if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o222)!==0||stat.uid!==0)reject();
  entries.push(name+' '+sha(await fs.readFile(fp)));
 }
 return {entries,hash:sha(Buffer.from(entries.join('\n'),'utf8'))};
}
async function scan(loc,signatureVersion,imageDigest){
 const bytes=await getBytes(loc);
 const root=await fs.mkdtemp('/tmp/assessment-scan-');
 try{
  const file=path.join(root,'original');
  await fs.writeFile(file,bytes,{flag:'wx',mode:0o400});
  // Exit 0 AND the actual single-file OK result are required. Exit 1 (including
  // limits/encryption alerts), exit 2, stale signatures, timeout: reject.
  const output=await command('/usr/bin/clamscan',[
   '--database='+SIGDIR,'--official-db-only=yes','--fail-if-cvd-older-than=1',
   '--alert-exceeds-max=yes','--alert-encrypted=yes','--alert-macros=yes',
   '--max-filesize=32M','--max-scansize=128M','--max-files=2000','--max-recursion=16',
   '--max-scantime=45000','--no-summary','--stdout',file],60000,root);
  if(output.stderr.trim()||output.stdout.trim()!==file+': OK'||sha(await fs.readFile(file))!==loc.sha256)reject();
  return {...loc,decision:'CLEAN',engine:'ClamAV',signatureVersion,imageDigest,scannedAt:new Date().toISOString()};
 }finally{await fs.rm(root,{recursive:true,force:true});}
}
async function start(){
 if(process.getuid?.()!==65532||process.getgid?.()!==65532)reject();
 const mode=process.env.ASSESSMENT_SUPPORT_WORKER_MODE,imageDigest=needs(process.env.ASSESSMENT_IMAGE_DIGEST,DIGEST);
 const port=Number(process.env.PORT||8080);if(!Number.isInteger(port)||port<1||port>65535)reject();
 if(mode!=='SCANNER_PRIVATE_ACCEPTANCE')reject();
 if(await metadata('project/project-id')!==project||await metadata('instance/service-accounts/default/email')!==SA)reject();
 const scannerManifest=await signatureManifest();
 if(scannerManifest.hash!==needs(process.env.ASSESSMENT_SIGNATURE_MANIFEST_SHA256,HASH))reject();
 let busy=false;
 const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method==='GET'&&req.url==='/healthz'){res.statusCode=200;res.end('ok');return;}
  if(req.method!=='POST'||req.url!=='/scan'){res.statusCode=404;res.end();return;}
  if(busy){res.statusCode=503;res.end();return;}busy=true;
  try{
   if(req.headers['content-type']!=='application/json')reject();
   const loc=location(JSON.parse((await bounded(req,8192)).toString('utf8')));
   const receipt=await scan(loc,scannerManifest.hash,imageDigest);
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
module.exports={location,signatureManifest};
