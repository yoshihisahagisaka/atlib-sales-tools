'use strict';
// Production-only wrapper candidate. The committed unapproved numbering file cannot pass it.
const fs=require('node:fs'),path=require('node:path');
const {Pool}=require('pg');
const {runProductionAtomic}=require('./assessmentProductionFormalBoundaryAtomic.cjs');
const stop=why=>{throw Error('ASSESSMENT_P2B_PRODUCTION_REJECTED:'+why)};
async function main(){
 if(process.env.P2B_EXECUTION_AUTHORIZED!=='true')stop('AUTHORIZATION');
 const approvalPath=process.env.P2B_APPROVAL_PATH;if(!approvalPath)stop('APPROVAL_PATH');
 const approval=JSON.parse(fs.readFileSync(path.resolve(approvalPath),'utf8'));
 if(!approval.production||process.env.P2B_APPROVAL_ID!==approval.production.approval_id)stop('APPROVAL_ID');
 if(process.env.P2B_TARGET_CONFIRMATION!=='msp-zabbix:asia-northeast1:msp-customer-portal-db/sales_tools')stop('TARGET');
 if(!process.env.P2B_MIGRATION_PG_URL)stop('PG_URL');
 const pool=new Pool({connectionString:process.env.P2B_MIGRATION_PG_URL,max:1,application_name:'sales-tools-assessment-p2b-production'});
 try{console.log(JSON.stringify(await runProductionAtomic(pool,'/app',approval)));}finally{await pool.end();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1});
