'use strict';
const {Client}=require('pg');

async function main(){
  if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required; use the approved migration identity secret injection path');
  const client=new Client({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSLMODE==='disable'?false:undefined});
  await client.connect();
  try{
    await client.query('BEGIN READ ONLY');
    const database=await client.query(`SELECT current_database() AS database,current_user AS principal,
      current_setting('server_version') AS server_version`);
    const ledger=await client.query(`SELECT to_regclass('public.schema_migrations')::text AS ledger_table`);
    const migrations=ledger.rows[0]?.ledger_table?await client.query('SELECT * FROM public.schema_migrations ORDER BY 1'): {rows:[]};
    const roles=await client.query(`SELECT rolname,rolcanlogin,rolsuper,rolcreaterole,rolcreatedb,rolbypassrls
      FROM pg_catalog.pg_roles WHERE rolname IN ('sales_tools_migration','sales_tools_runtime') ORDER BY rolname`);
    const tables=await client.query(`SELECT n.nspname AS schema,c.relname,c.relrowsecurity,c.relforcerowsecurity,
      pg_catalog.pg_get_userbyid(c.relowner) AS owner,coalesce(c.relacl::text,'') AS acl
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND (c.relname LIKE 'paid_assessment_%' OR c.relname='schema_migrations') AND c.relkind='r' ORDER BY c.relname`);
    const functions=await client.query(`SELECT n.nspname AS schema,p.proname,pg_catalog.pg_get_userbyid(p.proowner) AS owner,
      p.prosecdef,coalesce(p.proconfig::text,'') AS settings,coalesce(p.proacl::text,'') AS acl
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname LIKE '%assessment%' ORDER BY p.proname`);
    await client.query('ROLLBACK');
    process.stdout.write(JSON.stringify({database:database.rows[0],migrations:migrations.rows,roles:roles.rows,tables:tables.rows,functions:functions.rows},null,2)+'\n');
  }catch(error){try{await client.query('ROLLBACK');}catch{}throw error;}finally{await client.end();}
}
main().catch(error=>{process.stderr.write(String(error?.stack||error)+'\n');process.exitCode=1;});
