import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {contentHash} from '../src/domain/diagnosisReport';
import {withLocalAssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
import {PaidAssessmentPreparationSelectionRepo} from '../src/services/paidAssessmentPreparationSelectionRepo';
import {AssessmentWorkspaceDraftRepo} from '../src/services/assessmentWorkspaceDraftRepo';
import {seedRealAssessmentSource} from './support/assessmentRealSourceFixture';
import {resolveExistingCaseRecipient} from '../src/services/assessmentCustomerDeliveryRepo';

const ownerUrl=process.env.ASSESSMENT_REAL_SOURCE_OWNER_PG_URL,runtimeUrl=process.env.ASSESSMENT_REAL_SOURCE_RUNTIME_PG_URL;
const run=ownerUrl&&runtimeUrl?test:test.skip;
run('restricted PG16 resolves actual handoff, Preparation and Workspace and denies changed decision without case UPDATE privilege',async()=>{
 const owner=new Pool({connectionString:ownerUrl!}),runtime=new Pool({connectionString:runtimeUrl!});
 try{
  const db=await runtime.query<{name:string;superuser:boolean;bypass:boolean;can_update:boolean;company_update:boolean;contact_update:boolean}>(`SELECT current_database() AS name,
    r.rolsuper AS superuser,r.rolbypassrls AS bypass,has_table_privilege(current_user,'public.it_management_diagnosis_case_v2','UPDATE') AS can_update,
    has_table_privilege(current_user,'public.company','UPDATE') AS company_update,has_table_privilege(current_user,'public.contact','UPDATE') AS contact_update
    FROM pg_roles r WHERE r.rolname=current_user`);
  const name=db.rows[0]?.name;
  assert.match(name??'',/^assessment_(?:test|acceptance|isolated)_[a-z0-9_]+$/);
  assert.equal((await owner.query('SELECT current_database() AS name')).rows[0]?.name,name);
  assert.deepEqual(db.rows[0],{name,superuser:false,bypass:false,can_update:false,company_update:false,contact_update:false});
  const identity={issuer:'https://accounts.google.com' as const,subject:'real-source-'+randomUUID()};
  const seed=await seedRealAssessmentSource(owner,identity.subject,['WORK_READ','EVIDENCE_REVIEW','DELIVERABLE_RELEASE']);
  const prep=new PaidAssessmentPreparationSelectionRepo(runtime);
  const ws=new AssessmentWorkspaceDraftRepo(prep,{list:async()=>[]});
  const expected={selectionId:seed.saved.selectionId,selectionVersion:seed.saved.selectionVersion,workspaceVersion:seed.saved.version,workspaceHash:contentHash(seed.saved.snapshot)};
  const actual=await withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'WORK_READ',(client,access)=>ws.readAuthorizedSnapshot(client,access,prep,expected));
  assert.equal(actual.view.saved?.handoffId,seed.handoff.id);
  assert.equal(actual.view.preparation?.sourceRefs.report.id,seed.reportId);
  assert.equal(actual.view.preparation?.toConfirm.length,9);
  assert.equal(actual.workspace.snapshot.draft.options.length,9);
  assert.equal(actual.workspace.snapshot.draft.scenarios?.length,3);
  const crm=(await owner.query<{contact_id:string}>(`SELECT contact_id FROM public.it_management_diagnosis_case_v2 WHERE id=$1`,[seed.caseId])).rows[0]!;
  const recipient=await withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'DELIVERABLE_RELEASE',async(client,access)=>{
    const value=await resolveExistingCaseRecipient(client,access,crm.contact_id);
    const concurrent=await owner.connect();
    try{
      await concurrent.query('BEGIN');await concurrent.query("SET LOCAL lock_timeout='250ms'");
      await assert.rejects(concurrent.query(`UPDATE public.contact SET email=email WHERE id=$1`,[crm.contact_id]),/lock timeout|canceling statement/i);
      await concurrent.query('ROLLBACK');
    }finally{concurrent.release();}
    return value;
  });
  assert.equal(recipient.recipientId,crm.contact_id);assert.ok(recipient.allowedMethods.includes('IN_PERSON'));
  await assert.rejects(withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'DELIVERABLE_RELEASE',(client,access)=>
    resolveExistingCaseRecipient(client,access,randomUUID())),/NOT_AUTHORIZED/);
  await assert.rejects(withLocalAssessmentCaseAccess(runtime,seed.caseId,{...identity,subject:'unassigned'},'WORK_READ',(c,a)=>ws.readAuthorizedSnapshot(c,a,prep,expected)),/CASE_ACCESS_DENIED/);
  await assert.rejects(withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'WORK_READ',(c,a)=>ws.readAuthorizedSnapshot(c,a,prep,{...expected,workspaceHash:'0'.repeat(64)})),/WORKSPACE_VERSION_CONFLICT/);
  const decision={route:'STOP_HOLD',materialDecision:'Synthetic stop',nextAction:'None'};
  const snapshot={...seed.context,decision};
  // Same lock used by existing feedback mutation, no runtime grant.
  const admin=await owner.connect();
  try{await admin.query('BEGIN');await admin.query('SELECT id FROM it_management_diagnosis_case_v2 WHERE id=$1 FOR UPDATE',[seed.caseId]);
   await admin.query(`INSERT INTO management_feedback_decisions
    (id,it_management_diagnosis_case_v2_id,version,route_code,material_decision,next_action,context_snapshot_json,context_hash,decided_by_user_id)
    VALUES($1,$2,2,'STOP_HOLD',$3,$4,$5,$6,$7)`,[randomUUID(),seed.caseId,decision.materialDecision,decision.nextAction,JSON.stringify(snapshot),contentHash(snapshot),seed.actor]);
   await admin.query('COMMIT');
  }catch(e){await admin.query('ROLLBACK');throw e;}finally{admin.release();}
  await assert.rejects(withLocalAssessmentCaseAccess(runtime,seed.caseId,identity,'WORK_READ',(c,a)=>ws.readAuthorizedSnapshot(c,a,prep,expected)),/HANDOFF_STALE/);
 }finally{await runtime.end();await owner.end();}
});
