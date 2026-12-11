import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Pool} from 'pg';
import {runMigrations} from '../src/db/migrate';

const root=path.resolve(__dirname,'..');
const candidate=(...parts:string[])=>path.join(root,'release','marketing-utm-r2','migrations',...parts);

test('R2 numbered migrations use the existing runner atomically and keep least ACL',async()=>{
 assert.equal(process.env.MARKETING_UTM_R2_ISOLATED_TEST,'1');
 assert.equal(process.env.SECUMIE_GENERAL_STAGE_ACCEPTANCE,undefined);
 const base={host:'127.0.0.1',port:55439,max:1,connectionTimeoutMillis:5000,statement_timeout:10000};
 const sales=new Pool({...base,database:'sales_tools_r2',user:'sales_tools_migration',password:'synthetic-sales-migration'});
 const general=new Pool({...base,database:'secumie_general',user:'secumie_general_migration_prod',password:'synthetic-general-migration'});
 const writer=new Pool({...base,database:'secumie_general',user:'secumie_general_writer_prod',password:'synthetic-general-writer'});
 const staff=new Pool({...base,database:'secumie_general',user:'secumie_general_staff_prod',password:'synthetic-general-staff'});
 const temp:string[]=[];
 try{
  const identity=(await sales.query("SELECT current_database() db,current_user usr,current_setting('server_version_num')::int version")).rows[0];
  assert.deepEqual({db:identity.db,usr:identity.usr},{db:'sales_tools_r2',usr:'sales_tools_migration'});assert.ok(identity.version>=160000&&identity.version<170000);
  await sales.query(`CREATE TABLE marketing_initiative(
   initiative_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),initiative_name text NOT NULL,service_key text NOT NULL,
   utm_source text,utm_medium text,utm_campaign text,utm_content text,utm_term text,is_active boolean NOT NULL DEFAULT true,
   created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),created_by text NOT NULL,updated_by text NOT NULL,
   CONSTRAINT marketing_initiative_service_key_check CHECK(service_key IN ('IT_KAIZEN')),
   CONSTRAINT marketing_initiative_has_utm CHECK(num_nonnulls(utm_source,utm_medium,utm_campaign,utm_content,utm_term)>0),
   CONSTRAINT marketing_initiative_service_utm_unique UNIQUE NULLS NOT DISTINCT(service_key,utm_source,utm_medium,utm_campaign,utm_content,utm_term));
   GRANT SELECT,INSERT,UPDATE ON marketing_initiative TO sales_tools_app;
   CREATE TABLE schema_migrations(filename text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now());`);
  for(const filename of ['034_marketing_initiative_v1.sql','035_it_management_test_case_designation.sql','036_test_case_designation_audit_runtime_acl.sql','037_design_v2_paid_assessment_source_handoff.sql','038_paid_assessment_preparation_selection.sql'])await sales.query('INSERT INTO schema_migrations(filename) VALUES($1)',[filename]);
  const preserved=(await sales.query("INSERT INTO marketing_initiative(initiative_name,service_key,utm_source,created_by,updated_by) VALUES('preserved','IT_KAIZEN','legacy','test','test') RETURNING initiative_id")).rows[0].initiative_id;
  const salesDir=mkdtempSync(path.join(os.tmpdir(),'marketing-r2-sales-'));temp.push(salesDir);
  writeFileSync(path.join(salesDir,'039_marketing_initiative_service_keys.sql'),readFileSync(candidate('sales_tools','039_marketing_initiative_service_keys.sql')));
  writeFileSync(path.join(salesDir,'040_business_kaizen_anonymous_kpi_daily.sql'),readFileSync(candidate('sales_tools','040_business_kaizen_anonymous_kpi_daily.sql'),'utf8')+'\nSELECT missing_fault_injection;\n');
  await assert.rejects(runMigrations(sales,salesDir));
  assert.equal((await sales.query("SELECT count(*)::int n FROM schema_migrations WHERE filename='039_marketing_initiative_service_keys.sql'")).rows[0].n,1);
  assert.equal((await sales.query("SELECT count(*)::int n FROM schema_migrations WHERE filename='040_business_kaizen_anonymous_kpi_daily.sql'")).rows[0].n,0);
  assert.equal((await sales.query("SELECT to_regclass('business_kaizen_anonymous_kpi_daily') present")).rows[0].present,null);
  writeFileSync(path.join(salesDir,'040_business_kaizen_anonymous_kpi_daily.sql'),readFileSync(candidate('sales_tools','040_business_kaizen_anonymous_kpi_daily.sql')));
  await runMigrations(sales,salesDir);
  assert.equal((await sales.query('SELECT count(*)::int n FROM schema_migrations')).rows[0].n,7);
  assert.equal((await sales.query('SELECT initiative_id FROM marketing_initiative WHERE initiative_id=$1',[preserved])).rowCount,1);
  for(const [service,source] of [['BUSINESS_WEB','business'],['SECUMIE_WEB','web'],['SECUMIE_INSIGHT','insight']])await sales.query('INSERT INTO marketing_initiative(initiative_name,service_key,utm_source,created_by,updated_by) VALUES($1,$2,$3,$4,$4)',[service,service,source,'test']);
  await assert.rejects(sales.query("INSERT INTO marketing_initiative(initiative_name,service_key,utm_source,created_by,updated_by) VALUES('duplicate','SECUMIE_WEB','web','test','test')"),/duplicate key/);
  assert.equal((await sales.query("SELECT has_table_privilege('sales_tools_app','business_kaizen_anonymous_kpi_daily','SELECT,INSERT,UPDATE') ok")).rows[0].ok,true);
  assert.equal((await sales.query("SELECT has_table_privilege('sales_tools_app','business_kaizen_anonymous_kpi_daily','DELETE') ok")).rows[0].ok,false);

  await runMigrations(general,path.join(root,'design','secumie-general','production-migrations'));
  const oldLead=(await general.query(`INSERT INTO secumie_general.lead(kind,idempotency_key,payload_hash,receipt_hash,receipt_expires_at,company_name,person_name,email,target_url,consent_version,sales_contact_allowed)
   VALUES('WEB','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',now()+interval '1 hour','preserved','person','old@example.invalid','https://example.invalid/','SECUMIE-GENERAL-LEAD-V1',false) RETURNING id`)).rows[0].id;
  const generalDir=mkdtempSync(path.join(os.tmpdir(),'marketing-r2-general-'));temp.push(generalDir);
  const generalSql=readFileSync(candidate('secumie_general','007_general_lead_utm_prod.sql'),'utf8');
  writeFileSync(path.join(generalDir,'007_general_lead_utm_prod.sql'),generalSql+'\nSELECT missing_fault_injection;\n');
  await assert.rejects(runMigrations(general,generalDir));
  assert.equal((await general.query("SELECT count(*)::int n FROM information_schema.columns WHERE table_schema='secumie_general' AND table_name='lead' AND column_name LIKE 'utm_%'")).rows[0].n,0);
  assert.equal((await general.query("SELECT count(*)::int n FROM schema_migrations WHERE filename='007_general_lead_utm_prod.sql'")).rows[0].n,0);
  writeFileSync(path.join(generalDir,'007_general_lead_utm_prod.sql'),generalSql);
  await runMigrations(general,generalDir);
  assert.equal((await general.query('SELECT count(*)::int n FROM schema_migrations')).rows[0].n,7);
  assert.equal((await general.query('SELECT id FROM secumie_general.lead WHERE id=$1',[oldLead])).rowCount,1);
  assert.equal((await general.query("SELECT has_column_privilege('secumie_general_writer_prod','secumie_general.lead','utm_source','INSERT') ok")).rows[0].ok,true);
  assert.equal((await general.query("SELECT has_column_privilege('secumie_general_writer_prod','secumie_general.lead','utm_source','UPDATE') ok")).rows[0].ok,false);
  assert.equal((await general.query("SELECT has_column_privilege('secumie_general_staff_prod','secumie_general.lead','utm_source','SELECT') ok")).rows[0].ok,true);
  assert.equal((await general.query("SELECT has_column_privilege('secumie_general_staff_prod','secumie_general.lead','utm_source','UPDATE') ok")).rows[0].ok,false);
  await assert.rejects(writer.query("UPDATE secumie_general.lead SET utm_source='changed' WHERE id=$1",[oldLead]),/permission denied/);
  await assert.rejects(staff.query("UPDATE secumie_general.lead SET utm_source='changed' WHERE id=$1",[oldLead]),/permission denied/);
 }finally{
  for(const dir of temp)rmSync(dir,{recursive:true,force:true});
  await Promise.all([sales.end(),general.end(),writer.end(),staff.end()]);
 }
});
