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
 const bytes=Buffer.from(fs.readFileSync(manifestPath,'utf8').replace(/\r?\n/g,'\r\n'),'utf8'),m=JSON.parse(bytes);
 must(sha(bytes)==='826ac015728fa9347659a9485996e221892fd0aecf540260e739e6c3cef8ce8b','MANIFEST_HASH');
 must(m.status==='CANDIDATE_ONLY_NOT_EXECUTION_APPROVED'&&Object.values(m.execution).every(v=>v===false),'APPROVAL');
 must(m.role.name==='sales_tools_assessment_runtime'&&!m.role.login&&m.role.connection_limit===1&&m.role.pool_max_per_instance===1&&!m.role.fallback_to_legacy_credentials,'ROLE');
 must(m.login_role.name==='sales_tools_assessment_login'&&m.login_role.login&&m.login_role.connection_limit===1&&m.login_role.member_of===m.role.name&&!m.login_role.admin_option&&m.login_role.inherit_option&&m.login_role.set_option,'LOGIN_ROLE');
 must(m.atomic_application.protocol==='EXISTING_ADVISORY_LOCK_SINGLE_TRANSACTION'&&m.atomic_application.sql_count===13&&
  m.atomic_application.deny_before_commit&&!m.atomic_application.partial_commit_allowed&&!m.atomic_application.global_default_acl_change,'ATOMIC');
 must(m.atomic_application.ledger_entries==='PENDING_FORMAL_NUMBERING_APPROVAL'&&m.connection.environment_prefix==='ASSESSMENT_DB_'&&
  m.connection.pool_max_per_instance===1&&!m.connection.legacy_fallback&&m.assignment_operations.runtime_table_dml===false,'BOUNDARY');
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
  const foundation=gitRaw(root,['show',reviewed+':migration-allowlists/production-assessment-foundation-037-038.candidate.json']);
  must(sha(foundation)==='83c3028084f8b38cce2518f741bfa197fce52067e0de2beb7250846541551af1','FOUNDATION_MANIFEST_HASH');
  fs.writeFileSync(path.join(output,'foundation-manifest.json'),foundation,{flag:'wx',mode:0o600});
  for(const relative of ['migration-allowlists/production-assessment-formal-boundary-numbering.candidate.json','scripts/migration/assessmentProductionFormalBoundaryAtomic.cjs',
   'scripts/migration/runAssessmentProductionFormalBoundary.cjs','scripts/migration/verifyAssessmentProductionFormalBoundary.cjs',
   'Dockerfile.assessment-production-formal-boundary.candidate','package.json','package-lock.json']){
   const target=path.join(output,path.basename(relative));fs.writeFileSync(target,gitRaw(root,['show',reviewed+':'+relative]),{flag:'wx',mode:0o600});
  }
  fs.writeFileSync(path.join(output,'PREPARATION_ONLY.txt'),'NO EXECUTION, ROLE, GRANT, SECRET, ROUTE MOUNT OR CUSTOMER DELIVERY APPROVAL.\n',{flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(output,'ATOMIC_APPLICATION_REQUIRED.txt'),'Apply all 13 reviewed SQL files, ACL overlay and approved ledger entries in one transaction under advisory lock (17492026,1). Formal numbering is not approved.\n',{flag:'wx',mode:0o600});
  return {event:'ASSESSMENT_FORMAL_BOUNDARY_PREPARED',reviewed,count:files.length,manifest_sha256:sha(bytes),execution_authorized:false};
 }catch(e){fs.rmSync(output,{recursive:true,force:true});throw e;}
}
if(require.main===module){try{const [rev,out]=process.argv.slice(2);must(rev&&out,'ARGS');console.log(JSON.stringify(build(process.cwd(),rev,out)));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={build};
