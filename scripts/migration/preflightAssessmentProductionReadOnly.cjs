'use strict';
// One read-only execution in the existing Production 036 verifier Job.
// No Secret fetch, no alternate DATABASE_URL, no application data.
const {Client}=require('pg');
const DB='sales_tools',USER='sales_tools_migration';
const SOCKET='/cloudsql/msp-zabbix:asia-northeast1:msp-customer-portal-db';
function check(ok,code){if(!ok)throw new Error(code);}
async function main(){
  check(process.env.DB_NAME===DB&&process.env.DB_MIGRATION_USER===USER&&process.env.DB_SOCKET_PATH===SOCKET,'B_ENV_MISMATCH');
  check(typeof process.env.DB_MIGRATION_PASSWORD==='string'&&process.env.DB_MIGRATION_PASSWORD.length>0,'B_SECRET_INJECTION_MISSING');
  check(!process.env.DB_PORT||process.env.DB_PORT==='5432','B_PORT_MISMATCH');
  const client=new Client({database:DB,user:USER,host:SOCKET,port:5432,password:process.env.DB_MIGRATION_PASSWORD,
    connectionTimeoutMillis:10000,statement_timeout:10000,lock_timeout:2000,
    options:'-c default_transaction_read_only=on'});
  await client.connect();
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const q=async(sql,values=[]) => (await client.query(sql,values)).rows;
    const identity=(await q("SELECT current_database() AS database,current_user AS principal,session_user AS session_principal,current_setting('server_version') AS server_version,current_setting('transaction_read_only') AS read_only"))[0];
    check(identity.database===DB&&identity.principal===USER&&identity.session_principal===USER&&/^16\./.test(identity.server_version)&&identity.read_only==='on','B_DB_IDENTITY_MISMATCH');
    const ledger=await q("SELECT to_regclass('public.schema_migrations')::text AS ledger");
    check(ledger[0]?.ledger!==null&&ledger[0]?.ledger!==undefined,'B_LEDGER_ABSENT');
    const migrations=await q('SELECT filename,applied_at FROM public.schema_migrations ORDER BY filename');
    const roles=await q("SELECT rolname,rolcanlogin,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_catalog.pg_roles WHERE rolname IN ('sales_tools_migration','sales_tools_app','sales_tools_runtime') ORDER BY rolname");
    check(roles.some(r=>r.rolname===USER)&&roles.some(r=>r.rolname==='sales_tools_app'),'B_ROLE_ABSENT');
    const memberships=await q("SELECT member.rolname AS member,granted.rolname AS granted_role,m.admin_option,m.inherit_option,m.set_option FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles member ON member.oid=m.member JOIN pg_catalog.pg_roles granted ON granted.oid=m.roleid WHERE member.rolname IN ('sales_tools_migration','sales_tools_app','sales_tools_runtime') ORDER BY member.rolname,granted.rolname");
    const schema=(await q("SELECT pg_catalog.pg_get_userbyid(nspowner) AS owner,nspacl::text AS acl,has_schema_privilege('sales_tools_app','public','USAGE') AS runtime_usage,has_schema_privilege('sales_tools_app','public','CREATE') AS runtime_create FROM pg_catalog.pg_namespace WHERE nspname='public'"))[0];
    const tables=await q(`SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,pg_catalog.pg_get_userbyid(c.relowner) AS owner,c.relacl::text AS acl,
       has_table_privilege('sales_tools_app',c.oid,'SELECT') AS runtime_select,
       has_table_privilege('sales_tools_app',c.oid,'INSERT') AS runtime_insert,
       has_table_privilege('sales_tools_app',c.oid,'UPDATE') AS runtime_update,
       has_table_privilege('sales_tools_app',c.oid,'DELETE') AS runtime_delete,
       has_table_privilege('sales_tools_app',c.oid,'TRUNCATE') AS runtime_truncate
       FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND (c.relname LIKE 'paid_assessment_%' OR c.relname IN ('schema_migrations','it_management_diagnosis_case_v2','it_management_diagnosis_case_v2_audit','diagnosis_reports','management_feedback_decisions','company','contact','sales_activity','diagnosis_cases','diagnosis_insights','insight_sources','human_reviews','hearing_intake_response_v2','hearing_statement_v2','rule_analysis_execution','assessment_structure_suggestion','it_management_diagnosis_test_case_designation_audit','it_management_diagnosis_original_survey_snapshot_v2','it_management_diagnosis_current_state_revision_v2','it_management_diagnosis_analysis_result_v2','it_management_diagnosis_generated_narrative_v2','it_management_diagnosis_human_edited_narrative_v2')) AND c.relkind IN ('r','p') ORDER BY c.relname`);
    const defaults=await q("SELECT pg_catalog.pg_get_userbyid(d.defaclrole) AS owner,n.nspname AS schema,d.defaclobjtype,d.defaclacl::text AS acl FROM pg_catalog.pg_default_acl d LEFT JOIN pg_catalog.pg_namespace n ON n.oid=d.defaclnamespace WHERE pg_catalog.pg_get_userbyid(d.defaclrole)='sales_tools_migration' ORDER BY n.nspname,d.defaclobjtype");
    const functions=await q("SELECT p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,pg_catalog.pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.proconfig::text AS settings,p.proacl::text AS acl,has_function_privilege('sales_tools_app',p.oid,'EXECUTE') AS runtime_execute FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE '%assessment%' ORDER BY p.proname,args");
    const policies=await q("SELECT tablename,policyname,cmd,roles,qual,with_check FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename LIKE 'paid_assessment_%' ORDER BY tablename,policyname");
    const capacity=(await q("SELECT current_setting('max_connections')::int AS max_connections,current_setting('superuser_reserved_connections')::int AS superuser_reserved_connections,(SELECT count(*)::int FROM pg_catalog.pg_stat_activity WHERE backend_type='client backend') AS client_connections,(SELECT count(*)::int FROM pg_catalog.pg_stat_activity WHERE datname=current_database() AND backend_type='client backend') AS database_connections"))[0];
    const objects=await q("SELECT c.relname,c.relkind,pg_catalog.pg_get_userbyid(c.relowner) AS owner FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S') ORDER BY c.relname");
    const columns=await q("SELECT c.relname,a.attname,pg_catalog.format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND (c.relname LIKE 'paid_assessment_%' OR c.relname IN ('it_management_diagnosis_case_v2','company','contact','diagnosis_reports','management_feedback_decisions')) AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum");
    const constraints=await q("SELECT c.relname,k.conname,k.contype,k.convalidated FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_class c ON c.oid=k.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND (c.relname LIKE 'paid_assessment_%' OR c.relname IN ('it_management_diagnosis_case_v2','company','contact','diagnosis_reports','management_feedback_decisions')) ORDER BY c.relname,k.conname");
    await client.query('ROLLBACK');
    // Metadata only. No customer rows, secret values or connection strings.
    process.stdout.write(JSON.stringify({event:'ASSESSMENT_PROD_READONLY_INVENTORY',identity,migrations,roles,memberships,schema,tables,defaults,functions,policies,capacity,objects,columns,constraints})+'\n');
  }catch(e){try{await client.query('ROLLBACK');}catch{}throw e;}finally{await client.end();}
}
main().catch(e=>{process.stderr.write(JSON.stringify({event:'ASSESSMENT_PROD_READONLY_STOP',code:typeof e?.code==='string'?e.code:'PREFLIGHT',reason:/^B_[A-Z_]+$/.test(e?.message??'')?e.message:'QUERY_OR_CONNECTION_FAILED'})+'\n');process.exitCode=1;});
