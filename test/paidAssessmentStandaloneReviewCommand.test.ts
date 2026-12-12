import test from 'node:test';
import assert from 'node:assert/strict';
import {standaloneReviewCommandSchema} from '../src/domain/paidAssessmentStandaloneReviewCommand';
import {createAssessmentModelCase} from './fixtures/assessmentModelCase';
import {contentHash} from '../src/domain/diagnosisReport';
test('standalone review HTTP command rejects forged authority and Core source references',()=>{
 const f=createAssessmentModelCase(),command={source:{selectionId:f.handoff.id,selectionVersion:1,workspaceVersion:1,workspaceHash:contentHash(f.snapshot)},
 input:structuredClone(f.review),editorial:{summary:'架空ケース',decisionQuestions:['判断するか']}};
 assert.equal(standaloneReviewCommandSchema.safeParse(command).success,false);
 const localId='11111111-1111-4111-8111-111111111111';
 function rewrite(v:unknown):unknown{
  if(Array.isArray(v))return v.map(rewrite);
  if(v&&typeof v==='object'){
   const o=v as Record<string,unknown>;
   if(o.kind==='CORE_VERIFIED_REFERENCE')return {...o,kind:'ASSESSMENT_VERIFIED_REFERENCE',id:localId,hash:'a'.repeat(64)};
   return Object.fromEntries(Object.entries(o).map(([k,x])=>[k,rewrite(x)]));
  }return v;
 }
 const candidate=rewrite(command);
 assert.equal(standaloneReviewCommandSchema.safeParse(candidate).success,true);
 const parsed=standaloneReviewCommandSchema.parse(candidate);
 assert.equal(standaloneReviewCommandSchema.safeParse({...parsed,customerReleaseAllowed:true}).success,false);
 assert.equal(standaloneReviewCommandSchema.safeParse({...parsed,input:{...parsed.input,gaps:parsed.input.gaps.map(g=>({...g,comparison:{...g.comparison,reviewedBy:'forged'}}))}}).success,false);
});
