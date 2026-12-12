'use strict';
// Independent SELECT-only verifier. It never invokes the migration runner.
const fs=require('node:fs'),path=require('node:path');
const {Pool}=require('pg');
const {loadBundle,verifyIdentity,verifyPostflight}=require('./assessmentProductionFormalBoundaryAtomic.cjs');
const stop=why=>{throw Error('ASSESSMENT_P2B_POSTFLIGHT_REJECTED:'+why)};
async function main(){
 if(process.env.P2B_VERIFY_READ_ONLY!=='true')stop('READ_ONLY_GUARD');
 const approvalPath=process.env.P2B_APPROVAL_PATH;if(!approvalPath)stop('APPROVAL_PATH');
 const approval=JSON.parse(fs.readFileSync(path.resolve(approvalPath),'utf8'));
 if(!approval.production||process.env.P2B_APPROVAL_ID!==approval.production.approval_id)stop('APPROVAL_ID');
 if(process.env.P2B_TARGET_CONFIRMATION!=='msp-zabbix:asia-northeast1:msp-customer-portal-db/sales_tools')stop('TARGET');
 if(!process.env.P2B_MIGRATION_PG_URL)stop('PG_URL');
 const bundle=loadBundle('/app',approval),pool=new Pool({connectionString:process.env.P2B_MIGRATION_PG_URL,max:1,application_name:'sales-tools-assessment-p2b-postflight'}),client=await pool.connect();
 try{await client.query('BEGIN READ ONLY');await verifyIdentity(client,'production');await verifyPostflight(client,bundle);await client.query('COMMIT');console.log(JSON.stringify({event:'ASSESSMENT_P2B_POSTFLIGHT_PASS',ledger:53,tables:19,force_rls:15,source_tables:7}));}
 catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();await pool.end();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1});
