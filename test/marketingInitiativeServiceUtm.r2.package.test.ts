import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';

const root=path.resolve(__dirname,'..');
const read=(file:string)=>readFileSync(path.join(root,file));
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const blob=(bytes:Buffer)=>createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

test('R2 DB-specific allowlists pin exact reviewed SQL without authorizing execution',()=>{
 for(const manifestPath of [
  'migration-allowlists/production-marketing-utm-r2-sales-tools-039-040.json',
  'migration-allowlists/production-marketing-utm-r2-secumie-general-007.json',
  'migration-allowlists/staging-marketing-utm-r2-secumie-general-007.json'
 ]){
  const manifest=JSON.parse(read(manifestPath).toString('utf8'));
  assert.equal(manifest.status,'APPROVED_FOR_ARTIFACT_GENERATION');
  assert.equal(manifest.application_rc_sha,'1859a0177a04b3d2dab02780a252e4c6737c2bd3');
  assert.equal(manifest.release_decision.migration_execution_authorized,false);
  assert.equal(manifest.runner.new_runner_allowed,false);
  for(const entry of manifest.migrations){const bytes=read(entry.source_path);assert.equal(bytes.length,entry.byte_count);assert.equal(sha(bytes),entry.sha256);assert.equal(blob(bytes),entry.git_blob_id);}
 }
});

test('minimal release pins Sales Tools 039 alone and excludes anonymous KPI 040',()=>{
 const manifest=JSON.parse(read('migration-allowlists/production-marketing-utm-minimal-sales-tools-039.json').toString('utf8'));
 assert.equal(manifest.application_rc_sha,'ee15ceb14cafddd11c041634c4d994d1aa102ecc');
 assert.equal(manifest.release_decision.migration_execution_authorized,false);
 assert.equal(manifest.runner.new_runner_allowed,false);
 assert.deepEqual(manifest.migrations.map((x:any)=>x.filename),['039_marketing_initiative_service_keys.sql']);
 assert.deepEqual(manifest.excluded_from_this_release,['040_business_kaizen_anonymous_kpi_daily.sql']);
 const entry=manifest.migrations[0],bytes=read(entry.source_path);
 assert.equal(bytes.length,entry.byte_count);assert.equal(sha(bytes),entry.sha256);assert.equal(blob(bytes),entry.git_blob_id);
});

test('minimal production candidates stay immutable and deployment remains unauthorized',()=>{
 const candidates=JSON.parse(read('release/marketing-utm-minimal-production-candidates.json').toString('utf8'));
 assert.match(candidates.staff.image,/@sha256:[a-f0-9]{64}$/);
 assert.equal(candidates.staff.gate,'NO_GO_RESIDUAL_RISK_APPROVAL_REQUIRED');
 assert.match(candidates.staff.image,/sha256:ab2238ae189b0f8691103ddb0254e593504e1b81635cfbaabb7030d1b6a0527b$/);
 assert.deepEqual(candidates.staff.severity,{critical:0,high:10,unknown:3});
 assert.equal(candidates.staff.residual_fix_available,false);
 assert.match(candidates.secumie_public_web_insight.image,/@sha256:[a-f0-9]{64}$/);
 assert.equal(candidates.secumie_public_web_insight.gate,'SECURITY_SCAN_PASS');
 assert.match(candidates.secumie_public_web_insight.image,/sha256:287c738355e1de8f73a5de1fecf20a173a98e2a5393378fa6c04258e43466415$/);
 assert.deepEqual(candidates.migrations.included,['039_marketing_initiative_service_keys.sql','007_general_lead_utm_prod.sql']);
 assert.deepEqual(candidates.migrations.excluded,['040_business_kaizen_anonymous_kpi_daily.sql']);
 assert.equal(candidates.deploy_authorized,false);assert.equal(candidates.traffic_authorized,false);assert.equal(candidates.merge_authorized,false);
});

test('R2 cross-repository and Staff candidates stay pinned and default-off',()=>{
 const corporate=JSON.parse(read('release/marketing-utm-r2/corporate-pr80-candidate.json').toString('utf8'));
 assert.equal(corporate.head,'431e05e3dd31f47ded5a7a04db93048cc9b76fb6');
 assert.equal(corporate.public_url,'https://service.atlib.jp/business-web/self-check/');
 assert.equal(corporate.public_origin,'https://service.atlib.jp');
 assert.equal(corporate.live_readback_2026_12_12.candidate_not_live,true);
 const staff=JSON.parse(read('release/marketing-utm-r2/staff-overlay/manifest.json').toString('utf8'));
 assert.match(staff.status,/SECURITY.*NO_GO/);assert.equal(staff.registry_push_authorized,true);assert.equal(staff.deploy_authorized,false);assert.equal(staff.traffic_authorized,false);
 assert.match(staff.base_image,/sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b$/);
 const docker=read('release/marketing-utm-r2/staff-overlay/Dockerfile').toString('utf8');assert.match(docker,/FROM asia-northeast1-docker\.pkg\.dev\/msp-zabbix\/cloud-run-source-deploy\/sales-tools@sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b AS candidate/);assert.match(docker,/apt-get purge -y xvfb xserver-common/);assert.doesNotMatch(docker,/npm audit fix|gcloud|docker push/);
});
