'use strict';
// Offline candidate preparation only. No DB connection, Cloud API or execution authorization.
// Based on buildTestCaseAuditAclReleaseArtifact.cjs and buildItManagementCurrentDesignReleaseArtifact.cjs.
// Keep canonical bytes intact; effective SQL is a separately hashed staging candidate.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const git=(root,args)=>execFileSync('git',['-C',root,...args]);
const check=(ok,reason)=>{if(!ok)throw Error('B2A_CANDIDATE_INVALID:'+reason)};
function effectiveSql(raw,entry){
 let s=raw.toString('utf8');
 check(Buffer.from(s).equals(raw)&&!s.includes('\r'),'UTF8_LF');
 if(entry.strip_outer_transaction){
  const start=/^((?:[ \t]*--[^\n]*\n|[ \t]*\n)*)BEGIN;[ \t]*\n/;
  const end=/\nCOMMIT;[ \t]*\n?$/;
  check(start.test(s)&&end.test(s),'OUTER_WRAPPER:'+entry.filename);
  s=s.replace(start,(_,prefix)=>prefix).replace(end,'\n');
 }
 check(!/^(BEGIN|COMMIT);[ \t]*$/m.test(s),'TOP_LEVEL_WRAPPER:'+entry.filename);
 if(entry.role_reconciliation!==null){
  check(entry.filename==='036_test_case_designation_audit_runtime_acl.sql'&&entry.role_reconciliation==='sales_tools_app_absent_runtime_equivalent','ROLE_MAPPING');
  check(s.split('FROM sales_tools_app;').length===2,'ROLE_REPLACEMENT_COUNT');
  s=s.replace('FROM sales_tools_app;','FROM sales_tools_runtime;');
 }
 if(entry.revoke_update_delete.length){
  check(entry.revoke_update_delete.every(t=>/^[a-z][a-z0-9_]*$/.test(t)),'ACL_IDENTIFIER');
  s+='\n-- Staging B2a: explicit default-ACL correction for new append-only tables.\nREVOKE UPDATE, DELETE ON TABLE '+entry.revoke_update_delete.map(t=>'public.'+t).join(', ')+' FROM sales_tools_runtime;\n';
 }
 return Buffer.from(s);
}
function build(root,reviewed,output){
 const manifestPath=path.join(root,'migration-allowlists/staging-assessment-baseline-024-038.candidate.json');
 const manifestBytes=fs.readFileSync(manifestPath),m=JSON.parse(manifestBytes);
 check(m.status==='CANDIDATE_ONLY_NOT_EXECUTION_APPROVED'&&m.release_decision.migration_execution_authorized===false&&m.release_decision.role_reconciliation_036_ledger_mapping_authorized===false,'APPROVAL_STATE');
 check(m.environment==='staging'&&m.project==='msp-zabbix'&&m.instance==='sales-tools-staging-db'&&m.database==='sales_tools_staging_f4','TARGET');
 check(/^[a-f0-9]{40}$/.test(reviewed)&&git(root,['rev-parse','HEAD']).toString().trim()===reviewed,'REVIEWED_HEAD');
 check(git(root,['status','--porcelain']).length===0,'WORKTREE');
 git(root,['merge-base','--is-ancestor',m.source_revision,reviewed]);
 check(m.migrations.length===15&&m.baseline.required_applied_exact.length===26,'COUNTS');
 const effective=m.migrations.map((e,i)=>{
  check(e.order===i+1&&e.filename===m.baseline.required_unapplied[i]&&e.filename.startsWith(String(24+i).padStart(3,'0')+'_')&&/^\d{3}_[a-z0-9_]+\.sql$/.test(e.filename),'ORDER');
  const src='migrations/'+e.filename;
  check(git(root,['rev-parse',m.source_revision+':'+src]).toString().trim()===e.git_blob_id&&git(root,['rev-parse',reviewed+':'+src]).toString().trim()===e.git_blob_id,'GIT_BLOB:'+e.filename);
  const raw=git(root,['show',m.source_revision+':'+src]);
  check(raw.length===e.byte_count&&sha(raw)===e.sha256,'SOURCE_BYTES:'+e.filename);
  const bytes=effectiveSql(raw,e);
  check(bytes.length===e.effective_byte_count&&sha(bytes)===e.effective_sha256,'EFFECTIVE_BYTES:'+e.filename);
  return {e,raw,bytes};
 });
 check(!fs.existsSync(output),'OUTPUT_EXISTS');
 fs.mkdirSync(output,{mode:0o700});
 try{
  fs.mkdirSync(path.join(output,'original'),{mode:0o700});
  fs.mkdirSync(path.join(output,'candidate-sql'),{mode:0o700});
  for(const {e,raw,bytes} of effective){
   fs.writeFileSync(path.join(output,'original',e.filename),raw,{flag:'wx',mode:0o600});
   fs.writeFileSync(path.join(output,'candidate-sql',e.filename),bytes,{flag:'wx',mode:0o600});
  }
  fs.writeFileSync(path.join(output,'manifest.json'),manifestBytes,{flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(output,'PREPARATION_ONLY.txt'),'NOT EXECUTION APPROVED. Synthetic isolated rehearsal only. 036 ledger mapping requires explicit approval.\n',{flag:'wx',mode:0o600});
  return {event:'B2A_CANDIDATE_PREPARED',reviewed,manifest_sha256:sha(manifestBytes),count:effective.length,execution_authorized:false};
 }catch(e){fs.rmSync(output,{recursive:true,force:true});throw e;}
}
if(require.main===module){
 try{const [reviewed,output]=process.argv.slice(2);check(!!reviewed&&!!output&&path.isAbsolute(output),'ARGS_REVIEWED_SHA_AND_ABSOLUTE_OUTPUT');console.log(JSON.stringify(build(process.cwd(),reviewed,output)));}catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={effectiveSql,build};
