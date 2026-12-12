import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('P2a package is exact, read-only gated and impossible to execute with the committed image placeholder',()=>{
 const manifest=require('../migration-allowlists/production-assessment-foundation-037-038.candidate.json');
 assert.equal(manifest.release_decision.migration_execution_authorized,false);
 assert.deepEqual(manifest.migrations.map((item:{filename:string})=>item.filename),[
  '037_design_v2_paid_assessment_source_handoff.sql','038_paid_assessment_preparation_selection.sql']);
 const build=readFileSync('scripts/migration/buildAssessmentProductionFoundationReleaseArtifact.cjs','utf8');
 assert.match(build,/NOT_EXECUTION_APPROVED/);assert.match(build,/Security Gate is NO-GO/);assert.match(build,/git.*show/s);
 assert.match(build,/9fc523f155e167241dc18600bf96287039ce8800/);
 const pre=readFileSync('scripts/migration/preflightAssessmentProductionFoundation.cjs','utf8');
 const post=readFileSync('scripts/migration/verifyAssessmentProductionFoundation.cjs','utf8');
 const contract=readFileSync('scripts/migration/assessmentProductionFoundationContract.cjs','utf8');
 assert.match(pre,/BEGIN READ ONLY/);assert.match(post,/BEGIN READ ONLY/);
 assert.match(contract,/packagedManifest/);assert.match(contract,/manifest\.json/);
 const job=readFileSync('release/cloud-run-jobs/sales-tools-prod-assessment-foundation-037-038.candidate.yaml','utf8');
 assert.match(job,/P2A_ACCEPTED_IMMUTABLE_IMAGE_DIGEST_REQUIRED/);assert.match(job,/maxRetries: 0/);
 assert.doesNotMatch(job,/sales_tools_assessment_runtime|ASSESSMENT_DB_PASSWORD/);
 assert.match(job,/P2A_EXECUTION_AUTHORIZED[\s\S]*value: 'false'/);
 const docker=readFileSync('Dockerfile.assessment-production-foundation.candidate','utf8');
 assert.ok(docker.includes('gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe'));
 assert.ok(docker.includes('manifest.json ./manifest.json'));
 assert.ok(docker.includes('scripts/migration/runAssessmentProductionFoundation.cjs'));
 const runner=readFileSync('scripts/migration/runAssessmentProductionFoundation.cjs','utf8');
 assert.ok(runner.includes("env.P2A_EXECUTION_AUTHORIZED==='true'"));
 assert.ok(runner.indexOf('pg_try_advisory_lock')<runner.indexOf('readOnly(client,preflight)'));
 assert.ok(runner.indexOf('readOnly(client,preflight)')<runner.indexOf('await runMigrations('));
});
