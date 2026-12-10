'use strict';
// Offline preparation ONLY; no database, Docker or Cloud operations.
// Reuse the existing 036 allowlist builder pattern; 037/038 bytes are unchanged.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const git=(root,args)=>execFileSync('git',['-C',root,...args]);
const assert=(ok,reason)=>{if(!ok)throw Error('P2A_CANDIDATE_INVALID:'+reason)};
const names=['037_design_v2_paid_assessment_source_handoff.sql','038_paid_assessment_preparation_selection.sql'];
function build(root,reviewed,output){
 const mb=fs.readFileSync(path.join(root,'migration-allowlists/production-assessment-foundation-037-038.candidate.json')),m=JSON.parse(mb);
 assert(m.status==='CANDIDATE_ONLY_NOT_EXECUTION_APPROVED'&&m.release_decision.migration_execution_authorized===false,'APPROVAL');
 assert(m.environment==='production'&&m.project==='msp-zabbix'&&m.instance==='msp-customer-portal-db'&&m.database==='sales_tools','TARGET');
 assert(/^[a-f0-9]{40}$/.test(reviewed)&&git(root,['rev-parse','HEAD']).toString().trim()===reviewed,'HEAD');
 assert(git(root,['status','--porcelain']).length===0,'WORKTREE');
 git(root,['merge-base','--is-ancestor',m.source_revision,reviewed]);
 assert(m.baseline.required_applied_exact.length===38&&JSON.stringify(m.baseline.required_unapplied)===JSON.stringify(names)&&m.migrations.length===2,'COUNT');
 const files=m.migrations.map((e,i)=>{
  assert(e.order===i+1&&e.filename===names[i],'ORDER');
  const src='migrations/'+e.filename;
  assert(git(root,['rev-parse',m.source_revision+':'+src]).toString().trim()===e.git_blob_id&&git(root,['rev-parse',reviewed+':'+src]).toString().trim()===e.git_blob_id,'BLOB');
  const raw=git(root,['show',m.source_revision+':'+src]);
  assert(raw.length===e.byte_count&&sha(raw)===e.sha256&&!raw.includes(13),'BYTES');
  assert(!/^(BEGIN|COMMIT);[ \t]*$/m.test(raw.toString('utf8')),'OUTER_TRANSACTION');
  return {filename:e.filename,raw};
 });
 assert(path.isAbsolute(output)&&!fs.existsSync(output),'OUTPUT');
 fs.mkdirSync(output,{mode:0o700});
 try{
  fs.mkdirSync(path.join(output,'candidate-sql'),{mode:0o700});
  for(const f of files)fs.writeFileSync(path.join(output,'candidate-sql',f.filename),f.raw,{flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(output,'manifest.json'),mb,{flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(output,'PREPARATION_ONLY.txt'),'NOT EXECUTION APPROVED. Isolated synthetic PG16 only.\n',{flag:'wx',mode:0o600});
  return {event:'P2A_CANDIDATE_PREPARED',reviewed,manifest_sha256:sha(mb),count:files.length,execution_authorized:false};
 }catch(e){fs.rmSync(output,{recursive:true,force:true});throw e;}
}
if(require.main===module){try{const [rev,out]=process.argv.slice(2);assert(!!rev&&!!out,'ARGS');console.log(JSON.stringify(build(process.cwd(),rev,out)));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={build};
