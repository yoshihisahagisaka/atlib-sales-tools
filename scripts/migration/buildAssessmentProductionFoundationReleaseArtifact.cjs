'use strict';
// Offline artifact preparation only. It never opens a database, runs Docker or grants approval.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const fail=label=>{throw Error(`ASSESSMENT_P2_ARTIFACT_INVALID:${label}`)};
const git=(root,args,encoding)=>execFileSync('git',['-C',root,...args],encoding?{encoding}:{});
const arg=Object.fromEntries(process.argv.slice(2).flatMap((value,index,all)=>value.startsWith('--')&&all[index+1]?[[value.slice(2),all[index+1]]]:[]));
function build(root,output,reviewed){
 if(!/^[a-f0-9]{40}$/.test(reviewed)||git(root,['rev-parse','HEAD'],'utf8').trim()!==reviewed||git(root,['status','--porcelain'],'utf8').trim())fail('REVIEWED_TREE');
 const manifestRef=`${reviewed}:migration-allowlists/production-assessment-foundation-037-038.candidate.json`;
 const manifestBytes=git(root,['show',manifestRef]),manifest=JSON.parse(manifestBytes);
 if(git(root,['rev-parse',manifestRef],'utf8').trim()!=='9fc523f155e167241dc18600bf96287039ce8800'||manifest.status!=='CANDIDATE_ONLY_NOT_EXECUTION_APPROVED'||manifest.release_decision.migration_execution_authorized!==false)fail('APPROVAL');
 if(fs.existsSync(output)||!path.isAbsolute(output))fail('OUTPUT');
 if(manifest.migrations.length!==2||manifest.migrations.map(x=>x.filename).join(',')!=='037_design_v2_paid_assessment_source_handoff.sql,038_paid_assessment_preparation_selection.sql')fail('FILE_SET');
 git(root,['merge-base','--is-ancestor',manifest.source_revision,reviewed]);
 const migrations=manifest.migrations.map((entry,index)=>{
  if(entry.order!==index+1)fail('ORDER');const ref=`${manifest.source_revision}:migrations/${entry.filename}`;
  const bytes=git(root,['show',ref]);
  if(git(root,['rev-parse',ref],'utf8').trim()!==entry.git_blob_id||git(root,['rev-parse',`${reviewed}:migrations/${entry.filename}`],'utf8').trim()!==entry.git_blob_id||bytes.length!==entry.byte_count||sha(bytes)!==entry.sha256||bytes.includes(13))fail(`SQL:${entry.filename}`);
  return {entry,bytes};
 });
 for(const file of ['dist/db/migrateCli.js','dist/db/migrate.js','dist/db/pool.js','dist/config.js'])if(!fs.existsSync(path.join(root,file)))fail(`BUILD:${file}`);
 const temporary=`${output}.tmp-${process.pid}`;
 try{
  fs.mkdirSync(path.join(temporary,'migrations'),{recursive:true});fs.mkdirSync(path.join(temporary,'scripts','migration'),{recursive:true});
  for(const item of migrations)fs.writeFileSync(path.join(temporary,'migrations',item.entry.filename),item.bytes,{flag:'wx'});
  for(const file of ['assessmentProductionFoundationContract.cjs','preflightAssessmentProductionFoundation.cjs','verifyAssessmentProductionFoundation.cjs','runAssessmentProductionFoundation.cjs'])fs.copyFileSync(path.join(root,'scripts','migration',file),path.join(temporary,'scripts','migration',file));
  for(const file of ['package.json','package-lock.json'])fs.copyFileSync(path.join(root,file),path.join(temporary,file));
  fs.copyFileSync(path.join(root,'Dockerfile.assessment-production-foundation.candidate'),path.join(temporary,'Dockerfile'));
  fs.writeFileSync(path.join(temporary,'manifest.json'),manifestBytes,{flag:'wx'});fs.cpSync(path.join(root,'dist'),path.join(temporary,'dist'),{recursive:true});
  const included=['manifest.json','Dockerfile','package.json','package-lock.json','dist/db/migrateCli.js','dist/db/migrate.js','dist/db/pool.js','dist/config.js',...migrations.map(item=>`migrations/${item.entry.filename}`),
   ...['assessmentProductionFoundationContract.cjs','preflightAssessmentProductionFoundation.cjs','verifyAssessmentProductionFoundation.cjs','runAssessmentProductionFoundation.cjs'].map(file=>`scripts/migration/${file}`)];
  const inventory={status:'NOT_EXECUTION_APPROVED',securityGate:'NO_GO',reviewedSha:reviewed,manifestSha256:sha(manifestBytes),
   files:Object.fromEntries(included.map(file=>[file,sha(fs.readFileSync(path.join(temporary,file)))]))};
  fs.writeFileSync(path.join(temporary,'artifact-inventory.json'),JSON.stringify(inventory,null,2)+'\n',{flag:'wx'});
  fs.writeFileSync(path.join(temporary,'EXECUTION_BLOCKED.txt'),'Individual P2a approval and an accepted immutable image digest are required. Security Gate is NO-GO.\n',{flag:'wx'});
  fs.renameSync(temporary,output);return inventory;
 }catch(error){fs.rmSync(temporary,{recursive:true,force:true});throw error;}
}
function main(){const root=path.resolve(arg.root||'.'),output=path.resolve(arg.output||path.join(os.tmpdir(),'assessment-p2-foundation-artifact'));
 console.log(JSON.stringify({event:'assessment_p2_foundation_artifact_prepared',output,...build(root,output,arg['reviewed-sha'])}));}
if(require.main===module)try{main();}catch(error){console.error(error.message);process.exitCode=1;}
module.exports={build};
