import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildEvidenceBookProjection,convertAssessmentPdf,type AssessmentPdfConverter} from '../src/services/assessmentStandalonePdf';
import {localAssessmentReference,localAssessmentConfirmationSchema} from '../src/domain/paidAssessmentLocalEvidence';
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const record=localAssessmentConfirmationSchema.parse({caseId:id,id:other,version:2,kind:'FACT',statement:'確認済み事実',
 source:{kind:'DOCUMENT',id,version:1,sha256:'a'.repeat(64),locator:'PRIVATE_LOCATOR'},recordedBy:id,recordedAt:'2026-12-05T00:00:00Z',
 confirmedBy:other,confirmedAt:'2026-12-05T01:00:00Z'});
test('Evidence Book selects only exact current review references and excludes source locator and staff identity',async()=>{
 const ref=localAssessmentReference(record),reader={readCurrent:async()=>record};
 const p=await buildEvidenceBookProjection(id,[ref],[ref],reader);
 assert.equal(p.entries[0]?.statement,record.statement);
 assert.ok(!JSON.stringify(p.entries).includes('PRIVATE_LOCATOR'));
 assert.ok(!JSON.stringify(p.entries).includes(other));
 await assert.rejects(buildEvidenceBookProjection(id,[],[ref],reader),/SELECTION_INVALID/);
 await assert.rejects(buildEvidenceBookProjection(id,[ref],[ref,ref],reader),/SELECTION_INVALID/);
 await assert.rejects(buildEvidenceBookProjection(other,[ref],[ref],reader),/REFERENCE_MISMATCH/);
});
test('conversion receipt must bind exact source bytes and configured converter; no missing converter fallback',async()=>{
 const docx=Buffer.from([80,75,3,4,1]),pdf=Buffer.from('%PDF-1.7\nfixture');
 const identity={imageDigest:'sha256:'+'a'.repeat(64),version:'synthetic',fontManifestHash:'b'.repeat(64)};
 const converter:AssessmentPdfConverter={identity,convert:async b=>({bytes:pdf,sourceSha256:createHash('sha256').update(b).digest('hex'),identity})};
 assert.equal((await convertAssessmentPdf(converter,docx)).outputSha256,createHash('sha256').update(pdf).digest('hex'));
 await assert.rejects(convertAssessmentPdf(undefined,docx),/UNAVAILABLE/);
 await assert.rejects(convertAssessmentPdf({...converter,convert:async()=>({bytes:pdf,sourceSha256:'0'.repeat(64),identity})},docx),/RECEIPT_MISMATCH/);
});
