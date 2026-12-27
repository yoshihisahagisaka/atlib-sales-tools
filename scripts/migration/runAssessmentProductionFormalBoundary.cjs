'use strict';
// Production-only wrapper candidate. The committed unapproved numbering file cannot pass it.
const {loadProductionContext,runProductionAtomic}=require('./assessmentProductionFormalBoundaryAtomic.cjs');
const stop=why=>{throw Error('ASSESSMENT_P2B_PRODUCTION_REJECTED:'+why)};
async function main(){
 if(process.env.P2B_EXECUTION_AUTHORIZED!=='true')stop('AUTHORIZATION');
 const {approval,pool}=loadProductionContext('/app','migration');
 try{console.log(JSON.stringify(await runProductionAtomic(pool,'/app',approval)));}finally{await pool.end();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1});
