'use strict';
// Dedicated execution boundary. Uses existing runMigrations unchanged.
// Candidate Job defaults to disabled; an individual release approval and
// separately verified signed digest are required before this entry can run.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Pool}=require('pg');
const {manifest,targets,preflight,postflight}=require('./assessmentProductionFoundationContract.cjs');
const {runMigrations}=require('../../dist/db/migrate.js');
const root=path.resolve(__dirname,'../..');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const stop=code=>{throw Error(code)};
function check(ok,code){if(!ok)stop(code);}
function verifyInputs(env=process.env){
 check(env.P2A_EXECUTION_AUTHORIZED==='true'&&/^[A-Za-z0-9][A-Za-z0-9._-]{7,127}$/.test(env.P2A_APPROVAL_ID||''),'P2A_NOT_AUTHORIZED');
 check(env.CLOUD_RUN_JOB==='sales-tools-prod-assessment-foundation-037-038-migration'&&!!env.CLOUD_RUN_EXECUTION&&env.CLOUD_RUN_TASK_INDEX==='0'&&env.CLOUD_RUN_TASK_COUNT==='1'&&env.CLOUD_RUN_TASK_ATTEMPT==='0','P2A_JOB_IDENTITY');
 check(env.DB_NAME==='sales_tools'&&env.DB_MIGRATION_USER==='sales_tools_migration'&&env.DB_SOCKET_PATH==='/cloudsql/msp-zabbix:asia-northeast1:msp-customer-portal-db'&&!!env.DB_MIGRATION_PASSWORD&&(!env.DB_PORT||env.DB_PORT==='5432'),'P2A_DB_ENV');
 check(env.MIGRATIONS_DIR==='/app/migrations'&&root==='/app','P2A_PACKAGE_PATH');
 check(sha(fs.readFileSync(path.join(root,'manifest.json')))===env.P2A_APPROVED_MANIFEST_SHA256,'P2A_MANIFEST_SHA');
 const dir=path.join(root,'migrations'),files=fs.readdirSync(dir).sort();
 check(JSON.stringify(files)===JSON.stringify(targets)&&targets.length===2,'P2A_FILE_SET');
 for(const item of manifest.migrations){const raw=fs.readFileSync(path.join(dir,item.filename));check(raw.length===item.byte_count&&sha(raw)===item.sha256,'P2A_SQL_BYTES');}
 return dir;
}
async function readOnly(client,fn){
 await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{return await fn(client);}finally{await client.query('ROLLBACK');}
}
async function run(){
 const dir=verifyInputs();
 const pool=new Pool({host:process.env.DB_SOCKET_PATH,port:5432,database:'sales_tools',user:'sales_tools_migration',password:process.env.DB_MIGRATION_PASSWORD,max:1,connectionTimeoutMillis:10000,statement_timeout:120000,lock_timeout:5000});
 let client,locked=false;
 try{
  client=await pool.connect();
  // Hold the existing lock across preflight, the existing runner, and verify.
  const lock=await client.query('SELECT pg_try_advisory_lock(17492026,1) AS locked');
  check(lock.rows[0]?.locked===true,'P2A_LOCK_BUSY');locked=true;
  const before=await readOnly(client,preflight);
  console.log(JSON.stringify({event:'P2A_LOCKED_PREFLIGHT_PASS',...before}));
  // Session locks are reentrant. The existing runner takes/releases its own
  // acquisition while the outer acquisition stays held. No other connection.
  await runMigrations({connect:async()=>({query:(...args)=>client.query(...args),release:()=>{}})},dir,e=>console.log(JSON.stringify(e)));
  const after=await readOnly(client,postflight);
  check(JSON.stringify(before.roles)===JSON.stringify(after.roles)&&JSON.stringify(before.membership)===JSON.stringify(after.membership)&&JSON.stringify(before.defaultAcl)===JSON.stringify(after.defaultAcl)&&JSON.stringify(before.capabilities)===JSON.stringify(after.capabilities),'P2A_POST_DRIFT');
  console.log(JSON.stringify({event:'P2A_EXECUTION_PASS',approvalId:process.env.P2A_APPROVAL_ID,...after}));
 }finally{
  if(client){try{if(locked)await client.query('SELECT pg_advisory_unlock(17492026,1)');}finally{client.release(true);}}
  await pool.end();
 }
}
if(require.main===module)run().catch(e=>{console.error(JSON.stringify({event:'P2A_EXECUTION_STOP',reason:/^P2A_[A-Z_]+$/.test(e?.message||'')?e.message:'CHECK_OR_QUERY_FAILED',code:typeof e?.code==='string'?e.code:'P2A_STOP'}));process.exitCode=1;});
module.exports={verifyInputs,readOnly};
