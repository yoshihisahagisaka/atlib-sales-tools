/* R6-A: isolated PostgreSQL 16 only. No Production DB access or data. */
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');
const {Pool} = require('pg');
require('ts-node/register');
const {runMigrations} = require('../src/db/migrate.ts');

const enabled = process.env.RUN_R6_ROLE_PG16 === '1';
const db = 'r6_role_test', host = '127.0.0.1', port = 55439;
const password = 'r6-only-disposable-db'; // synthetic, never Production
const quote = id => '"' + id + '"';
const denied = error => error && error.code === '42501';

test('R6-A legacy owner + separate migration + restricted runtime (PostgreSQL 16)', {
  skip: enabled ? false : 'Dedicated disposable PostgreSQL16 required at 127.0.0.1:55439',
  timeout: 180000,
}, async () => {
  const admin = new Pool({host, port, database:db, user:'postgres', password:'postgres', max:1});
  const version = (await admin.query("SELECT current_database() AS db, current_setting('server_version') AS v, current_user AS actor")).rows[0];
  assert.equal(version.db, db);
  assert.match(version.v, /^16\./);
  assert.equal(version.actor, 'postgres');
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM pg_extension WHERE extname='pgcrypto'")).rows[0].n, 0, 'STOP: must be a new disposable database');

  const suffix = randomUUID().replaceAll('-','').slice(0,12);
  const schema = 'r6_' + suffix, app = 'r6_app_' + suffix;
  const migration = 'r6_mig_' + suffix, runtime = 'r6_run_' + suffix;
  const dirs = [fs.mkdtempSync(path.join(os.tmpdir(),'r6-old-')),fs.mkdtempSync(path.join(os.tmpdir(),'r6-new-'))];
  const oldMigrations = ['001_isms_diagnostic.sql','002_cost_estimation.sql','003_market_research_baseline.sql','004_free_hearing_assessments.sql','005_kaizen_diagnostics.sql'];
  const newMigrations = ['027_free_diagnosis_rule_based_v1.sql','033_free_diagnosis_design_v2_persistence.sql','034_marketing_initiative_v1.sql','035_it_management_test_case_designation.sql'];
  oldMigrations.forEach(name => fs.copyFileSync(path.join(__dirname,'../migrations',name),path.join(dirs[0],name)));
  newMigrations.forEach(name => fs.copyFileSync(path.join(__dirname,'../migrations',name),path.join(dirs[1],name)));
  const pools = []; let madeSchema = false, madeApp = false, madeMig = false, madeRuntime = false;
  try {
    await admin.query('CREATE ROLE ' + quote(app) + " LOGIN CREATEDB CREATEROLE PASSWORD '" + password + "'"); madeApp=true;
    await admin.query('CREATE ROLE ' + quote(migration) + " LOGIN NOCREATEDB NOCREATEROLE PASSWORD '" + password + "'"); madeMig=true;
    await admin.query('CREATE ROLE ' + quote(runtime) + " LOGIN NOINHERIT NOCREATEDB NOCREATEROLE PASSWORD '" + password + "'"); madeRuntime=true;
    await admin.query('CREATE SCHEMA ' + quote(schema) + ' AUTHORIZATION ' + quote(migration)); madeSchema=true;
    await admin.query('GRANT CREATE ON DATABASE ' + quote(db) + ' TO ' + quote(app));
    await admin.query('GRANT USAGE,CREATE ON SCHEMA ' + quote(schema) + ' TO ' + quote(app));
    await admin.query('GRANT USAGE ON SCHEMA ' + quote(schema) + ' TO ' + quote(runtime));
    const config = user => ({host, port, database:db, user, password, max:1,
      options:'-c search_path=' + schema + ',public'});
    const old = new Pool(config(app)), mig = new Pool(config(migration)), run = new Pool(config(runtime));
    pools.push(old,mig,run);

    // The real runner creates ledger/legacy tables under app owner, then migrates under separate identity.
    await runMigrations(old,dirs[0]);
    const count=(await admin.query('SELECT count(*)::int AS n FROM pg_class WHERE relowner=$1::regrole AND relnamespace=$2::regnamespace AND relkind=$3',[app,schema,'r'])).rows[0].n;
    assert.equal(count,9);
    assert.equal((await admin.query("SELECT pg_get_userbyid(extowner) AS owner FROM pg_extension WHERE extname='pgcrypto'")).rows[0].owner,app);
    await admin.query('GRANT SELECT,INSERT ON ' + quote(schema) + '.schema_migrations TO ' + quote(migration));
    await runMigrations(mig,dirs[1]);
    const events=[];
    await runMigrations(mig,dirs[1], event=>events.push(event));
    assert.equal(events.length,newMigrations.length);
    assert.ok(events.every(x=>x.event==='migration_skipped'));
    assert.equal((await mig.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n,9);

    // TEST-ONLY allowlist, not final grants for Production's 67 tables.
    const groups=[
      ['SELECT,INSERT',['company','contact','sales_activity']],
      ['SELECT,INSERT,UPDATE',['it_management_diagnosis_case_v2','marketing_initiative','estimates']],
      ['SELECT,INSERT,DELETE',['estimate_line_items']],
      ['SELECT,INSERT',['it_management_diagnosis_original_survey_snapshot_v2','it_management_diagnosis_test_case_designation_audit','hearing_statement_v2']],
    ];
    for(const [rights,names] of groups) await admin.query('GRANT '+rights+' ON '+names.map(name=>quote(schema)+'.'+quote(name)).join(',')+' TO '+quote(runtime));
    const rights=(await admin.query("SELECT rolcreatedb,rolcreaterole,rolsuper,rolinherit,has_schema_privilege($1,$2,'CREATE') AS schema_create,has_schema_privilege($1,$2,'USAGE') AS schema_usage,has_table_privilege($1,$3,'SELECT') AS ledger_read,has_table_privilege($1,$4,'UPDATE') AS audit_update,has_table_privilege($1,$4,'DELETE') AS audit_delete FROM pg_roles WHERE rolname=$1",
      [runtime,schema,schema+'.schema_migrations',schema+'.it_management_diagnosis_test_case_designation_audit'])).rows[0];
    assert.deepEqual([rights.rolcreatedb,rights.rolcreaterole,rights.rolsuper,rights.rolinherit,
      rights.schema_create,rights.schema_usage,rights.ledger_read,rights.audit_update,rights.audit_delete],
      [false,false,false,false,false,true,false,false,false]);

    const company=randomUUID(),contact=randomUUID(),activity=randomUUID(),caseId=randomUUID();
    await run.query("INSERT INTO company(id,name,created_by_user_id,owner_user_id) VALUES($1,'R6 synthetic','r6','r6')",[company]);
    await run.query("INSERT INTO contact(id,company_id,name) VALUES($1,$2,'R6 contact')",[contact,company]);
    await run.query("INSERT INTO sales_activity(id,company_id,primary_contact_id,selected_service,created_by_user_id,owner_user_id) VALUES($1,$2,$3,'IT_KAIZEN','r6','r6')",[activity,company,contact]);
    await run.query("INSERT INTO it_management_diagnosis_case_v2(id,company_id,contact_id,sales_activity_id,created_by_user_id) VALUES($1,$2,$3,$4,'r6')",[caseId,company,contact,activity]);
    await run.query('SELECT id FROM it_management_diagnosis_case_v2 WHERE id=$1 FOR UPDATE',[caseId]);
    const snap=randomUUID(),audit=randomUUID();
    await run.query("INSERT INTO it_management_diagnosis_original_survey_snapshot_v2(id,case_id,survey_version,entry_channel,answered_by_role,answers_json,submitted_at,content_hash) VALUES($1,$2,'v2','CUSTOMER_SELF','CUSTOMER','{}'::jsonb,now(),$3)",[snap,caseId,'a'.repeat(64)]);
    await run.query("INSERT INTO it_management_diagnosis_test_case_designation_audit(id,case_id,action,actor_user_id,reason) VALUES($1,$2,'DESIGNATED','r6','r6 synthetic verification')",[audit,caseId]);
    const initiative=randomUUID();
    await run.query("INSERT INTO marketing_initiative(initiative_id,initiative_name,service_key,utm_source,created_by,updated_by) VALUES($1,'R6','IT_KAIZEN','synthetic','r6','r6')",[initiative]);
    await run.query('UPDATE marketing_initiative SET is_active=false WHERE initiative_id=$1',[initiative]);
    const est=(await run.query("INSERT INTO estimates(title,category) VALUES('R6','network') RETURNING id")).rows[0].id;
    const line=(await run.query("INSERT INTO estimate_line_items(estimate_id,cost_type,item_name,unit_cost) VALUES($1,'fixed','R6',100) RETURNING id",[est])).rows[0].id;
    await run.query('DELETE FROM estimate_line_items WHERE id=$1',[line]);
    assert.ok((await run.query("SELECT encode(digest('r6','sha256'),'hex') AS result")).rows[0].result);

    const forbidden=[
      'SELECT * FROM schema_migrations',
      'DELETE FROM schema_migrations',
      'CREATE TABLE no_r6_create(id integer)',
      'ALTER TABLE company ADD COLUMN no_r6_alter integer',
      'UPDATE it_management_diagnosis_original_survey_snapshot_v2 SET content_hash=content_hash',
      'DELETE FROM it_management_diagnosis_original_survey_snapshot_v2',
      'UPDATE it_management_diagnosis_test_case_designation_audit SET action=action',
      'DELETE FROM it_management_diagnosis_test_case_designation_audit',
      'TRUNCATE it_management_diagnosis_test_case_designation_audit',
      'SET ROLE ' + quote(app),
    ];
    for(const sql of forbidden) await assert.rejects(run.query(sql),denied,'DENY: '+sql.slice(0,40));
    console.log(JSON.stringify({event:'r6_runtime_role_slice_pass',legacyTables:9,ledgerOwnerSeparated:true,
      allowed:['CRM','IT case lock','Design v2 append-only','audit insert','marketing','estimate','pgcrypto'],
      denied:forbidden.length,productionChanged:false}));
  } finally {
    for(const pool of pools) await pool.end().catch(()=>{});
    if(madeSchema) await admin.query('DROP SCHEMA '+quote(schema)+' CASCADE').catch(()=>{});
    if(madeApp) await admin.query('REVOKE CREATE ON DATABASE '+quote(db)+' FROM '+quote(app)).catch(()=>{});
    for(const [created,name] of [[madeRuntime,runtime],[madeMig,migration],[madeApp,app]]) {
      if(created) await admin.query('DROP ROLE '+quote(name)).catch(()=>{});
    }
    await admin.end();
    for(const dir of dirs) fs.rmSync(dir,{recursive:true,force:true});
  }
});
