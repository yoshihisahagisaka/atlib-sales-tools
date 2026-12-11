import assert from 'node:assert/strict';
import test from 'node:test';
import {Pool} from 'pg';
import {readFileSync} from 'node:fs';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import path from 'node:path';
import {runMigrations} from '../src/db/migrate';
import {SecumieGeneralLeadRepo} from '../src/services/secumieGeneralLeadRepo';
import {SecumieGeneralAdminRepo} from '../src/services/secumieGeneralAdminRepo';
test('isolated PG16: legacy receipt, UTM persistence, ACL and independent diagnostic totals',async()=>{
 assert.equal(process.env.SECUMIE_GENERAL_ISOLATED_TEST,'1');assert.equal(process.env.SECUMIE_GENERAL_STAGE_ACCEPTANCE,undefined);
 const cfg={host:'127.0.0.1',port:55439,database:'secumie_general_staging',max:1,connectionTimeoutMillis:5000,statement_timeout:10000};
 const owner=new Pool({...cfg,user:'secumie_general_migration_staging',password:'synthetic-migration-password'}),writer=new Pool({...cfg,user:'secumie_general_writer_staging',password:'synthetic-writer-password'}),staff=new Pool({...cfg,user:'secumie_general_staff_staging',password:'synthetic-staff-password'});
 try{
 const identity=(await owner.query("SELECT current_database() db,current_user usr,current_setting('server_version_num')::int version,to_regclass('secumie_general.lead') present")).rows[0];assert.equal(identity.db,cfg.database);assert.equal(identity.usr,'secumie_general_migration_staging');assert.ok(identity.version>=160000&&identity.version<170000);assert.equal(identity.present,null,'fresh disposable DB required');
 await runMigrations(owner,path.resolve('design/secumie-general/migrations'));
 const ledger=await owner.query('SELECT filename FROM schema_migrations ORDER BY filename');assert.equal(ledger.rowCount,6);
 const secret='synthetic-receipt-secret-not-for-production',key=randomUUID(),target='https://example.invalid/',base={companyName:'Synthetic',personName:'Person',email:'test@example.invalid',accepted:true as const,salesContactAllowed:false};
 const sha=(s:string)=>createHash('sha256').update(s).digest('hex');const receipt=createHmac('sha256',secret).update('secumie-general-lead:v1:WEB:'+key).digest('base64url');
 const hash=sha(JSON.stringify({kind:'WEB',companyName:base.companyName,personName:base.personName,email:base.email,department:null,position:null,phone:null,targetUrl:target,consentVersion:'SECUMIE-GENERAL-LEAD-V1',salesContactAllowed:false}));
 await writer.query("INSERT INTO secumie_general.lead(kind,idempotency_key,payload_hash,receipt_hash,receipt_expires_at,company_name,person_name,email,target_url,consent_version,sales_contact_allowed) VALUES('WEB',$1,$2,$3,now()+interval '2 hours',$4,$5,$6,$7,'SECUMIE-GENERAL-LEAD-V1',false)",[key,hash,sha(receipt),base.companyName,base.personName,base.email,target]);
 const c=await owner.connect();try{await c.query('BEGIN');await c.query(readFileSync('design/secumie-general/migrations/UNNUMBERED_general_lead_utm_staging.sql','utf8'));await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 const repo=new SecumieGeneralLeadRepo(writer,secret),admin=new SecumieGeneralAdminRepo(staff);assert.equal((await repo.begin('WEB',{...base,idempotencyKey:key},target)).created,false);
 const fields={utmSource:'event',utmMedium:'flyer',utmCampaign:'campaign',utmContent:'front'};const webInput={...base,...fields,idempotencyKey:randomUUID()};const web=await repo.begin('WEB',webInput,target);assert.equal((await repo.begin('WEB',webInput,target)).created,false);await assert.rejects(repo.begin('WEB',{...webInput,utmContent:'changed'},target),/LEAD_IDEMPOTENCY_CONFLICT/);
 const insight=await repo.begin('INSIGHT',{...base,...fields,idempotencyKey:randomUUID()});const excluded=await repo.begin('WEB',{...base,...fields,idempotencyKey:randomUUID()},target);await owner.query('UPDATE secumie_general.lead SET is_test=true WHERE id=$1',[excluded.id]);
 assert.equal(await repo.complete('WEB',web.receipt,{synthetic:true}),true);assert.equal(await repo.complete('INSIGHT',insight.receipt,{synthetic:1}),true);assert.equal(await repo.complete('INSIGHT',insight.receipt,{synthetic:2}),true);
 const initiative={initiativeId:'i',isActive:true,updatedAt:new Date(),...fields,utmTerm:null};const w=(await admin.initiativeKpis('WEB',[initiative])).get('i');const i=(await admin.initiativeKpis('INSIGHT',[initiative])).get('i');assert.deepEqual(w,{status:'AVAILABLE',received:1,completed:1,consultations:0});assert.deepEqual(i,w);
 const filter={source:'event',medium:'flyer',campaign:'campaign',content:'front',term:null};const list=await admin.list({kind:'WEB',initiativeUtm:filter,limit:50,offset:0});assert.equal(list.total,1);assert.equal(list.summary.received,1);assert.equal(list.items[0].id,web.id);assert.equal(list.items[0].utm_content,'front');assert.equal((await admin.list({kind:'WEB',initiativeUtm:{...filter,term:'wrong'},limit:50,offset:0})).total,0);
 await assert.rejects(writer.query("UPDATE secumie_general.lead SET utm_source='changed' WHERE id=$1",[web.id]),/permission denied/);await assert.rejects(staff.query("UPDATE secumie_general.lead SET utm_source='changed' WHERE id=$1",[web.id]),/permission denied/);await assert.rejects(staff.query('SELECT payload_hash FROM secumie_general.lead'),/permission denied/);
 }finally{await Promise.all([owner.end(),writer.end(),staff.end()]);}
});
