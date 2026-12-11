'use strict';
// P2b candidate executor. It deliberately cannot run with the committed, unapproved numbering candidate.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonicalManifest=b=>Buffer.from(b.toString('utf8').replace(/\r?\n/g,'\r\n'),'utf8');
const fail=why=>{throw Error('ASSESSMENT_P2B_ATOMIC_REJECTED:'+why)};
const must=(value,why)=>{if(!value)fail(why)};

function loadBundle(root,approval){
 const packagedManifest=path.join(root,'manifest.json');
 let manifestBytes=canonicalManifest(fs.readFileSync(fs.existsSync(packagedManifest)?packagedManifest:path.join(root,'migration-allowlists/production-assessment-formal-boundary.candidate.json')));
 const numbering=approval||JSON.parse(fs.readFileSync(path.join(root,'migration-allowlists/production-assessment-formal-boundary-numbering.candidate.json')));
 const manifest=JSON.parse(manifestBytes);
 must(sha(manifestBytes)===numbering.manifest_sha256,'MANIFEST_HASH');
 must(numbering.status==='APPROVED_FOR_SINGLE_ATOMIC_EXECUTION'&&numbering.migration_numbers_reserved===true&&numbering.execution_approved===true,'APPROVAL');
 must(numbering.baseline_ledger_count===40&&numbering.post_ledger_count===53,'LEDGER_COUNTS');
 must(Array.isArray(numbering.ordered_ledger_candidates)&&numbering.ordered_ledger_candidates.length===13&&new Set(numbering.ordered_ledger_candidates).size===13,'LEDGER_NAMES');
 must(manifest.ordered_sql.length===13&&manifest.atomic_application.protocol==='EXISTING_ADVISORY_LOCK_SINGLE_TRANSACTION','MANIFEST');
 const files=manifest.ordered_sql.map((item,index)=>{
  const packaged=path.join(root,'candidate-sql',item.filename),working=path.join(root,'prototypes/paid-assessment-work-tool',item.filename);
  let bytes=fs.readFileSync(fs.existsSync(packaged)?packaged:working);
  if(bytes.length!==item.byte_count||sha(bytes)!==item.sha256){
   must(fs.existsSync(path.join(root,'.git'))||fs.existsSync(path.join(root,'..','.git')),'SQL_BYTES:'+item.filename);
   bytes=execFileSync('git',['-C',root,'show','HEAD:prototypes/paid-assessment-work-tool/'+item.filename]);
  }
  must(bytes.length===item.byte_count&&sha(bytes)===item.sha256&&item.order===index+1,'SQL:'+item.filename);
  return {source:item.filename,ledger:numbering.ordered_ledger_candidates[index],sql:bytes.toString('utf8')};
 });
 return {manifest,numbering,files};
}

async function verifyRole(client,role){
 const result=await client.query(`SELECT rolname,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolinherit,rolcanlogin
   FROM pg_roles WHERE rolname=$1`,[role]);
 must(result.rowCount===1,'RUNTIME_ROLE_MISSING');
 const r=result.rows[0];
 must(!r.rolsuper&&!r.rolbypassrls&&!r.rolcreatedb&&!r.rolcreaterole&&r.rolinherit&&r.rolcanlogin,'RUNTIME_ROLE_FLAGS');
 const memberships=await client.query(`SELECT 1 FROM pg_auth_members m JOIN pg_roles member ON member.oid=m.member
   JOIN pg_roles parent ON parent.oid=m.roleid WHERE member.rolname=$1 AND parent.rolname=ANY($2::text[])`,[role,['sales_tools_app','cloudsqlsuperuser']]);
 must(memberships.rowCount===0,'RUNTIME_ROLE_MEMBERSHIP');
 const schema=await client.query(`SELECT has_schema_privilege($1,'public','CREATE') AS can_create`,[role]);
 must(schema.rows[0]&&!schema.rows[0].can_create,'RUNTIME_SCHEMA_CREATE');
}

async function verifyBaseline(client,bundle){
 const identity=(await client.query(`SELECT current_database() AS name,current_setting('server_version') AS version,current_user AS actor`)).rows[0];
 must(/^assessment_(?:test|acceptance|isolated)_/.test(identity.name)&&/^16\./.test(identity.version)&&identity.actor==='sales_tools_migration','DATABASE_IDENTITY');
 const count=Number((await client.query('SELECT count(*)::int AS n FROM public.schema_migrations')).rows[0].n);
 must(count===bundle.numbering.baseline_ledger_count,'BASELINE_LEDGER');
 const foundation=await client.query(`SELECT filename FROM public.schema_migrations WHERE filename=ANY($1::text[])`,[bundle.manifest.requires_foundation]);
 must(foundation.rowCount===2,'FOUNDATION_LEDGER');
 const existing=await client.query(`SELECT filename FROM public.schema_migrations WHERE filename=ANY($1::text[])`,[bundle.files.map(f=>f.ledger)]);
 must(existing.rowCount===0,'CANDIDATE_LEDGER_ALREADY_PRESENT');
 await verifyRole(client,bundle.manifest.role.name);
 const defaults=await client.query(`SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
   JOIN pg_roles g ON g.oid=a.grantee WHERE g.rolname=$1`,[bundle.manifest.role.name]);
 must(defaults.rowCount===0,'RUNTIME_DEFAULT_ACL');
}

