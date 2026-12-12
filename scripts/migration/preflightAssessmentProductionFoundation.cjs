'use strict';
const {Pool}=require('pg'),{preflight}=require('./assessmentProductionFoundationContract.cjs');
async function run(){
 if(process.env.PREFLIGHT_READ_ONLY!=='true')throw Error('ASSESSMENT_P2_PREFLIGHT_READ_ONLY_REQUIRED');
 const pool=new Pool({host:process.env.DB_SOCKET_PATH||process.env.DB_HOST||'127.0.0.1',port:Number(process.env.DB_PORT||5432),database:process.env.DB_NAME,user:process.env.DB_MIGRATION_USER,password:process.env.DB_MIGRATION_PASSWORD,max:1,connectionTimeoutMillis:10000});
 const client=await pool.connect();try{await client.query('BEGIN READ ONLY');const result=await preflight(client);await client.query('ROLLBACK');console.log(JSON.stringify({event:'assessment_p2_foundation_preflight_passed',...result}));}catch(error){try{await client.query('ROLLBACK');}catch{}throw error;}finally{client.release();await pool.end();}
}
if(require.main===module)run().catch(error=>{console.error(JSON.stringify({event:'assessment_p2_foundation_preflight_failed',reason:error.message}));process.exitCode=1;});
module.exports={run};
