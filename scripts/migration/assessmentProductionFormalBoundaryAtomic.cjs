'use strict';
// P2b candidate executor. It deliberately cannot run with the committed, unapproved numbering candidate.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonicalManifest=b=>Buffer.from(b.toString('utf8').replace(/\r?\n/g,'\r\n'),'utf8');
const fail=why=>{throw Error('ASSESSMENT_P2B_ATOMIC_REJECTED:'+why)};
const must=(value,why)=>{if(!value)fail(why)};
const MANIFEST_SHA='d477fd8d99531b5cd50a6791b98732b258f07f512639558c318949aa6779bb3f';
const FOUNDATION_SHA='83c3028084f8b38cce2518f741bfa197fce52067e0de2beb7250846541551af1';
const FOUNDATION_PATH='migration-allowlists/production-assessment-foundation-037-038.candidate.json';
const ROLE='sales_tools_assessment_runtime';
const LOCK=Object.freeze([17492026,1]);
const LEDGER_NAMES=Object.freeze([
  "039_paid_assessment_work_pattern_revisions.sql",
  "040_paid_assessment_workspace_drafts.sql",
  "041_paid_assessment_budget_drafts.sql",
  "042_paid_assessment_deliverable_review.sql",
  "043_paid_assessment_case_access.sql",
  "044_paid_assessment_local_text_source.sql",
  "045_paid_assessment_local_document_source.sql",
  "046_paid_assessment_local_evidence.sql",
  "047_paid_assessment_standalone_review.sql",
  "048_paid_assessment_deliverable_storage.sql",
  "049_paid_assessment_standalone_artifact_command.sql",
  "050_paid_assessment_customer_delivery.sql",
  "051_paid_assessment_production_runtime_acl.sql"
]);
const TABLES=Object.freeze([
  "paid_assessment_work_pattern_revision_v1",
  "paid_assessment_workspace_draft_v1",
  "paid_assessment_budget_draft_v1",
  "paid_assessment_case_binding_v1",
  "paid_assessment_case_assignment_v1",
  "paid_assessment_local_text_source_v1",
  "paid_assessment_document_reservation_v1",
  "paid_assessment_document_original_v1",
  "paid_assessment_local_evidence_revision_v1",
  "paid_assessment_standalone_review_v1",
  "paid_assessment_deliverable_reservation_v1",
  "paid_assessment_deliverable_reservation_event_v1",
  "paid_assessment_deliverable_storage_v1",
  "paid_assessment_deliverable_artifact_v1",
  "paid_assessment_deliverable_review_event_v1",
  "paid_assessment_standalone_artifact_command_v1",
  "paid_assessment_customer_candidate_v1",
  "paid_assessment_customer_delivery_event_v1",
  "paid_assessment_customer_artifact_manifest_v1"
]);
const NO_ACCESS=new Set(["paid_assessment_budget_draft_v1","paid_assessment_case_binding_v1","paid_assessment_case_assignment_v1"]);
const READ_ONLY=new Set(["paid_assessment_work_pattern_revision_v1","paid_assessment_workspace_draft_v1"]);
const FORCE_RLS=new Set(["paid_assessment_workspace_draft_v1","paid_assessment_local_text_source_v1","paid_assessment_document_reservation_v1","paid_assessment_document_original_v1","paid_assessment_local_evidence_revision_v1","paid_assessment_standalone_review_v1","paid_assessment_deliverable_reservation_v1","paid_assessment_deliverable_reservation_event_v1","paid_assessment_deliverable_storage_v1","paid_assessment_deliverable_artifact_v1","paid_assessment_deliverable_review_event_v1","paid_assessment_standalone_artifact_command_v1","paid_assessment_customer_candidate_v1","paid_assessment_customer_delivery_event_v1","paid_assessment_customer_artifact_manifest_v1"]);
const SOURCE_TABLES=['company','contact','it_management_diagnosis_case_v2','diagnosis_reports','management_feedback_decisions','paid_assessment_source_handoff_v2','paid_assessment_preparation_selection_v1'];
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function loadFoundation(root){
 const packaged=path.join(root,'foundation-manifest.json');
 let raw=fs.existsSync(packaged)?fs.readFileSync(packaged):fs.readFileSync(path.join(root,FOUNDATION_PATH));
 // P2a's accepted SHA is over exact Git blob bytes, not checkout CRLF.
 if(sha(raw)!==FOUNDATION_SHA&&!fs.existsSync(packaged))raw=execFileSync('git',['-C',root,'show','HEAD:'+FOUNDATION_PATH]);
 must(sha(raw)===FOUNDATION_SHA,'FOUNDATION_MANIFEST_HASH');
 const f=JSON.parse(raw);
 const ledger=[...f.baseline.required_applied_exact,...f.migrations.map(x=>x.filename)];
 must(ledger.length===40&&new Set(ledger).size===40,'FOUNDATION_LEDGER_CONTRACT');
 return ledger.sort();
}