async function verifyPostflight(client,bundle){
 const count=Number((await client.query('SELECT count(*)::int AS n FROM public.schema_migrations')).rows[0].n);
 must(count===bundle.numbering.post_ledger_count,'POST_LEDGER');
 const rows=await client.query(`SELECT filename FROM public.schema_migrations WHERE filename=ANY($1::text[]) ORDER BY filename`,[bundle.files.map(f=>f.ledger)]);
 must(rows.rowCount===13,'POST_CANDIDATE_LEDGER');
 const acl=await client.query(`SELECT has_table_privilege($1,'public.paid_assessment_workspace_draft_v1','SELECT') AS workspace_read,
   has_table_privilege($1,'public.paid_assessment_case_assignment_v1','SELECT') AS assignment_read,
   has_table_privilege($1,'public.paid_assessment_customer_delivery_event_v1','INSERT') AS delivery_insert`,[bundle.manifest.role.name]);
 must(acl.rows[0].workspace_read&&!acl.rows[0].assignment_read&&acl.rows[0].delivery_insert,'RUNTIME_ACL');
 const rls=await client.query(`SELECT count(*)::int AS n FROM pg_class WHERE relnamespace='public'::regnamespace
   AND relname=ANY($1::text[]) AND relrowsecurity AND relforcerowsecurity`,[[
    'paid_assessment_workspace_draft_v1','paid_assessment_local_text_source_v1','paid_assessment_local_evidence_revision_v1',
    'paid_assessment_deliverable_artifact_v1','paid_assessment_customer_candidate_v1','paid_assessment_customer_delivery_event_v1'
   ]]);
 must(Number(rls.rows[0].n)===6,'FORCE_RLS');
}

async function runAtomic(pool,root,approval,hooks={}){
 const bundle=loadBundle(root,approval),client=await pool.connect();let locked=false,inTransaction=false;
 try{
  await client.query('SELECT pg_advisory_lock($1,$2)',bundle.numbering.advisory_lock);locked=true;
  await verifyBaseline(client,bundle);
  await client.query('BEGIN');inTransaction=true;
  await client.query("SET LOCAL lock_timeout='10s'");await client.query("SET LOCAL statement_timeout='5min'");
  await verifyBaseline(client,bundle);
  for(let i=0;i<bundle.files.length;i++){
   const file=bundle.files[i];await client.query(file.sql);
   await client.query('INSERT INTO public.schema_migrations(filename) VALUES($1)',[file.ledger]);
   if(hooks.afterFile)await hooks.afterFile({client,index:i,file});
  }
  await verifyPostflight(client,bundle);
  await client.query('COMMIT');inTransaction=false;
  return {event:'ASSESSMENT_P2B_ATOMIC_APPLIED',ledger_before:40,ledger_after:53,sql_count:13};
 }catch(error){if(inTransaction)await client.query('ROLLBACK');throw error;}
 finally{try{if(locked)await client.query('SELECT pg_advisory_unlock($1,$2)',bundle.numbering.advisory_lock);}finally{client.release();}}
}

async function main(){
 const root=process.cwd(),approvalPath=process.argv[2];must(approvalPath,'APPROVAL_PATH');
 const approval=JSON.parse(fs.readFileSync(path.resolve(approvalPath),'utf8'));
 must(process.env.ASSESSMENT_P2B_EXECUTION_CONFIRMATION==='APPROVED_P2B_SINGLE_ATOMIC_EXECUTION','EXECUTION_CONFIRMATION');
 const {Pool}=require('pg');must(process.env.ASSESSMENT_P2B_MIGRATION_PG_URL,'PG_URL');
 const pool=new Pool({connectionString:process.env.ASSESSMENT_P2B_MIGRATION_PG_URL,max:1,application_name:'sales-tools-assessment-p2b-migration'});
 try{console.log(JSON.stringify(await runAtomic(pool,root,approval)));}finally{await pool.end();}
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1});
module.exports={loadBundle,runAtomic};
