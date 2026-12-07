import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {contentHash} from '../src/domain/diagnosisReport';
import {localAssessmentReference,localAssessmentConfirmationSchema,buildLocalAssessmentPresentation,type LocalAssessmentConfirmation} from '../src/domain/paidAssessmentLocalEvidence';
import {createAssessmentModelCase} from './fixtures/assessmentModelCase';
import type {WorkspaceReviewInput} from '../src/domain/paidAssessmentWorkspaceReviewBridge';
import {renderPaidAssessmentWordDraft,renderPaidAssessmentCustomerWordCandidate} from '../src/services/paidAssessmentWordDraft';
import {buildCustomerDisclosure} from '../src/domain/paidAssessmentCustomerDisclosure';
import {strFromU8,unzipSync} from 'fflate';
import {renderPaidAssessmentExecutiveSlidesDraft} from '../src/services/paidAssessmentExecutiveSlidesDraft';
import {buildCustomerEvidenceBookProjection,convertAssessmentPdf,renderCustomerEvidenceBookDocx} from '../src/services/assessmentStandalonePdf';
import JSZip from 'jszip';
import {mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {createIsolatedAssessmentPdfConverter} from './support/assessmentIsolatedPdfConverter';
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
  const current={...reviewed,caseId:f.preparation.caseId,reviewId:randomUUID(),revision:1,payloadHash:contentHash(input)};
  const selections=reviewed.confirmation.references.map(reference=>({reference,sourceDescription:'確認済み調査記録'}));
  const disclosure=await buildCustomerDisclosure(current,selections,reader);
  const customer=await renderPaidAssessmentCustomerWordCandidate(current.assessment,current.layout,disclosure.projection);
  const evidenceBook=await renderCustomerEvidenceBookDocx(buildCustomerEvidenceBookProjection(
    current.assessment,current.layout,disclosure.projection));
  const evidenceXml=await (await JSZip.loadAsync(evidenceBook)).file('word/document.xml')!.async('string');
  const xml=strFromU8(unzipSync(new Uint8Array(customer.bytes))['word/document.xml']!);
  for(const amount of ['3,215,000円','5,635,000円','7,195,000円'])assert.ok(xml.includes(amount));
  assert.ok(xml.includes('根拠01'));assert.ok(!xml.includes('内部確認用・未承認'));
  assert.ok(!xml.includes('ASSESSMENT_VERIFIED_REFERENCE'));assert.ok(!xml.includes('内部追跡'));
  for(const reference of reviewed.confirmation.references)assert.ok(!xml.includes(reference.id));
  assert.ok(evidenceXml.includes('顧客共有候補'));assert.ok(evidenceXml.includes('根拠01'));
  assert.ok(evidenceXml.includes('確認済み調査記録'));
  assert.ok(!evidenceXml.includes('ASSESSMENT_VERIFIED_REFERENCE'));
  for(const reference of reviewed.confirmation.references)assert.ok(!evidenceXml.includes(reference.id));
  const acceptanceOutput=process.env.ASSESSMENT_CUSTOMER_ACCEPTANCE_OUTPUT;
  if(acceptanceOutput){
    mkdirSync(acceptanceOutput,{recursive:true});
    writeFileSync(path.join(acceptanceOutput,'assessment-customer-candidate.docx'),customer.bytes);
    writeFileSync(path.join(acceptanceOutput,'assessment-customer-evidence-book.docx'),evidenceBook);
    const converter=await createIsolatedAssessmentPdfConverter();
    const reportPdf=await convertAssessmentPdf(converter,customer.bytes);
    const evidencePdf=await convertAssessmentPdf(converter,evidenceBook);
    writeFileSync(path.join(acceptanceOutput,'assessment-customer-candidate.pdf'),reportPdf.bytes);
    writeFileSync(path.join(acceptanceOutput,'assessment-customer-evidence-book.pdf'),evidencePdf.bytes);
  }
  assert.equal(customer.customerReleaseAllowed,false);
  await assert.rejects(buildCustomerDisclosure(current,selections.slice(1),reader),/MATERIAL_REFERENCE_MISSING/);
  await assert.rejects(renderPaidAssessmentCustomerWordCandidate(current.assessment,current.layout,{...disclosure.projection}),/NOT_BOUND/);
  // An exact referenced fact cannot be silently replaced or revoked.
  const ref=reviewed.confirmation.references[0]!;
  records.delete(ref.id);
  await assert.rejects(buildLocalAssessmentPresentation(f.snapshot,f.preparation,1,input,editorial,reader));
});
