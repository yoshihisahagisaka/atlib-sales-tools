import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {contentHash} from '../src/domain/diagnosisReport';
import {buildCustomerDeliveryOutcome,buildCustomerReleaseAuthorization,customerCandidateSchema} from '../src/domain/paidAssessmentCustomerDelivery';
import type {DeliverableArtifact} from '../src/domain/paidAssessmentDeliverableReview';
test('two-person approval and separate release action; no editable original or implicit delivery',()=>{
 const author=randomUUID(),approver=randomUUID(),caseId=randomUUID(),reviewId=randomUUID(),recipientId=randomUUID(),candidateId=randomUUID();
 const t='2026-12-07T00:00:00Z',approvedAt='2026-12-07T01:00:00Z',serverAt='2026-12-07T02:00:00Z',hash='a'.repeat(64);
 const make=(format:'DOCX'|'PDF'|'EVIDENCE_BOOK')=>{
  const bytes=Buffer.from(format==='DOCX'?'synthetic DOCX':'%PDF-1.7\n'+format),sha256=createHash('sha256').update(bytes).digest('hex'),artifactId=randomUUID();
  const artifact:DeliverableArtifact={artifactId,caseId,version:1,format,artifactSha256:sha256,
   preparationSelection:{id:randomUUID(),version:1,hash},workspace:{version:1,hash},evidenceReviewHash:hash,optionScenarioReviewHash:hash,
   status:'INTERNALLY_APPROVED',generatedBy:author,generatedAt:t,events:[{sequence:1,action:'GENERATED',actor:author,at:t,reason:null},
    {sequence:2,action:'APPROVED_INTERNAL',actor:approver,at:approvedAt,reason:null}]};
  return {ref:{artifactId,version:1,format,generation:'1',sha256,sizeBytes:bytes.length},artifact,bytes,generation:'1'};
 };
 const docx=make('DOCX'),pdf=make('PDF'),book=make('EVIDENCE_BOOK');
 const candidate=customerCandidateSchema.parse({candidateId,caseId,version:1,reviewId,reviewRevision:1,reviewPayloadHash:hash,disclosureHash:hash,
  authorId:author,createdAt:t,word:docx.ref,pdf:pdf.ref,evidenceBook:book.ref,pdfSourceSha256:docx.ref.sha256,converterIdentityHash:hash});
 const candidateHash=contentHash(candidate),input={candidate,approval:{candidateId,candidateHash,approvedBy:approver,approvedAt,
  disclosureReviewed:true as const,visualQualityReviewed:true as const},command:{requestId:randomUUID(),expectedCandidateHash:candidateHash,recipientId,
  method:'AUTHORIZED_SECURE_TRANSFER' as const,reason:'確認済み'},current:{caseId,reviewId,reviewRevision:1,reviewPayloadHash:hash,disclosureHash:hash,candidateId,
  recipientId,recipientActive:true,allowedMethods:['AUTHORIZED_SECURE_TRANSFER' as const],principalId:approver,permission:'DELIVERABLE_RELEASE' as const,serverAt},
  artifacts:[docx,pdf,book]};
 const event=buildCustomerReleaseAuthorization(input);
 assert.equal(event.actorId,approver);assert.deepEqual(event.deliverables,[pdf.ref,book.ref]);assert.equal(event.deliveryRecorded,false);
 assert.throws(()=>buildCustomerReleaseAuthorization({...input,current:{...input.current,principalId:author}}),/AUTHORITY_DENIED/);
 assert.throws(()=>buildCustomerReleaseAuthorization({...input,current:{...input.current,reviewRevision:2}}),/STALE/);
 assert.throws(()=>buildCustomerReleaseAuthorization({...input,current:{...input.current,recipientActive:false}}),/RECIPIENT_DENIED/);
 assert.throws(()=>buildCustomerReleaseAuthorization({...input,artifacts:[docx,{...pdf,bytes:Buffer.from('tampered')},book]}),/ARTIFACT_MISMATCH/);
 const delivered=buildCustomerDeliveryOutcome({candidate,release:event,command:{action:'DELIVERY_RECORDED',requestId:randomUUID(),
  expectedCandidateHash:candidateHash,evidence:{kind:'SECURE_TRANSFER_RECEIPT',id:'receipt-1',sha256:hash}},
  current:{principalId:approver,permission:'DELIVERABLE_RELEASE',serverAt:'2026-12-07T03:00:00Z'}});
 assert.equal(delivered.deliveryRecorded,true);assert.equal(delivered.evidence.sha256,hash);
 const unknown=buildCustomerDeliveryOutcome({candidate,release:event,command:{action:'DELIVERY_OUTCOME_UNKNOWN',requestId:randomUUID(),
  expectedCandidateHash:candidateHash,reason:'transfer response unavailable'},current:{principalId:approver,permission:'DELIVERABLE_RELEASE',serverAt:'2026-12-07T03:00:00Z'}});
 assert.equal(unknown.deliveryRecorded,false);
 assert.throws(()=>buildCustomerDeliveryOutcome({candidate,release:event,command:{action:'DELIVERY_RECORDED',requestId:randomUUID(),
  expectedCandidateHash:candidateHash,evidence:{kind:'SECURE_TRANSFER_RECEIPT',id:'receipt-1',sha256:hash}},
  current:{principalId:author,permission:'DELIVERABLE_RELEASE',serverAt:'2026-12-07T03:00:00Z'}}),/AUTHORITY_DENIED/);
});