function loadBundle(root,approval){
 const packagedManifest=path.join(root,'manifest.json');
 let manifestBytes=canonicalManifest(fs.readFileSync(fs.existsSync(packagedManifest)?packagedManifest:path.join(root,'migration-allowlists/production-assessment-formal-boundary.candidate.json')));
 const packagedNumbering=path.join(root,'production-assessment-formal-boundary-numbering.candidate.json');
 const numbering=approval||JSON.parse(fs.readFileSync(fs.existsSync(packagedNumbering)?packagedNumbering:path.join(root,'migration-allowlists/production-assessment-formal-boundary-numbering.candidate.json')));
 const manifest=JSON.parse(manifestBytes);
 must(sha(manifestBytes)===MANIFEST_SHA&&numbering.manifest_sha256===MANIFEST_SHA,'MANIFEST_HASH');
 must(numbering.status==='APPROVED_FOR_SINGLE_ATOMIC_EXECUTION'&&numbering.migration_numbers_reserved===true&&numbering.execution_approved===true,'APPROVAL');
 must(numbering.baseline_ledger_count===40&&numbering.post_ledger_count===53,'LEDGER_COUNTS');
 must(equal(numbering.ordered_ledger_candidates,LEDGER_NAMES),'LEDGER_NAMES');
 must(equal(numbering.advisory_lock,LOCK),'LOCK_IDENTITY');
 must(manifest.role.name===ROLE,'ROLE_IDENTITY');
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
 return {manifest,numbering,files,baseline:loadFoundation(root)};
}

async function verifyRole(client,role){
 const result=await client.query(`SELECT rolname,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolinherit,rolcanlogin,rolreplication
   FROM pg_roles WHERE rolname=$1`,[role]);
 must(result.rowCount===1,'RUNTIME_ROLE_MISSING');
 const r=result.rows[0];
 must(!r.rolsuper&&!r.rolbypassrls&&!r.rolcreatedb&&!r.rolcreaterole&&!r.rolreplication&&r.rolinherit&&r.rolcanlogin,'RUNTIME_ROLE_FLAGS');
 const memberships=await client.query(`SELECT 1 FROM pg_auth_members m JOIN pg_roles member ON member.oid=m.member WHERE member.rolname=$1`,[role]);
 must(memberships.rowCount===0,'RUNTIME_ROLE_MEMBERSHIP');
 const schema=await client.query(`SELECT has_schema_privilege($1,'public','CREATE') AS can_create`,[role]);
 must(schema.rows[0]&&!schema.rows[0].can_create,'RUNTIME_SCHEMA_CREATE');
}

