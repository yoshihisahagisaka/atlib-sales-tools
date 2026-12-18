import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {Pool} from 'pg';

const atomic=require('../scripts/migration/assessmentProductionFormalBoundaryAtomic.cjs');
const url=process.env.ASSESSMENT_P2B_ATOMIC_MIGRATION_PG_URL;
const run=url?test:test.skip;
const candidate=JSON.parse(readFileSync(path.resolve('migration-allowlists/production-assessment-formal-boundary-numbering.candidate.json'),'utf8'));
const approved={...candidate,status:'APPROVED_FOR_SINGLE_ATOMIC_EXECUTION',migration_numbers_reserved:true,execution_approved:true};

run('P2b applies all 13 SQL, ACL and ledger rows atomically under the restricted runtime contract',async()=>{
 const pool=new Pool({connectionString:url!,max:1});
 try{
  await atomic.verifyIdentity(pool,'isolated');
  const bundle=atomic.loadBundle(path.resolve('.'),approved);
  const ledger=async()=>((await pool.query('SELECT filename FROM public.schema_migrations ORDER BY filename')).rows.map(row=>row.filename)).sort();
  assert.deepEqual(await ledger(),bundle.baseline);
  await assert.rejects(atomic.runAtomic(pool,path.resolve('.'),approved,{afterFile:({index}:{index:number})=>{if(index===5)throw Error('synthetic atomic rollback');}}),/synthetic atomic rollback/);
  assert.deepEqual(await ledger(),bundle.baseline);
  assert.equal((await pool.query("SELECT to_regclass('public.paid_assessment_work_pattern_revision_v1') name")).rows[0].name,null);
  const result=await atomic.runAtomic(pool,path.resolve('.'),approved);
  assert.deepEqual(result,{event:'ASSESSMENT_P2B_ATOMIC_APPLIED',ledger_before:41,ledger_after:54,sql_count:13});
  assert.deepEqual(await ledger(),[...bundle.baseline,...candidate.ordered_ledger_candidates].sort());
  for(const runtime of ['sales_tools_assessment_runtime','sales_tools_assessment_login'])assert.deepEqual((await pool.query(`SELECT has_table_privilege($1,'public.paid_assessment_workspace_draft_v1','SELECT') workspace_read,
   has_table_privilege($1,'public.paid_assessment_case_assignment_v1','SELECT') assignment_read,
   has_table_privilege($1,'public.paid_assessment_customer_delivery_event_v1','INSERT') delivery_insert,
   has_table_privilege($1,'public.paid_assessment_customer_delivery_event_v1','UPDATE') delivery_update`,[runtime])).rows[0],
   {workspace_read:true,assignment_read:false,delivery_insert:true,delivery_update:false});
  await assert.rejects(atomic.runAtomic(pool,path.resolve('.'),approved),/BASELINE_LEDGER/);
 }finally{await pool.end();}
});
