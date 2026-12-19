'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=(value,label)=>{if(!value)throw Error(`ASSESSMENT_P2_FOUNDATION_CHECK_FAILED:${label}`)};
const repositoryManifest=path.resolve(__dirname,'../../migration-allowlists/production-assessment-foundation-037-038.candidate.json');
const packagedManifest=path.resolve(__dirname,'../../manifest.json');
const manifest=JSON.parse(fs.readFileSync(fs.existsSync(repositoryManifest)?repositoryManifest:packagedManifest,'utf8'));
const targets=manifest.migrations.map(item=>item.filename),prior=manifest.baseline.required_applied_exact;
const rows=(client,sql,values=[])=>client.query(sql,values).then(result=>result.rows);
async function identity(client){
 const result=(await rows(client,"SELECT current_database() database,current_user AS principal,session_user AS session_principal,current_setting('server_version') version,current_setting('transaction_read_only') read_only"))[0];
 assert(result?.database===manifest.database&&result.principal===manifest.baseline.migration_role&&result.session_principal===manifest.baseline.migration_role&&/^16\./.test(result.version)&&result.read_only==='on','IDENTITY');return result;
}
async function ledger(client,expected){
 const result=await rows(client,'SELECT filename,count(*)::int count FROM schema_migrations GROUP BY filename ORDER BY filename');
 const counts=new Map(result.map(row=>[row.filename,Number(row.count)]));
 assert(result.length===expected.length,'LEDGER_COUNT');for(const filename of expected)assert(counts.get(filename)===1,`LEDGER:${filename}`);
 return result.map(row=>row.filename);
}
async function roleAndDefaults(client){
 const roles=await rows(client,`SELECT rolname,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolinherit FROM pg_roles
   WHERE rolname=ANY($1::text[]) ORDER BY rolname`,[[manifest.baseline.legacy_runtime_role,manifest.baseline.migration_role]]);
 assert(roles.length===2,'ROLES');
 const app=roles.find(r=>r.rolname===manifest.baseline.legacy_runtime_role),migration=roles.find(r=>r.rolname===manifest.baseline.migration_role);
 assert(app&&!app.rolsuper&&!app.rolbypassrls&&app.rolcreatedb&&app.rolcreaterole&&app.rolinherit,'LEGACY_ROLE_DRIFT');
 assert(migration&&!migration.rolsuper&&!migration.rolbypassrls&&!migration.rolcreatedb&&!migration.rolcreaterole&&migration.rolinherit,'MIGRATION_ROLE_DRIFT');
 const capabilities=(await rows(client,"SELECT pg_get_userbyid(c.relowner) AS ledger_owner,has_table_privilege(current_user,c.oid,'SELECT') AS ledger_select,has_table_privilege(current_user,c.oid,'INSERT') AS ledger_insert,has_schema_privilege(current_user,'public','CREATE') AS schema_create FROM pg_class c WHERE c.oid='public.schema_migrations'::regclass"))[0];
 assert(capabilities?.ledger_owner===manifest.baseline.legacy_runtime_role&&capabilities.ledger_select&&capabilities.ledger_insert&&capabilities.schema_create,'LEDGER_OWNER_OR_CAPABILITY');
 const membership=await rows(client,"SELECT member.rolname AS member,granted.rolname AS granted_role,m.admin_option,m.inherit_option,m.set_option FROM pg_auth_members m JOIN pg_roles member ON member.oid=m.member JOIN pg_roles granted ON granted.oid=m.roleid WHERE member.rolname=ANY($1::text[]) ORDER BY member.rolname,granted.rolname",[[manifest.baseline.legacy_runtime_role,manifest.baseline.migration_role]]);
 assert(membership.length===1&&membership[0].member===manifest.baseline.legacy_runtime_role&&membership[0].granted_role==='cloudsqlsuperuser'&&!membership[0].admin_option&&membership[0].inherit_option&&membership[0].set_option,'MEMBERSHIP_DRIFT');
 const defaults=await rows(client,`SELECT privilege_type FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
   JOIN pg_roles o ON o.oid=d.defaclrole JOIN pg_roles g ON g.oid=a.grantee
   WHERE o.rolname=$1 AND g.rolname=$2 AND d.defaclnamespace='public'::regnamespace AND d.defaclobjtype='r' ORDER BY privilege_type`,
   [manifest.baseline.migration_role,manifest.baseline.legacy_runtime_role]);
 assert(defaults.map(row=>row.privilege_type).join(',')==='DELETE,INSERT,SELECT,UPDATE','DEFAULT_ACL');return {roles,membership,capabilities,defaultAcl:defaults.map(row=>row.privilege_type)};
}
async function preflight(client){
 const id=await identity(client),files=await ledger(client,prior),baseline=await roleAndDefaults(client);
 for(const table of manifest.baseline.expected_source_tables)assert((await rows(client,'SELECT to_regclass($1) name',[`public.${table}`]))[0]?.name,`SOURCE:${table}`);
 for(const table of manifest.baseline.expected_new_tables_absent)assert(!(await rows(client,'SELECT to_regclass($1) name',[`public.${table}`]))[0]?.name,`TARGET_PRESENT:${table}`);
 return {database:id.database,serverVersion:id.version,ledgerCount:files.length,...baseline};
}
async function postflight(client){
 const id=await identity(client),files=await ledger(client,[...prior,...targets]),baseline=await roleAndDefaults(client);
 const objects=await rows(client,`SELECT c.relname,pg_get_userbyid(c.relowner) owner,
   has_table_privilege($1,c.oid,'SELECT') s,has_table_privilege($1,c.oid,'INSERT') i,
   has_table_privilege($1,c.oid,'UPDATE') u,has_table_privilege($1,c.oid,'DELETE') d,has_table_privilege($1,c.oid,'TRUNCATE') t
   FROM pg_class c WHERE c.oid=ANY($2::regclass[]) ORDER BY c.relname`,[manifest.baseline.legacy_runtime_role,manifest.baseline.expected_new_tables_absent.map(name=>`public.${name}`)]);
 assert(objects.length===2,'OBJECTS');for(const row of objects)assert(row.owner===manifest.baseline.migration_role&&row.s&&row.i&&!row.u&&!row.d&&!row.t,`ACL:${row.relname}`);
 const triggers=await rows(client,"SELECT count(*)::int n FROM pg_trigger WHERE tgname=ANY($1::text[]) AND tgenabled='O' AND NOT tgisinternal",
  [['paid_assessment_source_handoff_v2_immutable','paid_assessment_preparation_selection_v1_immutable']]);
 assert(Number(triggers[0]?.n)===2,'TRIGGERS');return {database:id.database,serverVersion:id.version,ledgerCount:files.length,objects,...baseline};
}
module.exports={manifest,targets,prior,preflight,postflight};
