import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {contentHash} from '../../src/domain/diagnosisReport';
import {FreeDiagnosisSalesLauncherRepo} from '../../src/services/freeDiagnosisSalesLauncherRepo';
import {FreeDiagnosisRuleBasedCaseRepo} from '../../src/services/freeDiagnosisRuleBasedCaseRepo';
import {PaidAssessmentSourceHandoffRepo} from '../../src/services/paidAssessmentSourceHandoffRepo';
import {PaidAssessmentPreparationSelectionRepo} from '../../src/services/paidAssessmentPreparationSelectionRepo';
import {AssessmentWorkspaceDraftRepo} from '../../src/services/assessmentWorkspaceDraftRepo';
import {createAssessmentModelCase} from '../fixtures/assessmentModelCase';

const actor='isolated-assessment-fixture@example.test';
/** Synthetic seed only; actual repo creation/read and existing delivered-report
 * fixture precedent from E4. Never call against shared or production DB. */
export async function seedRealAssessmentPreparation(owner:Pool){
 const db=await owner.query<{name:string}>('SELECT current_database() AS name');
 if(!/^assessment_(?:test|acceptance|isolated)_[a-z0-9_]+$/.test(db.rows[0]?.name??''))throw Error('DISPOSABLE_ASSESSMENT_DATABASE_REQUIRED');
 const model=createAssessmentModelCase();
 const activity=await new FreeDiagnosisSalesLauncherRepo(owner).createSalesActivity({name:model.company,contact:{name:'Synthetic owner'},selectedService:'IT_KAIZEN'},actor);
 const kase=await new FreeDiagnosisRuleBasedCaseRepo(owner).createCase(activity.companyId,activity.contactId,activity.salesActivityId,actor);
 const reportId=randomUUID(),decisionId=randomUUID(),content=model.report.content,at='2026-12-06T00:00:00.000Z';
 const approval={context:{adoptedNarrative:{source:'HUMAN_EDITED',id:randomUUID()}},content_hash:contentHash(content),approved_by:actor,approved_at:at};
 await owner.query(`INSERT INTO diagnosis_reports
  (id,it_management_diagnosis_case_v2_id,version,status,content_json,snapshot_json,context_json,context_hash,prompt_version,policy_version,created_by,created_by_user_id,approved_by_user_id,approved_at,delivered_at)
  VALUES($1,$2,1,'DELIVERED',$3,$4,'{}'::jsonb,$5,'test','design-v2','HUMAN',$6,$6,$7,$7)`,
  [reportId,kase.id,JSON.stringify(content),JSON.stringify(approval),contentHash({}),actor,at]);
 const decision={route:'DESIGN_ASSESSMENT',materialDecision:'Synthetic proceed',nextAction:'Prepare'};
 const context={report:{id:reportId,version:1,content_hash:contentHash(content),approval_snapshot_hash:contentHash(approval)},decision};
 await owner.query(`INSERT INTO management_feedback_decisions
  (id,it_management_diagnosis_case_v2_id,version,route_code,material_decision,next_action,context_snapshot_json,context_hash,decided_by_user_id)
  VALUES($1,$2,1,'DESIGN_ASSESSMENT',$3,$4,$5,$6,$7)`,[decisionId,kase.id,decision.materialDecision,decision.nextAction,JSON.stringify(context),contentHash(context),actor]);
 await owner.query("UPDATE it_management_diagnosis_case_v2 SET status='CLOSED',feedback_report_id=$2,feedback_completed_at=now() WHERE id=$1",[kase.id,reportId]);
 const handoff=(await new PaidAssessmentSourceHandoffRepo(owner).create(kase.id,actor)).handoff;
 const preparation=new PaidAssessmentPreparationSelectionRepo(owner);
 const selected=(await preparation.save(kase.id,actor,model.selection)).view;
 if(!selected.saved||!selected.preparation)throw Error('REAL_PREPARATION_FIXTURE_FAILED');
 return {model,caseId:kase.id,reportId,handoff,selected,context,actor};
}
export async function seedRealAssessmentSource(owner:Pool,subject:string,permissions:readonly string[]){
 const seed=await seedRealAssessmentPreparation(owner);
 const {model,caseId,selected,actor}=seed;
 const preparation=new PaidAssessmentPreparationSelectionRepo(owner);
 if(!selected.saved)throw Error('REAL_PREPARATION_FIXTURE_FAILED');
 const workspace=new AssessmentWorkspaceDraftRepo(preparation,{list:async()=>[]});
 const saved=await workspace.save(caseId,actor,{selectionId:selected.saved.id,selectionVersion:selected.saved.version,expectedVersion:0,draft:model.snapshot.draft});
 const principalId=randomUUID();
 await owner.query(`INSERT INTO public.paid_assessment_case_binding_v1(case_id,revision,active,approved_by,approved_at)
  VALUES($1,1,true,$2,clock_timestamp())`,[caseId,actor]);
 await owner.query(`INSERT INTO public.paid_assessment_case_assignment_v1(case_id,principal_id,issuer,subject,permissions,effective_from,approved_by,approved_at)
  VALUES($1,$2,'https://accounts.google.com',$3,$4::text[],clock_timestamp()-interval '1 minute',$5,clock_timestamp())`,
  [caseId,principalId,subject,[...permissions],actor]);
 return {...seed,saved,principalId};
}
