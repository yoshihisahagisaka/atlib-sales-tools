import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {contentHash} from '../src/domain/diagnosisReport';
import {localAssessmentReference,localAssessmentConfirmationSchema,buildLocalAssessmentPresentation,type LocalAssessmentConfirmation} from '../src/domain/paidAssessmentLocalEvidence';
import {createAssessmentModelCase} from './fixtures/assessmentModelCase';
import type {WorkspaceReviewInput} from '../src/domain/paidAssessmentWorkspaceReviewBridge';
import {renderPaidAssessmentWordDraft} from '../src/services/paidAssessmentWordDraft';
import {renderPaidAssessmentExecutiveSlidesDraft} from '../src/services/paidAssessmentExecutiveSlidesDraft';
const actor='22222222-2222-4222-8222-222222222222';
test('standalone local evidence supports existing nine-option/three-scenario model without Core references',async()=>{
  const f=createAssessmentModelCase(),records=new Map<string,LocalAssessmentConfirmation>();
  const mapping=new Map<string,ReturnType<typeof localAssessmentReference>>();
  function add(oldId:string,statement:string,kind:'FACT'|'EVIDENCE'){
    const bytes=Buffer.from(statement,'utf8'),sourceId=randomUUID();
    const record=localAssessmentConfirmationSchema.parse({caseId:f.preparation.caseId,id:randomUUID(),version:2,kind,statement,
      source:{kind:'INTERVIEW_RECORD',id:sourceId,version:1,sha256:createHash('sha256').update(bytes).digest('hex'),locator:'全文'},
      recordedBy:actor,recordedAt:'2026-12-05T00:00:00Z',confirmedBy:actor,confirmedAt:'2026-12-05T01:00:00Z'});
    const ref=localAssessmentReference(record);mapping.set(oldId,ref);records.set(ref.id,record);
  }
  for(const gap of f.review.gaps)add(gap.current.source.id,gap.current.statement,'FACT');
  for(const scenario of f.review.scenarios)if(scenario.budgetReview)add(scenario.budgetReview.source.id,scenario.budgetReview.note,'EVIDENCE');
  // Map only fixture references; keep original Future/customer statements.
  function replace(v:unknown):unknown{
    if(Array.isArray(v))return v.map(replace);
    if(v&&typeof v==='object'){
      const obj=v as Record<string,unknown>;
      if(typeof obj.id==='string'&&typeof obj.kind==='string'&&mapping.has(obj.id))return mapping.get(obj.id);
      return Object.fromEntries(Object.entries(obj).map(([k,val])=>[k,replace(val)]));
    }
    if(typeof v==='string'&&mapping.has(v))return mapping.get(v)!.id;
    return v;
  }
  const input=replace(f.review) as WorkspaceReviewInput;
  assert.equal(input.workspaceHash,contentHash(f.snapshot));
  const reader={readCurrent:async(caseId:string,ref:{id:string})=>{assert.equal(caseId,f.preparation.caseId);return records.get(ref.id);}};
  const editorial={summary:'架空の確認済み記録を基に比較する。',decisionQuestions:['段階案を検討するか']};
  const reviewed=await buildLocalAssessmentPresentation(f.snapshot,f.preparation,1,input,editorial,reader);
  assert.equal(reviewed.assessment.options.counts.REVIEWABLE,9);
  assert.deepEqual(reviewed.projection.scenarioPlans!.plans.map(s=>s.plan?.threeYearYen?.min),[3215000,5635000,7195000]);
  assert.equal(reviewed.confirmation.mode,'ASSESSMENT_STANDALONE');
  assert.equal(reviewed.confirmation.references.length,12);
  const word=await renderPaidAssessmentWordDraft(reviewed.assessment,reviewed.layout);
  const ppt=await renderPaidAssessmentExecutiveSlidesDraft({assessment:reviewed.assessment,slides:[]},reviewed.layout);
  assert.ok(word.bytes.length>0&&ppt.bytes.length>0);
  // An exact referenced fact cannot be silently replaced or revoked.
  const ref=reviewed.confirmation.references[0]!;
  records.delete(ref.id);
  await assert.rejects(buildLocalAssessmentPresentation(f.snapshot,f.preparation,1,input,editorial,reader));
});
