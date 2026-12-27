import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,copyFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Pool} from 'pg';
import {runMigrations} from '../src/db/migrate';

const ownerUrl=process.env.ASSESSMENT_P2_OWNER_PG_URL;
const migrationUrl=process.env.ASSESSMENT_P2_MIGRATION_PG_URL;
const run=ownerUrl&&migrationUrl?test:test.skip;
const prior=require('../migration-allowlists/production-assessment-foundation-037-038.candidate.json').baseline.required_applied_exact as string[];
const target=['037_design_v2_paid_assessment_source_handoff.sql','038_paid_assessment_preparation_selection.sql'];

run('production P2 foundation applies exact 037/038 atomically over measured ACL delta and replays as no-op',async()=>{
  const owner=new Pool({connectionString:ownerUrl!}),migration=new Pool({connectionString:migrationUrl!});
  const dir=mkdtempSync(path.join(os.tmpdir(),'assessment-p2-'));
  try{
    const identity=(await owner.query<{name:string;version:string}>("SELECT current_database() name,current_setting('server_version') version")).rows[0]!;
    assert.match(identity.name,/^assessment_(?:test|acceptance|isolated)_/);assert.match(identity.version,/^16\./);
    for(const name of target)copyFileSync(path.resolve('migrations',name),path.join(dir,name));
    const before=(await owner.query(`SELECT r.rolname,r.rolsuper,r.rolbypassrls,r.rolcreatedb,r.rolcreaterole,r.rolinherit
      FROM pg_roles r WHERE r.rolname=ANY($1::text[]) ORDER BY r.rolname`,[['sales_tools_app','sales_tools_migration']])).rows;
    assert.deepEqual(before.map(r=>r.rolname),['sales_tools_app','sales_tools_migration']);
    assert.equal((await owner.query("SELECT pg_get_userbyid(relowner) owner FROM pg_class WHERE oid='public.schema_migrations'::regclass")).rows[0]!.owner,'sales_tools_app');
    assert.deepEqual((await owner.query("SELECT has_table_privilege('sales_tools_migration','public.schema_migrations','SELECT') s,has_table_privilege('sales_tools_migration','public.schema_migrations','INSERT') i")).rows[0],{s:true,i:true});
    const defaultBefore=(await owner.query(`SELECT privilege_type FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
      JOIN pg_roles o ON o.oid=d.defaclrole JOIN pg_roles g ON g.oid=a.grantee
      WHERE o.rolname='sales_tools_migration' AND g.rolname='sales_tools_app' AND d.defaclnamespace='public'::regnamespace AND d.defaclobjtype='r' ORDER BY privilege_type`)).rows;
    assert.deepEqual(defaultBefore.map(r=>r.privilege_type),['DELETE','INSERT','SELECT','UPDATE']);
    assert.equal((await owner.query('SELECT count(*)::int n FROM schema_migrations')).rows[0]!.n,38);

    await owner.query(`CREATE OR REPLACE FUNCTION public.reject_p2_ledger() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
      IF NEW.filename='037_design_v2_paid_assessment_source_handoff.sql' THEN RAISE EXCEPTION 'synthetic ledger failure'; END IF; RETURN NEW; END$$`);
    await owner.query('CREATE TRIGGER reject_p2_ledger BEFORE INSERT ON public.schema_migrations FOR EACH ROW EXECUTE FUNCTION public.reject_p2_ledger()');
    await assert.rejects(runMigrations(migration,dir),/synthetic ledger failure/);
    assert.equal((await owner.query("SELECT to_regclass('public.paid_assessment_source_handoff_v2') name")).rows[0]!.name,null);
    assert.equal((await owner.query("SELECT count(*)::int n FROM schema_migrations WHERE filename=ANY($1::text[])",[target])).rows[0]!.n,0);
    await owner.query('DROP TRIGGER reject_p2_ledger ON public.schema_migrations');await owner.query('DROP FUNCTION public.reject_p2_ledger()');

    const events:unknown[]=[];await runMigrations(migration,dir,e=>events.push(e));
    assert.deepEqual(events,target.map(filename=>({event:'migration_applied',filename})));
    const replay:unknown[]=[];await runMigrations(migration,dir,e=>replay.push(e));
    assert.deepEqual(replay,target.map(filename=>({event:'migration_skipped',filename})));
    assert.equal((await owner.query('SELECT count(*)::int n FROM schema_migrations')).rows[0]!.n,40);
    assert.equal((await owner.query('SELECT count(*)::int n FROM schema_migrations WHERE filename=ANY($1::text[])',[prior])).rows[0]!.n,38);
    const objects=(await owner.query(`SELECT c.relname,pg_get_userbyid(c.relowner) owner,
      has_table_privilege('sales_tools_app',c.oid,'SELECT') s,has_table_privilege('sales_tools_app',c.oid,'INSERT') i,
      has_table_privilege('sales_tools_app',c.oid,'UPDATE') u,has_table_privilege('sales_tools_app',c.oid,'DELETE') d,has_table_privilege('sales_tools_app',c.oid,'TRUNCATE') t
      FROM pg_class c WHERE c.oid=ANY($1::regclass[]) ORDER BY c.relname`,[['public.paid_assessment_source_handoff_v2','public.paid_assessment_preparation_selection_v1']])).rows;
    assert.equal(objects.length,2);for(const row of objects)assert.deepEqual(row,{relname:row.relname,owner:'sales_tools_migration',s:true,i:true,u:false,d:false,t:false});
    assert.equal((await owner.query("SELECT count(*)::int n FROM pg_trigger WHERE tgname=ANY($1::text[]) AND tgenabled='O' AND NOT tgisinternal",[['paid_assessment_source_handoff_v2_immutable','paid_assessment_preparation_selection_v1_immutable']])).rows[0]!.n,2);
    assert.deepEqual((await owner.query(`SELECT has_table_privilege('sales_tools_app','public.p2_legacy_control','SELECT') s,
      has_table_privilege('sales_tools_app','public.p2_legacy_control','INSERT') i,has_table_privilege('sales_tools_app','public.p2_legacy_control','UPDATE') u,
      has_table_privilege('sales_tools_app','public.p2_legacy_control','DELETE') d`)).rows[0],{s:true,i:true,u:true,d:true});
    assert.deepEqual((await owner.query(`SELECT r.rolname,r.rolsuper,r.rolbypassrls,r.rolcreatedb,r.rolcreaterole,r.rolinherit
      FROM pg_roles r WHERE r.rolname=ANY($1::text[]) ORDER BY r.rolname`,[['sales_tools_app','sales_tools_migration']])).rows,before);
  }finally{rmSync(dir,{recursive:true,force:true});await migration.end();await owner.end();}
});
