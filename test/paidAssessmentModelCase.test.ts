import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {strFromU8,unzipSync} from 'fflate';
import {createAssessmentModelCase} from './fixtures/assessmentModelCase';
import {buildReviewedWorkspacePresentation} from '../src/domain/paidAssessmentWorkspacePresentation';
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
  const unified=buildReviewedWorkspacePresentation(f.snapshot,f.preparation,1,f.review,{
    summary:'受注量30%増に備え、IT運営基盤を整備し、受注事務と経営情報を標準化する段階案を推奨する想定。連携は2年目の効果・実現性で再判断。',
    decisionQuestions:['初年度の責任者と運用体制を決定するか','段階改善案の投資枠を検討するか','受注事務12分以下・月次資料5営業日以内の目標を合意するか']
  });
  const reviewedWord=await renderPaidAssessmentWordDraft(unified.assessment,unified.layout);
  const reviewedPpt=await renderPaidAssessmentExecutiveSlidesDraft({assessment:unified.assessment,slides:[]},unified.layout);
  assert.ok(reviewedPpt.slideCount<=20);
  const reviewedZip=unzipSync(new Uint8Array(reviewedPpt.bytes));
  const slideXmls=Object.entries(reviewedZip).filter(([k])=>/^ppt\/slides\/slide\d+\.xml$/.test(k)).map(([,v])=>strFromU8(v));
  const pptVisible=slideXmls.join('\n');
  for(const v of ['エグゼクティブサマリー','現状・GAP・原因仮説','32時間','16時間','18分','12分','5営業日','目指す未来への適合度','2,420,000円','1,560,000円','経営判断事項','atLIBからのご提案'])assert.ok(pptVisible.includes(v),'missing visible '+v);
  assert.ok(!pptVisible.includes('PRIVATE_RESEARCH_SENTINEL'));
  assert.ok(pptVisible.includes('評価基準：◎ 高い適合'));
  assert.ok(!pptVisible.includes('gap-identity'));
  assert.ok(unified.layout.reviewed!.analysis.some(item=>item.label==='ID・入退社管理の標準化'));
  const goalSlide=slideXmls.find(xml=>xml.includes('目指す未来・改善の方向性'))!;
  assert.ok(goalSlide.includes('共通施策を基盤に'));
  assert.ok(!goalSlide.includes('改善01'));
  assert.equal(slideXmls.filter(xml=>xml.includes('3年間の改善ロードマップ')).length,3);
  const notes=Object.entries(reviewedZip).filter(([key])=>/^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(key)).map(([,value])=>strFromU8(value)).join('\n');
  assert.ok(notes.includes('内部追跡ID：gap-identity'));
  for(const out of [word,reviewedWord]){
    const styles=strFromU8(unzipSync(new Uint8Array(out.bytes))['word/styles.xml']!);
    assert.match(styles,/w:eastAsia="Noto Sans CJK JP"/);assert.match(styles,/w:eastAsia="ja-JP"/);
  }
  const reviewedXml=strFromU8(unzipSync(new Uint8Array(reviewedWord.bytes))['word/document.xml']!);
  assert.ok(reviewedXml.includes('付録｜根拠・参照一覧'));assert.ok(!reviewedXml.includes('内部追跡：'));
  assert.ok(reviewedXml.includes('2,420,000円'));assert.ok(reviewedXml.includes('1,560,000円'));
  assert.ok(reviewedXml.includes('評価基準：◎ 高い適合'));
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
    writeFileSync(path.join(output,'README.txt'),'workspace-internal: 現行Work画面の内部出力と同じ生成処理。\nreview-simulation: 架空の根拠参照と人の審査・推奨を設定した統合レイアウト。実案件ではFACTACTの正式な参照・権限確認が必要。\n全金額・調査記録・企業情報は架空。顧客提出不可。\n');
  }
  console.log('ASSESSMENT_MODEL_CASE_OFFICE_PASS 9 options / 3 scenarios / 4 files');
});

test('reviewed presentation rejects incomplete review, missing budget evidence and mismatched assessment',async()=>{
  const f=createAssessmentModelCase();
  const editorial={summary:'架空の提案概要',decisionQuestions:['投資方針の確認']};
  const incomplete=structuredClone(f.review);delete incomplete.scenarios[0]!.budgetReview;
  assert.throws(()=>buildReviewedWorkspacePresentation(f.snapshot,f.preparation,1,incomplete,editorial),/complete review/);
  const good=buildReviewedWorkspacePresentation(f.snapshot,f.preparation,1,f.review,editorial);
  assert.throws(()=>buildReviewedWorkspacePresentation(f.snapshot,f.preparation,1,f.review,{summary:'',decisionQuestions:[]}),/editorial/);
  await assert.rejects(renderPaidAssessmentWordDraft({...good.assessment,customerLabel:'別の案件'},good.layout),/source mismatch/);
  await assert.rejects(renderPaidAssessmentExecutiveSlidesDraft({assessment:{...good.assessment,customerLabel:'別の案件'},slides:[]},good.layout),/source mismatch/);
  const tampered=structuredClone(good.layout);tampered.scenarios[0]!.total='1円';
  await assert.rejects(renderPaidAssessmentWordDraft(good.assessment,tampered),/source mismatch/);
  assert.equal(good.projection.readiness,'REVIEWABLE_DRAFT');
  assert.equal(good.assessment.decisions.decisions.length,0);
  assert.deepEqual(good.layout.reviewed!.deltas.map(d=>d.amount),['2,420,000円','1,560,000円']);
});
