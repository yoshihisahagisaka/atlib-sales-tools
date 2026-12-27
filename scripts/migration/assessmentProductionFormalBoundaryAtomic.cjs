'use strict';
// P2b candidate executor. It deliberately cannot run with the committed, unapproved numbering candidate.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const canonicalManifest=b=>Buffer.from(b.toString('utf8').replace(/\r?\n/g,'\r\n'),'utf8');
const fail=why=>{throw Error('ASSESSMENT_P2B_ATOMIC_REJECTED:'+why)};
const must=(value,why)=>{if(!value)fail(why)};
const MANIFEST_SHA='826ac015728fa9347659a9485996e221892fd0aecf540260e739e6c3cef8ce8b';
const NUMBERING_SHA='aa650c263c53ecbd2c2933cfabb95c1d74b490aab259745db49234a6cd1f0845';
const APPROVAL_ID='assessment-p2b-formal-042-054-v2';
const FOUNDATION_SHA='83c3028084f8b38cce2518f741bfa197fce52067e0de2beb7250846541551af1';
const FOUNDATION_PATH='migration-allowlists/production-assessment-foundation-037-038.candidate.json';
const BASELINE_ADDITIONAL=Object.freeze(['039_marketing_initiative_service_keys.sql']);
const ROLE='sales_tools_assessment_runtime';
const LOGIN_ROLE='sales_tools_assessment_login';
const PRINCIPALS=Object.freeze([ROLE,LOGIN_ROLE]);
const LOCK=Object.freeze([17492026,1]);
const LEDGER_NAMES=Object.freeze([
  "042_paid_assessment_work_pattern_revisions.sql",
  "043_paid_assessment_workspace_drafts.sql",
  "044_paid_assessment_budget_drafts.sql",
  "045_paid_assessment_deliverable_review.sql",
  "046_paid_assessment_case_access.sql",
  "047_paid_assessment_local_text_source.sql",
  "048_paid_assessment_local_document_source.sql",
  "049_paid_assessment_local_evidence.sql",
  "050_paid_assessment_standalone_review.sql",
  "051_paid_assessment_deliverable_storage.sql",
  "052_paid_assessment_standalone_artifact_command.sql",
  "053_paid_assessment_customer_delivery.sql",
  "054_paid_assessment_production_runtime_acl.sql"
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
const PGCRYPTO36=Object.freeze([
 "public.armor(bytea)","public.armor(bytea,text[],text[])","public.crypt(text,text)","public.dearmor(text)",
 "public.decrypt(bytea,bytea,text)","public.decrypt_iv(bytea,bytea,bytea,text)","public.digest(bytea,text)","public.digest(text,text)",
 "public.encrypt(bytea,bytea,text)","public.encrypt_iv(bytea,bytea,bytea,text)","public.gen_random_bytes(integer)","public.gen_random_uuid()",
 "public.gen_salt(text)","public.gen_salt(text,integer)","public.hmac(bytea,bytea,text)","public.hmac(text,text,text)",
 "public.pgp_armor_headers(text)","public.pgp_key_id(bytea)","public.pgp_pub_decrypt(bytea,bytea)","public.pgp_pub_decrypt(bytea,bytea,text)",
 "public.pgp_pub_decrypt(bytea,bytea,text,text)","public.pgp_pub_decrypt_bytea(bytea,bytea)","public.pgp_pub_decrypt_bytea(bytea,bytea,text)","public.pgp_pub_decrypt_bytea(bytea,bytea,text,text)",
 "public.pgp_pub_encrypt(text,bytea)","public.pgp_pub_encrypt(text,bytea,text)","public.pgp_pub_encrypt_bytea(bytea,bytea)","public.pgp_pub_encrypt_bytea(bytea,bytea,text)",
 "public.pgp_sym_decrypt(bytea,text)","public.pgp_sym_decrypt(bytea,text,text)","public.pgp_sym_decrypt_bytea(bytea,text)","public.pgp_sym_decrypt_bytea(bytea,text,text)",
 "public.pgp_sym_encrypt(text,text)","public.pgp_sym_encrypt(text,text,text)","public.pgp_sym_encrypt_bytea(bytea,text)","public.pgp_sym_encrypt_bytea(bytea,text,text)"
]);
const NONSYSTEM="n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%'";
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
 must(numbering.baseline_ledger_count===41&&numbering.post_ledger_count===54,'LEDGER_COUNTS');
 must(equal(numbering.baseline_additional_applied_exact,BASELINE_ADDITIONAL),'BASELINE_ADDITIONAL_LEDGER');
 must(equal(numbering.ordered_ledger_candidates,LEDGER_NAMES),'LEDGER_NAMES');
 must(equal(numbering.advisory_lock,LOCK),'LOCK_IDENTITY');
 must(manifest.role.name===ROLE&&manifest.role.login===false&&manifest.role.connection_limit===1,'ROLE_IDENTITY');
 must(manifest.login_role.name===LOGIN_ROLE&&manifest.login_role.login===true&&manifest.login_role.connection_limit===1&&manifest.login_role.member_of===ROLE&&manifest.login_role.admin_option===false&&manifest.login_role.inherit_option===true&&manifest.login_role.set_option===true,'LOGIN_ROLE_IDENTITY');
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
 const baseline=[...loadFoundation(root),...BASELINE_ADDITIONAL].sort();
 must(baseline.length===41&&new Set(baseline).size===41,'BASELINE_LEDGER_CONTRACT');
 return {manifest,numbering,files,baseline};
}

async function verifyRole(client,mode='isolated'){
 must(mode==='isolated'||mode==='production','ROLE_MODE');
 const {rows}=await client.query("SELECT rolname,rolcanlogin,rolconnlimit,rolinherit,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,has_schema_privilege(oid,'public','CREATE') AS schema_create,has_database_privilege(oid,current_database(),'CONNECT') AS db_connect,has_database_privilege(oid,current_database(),'CREATE') AS db_create FROM pg_catalog.pg_roles WHERE rolname=ANY($1::text[]) ORDER BY rolname",[PRINCIPALS]);
 must(rows.length===2,'RUNTIME_ROLE_MISSING');
 for(const r of rows)must(PRINCIPALS.includes(r.rolname)&&r.rolcanlogin===(r.rolname===LOGIN_ROLE)&&r.rolconnlimit===1&&r.rolinherit&&!r.rolsuper&&!r.rolcreatedb&&!r.rolcreaterole&&!r.rolreplication&&!r.rolbypassrls&&!r.schema_create&&r.db_connect&&!r.db_create,'RUNTIME_ROLE_FLAGS:'+r.rolname);
 const memberships=(await client.query('SELECT u.rolname AS member,g.rolname AS granted_role,x.rolname AS grantor,m.admin_option,m.inherit_option,m.set_option FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles u ON u.oid=m.member JOIN pg_catalog.pg_roles g ON g.oid=m.roleid JOIN pg_catalog.pg_roles x ON x.oid=m.grantor WHERE u.rolname=ANY($1::text[]) ORDER BY 1,2,3',[PRINCIPALS])).rows;
 must(memberships.length===1,'RUNTIME_ROLE_MEMBERSHIP_COUNT');
 const m=memberships[0];
 must(m.member===LOGIN_ROLE&&m.granted_role===ROLE&&m.grantor===(mode==='production'?'cloudsqladmin':'postgres')&&!m.admin_option&&m.inherit_option&&m.set_option,'RUNTIME_ROLE_MEMBERSHIP');
 const db=(await client.query("SELECT d.datname,r.rolname FROM pg_catalog.pg_database d CROSS JOIN pg_catalog.pg_roles r WHERE r.rolname=ANY($1::text[]) AND d.datallowconn AND d.datname NOT IN (current_database(),'cloudsqladmin','postgres','template0','template1') AND (has_database_privilege(r.oid,d.oid,'CONNECT') OR has_database_privilege(r.oid,d.oid,'TEMP') OR has_database_privilege(r.oid,d.oid,'CREATE'))",[PRINCIPALS])).rows;
 must(db.length===0,'RUNTIME_OTHER_DB');
 const defaults=(await client.query('SELECT 1 FROM pg_catalog.pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a JOIN pg_catalog.pg_roles r ON r.oid=a.grantee WHERE r.rolname=ANY($1::text[])',[PRINCIPALS])).rows;
 must(defaults.length===0,'RUNTIME_DEFAULT_ACL');
}
async function verifyRoutines(client,post){
 const exact=(await client.query("SELECT p.oid::text AS oid FROM unnest($1::text[]) AS a(signature) JOIN pg_catalog.pg_proc p ON p.oid=pg_catalog.to_regprocedure(a.signature) JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace JOIN pg_catalog.pg_language l ON l.oid=p.prolang WHERE n.nspname='public' AND pg_get_userbyid(p.proowner)='sales_tools_app' AND p.prokind='f' AND l.lanname='c' AND NOT p.prosecdef AND p.proconfig IS NULL AND p.probin='$libdir/pgcrypto' AND p.proacl IS NULL AND EXISTS(SELECT 1 FROM pg_catalog.pg_depend d JOIN pg_catalog.pg_extension e ON e.oid=d.refobjid WHERE d.classid='pg_catalog.pg_proc'::regclass AND d.objid=p.oid AND d.objsubid=0 AND d.refclassid='pg_catalog.pg_extension'::regclass AND d.refobjsubid=0 AND d.deptype='e' AND e.extname='pgcrypto' AND e.extversion='1.3')",[PGCRYPTO36])).rows.map(r=>r.oid);
 must(PGCRYPTO36.length===36&&exact.length===36&&new Set(exact).size===36,'PGCRYPTO_ALLOWLIST_MISMATCH');
 const sorted=a=>[...a].sort();
 const publicOids=(await client.query("SELECT p.oid::text AS oid FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE "+NONSYSTEM+" AND EXISTS(SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')")).rows.map(r=>r.oid);
 must(equal(sorted(publicOids),sorted(exact)),'PUBLIC_ROUTINE_SET');
 const expected=[...exact];
 if(post){
  const local=(await client.query("SELECT p.oid::text AS oid FROM pg_catalog.pg_proc p WHERE p.oid=pg_catalog.to_regprocedure('public.resolve_local_paid_assessment_case_access(uuid,text,text,text)') AND p.prosecdef AND pg_get_userbyid(p.proowner)='sales_tools_migration'")).rows;
  must(local.length===1,'LOCAL_RESOLVER_IDENTITY');expected.push(local[0].oid);
 }
 for(const role of PRINCIPALS){
  const actual=(await client.query("SELECT p.oid::text AS oid FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE "+NONSYSTEM+" AND has_function_privilege($1,p.oid,'EXECUTE')",[role])).rows.map(r=>r.oid);
  must(equal(sorted(actual),sorted(expected)),'RUNTIME_ROUTINE_SET:'+role);
 }
}
async function verifyObjectPrivileges(client,post){
 const allowed=post?new Set([...TABLES.filter(name=>!NO_ACCESS.has(name)),...SOURCE_TABLES]):new Set();
 for(const role of PRINCIPALS){
  const tables=(await client.query("SELECT c.relname,has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS any_priv FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE "+NONSYSTEM+" AND c.relkind IN ('r','p','v','m','f')",[role])).rows;
  must(tables.filter(row=>row.any_priv).every(row=>allowed.has(row.relname)),'RUNTIME_UNKNOWN_TABLE:'+role);
  const columns=(await client.query("SELECT c.relname,a.attname,has_column_privilege($1,c.oid,a.attnum,'SELECT') s,has_column_privilege($1,c.oid,a.attnum,'INSERT') i,has_column_privilege($1,c.oid,a.attnum,'UPDATE') u,has_column_privilege($1,c.oid,a.attnum,'REFERENCES') r FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped WHERE "+NONSYSTEM+" AND c.relkind IN ('r','p','v','m','f')",[role])).rows;
  must(columns.every(row=>!row.u&&!row.r&&(!(row.s||row.i)||allowed.has(row.relname))),'RUNTIME_COLUMN_ACL:'+role);
  const sequences=(await client.query("SELECT c.relname,CASE WHEN c.relkind='S' THEN has_sequence_privilege($1,c.oid,'USAGE,SELECT,UPDATE') ELSE false END AS any_priv FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE "+NONSYSTEM,[role])).rows;
  must(sequences.every(row=>!row.any_priv),'RUNTIME_SEQUENCE_ACL:'+role);
 }
 const grants=(await client.query("SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_catalog.pg_roles r ON r.oid=a.grantee WHERE "+NONSYSTEM+" AND r.rolname=ANY($1::text[]) AND a.is_grantable",[PRINCIPALS])).rows;
 must(grants.length===0,'RUNTIME_GRANT_OPTION');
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
 await verifyRole(client,mode);
 await verifyRoutines(client,false);
 await verifyObjectPrivileges(client,false);
 const existing=await client.query("SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1::text[])",[TABLES]);
 must(existing.rowCount===0,'FORMAL_OBJECT_COLLISION');
}
async function verifyPostflight(client,bundle,mode='isolated'){
 await verifyIdentity(client,mode);
 await verifyLedger(client,[...bundle.baseline,...LEDGER_NAMES],'POST_LEDGER');
 await verifyRole(client,mode);
 await verifyRoutines(client,true);
 await verifyObjectPrivileges(client,true);
 for(const role of PRINCIPALS){
  const tableRows=await client.query(`SELECT c.relname,pg_get_userbyid(c.relowner) owner,c.relrowsecurity,c.relforcerowsecurity,
   has_table_privilege($1,c.oid,'SELECT') s,has_table_privilege($1,c.oid,'INSERT') i,
   has_table_privilege($1,c.oid,'UPDATE') u,has_table_privilege($1,c.oid,'DELETE') d,
   has_table_privilege($1,c.oid,'TRUNCATE') t,has_table_privilege($1,c.oid,'REFERENCES') r,
   has_table_privilege($1,c.oid,'TRIGGER') g
   FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
   AND c.relname=ANY($2::text[])`,[role,TABLES]);
  must(tableRows.rowCount===TABLES.length,'FORMAL_TABLE_COUNT');
  for(const row of tableRows.rows){
   const name=row.relname,read=!NO_ACCESS.has(name),insert=read&&!READ_ONLY.has(name);
   must(row.owner==='sales_tools_migration','OWNER:'+name);
   must(row.s===read&&row.i===insert&&!row.u&&!row.d&&!row.t&&!row.r&&!row.g,'RUNTIME_ACL:'+role+':'+name);
   if(FORCE_RLS.has(name))must(row.relrowsecurity&&row.relforcerowsecurity,'FORCE_RLS:'+name);
  }
  const source=await client.query(`SELECT c.relname,has_table_privilege($1,c.oid,'SELECT') s,
   has_table_privilege($1,c.oid,'INSERT') i,has_table_privilege($1,c.oid,'UPDATE') u,
   has_table_privilege($1,c.oid,'DELETE') d,has_table_privilege($1,c.oid,'TRUNCATE') t,
   has_table_privilege($1,c.oid,'REFERENCES') r,has_table_privilege($1,c.oid,'TRIGGER') g
   FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname=ANY($2::text[])`,[role,SOURCE_TABLES]);
  must(source.rowCount===SOURCE_TABLES.length&&source.rows.every(x=>x.s&&!x.i&&!x.u&&!x.d&&!x.t&&!x.r&&!x.g),'SOURCE_ACL:'+role);
  const resolver=await client.query(`SELECT has_function_privilege($1,'public.resolve_local_paid_assessment_case_access(uuid,text,text,text)','EXECUTE') local_exec,
   has_function_privilege($1,'public.resolve_paid_assessment_case_access(uuid,text,text,text)','EXECUTE') core_exec`,[role]);
  must(resolver.rows[0].local_exec&&!resolver.rows[0].core_exec,'RESOLVER_ACL:'+role);
 }
 // Effective legacy privileges must not survive via inherited grants.
 const legacy=await client.query(`SELECT r.rolname,c.relname,has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS any_priv
   FROM pg_roles r CROSS JOIN pg_class c WHERE r.rolname=ANY($1::text[]) AND c.relnamespace='public'::regnamespace AND c.relname=ANY($2::text[])`,[['sales_tools_app','sales_tools_runtime'],TABLES]);
 must(legacy.rows.every(x=>!x.any_priv),'LEGACY_FORMAL_ACL');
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
  await verifyPostflight(client,bundle,mode);
  await client.query('COMMIT');inTransaction=false;
  return {event:'ASSESSMENT_P2B_ATOMIC_APPLIED',ledger_before:bundle.baseline.length,ledger_after:bundle.baseline.length+bundle.files.length,sql_count:13};
 }catch(error){if(inTransaction)await client.query('ROLLBACK');throw error;}
 finally{try{if(locked)await client.query('SELECT pg_advisory_unlock($1,$2)',LOCK);}finally{client.release();}}
}
async function runAtomic(pool,root,approval,hooks={}){return runAtomicMode(pool,root,approval,hooks,'isolated');}
async function runProductionAtomic(pool,root,approval,hooks={}){
 const p=approval&&approval.production;
 must(p&&p.approval_id&&p.project==='msp-zabbix'&&p.region==='asia-northeast1'&&p.instance==='msp-customer-portal-db'&&p.database==='sales_tools'&&p.migration_actor==='sales_tools_migration','PRODUCTION_APPROVAL');
 return runAtomicMode(pool,root,approval,hooks,'production');
}
function loadProductionContext(root,phase){
 must(root==='/app','PRODUCTION_ROOT');
 must(process.env.CLOUD_RUN_JOB==='sales-tools-prod-assessment-formal-042-054-migration'&&!!process.env.CLOUD_RUN_EXECUTION,'JOB_IDENTITY');
 must(process.env.CLOUD_RUN_TASK_INDEX==='0'&&process.env.CLOUD_RUN_TASK_COUNT==='1'&&process.env.CLOUD_RUN_TASK_ATTEMPT==='0','TASK_IDENTITY');
 must(process.env.P2B_TARGET_CONFIRMATION==='msp-zabbix:asia-northeast1:msp-customer-portal-db/sales_tools','TARGET');
 must(process.env.DB_NAME==='sales_tools'&&process.env.DB_MIGRATION_USER==='sales_tools_migration'&&process.env.DB_SOCKET_PATH==='/cloudsql/msp-zabbix:asia-northeast1:msp-customer-portal-db'&&(!process.env.DB_PORT||process.env.DB_PORT==='5432')&&!!process.env.DB_MIGRATION_PASSWORD,'DB_ENV');
 must(process.env.P2B_APPROVAL_ID===APPROVAL_ID&&process.env.P2B_APPROVED_MANIFEST_SHA256===MANIFEST_SHA&&process.env.P2B_APPROVED_NUMBERING_SHA256===NUMBERING_SHA,'APPROVAL_PIN');
 const numberingBytes=fs.readFileSync(path.join(root,'production-assessment-formal-boundary-numbering.candidate.json'));
 must(sha(numberingBytes)===NUMBERING_SHA,'NUMBERING_HASH');
 const candidate=JSON.parse(numberingBytes);
 must(candidate.status==='CANDIDATE_ONLY_NOT_RESERVED_NOT_EXECUTION_APPROVED'&&!candidate.migration_numbers_reserved&&!candidate.execution_approved,'CANDIDATE_STATUS');
 const approval={...candidate,status:'APPROVED_FOR_SINGLE_ATOMIC_EXECUTION',migration_numbers_reserved:true,execution_approved:true,production:{approval_id:APPROVAL_ID,project:'msp-zabbix',region:'asia-northeast1',instance:'msp-customer-portal-db',database:'sales_tools',migration_actor:'sales_tools_migration'}};
 const execute=phase==='migration';
 must(execute?process.env.P2B_EXECUTION_AUTHORIZED==='true':process.env.P2B_EXECUTION_AUTHORIZED!=='true','EXECUTION_GUARD');
 const {Pool}=require('pg');
 const pool=new Pool({host:process.env.DB_SOCKET_PATH,port:5432,database:'sales_tools',user:'sales_tools_migration',password:process.env.DB_MIGRATION_PASSWORD,max:1,connectionTimeoutMillis:10000,statement_timeout:120000,lock_timeout:5000,application_name:'sales-tools-assessment-p2b-'+phase});
 return {approval,pool};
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
module.exports={loadBundle,loadProductionContext,runAtomic,runProductionAtomic,verifyBaseline,verifyPostflight,verifyIdentity};
