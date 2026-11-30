import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {strFromU8,unzipSync} from 'fflate';
import {createAssessmentModelCase} from './fixtures/assessmentModelCase';
import {buildWorkspaceInternalOutput} from '../src/domain/paidAssessmentWorkspaceInternalOutput';
import {renderPaidAssessmentWordDraft} from '../src/services/paidAssessmentWordDraft';
import {renderPaidAssessmentExecutiveSlidesDraft} from '../src/services/paidAssessmentExecutiveSlidesDraft';
import {assertJapaneseSlideFonts} from './support/assessmentPptxFontAssertions';
test('realistic synthetic case preserves free diagnosis provenance and compares nine options and three scenarios',()=>{
  const f=createAssessmentModelCase();
  assert.equal(f.preparation.confirmed.length,0);
  assert.equal(f.agenda.counts.toConfirm,9);
  assert.equal(f.snapshot.draft.options.length,9);
  assert.equal(f.reviewed.assessment.gaps.counts.CONFIRMED_DIFFERENCE,9);
  assert.equal(f.reviewed.assessment.causes.counts.HYPOTHESIS_WITH_VERIFIED_SUPPORT,9);
  assert.equal(f.reviewed.assessment.options.counts.REVIEWABLE,9);
  assert.deepEqual(f.reviewed.budgetPreview.scenarios.map(s=>s.years.map(y=>y.annual?.totalYen)),[[1415000,900000,900000],[1415000,2600000,1620000],[1415000,2600000,3180000]]);
  assert.deepEqual(f.reviewed.budgetPreview.scenarios.map(s=>s.threeYearYen),[3215000,5635000,7195000]);
  assert.equal(f.reviewed.projection.futureComparison!.recommendation!.scenarioId,'B');
  assert.equal(f.reviewed.assessment.decisions.decisions.length,0);
  assert.deepEqual(f.reviewed.unreviewedOptionIds,[]);assert.deepEqual(f.reviewed.unreviewedScenarioIds,[]);
});
test('generate current workspace and full review simulation using existing Office renderers',async()=>{
  const f=createAssessmentModelCase(),internal=buildWorkspaceInternalOutput(f.snapshot,f.preparation,1,f.company);
  const word=await renderPaidAssessmentWordDraft(internal.assessment,internal.layout);
  const ppt=await renderPaidAssessmentExecutiveSlidesDraft({assessment:internal.assessment,slides:[]},internal.layout);
  const reviewedWord=await renderPaidAssessmentWordDraft(f.reviewed.assessment);
  const reviewedPpt=await renderPaidAssessmentExecutiveSlidesDraft({assessment:f.reviewed.assessment,slides:f.slides});
  for(const output of [word,ppt,reviewedWord,reviewedPpt]){
    assert.equal(output.status,'INTERNAL_REVIEW_DRAFT');
    const xml=Object.entries(unzipSync(new Uint8Array(output.bytes))).filter(([k])=>k.endsWith('.xml')).map(([,v])=>strFromU8(v)).join('\n');
    assert.ok(xml.includes('架空ケース'));for(const value of ['3,215,000円','5,635,000円','7,195,000円'])assert.ok(xml.includes(value),value);
  }
  assertJapaneseSlideFonts(ppt.bytes);assertJapaneseSlideFonts(reviewedPpt.bytes);
  const output=process.env.ASSESSMENT_MODEL_OUTPUT_DIR;
  if(output){
    mkdirSync(output,{recursive:true});
    for(const [name,file] of [['workspace-internal.docx',word],['workspace-internal.pptx',ppt],['review-simulation.docx',reviewedWord],['review-simulation.pptx',reviewedPpt]] as const)writeFileSync(path.join(output,name),file.bytes);
    writeFileSync(path.join(output,'synthetic-case.json'),JSON.stringify({warning:'全情報は架空。顧客提出・承認不可。',...f},null,2));
    writeFileSync(path.join(output,'README.txt'),'workspace-internal: 現行Work画面の内部出力と同じ生成処理。\nreview-simulation: 架空の根拠参照と人の審査・推奨を設定した既存レビュー生成処理。実案件ではFACTACTの正式な参照・権限確認が必要。\n全金額・調査記録・企業情報は架空。顧客提出不可。\n');
  }
  console.log('ASSESSMENT_MODEL_CASE_OFFICE_PASS 9 options / 3 scenarios / 4 files');
});
