import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {contentHash} from '../src/domain/diagnosisReport';
import {buildCustomerDeliveryOutcome,buildCustomerReleaseAuthorization,customerCandidateSchema} from '../src/domain/paidAssessmentCustomerDelivery';
import type {DeliverableArtifact} from '../src/domain/paidAssessmentDeliverableReview';
import {AssessmentCustomerDeliveryRepo,resolveExistingCaseRecipient} from '../src/services/assessmentCustomerDeliveryRepo';
import {customerGenerateCommandSchema} from '../src/services/assessmentStandaloneArtifactWorkflow';
import {withLocalAssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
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
test('recipient authority reuses the exact existing case Contact and customer generation requires disclosure',async()=>{
 const caseId=randomUUID(),recipientId=randomUUID(),queries:Array<{sql:string;params:unknown[]}>=[];
 const client={query:async(sql:string,params:unknown[])=>{queries.push({sql,params});return {rows:[{recipient_id:recipientId,email:'owner@example.test'}]};}};
 const access={case_id:caseId,tenant_id:null,organization_id:null,service_id:null,support_target_id:null,mapping_revision:1,
  principal_id:randomUUID(),factact_actor_id:null,permission:'DELIVERABLE_RELEASE' as const};
 const recipient=await resolveExistingCaseRecipient(client as never,access,recipientId);
 assert.deepEqual(recipient.allowedMethods,['AUTHORIZED_SECURE_TRANSFER','IN_PERSON']);
 assert.match(queries[0]!.sql,/it_management_diagnosis_case_v2/);assert.match(queries[0]!.sql,/ct\.company_id=co\.id/);
 assert.deepEqual(queries[0]!.params,[caseId,recipientId]);
 const reference={kind:'ASSESSMENT_VERIFIED_REFERENCE' as const,id:randomUUID(),version:1,hash:'a'.repeat(64)};
 const command={purpose:'CUSTOMER_CANDIDATE' as const,format:'DOCX' as const,requestId:randomUUID(),reviewId:randomUUID(),
  reviewPayloadHash:'b'.repeat(64),disclosure:[{reference,sourceDescription:'顧客提供資料'}]};
 assert.equal(customerGenerateCommandSchema.parse(command).purpose,'CUSTOMER_CANDIDATE');
 assert.throws(()=>customerGenerateCommandSchema.parse({...command,format:'PPTX'}));
 const missing={query:async()=>({rows:[]})};
 await assert.rejects(resolveExistingCaseRecipient(missing as never,access,recipientId),/NOT_AUTHORIZED/);
});
test('repository appends one manual outcome and returns the immutable event on retry',async()=>{
 const caseId=randomUUID(),candidateId=randomUUID(),actor=randomUUID(),recipientId=randomUUID(),hash='c'.repeat(64),at='2026-12-08T04:00:00.000Z';
 const ref=(format:'DOCX'|'PDF'|'EVIDENCE_BOOK')=>({artifactId:randomUUID(),version:1,format,generation:'1',sha256:hash,sizeBytes:10});
 const candidate=customerCandidateSchema.parse({candidateId,caseId,version:1,reviewId:randomUUID(),reviewRevision:1,reviewPayloadHash:hash,
  disclosureHash:hash,authorId:randomUUID(),createdAt:'2026-12-08T00:00:00.000Z',word:ref('DOCX'),pdf:ref('PDF'),evidenceBook:ref('EVIDENCE_BOOK'),
  pdfSourceSha256:hash,converterIdentityHash:hash});
 candidate.pdfSourceSha256=candidate.word.sha256;
 const candidateHash=contentHash(candidate),requestId=randomUUID(),inserted:unknown[]=[];
 const release={action:'RELEASE_AUTHORIZED',requestId:randomUUID(),candidateId,candidateHash,caseId,actorId:actor,at:'2026-12-08T03:00:00.000Z',
  recipientId,method:'IN_PERSON',reason:'対面手交',deliverables:[candidate.pdf,candidate.evidenceBook],deliveryRecorded:false};
 let stored:unknown=null;
 const accessRow={case_id:caseId,tenant_id:null,organization_id:null,service_id:null,support_target_id:null,mapping_revision:1,principal_id:actor,factact_actor_id:null};
 const client={release(){},async query(sql:string,params?:unknown[]){
  if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK')return {rows:[]};
  if(sql.includes('resolve_local_paid_assessment_case_access'))return {rows:[accessRow]};
  if(sql.includes('SELECT candidate_json'))return {rows:[{candidate_json:candidate,candidate_hash:candidateHash,disclosure_json:{disclosureHash:hash,selection:[{reference:{kind:'ASSESSMENT_VERIFIED_REFERENCE',id:randomUUID(),version:1,hash},sourceDescription:'資料'}]}}]};
  if(sql.includes('ORDER BY version DESC'))return {rows:[{id:candidateId}]};
  if(sql.includes("sequence=2 AND action='RELEASE_AUTHORIZED'"))return {rows:[{request_id:release.requestId,event_json:release,created_at:release.at}]};
  if(sql.includes('clock_timestamp'))return {rows:[{at}]};
  if(sql.includes('WHERE request_id=$1'))return {rows:stored?[{request_id:requestId,event_json:stored,created_at:at}]:[]};
  if(sql.includes('INSERT INTO public.paid_assessment_customer_delivery_event_v1')){stored=JSON.parse(String(params?.[5]));inserted.push(stored);return {rows:[]};}
  throw new Error('unexpected query '+sql);
 }};
 const pool={connect:async()=>client};
 const identity={issuer:'https://accounts.google.com' as const,subject:'delivery@example.test'};
 const receipt=Buffer.from('signed in-person acknowledgement'),receiptHash=createHash('sha256').update(receipt).digest('hex');
 const command={action:'DELIVERY_RECORDED' as const,requestId,expectedCandidateHash:candidateHash,evidence:{kind:'IN_PERSON_ACKNOWLEDGEMENT' as const,id:'ack-1',sha256:receiptHash}};
 const run=()=>withLocalAssessmentCaseAccess(pool as never,caseId,identity,'DELIVERABLE_RELEASE',(db,access)=>
  new AssessmentCustomerDeliveryRepo(db,access,{} as never,{preparation:{} as never,workspace:{} as never,sources:{} as never,
   verifyDeliveryEvidence:async input=>({bytes:receipt,candidateId:input.candidateId,recipientId:input.recipientId,method:input.method,deliverableSha256s:input.deliverableSha256s})}).recordDeliveryOutcome(candidateId,command));
 const first=await run(),second=await run();
 assert.equal(inserted.length,1);assert.deepEqual(second,first);assert.equal((first as {deliveryRecorded:boolean}).deliveryRecorded,true);
});
