'use strict';
// Offline preparation only. No DB, role, Secret, Cloud or route mutation.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const gitRaw=(root,args)=>execFileSync('git',['-C',root,...args]);
const git=(root,args)=>gitRaw(root,args).toString().trim();
const must=(v,why)=>{if(!v)throw Error('ASSESSMENT_FORMAL_CANDIDATE_INVALID:'+why)};
function build(root,reviewed,output){
 const manifestPath=path.join(root,'migration-allowlists/production-assessment-formal-boundary.candidate.json');
 const bytes=fs.readFileSync(manifestPath),m=JSON.parse(bytes);
 must(m.status==='CANDIDATE_ONLY_NOT_EXECUTION_APPROVED'&&Object.values(m.execution).every(v=>v===false),'APPROVAL');
 must(m.role.name==='sales_tools_assessment_runtime'&&m.role.pool_max_per_instance===1&&!m.role.fallback_to_legacy_credentials,'ROLE');
 must(/^[a-f0-9]{40}$/.test(reviewed)&&git(root,['rev-parse','HEAD'])===reviewed,'HEAD');
 must(git(root,['status','--porcelain'])==='','WORKTREE');
 must(m.ordered_sql.length===13&&m.ordered_sql.every((e,i)=>e.order===i+1),'ORDER');
 const files=m.ordered_sql.map(e=>{
  const relative='prototypes/paid-assessment-work-tool/'+e.filename;
  const raw=gitRaw(root,['show',reviewed+':'+relative]);
  must(git(root,['rev-parse',reviewed+':'+relative])===e.git_blob_id&&raw.length===e.byte_count&&sha(raw)===e.sha256,'BYTES:'+e.filename);
  return {name:e.filename,raw};
 });
 must(path.isAbsolute(output)&&!fs.existsSync(output),'OUTPUT');fs.mkdirSync(output,{mode:0o700});
 try{
  fs.mkdirSync(path.join(output,'candidate-sql'),{mode:0o700});
  for(const f of files)fs.writeFileSync(path.join(output,'candidate-sql',f.name),f.raw,{flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(output,'manifest.json'),bytes,{flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(output,'PREPARATION_ONLY.txt'),'NO EXECUTION, ROLE, GRANT, SECRET, ROUTE MOUNT OR CUSTOMER DELIVERY APPROVAL.\n',{flag:'wx',mode:0o600});
  return {event:'ASSESSMENT_FORMAL_BOUNDARY_PREPARED',reviewed,count:files.length,manifest_sha256:sha(bytes),execution_authorized:false};
 }catch(e){fs.rmSync(output,{recursive:true,force:true});throw e;}
}
if(require.main===module){try{const [rev,out]=process.argv.slice(2);must(rev&&out,'ARGS');console.log(JSON.stringify(build(process.cwd(),rev,out)));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={build};
