'use strict';
// Delta only: reuse the accepted B1 socket and migration identity.
const {Client}=require('pg');
const DB='sales_tools_staging_f4',USER='sales_tools_migration',SOCKET='/cloudsql/msp-zabbix:asia-northeast1:sales-tools-staging-db';
function check(ok,code){if(!ok)throw new Error(code);}
async function main(){
 check(process.env.DB_NAME===DB&&process.env.DB_USER===USER&&process.env.DB_SOCKET_PATH===SOCKET&&!!process.env.DB_PASSWORD,'B_DELTA_ENV_MISMATCH');
 check(!process.env.DB_PORT||process.env.DB_PORT==='5432','B_DELTA_PORT_MISMATCH');
 const client=new Client({database:DB,user:USER,host:SOCKET,port:5432,password:process.env.DB_PASSWORD,connectionTimeoutMillis:10000,statement_timeout:10000,lock_timeout:2000,options:'-c default_transaction_read_only=on'});
 await client.connect();
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const q=async(s,v=[]) => (await client.query(s,v)).rows;
  const identity=(await q("SELECT current_database() AS database,current_user AS principal,session_user AS session_principal,current_setting('server_version') AS server_version,current_setting('transaction_read_only') AS read_only"))[0];
  check(identity.database===DB&&identity.principal===USER&&identity.session_principal===USER&&identity.server_version.startsWith('16.')&&identity.read_only==='on','B_DELTA_DB_MISMATCH');
  const ledger=await q('SELECT filename,applied_at FROM public.schema_migrations ORDER BY filename');
  const roles=await q("SELECT rolname,rolcanlogin,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolbypassrls FROM pg_catalog.pg_roles WHERE rolname IN ('sales_tools_runtime','sales_tools_migration','sales_tools_app') ORDER BY rolname");
  const objects=await q("SELECT c.relname,c.relkind,pg_catalog.pg_get_userbyid(c.relowner) AS owner FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','i','I') ORDER BY c.relname");
  const names=['diagnosis_cases','diagnosis_insights','insight_sources','human_reviews','diagnosis_reports','management_feedback_decisions','company','contact','sales_activity','it_management_diagnosis_case_v2','hearing_intake_response_v2','hearing_statement_v2','rule_analysis_execution'];
  const columns=await q("SELECT c.relname,a.attname,pg_catalog.format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum",[names]);
  const constraints=await q("SELECT c.relname,k.conname,k.contype,k.convalidated FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_class c ON c.oid=k.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname,k.conname",[names]);
  const functions=await q("SELECT p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,pg_catalog.pg_get_userbyid(p.proowner) AS owner FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' ORDER BY p.proname,args");
  const defaults=await q("SELECT pg_catalog.pg_get_userbyid(d.defaclrole) AS owner,n.nspname AS schema,d.defaclobjtype,d.defaclacl::text AS acl FROM pg_catalog.pg_default_acl d LEFT JOIN pg_catalog.pg_namespace n ON n.oid=d.defaclnamespace WHERE pg_catalog.pg_get_userbyid(d.defaclrole)='sales_tools_migration' ORDER BY n.nspname,d.defaclobjtype");
  await client.query('ROLLBACK');
  process.stdout.write(JSON.stringify({event:'ASSESSMENT_B_BASELINE_DELTA',identity,ledger,roles,objects,columns,constraints,functions,defaults})+'\n');
 }catch(e){try{await client.query('ROLLBACK');}catch{}throw e;}finally{await client.end();}
}
main().catch(e=>{process.stderr.write(JSON.stringify({event:'ASSESSMENT_B_BASELINE_DELTA_STOP',code:typeof e?.code==='string'?e.code:'PREFLIGHT',reason:/^B_DELTA_[A-Z_]+$/.test(e?.message??'')?e.message:'QUERY_OR_CONNECTION_FAILED'})+'\n');process.exitCode=1;});
