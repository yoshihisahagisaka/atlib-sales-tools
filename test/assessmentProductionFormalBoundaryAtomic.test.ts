import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';

const atomic=require('../scripts/migration/assessmentProductionFormalBoundaryAtomic.cjs');
const root=path.resolve('.');
const candidate=JSON.parse(readFileSync(path.resolve('migration-allowlists/production-assessment-formal-boundary-numbering.candidate.json'),'utf8'));
const approved={...candidate,status:'APPROVED_FOR_SINGLE_ATOMIC_EXECUTION',migration_numbers_reserved:true,execution_approved:true};

test('P2b atomic package is fail-closed until numbering and execution are approved',()=>{
 assert.throws(()=>atomic.loadBundle(root),/ASSESSMENT_P2B_ATOMIC_REJECTED:APPROVAL/);
 const bundle=atomic.loadBundle(root,approved);
 assert.equal(bundle.files.length,13);assert.equal(bundle.files[12].source,'production-runtime-acl.candidate.sql');
 assert.deepEqual(bundle.files.map((f:{ledger:string})=>f.ledger),candidate.ordered_ledger_candidates);
 const runner=readFileSync(path.resolve('scripts/migration/assessmentProductionFormalBoundaryAtomic.cjs'),'utf8');
 assert.match(runner,/pg_try_advisory_lock/);assert.match(runner,/BEGIN/);assert.match(runner,/ROLLBACK/);assert.match(runner,/COMMIT/);
 assert.doesNotMatch(runner,/runMigrations/,'the file-at-a-time generic runner must not be used');
});

test('offline preparation keeps candidate SQL outside the generic migration directory',()=>{
 const prepare=readFileSync(path.resolve('scripts/migration/prepareAssessmentFormalBoundaryCandidate.cjs'),'utf8');
 assert.match(prepare,/candidate-sql/);assert.match(prepare,/assessmentProductionFormalBoundaryAtomic\.cjs/);
 assert.match(prepare,/production-assessment-formal-boundary-numbering\.candidate\.json/);
 assert.match(prepare,/'package\.json','package-lock\.json'/);
 assert.throws(()=>atomic.loadBundle(root),/APPROVAL/);
 assert.equal(candidate.status,'CANDIDATE_ONLY_NOT_RESERVED_NOT_EXECUTION_APPROVED');
 assert.equal(candidate.ordered_ledger_candidates[0],'042_paid_assessment_work_pattern_revisions.sql');
 assert.equal(candidate.ordered_ledger_candidates[12],'054_paid_assessment_production_runtime_acl.sql');
});

test('rejects altered manifest hash, ledger mapping and advisory lock before DB connection',()=>{
 assert.throws(()=>atomic.loadBundle(root,{...approved,manifest_sha256:'0'.repeat(64)}),/MANIFEST_HASH/);
 assert.throws(()=>atomic.loadBundle(root,{...approved,advisory_lock:[17492026,2]}),/LOCK_IDENTITY/);
 const names=[...approved.ordered_ledger_candidates];names[0]='042_unreviewed.sql';
 assert.throws(()=>atomic.loadBundle(root,{...approved,ordered_ledger_candidates:names}),/LEDGER_NAMES/);
 const baseline=atomic.loadBundle(root,approved).baseline;
 assert.equal(baseline.length,41);
 assert.equal(baseline.filter((name:string)=>name==='039_marketing_initiative_service_keys.sql').length,1);
 assert.throws(()=>atomic.loadBundle(root,{...approved,baseline_ledger_count:40,post_ledger_count:53}),/LEDGER_COUNTS/);
 assert.throws(()=>atomic.loadBundle(root,{...approved,baseline_additional_applied_exact:['039_unreviewed.sql']}),/BASELINE_ADDITIONAL_LEDGER/);
 assert.throws(()=>atomic.loadBundle(root,{...approved,baseline_additional_applied_exact:[]}),/BASELINE_ADDITIONAL_LEDGER/);
});

test('production wrapper and independent verifier remain disabled without separate approval',()=>{
 const run=spawnSync(process.execPath,['scripts/migration/runAssessmentProductionFormalBoundary.cjs'],{encoding:'utf8',env:{}});
 assert.notEqual(run.status,0);assert.match(run.stderr,/ASSESSMENT_P2B_PRODUCTION_REJECTED:AUTHORIZATION/);
 const verify=spawnSync(process.execPath,['scripts/migration/verifyAssessmentProductionFormalBoundary.cjs'],{encoding:'utf8',env:{}});
 assert.notEqual(verify.status,0);assert.match(verify.stderr,/ASSESSMENT_P2B_POSTFLIGHT_REJECTED:READ_ONLY_GUARD/);
 const docker=readFileSync(path.resolve('Dockerfile.assessment-production-formal-boundary.candidate'),'utf8');
 assert.match(docker,/P2B_EXECUTION_AUTHORIZED=false/);assert.match(docker,/USER 65532:65532/);
 assert.match(docker,/verifyAssessmentProductionFormalBoundary\.cjs/);
 const runner=readFileSync(path.resolve('scripts/migration/assessmentProductionFormalBoundaryAtomic.cjs'),'utf8');
 const productionWrappers=readFileSync(path.resolve('scripts/migration/runAssessmentProductionFormalBoundary.cjs'),'utf8')+readFileSync(path.resolve('scripts/migration/verifyAssessmentProductionFormalBoundary.cjs'),'utf8');
 assert.doesNotMatch(productionWrappers,/P2B_MIGRATION_PG_URL/);assert.match(runner,/sales-tools-prod-assessment-formal-042-054-migration/);
 assert.match(runner,/assessment-p2b-formal-042-054-v2/);assert.match(runner,/BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY|verifyBaseline/);
});

test('independent postflight rejects wrong identity before ledger access',async()=>{
 const ok={name:'sales_tools',version:'16.16',actor:'sales_tools_migration',session_actor:'sales_tools_migration'};
 for(const bad of [{name:'other_db'},{actor:'sales_tools_app'},{session_actor:'sales_tools_app'},{version:'17.12'}]){
  let calls=0;
  const client={query:async(sql:string)=>{
   calls++;
   assert.match(sql,/current_database\(\)/);
   return {rows:[{...ok,...bad}]};
  }};
  await assert.rejects(atomic.verifyPostflight(client,{baseline:[]},'production'),/DATABASE_IDENTITY/);
  assert.equal(calls,1);
 }
});

test('rejects missing 039, same-count wrong 039, extra 040 and duplicate before ACL checks',async()=>{
 const bundle=atomic.loadBundle(root,approved);
 const baseline:string[]=bundle.baseline;
 const without039=baseline.filter(name=>name!=='039_marketing_initiative_service_keys.sql');
 const identity={name:'sales_tools',version:'16.16',actor:'sales_tools_migration',session_actor:'sales_tools_migration'};
 for(const actual of [without039,[...without039,'039_unreviewed.sql'],[...baseline,'040_business_kaizen_anonymous_kpi_daily.sql'],[...baseline,'039_marketing_initiative_service_keys.sql']]){
  let calls=0;
  const client={query:async(sql:string)=>{
   calls++;
   if(calls===1){assert.match(sql,/current_database\(\)/);return {rows:[identity]};}
   assert.equal(calls,2);assert.equal(sql,'SELECT filename FROM public.schema_migrations ORDER BY filename');
   return {rows:actual.map(filename=>({filename}))};
  }};
  await assert.rejects(atomic.verifyBaseline(client,bundle,'production'),/BASELINE_LEDGER/);
  assert.equal(calls,2);
 }
});
