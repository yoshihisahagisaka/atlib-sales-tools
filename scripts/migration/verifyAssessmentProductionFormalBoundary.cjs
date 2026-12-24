'use strict';
// Independent SELECT-only verifier. It never invokes the migration runner.
const {loadBundle,loadProductionContext,verifyBaseline,verifyPostflight}=require('./assessmentProductionFormalBoundaryAtomic.cjs');
const stop=why=>{throw Error('ASSESSMENT_P2B_POSTFLIGHT_REJECTED:'+why)};
async function main(){
 if(process.env.P2B_VERIFY_READ_ONLY!=='true')stop('READ_ONLY_GUARD');
 const phase=process.env.P2B_VERIFY_PHASE;if(phase!=='preflight'&&phase!=='postflight')stop('PHASE');
 const {approval,pool}=loadProductionContext('/app',phase),bundle=loadBundle('/app',approval),client=await pool.connect();
 try{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');if(phase==='preflight')await verifyBaseline(client,bundle,'production');else await verifyPostflight(client,bundle,'production');await client.query('ROLLBACK');console.log(JSON.stringify({event:'ASSESSMENT_P2B_'+phase.toUpperCase()+'_PASS',ledger:phase==='preflight'?bundle.baseline.length:bundle.baseline.length+bundle.files.length,tables:phase==='preflight'?0:19,force_rls:phase==='preflight'?0:15,source_tables:phase==='preflight'?0:7}));}
 catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();await pool.end();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1});