async function verifyLedger(client,expected,label){
 const rows=(await client.query('SELECT filename FROM public.schema_migrations ORDER BY filename')).rows.map(x=>x.filename).sort();
 must(equal(rows,[...expected].sort()),label);
}
async function verifyIdentity(client,mode){
 const identity=(await client.query("SELECT current_database() AS name,current_setting('server_version') AS version,current_user AS actor,session_user AS session_actor")).rows[0];
 const databaseOk=mode==='production'?identity.name==='sales_tools':/^assessment_(?:test|acceptance|isolated)_/.test(identity.name);
 must(databaseOk&&/^16\./.test(identity.version)&&identity.actor==='sales_tools_migration'&&identity.session_actor===identity.actor,'DATABASE_IDENTITY');
}
async function verifyBaseline(client,bundle,mode='isolated'){
 await verifyIdentity(client,mode);
 await verifyLedger(client,bundle.baseline,'BASELINE_LEDGER');
 await verifyRole(client,ROLE);
 const defaults=await client.query(`SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
   JOIN pg_roles g ON g.oid=a.grantee WHERE g.rolname=$1`,[ROLE]);
 must(defaults.rowCount===0,'RUNTIME_DEFAULT_ACL');
 const existing=await client.query("SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1::text[])",[TABLES]);
 must(existing.rowCount===0,'FORMAL_OBJECT_COLLISION');
}
async function verifyPostflight(client,bundle){
 await verifyLedger(client,[...bundle.baseline,...LEDGER_NAMES],'POST_LEDGER');
 await verifyRole(client,ROLE);
 const tableRows=await client.query(`SELECT c.relname,pg_get_userbyid(c.relowner) owner,c.relrowsecurity,c.relforcerowsecurity,
   has_table_privilege($1,c.oid,'SELECT') s,has_table_privilege($1,c.oid,'INSERT') i,
   has_table_privilege($1,c.oid,'UPDATE') u,has_table_privilege($1,c.oid,'DELETE') d,
   has_table_privilege($1,c.oid,'TRUNCATE') t,has_table_privilege($1,c.oid,'REFERENCES') r,
   has_table_privilege($1,c.oid,'TRIGGER') g
   FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
   AND c.relname=ANY($2::text[])`,[ROLE,TABLES]);
 must(tableRows.rowCount===TABLES.length,'FORMAL_TABLE_COUNT');
 for(const row of tableRows.rows){
  const name=row.relname,read=!NO_ACCESS.has(name),insert=read&&!READ_ONLY.has(name);
  must(row.owner==='sales_tools_migration','OWNER:'+name);
  must(row.s===read&&row.i===insert&&!row.u&&!row.d&&!row.t&&!row.r&&!row.g,'RUNTIME_ACL:'+name);
  if(FORCE_RLS.has(name))must(row.relrowsecurity&&row.relforcerowsecurity,'FORCE_RLS:'+name);
 }
 const source=await client.query(`SELECT c.relname,has_table_privilege($1,c.oid,'SELECT') s,
   has_table_privilege($1,c.oid,'INSERT') i,has_table_privilege($1,c.oid,'UPDATE') u,
   has_table_privilege($1,c.oid,'DELETE') d,has_table_privilege($1,c.oid,'TRUNCATE') t,
   has_table_privilege($1,c.oid,'REFERENCES') r,has_table_privilege($1,c.oid,'TRIGGER') g
   FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname=ANY($2::text[])`,[ROLE,SOURCE_TABLES]);
 must(source.rowCount===SOURCE_TABLES.length&&source.rows.every(x=>x.s&&!x.i&&!x.u&&!x.d&&!x.t&&!x.r&&!x.g),'SOURCE_ACL');
 // Effective legacy privileges must not survive via inherited grants.
 const legacy=await client.query(`SELECT r.rolname,c.relname,has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS any_priv
   FROM pg_roles r CROSS JOIN pg_class c WHERE r.rolname=ANY($1::text[]) AND c.relnamespace='public'::regnamespace AND c.relname=ANY($2::text[])`,[['sales_tools_app','sales_tools_runtime'],TABLES]);
 must(legacy.rows.every(x=>!x.any_priv),'LEGACY_FORMAL_ACL');
 const resolver=await client.query(`SELECT has_function_privilege($1,'public.resolve_local_paid_assessment_case_access(uuid,text,text,text)','EXECUTE') local_exec,
   has_function_privilege($1,'public.resolve_paid_assessment_case_access(uuid,text,text,text)','EXECUTE') core_exec`,[ROLE]);
 must(resolver.rows[0].local_exec&&!resolver.rows[0].core_exec,'RESOLVER_ACL');
}

async function runAtomicMode(pool,root,approval,hooks,mode){
 const bundle=loadBundle(root,approval),client=await pool.connect();let locked=false,inTransaction=false;
 try{
  const lock=await client.query('SELECT pg_try_advisory_lock($1,$2) AS locked',LOCK);
  must(lock.rows[0]?.locked===true,'LOCK_BUSY');locked=true;
  await verifyBaseline(client,bundle,mode);
  await client.query('BEGIN');inTransaction=true;
  await client.query("SET LOCAL lock_timeout='10s'");await client.query("SET LOCAL statement_timeout='5min'");
  await verifyBaseline(client,bundle,mode);
  for(let i=0;i<bundle.files.length;i++){
   const file=bundle.files[i];await client.query(file.sql);
   await client.query('INSERT INTO public.schema_migrations(filename) VALUES($1)',[file.ledger]);
   if(hooks.afterFile)await hooks.afterFile({client,index:i,file});
  }
  await verifyPostflight(client,bundle);
  await client.query('COMMIT');inTransaction=false;
  return {event:'ASSESSMENT_P2B_ATOMIC_APPLIED',ledger_before:40,ledger_after:53,sql_count:13};
 }catch(error){if(inTransaction)await client.query('ROLLBACK');throw error;}
 finally{try{if(locked)await client.query('SELECT pg_advisory_unlock($1,$2)',LOCK);}finally{client.release();}}
}
async function runAtomic(pool,root,approval,hooks={}){return runAtomicMode(pool,root,approval,hooks,'isolated');}
async function runProductionAtomic(pool,root,approval,hooks={}){
 const p=approval&&approval.production;
 must(p&&p.approval_id&&p.project==='msp-zabbix'&&p.region==='asia-northeast1'&&p.instance==='msp-customer-portal-db'&&p.database==='sales_tools'&&p.migration_actor==='sales_tools_migration','PRODUCTION_APPROVAL');
 return runAtomicMode(pool,root,approval,hooks,'production');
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
module.exports={loadBundle,runAtomic,runProductionAtomic,verifyPostflight,verifyIdentity};
