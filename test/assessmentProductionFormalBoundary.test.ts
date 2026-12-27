import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';

test('formal production candidate pins ordered originals, a dedicated role and narrow local-only ACL',()=>{
 const manifest=JSON.parse(readFileSync(path.resolve('migration-allowlists/production-assessment-formal-boundary.candidate.json'),'utf8'));
 assert.equal(manifest.status,'CANDIDATE_ONLY_NOT_EXECUTION_APPROVED');assert.equal(manifest.ordered_sql.length,13);
 assert.deepEqual(manifest.requires_foundation,['037_design_v2_paid_assessment_source_handoff.sql','038_paid_assessment_preparation_selection.sql']);
 assert.deepEqual(manifest.role,{name:'sales_tools_assessment_runtime',login:false,connection_limit:1,superuser:false,bypass_rls:false,createdb:false,createrole:false,inherit:true,
  forbidden_memberships:['sales_tools_app','cloudsqlsuperuser'],schema_create:false,pool_max_per_instance:1,legacy_pool_change:false,fallback_to_legacy_credentials:false});
 assert.deepEqual(manifest.login_role,{name:'sales_tools_assessment_login',login:true,connection_limit:1,member_of:'sales_tools_assessment_runtime',admin_option:false,inherit_option:true,set_option:true});
 assert.deepEqual(manifest.atomic_application,{protocol:'EXISTING_ADVISORY_LOCK_SINGLE_TRANSACTION',advisory_lock:[17492026,1],role_must_exist_before_transaction:true,
  required_foundation_ledger:['037_design_v2_paid_assessment_source_handoff.sql','038_paid_assessment_preparation_selection.sql'],sql_count:13,
  ledger_entries:'PENDING_FORMAL_NUMBERING_APPROVAL',deny_before_commit:true,partial_commit_allowed:false,global_default_acl_change:false});
 assert.deepEqual(manifest.connection,{environment_prefix:'ASSESSMENT_DB_',application_name:'sales-tools-assessment',pool_max_per_instance:1,
  legacy_fallback:false,route_mount_requires_individual_approval:true});
 assert.deepEqual(manifest.assignment_operations,{runtime_table_dml:false,privileged_append_and_revoke_workflow_required:true,audit_required:true,route_mount_blocked_until_available:true});
 for(const [index,item] of manifest.ordered_sql.entries()){
  assert.equal(item.order,index+1);
  const bytes=execFileSync('git',['show',`HEAD:prototypes/paid-assessment-work-tool/${item.filename}`]);
  assert.equal(execFileSync('git',['rev-parse',`HEAD:prototypes/paid-assessment-work-tool/${item.filename}`],{encoding:'utf8'}).trim(),item.git_blob_id);
  assert.equal(bytes.length,item.byte_count);assert.equal(createHash('sha256').update(bytes).digest('hex'),item.sha256);
 }
 const sql=readFileSync(path.resolve('prototypes/paid-assessment-work-tool/production-runtime-acl.candidate.sql'),'utf8');
 assert.doesNotMatch(sql,/CREATE ROLE|ALTER DEFAULT PRIVILEGES/i);assert.match(sql,/FORCE ROW LEVEL SECURITY/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.resolve_local_paid_assessment_case_access/);
 for(const name of ['prevent_assessment_work_pattern_revision_mutation','prevent_assessment_workspace_draft_mutation','prevent_assessment_budget_draft_mutation'])assert.match(sql,new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${name}\\(\\) FROM PUBLIC`));
 assert.match(sql,/REVOKE ALL ON FUNCTION public\.resolve_paid_assessment_case_access[\s\S]*sales_tools_assessment_runtime/);
 assert.match(sql,/paid_assessment_case_binding_v1','SELECT'/);assert.match(sql,/paid_assessment_case_assignment_v1','SELECT'/);
 assert.doesNotMatch(sql,/GRANT[^;]*paid_assessment_case_(?:binding|assignment)_v1[^;]*sales_tools_assessment_runtime/i);
 const workspacePolicy=sql.slice(sql.indexOf('CREATE POLICY assessment_workspace_formal_read'),sql.indexOf('REVOKE ALL ON FUNCTION public.resolve_paid_assessment_case_access'));
 assert.ok(workspacePolicy.includes("source_case_id=NULLIF(current_setting('atlib.assessment_case',true),'')::UUID"));
 assert.ok(workspacePolicy.includes("current_setting('atlib.assessment_mode',true)='LOCAL'"));
 const expectedReadOperations=['WORK_READ','EVIDENCE_REVIEW','DELIVERABLE_GENERATE','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_RECONCILE','DELIVERABLE_RELEASE'];
 for(const op of expectedReadOperations)assert.ok(workspacePolicy.includes("'"+op+"'"),op);
 assert.ok(!workspacePolicy.includes("'WORK_WRITE'"));
 assert.ok(Object.values(manifest.execution).every(value=>value===false));
});
