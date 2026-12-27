import test from 'node:test';
import assert from 'node:assert/strict';
import {localAssessmentConfirmationSchema,localAssessmentReference,validateLocalAssessmentConfirmation} from '../src/domain/paidAssessmentLocalEvidence';
import {isVerifiedPreparationSource} from '../src/domain/paidAssessmentPreparation';
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const record=localAssessmentConfirmationSchema.parse({caseId:id,id:other,version:1,kind:'FACT',statement:'確認した事実',
 source:{kind:'DOCUMENT',id,version:1,sha256:'a'.repeat(64),locator:'p.1'},recordedBy:id,recordedAt:'2026-12-05T00:00:00Z',confirmedBy:other,confirmedAt:'2026-12-05T01:00:00Z'});
const now=new Date('2026-12-06T00:00:00Z');
test('local confirmed source is version/hash bound and distinct from Core',()=>{
 const ref=localAssessmentReference(record);
 assert.equal(ref.kind,'ASSESSMENT_VERIFIED_REFERENCE');assert.equal(isVerifiedPreparationSource(ref),true);
 assert.equal(isVerifiedPreparationSource({kind:ref.kind,id:ref.id,version:1}),false);
 assert.deepEqual(validateLocalAssessmentConfirmation(id,ref,record,now),record);
 assert.throws(()=>validateLocalAssessmentConfirmation(other,ref,record,now),/LOCAL_REFERENCE_MISMATCH/);
 assert.throws(()=>validateLocalAssessmentConfirmation(id,ref,{...record,statement:'changed'},now),/LOCAL_REFERENCE_MISMATCH/);
 assert.throws(()=>validateLocalAssessmentConfirmation(id,ref,{...record,version:2},now),/LOCAL_REFERENCE_MISMATCH/);
 assert.throws(()=>validateLocalAssessmentConfirmation(id,ref,record,new Date('2026-12-04T00:00:00Z')),/TIME_INVALID/);
});
test('unconfirmed customer data cannot be represented as local FACT',()=>{
 assert.throws(()=>localAssessmentConfirmationSchema.parse({...record,confirmedBy:null,confirmedAt:null}),/Invalid human confirmation/);
 assert.throws(()=>localAssessmentConfirmationSchema.parse({...record,kind:'OBSERVATION'}),/Invalid human confirmation/);
});
