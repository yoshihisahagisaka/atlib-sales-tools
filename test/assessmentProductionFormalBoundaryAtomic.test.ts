import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
 assert.match(runner,/pg_advisory_lock/);assert.match(runner,/BEGIN/);assert.match(runner,/ROLLBACK/);assert.match(runner,/COMMIT/);
 assert.doesNotMatch(runner,/runMigrations/,'the file-at-a-time generic runner must not be used');
});

test('offline preparation keeps candidate SQL outside the generic migration directory',()=>{
 const prepare=readFileSync(path.resolve('scripts/migration/prepareAssessmentFormalBoundaryCandidate.cjs'),'utf8');
 assert.match(prepare,/candidate-sql/);assert.match(prepare,/assessmentProductionFormalBoundaryAtomic\.cjs/);
 assert.match(prepare,/production-assessment-formal-boundary-numbering\.candidate\.json/);
 assert.throws(()=>atomic.loadBundle(root),/APPROVAL/);
 assert.equal(candidate.status,'CANDIDATE_ONLY_NOT_RESERVED_NOT_EXECUTION_APPROVED');
});
