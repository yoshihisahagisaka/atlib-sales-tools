import {createHash,randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod/v3';
import {contentHash} from '../domain/diagnosisReport';
import {buildCustomerReleaseAuthorization,customerApprovalSchema,customerCandidateSchema,customerReleaseCommandSchema,
  buildCustomerDeliveryOutcome,customerDeliveryOutcomeCommandSchema,type CustomerCandidate} from '../domain/paidAssessmentCustomerDelivery';
import {assertLocalAssessmentCaseAccess,type LocalAssessmentCaseAccess} from './assessmentCaseAccess';
import type {AssessmentArtifactStore} from './assessmentArtifactStorage';
import {AssessmentStoredArtifactRepo} from './assessmentStoredArtifactRepo';
import {AssessmentStandaloneReviewRepo} from './assessmentStandaloneReviewRepo';
import {AssessmentLocalEvidenceRepo,type LocalAssessmentSourceReader} from './assessmentLocalEvidenceRepo';
import type {PaidAssessmentPreparationSelectionRepo} from './paidAssessmentPreparationSelectionRepo';
import type {AssessmentWorkspaceDraftRepo} from './assessmentWorkspaceDraftRepo';
import {buildCustomerDisclosure,customerDisclosureSelectionSchema} from '../domain/paidAssessmentCustomerDisclosure';
import {buildStandaloneReviewAuthority} from './assessmentStandaloneArtifactBinding';
import {assessmentPdfLineageSchema} from './assessmentStandalonePdf';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const disclosureSchema=z.object({disclosureHash:hash,selection:customerDisclosureSelectionSchema}).strict();
const recipientSchema=z.object({recipientId:uuid,recipientActive:z.literal(true),allowedMethods:z.array(z.enum(['AUTHORIZED_SECURE_TRANSFER','IN_PERSON'])).min(1).max(2)}).strict();
export type CustomerDeliveryEvidenceVerifier=(input:{id:string;kind:'SECURE_TRANSFER_RECEIPT'|'IN_PERSON_ACKNOWLEDGEMENT';candidateId:string;
 recipientId:string;method:'AUTHORIZED_SECURE_TRANSFER'|'IN_PERSON';deliverableSha256s:readonly string[]})=>Promise<{
 bytes:Uint8Array;candidateId:string;recipientId:string;method:'AUTHORIZED_SECURE_TRANSFER'|'IN_PERSON';deliverableSha256s:readonly string[]}>;
type Dependencies={
  preparation:Pick<PaidAssessmentPreparationSelectionRepo,'readAuthorizedLatest'>;
  workspace:Pick<AssessmentWorkspaceDraftRepo,'readAuthorizedSnapshot'>;
  sources:LocalAssessmentSourceReader;
  // Must resolve an explicitly authorized case recipient, under the same
  // transaction and appropriate lock; no browser values or email matching.
  // Missing real resolver is a STOP. No actual recipient authority here.
  resolveRecipient?:(client:PoolClient,access:LocalAssessmentCaseAccess,recipientId:string)=>Promise<unknown>;
  // Adapter for the already approved manual receipt/acknowledgement source.
  // Missing adapter denies DELIVERY_RECORDED; OUTCOME_UNKNOWN remains usable.
  verifyDeliveryEvidence?:CustomerDeliveryEvidenceVerifier;
};
type CandidateRow={candidate_json:unknown;candidate_hash:string;disclosure_json:unknown};
type EventRow={request_id:string;event_json:unknown;created_at:Date|string};
function stop(code:string):never{throw new TypeError(code);}
function at(value:Date|string){const d=value instanceof Date?value:new Date(value);if(!Number.isFinite(d.getTime()))stop('ASSESSMENT_CUSTOMER_EVENT_TIME_INVALID');return d.toISOString();}
function sha(bytes:Uint8Array){return createHash('sha256').update(bytes).digest('hex');}
/** Existing Sales Tools CRM is the recipient source. A recipient must be the
 * current Contact explicitly bound to this diagnosis Case and Company. No
 * browser assertion, email lookup, new registry or cross-case fallback.
 * The existing local RELEASE resolver already holds the case and matching
 * CRM row locks under definer privilege. Do not acquire them as Runtime. */
export async function resolveExistingCaseRecipient(client:PoolClient,access:LocalAssessmentCaseAccess,recipientIdInput:string){
  const recipientId=uuid.parse(recipientIdInput);
  const result=await client.query<{recipient_id:string;email:string|null}>(`SELECT ct.id AS recipient_id,ct.email
    FROM public.it_management_diagnosis_case_v2 c
    JOIN public.company co ON co.id=c.company_id
    JOIN public.contact ct ON ct.id=c.contact_id AND ct.company_id=co.id
    WHERE c.id=$1 AND ct.id=$2`,[access.case_id,recipientId]);
  if(result.rows.length!==1||!result.rows[0])stop('ASSESSMENT_CUSTOMER_RECIPIENT_NOT_AUTHORIZED');
  const methods:Array<'AUTHORIZED_SECURE_TRANSFER'|'IN_PERSON'>=['IN_PERSON'];
  if(typeof result.rows[0].email==='string'&&result.rows[0].email.trim()!=='')methods.unshift('AUTHORIZED_SECURE_TRANSFER');
  return recipientSchema.parse({recipientId:result.rows[0].recipient_id,recipientActive:true,allowedMethods:methods});
}

/** Server-only customer package repository. Construct inside an authorized
 * local case transaction. It records authorization only; it never transmits
 * bytes and cannot record a delivery outcome. */
export class AssessmentCustomerDeliveryRepo{
  constructor(private readonly client:PoolClient,private readonly access:LocalAssessmentCaseAccess,
    private readonly store:AssessmentArtifactStore,private readonly deps:Dependencies){}

  private async now(){
    const result=await this.client.query<{at:Date|string}>('SELECT clock_timestamp() AS at');
    if(!result.rows[0])stop('ASSESSMENT_CUSTOMER_EVENT_TIME_INVALID');
    return at(result.rows[0]!.at);
  }
  private async resolveReview(candidate:CustomerCandidate,disclosure:z.infer<typeof disclosureSchema>){
    const current=await new AssessmentStandaloneReviewRepo(this.client,this.access,this.deps.preparation,this.deps.workspace,this.deps.sources)
      .readForArtifact({id:candidate.reviewId,payloadHash:candidate.reviewPayloadHash});
    if(current.caseId!==candidate.caseId||current.revision!==candidate.reviewRevision)stop('ASSESSMENT_CUSTOMER_REVIEW_NOT_CURRENT');
    const evidence=new AssessmentLocalEvidenceRepo(this.client,this.access,this.deps.sources);
    const rebuilt=await buildCustomerDisclosure(current,disclosure.selection,evidence);
    if(rebuilt.projection.disclosureHash!==candidate.disclosureHash||disclosure.disclosureHash!==candidate.disclosureHash)
      stop('ASSESSMENT_CUSTOMER_DISCLOSURE_INTEGRITY_MISMATCH');
    return current;
  }
  private async load(candidateId:string){
    const result=await this.client.query<CandidateRow>(`SELECT candidate_json,candidate_hash,disclosure_json
      FROM public.paid_assessment_customer_candidate_v1 WHERE id=$1 AND case_id=$2`,[uuid.parse(candidateId),this.access.case_id]);
    if(result.rows.length!==1)stop('ASSESSMENT_CUSTOMER_CANDIDATE_NOT_FOUND');
    const row=result.rows[0]!,candidate=customerCandidateSchema.parse(row.candidate_json),candidateHash=contentHash(candidate);
    if(candidate.caseId!==this.access.case_id||row.candidate_hash!==candidateHash)stop('ASSESSMENT_CUSTOMER_CANDIDATE_INTEGRITY_MISMATCH');
    const latest=await this.client.query<{id:string}>('SELECT id FROM public.paid_assessment_customer_candidate_v1 WHERE case_id=$1 ORDER BY version DESC LIMIT 1',[this.access.case_id]);
    if(latest.rows[0]?.id!==candidate.candidateId)stop('ASSESSMENT_CUSTOMER_CANDIDATE_STALE');
    const disclosure=disclosureSchema.parse(row.disclosure_json);
    if(disclosure.disclosureHash!==candidate.disclosureHash)stop('ASSESSMENT_CUSTOMER_DISCLOSURE_INTEGRITY_MISMATCH');
    return {candidate,candidateHash,disclosure};
  }

  async insertCandidate(candidateInput:CustomerCandidate,disclosureInput:unknown){
    assertLocalAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_RECONCILE');
    const candidate=customerCandidateSchema.parse(structuredClone(candidateInput)),disclosure=disclosureSchema.parse(structuredClone(disclosureInput));
    if(candidate.caseId!==this.access.case_id||candidate.authorId!==this.access.principal_id||disclosure.disclosureHash!==candidate.disclosureHash)
      stop('ASSESSMENT_CUSTOMER_CANDIDATE_AUTHORITY_MISMATCH');
    const review=await this.resolveReview(candidate,disclosure);
    const refs=[candidate.word,candidate.pdf,candidate.evidenceBook],roles=['CUSTOMER_WORD_SOURCE','CUSTOMER_PDF_MASTER','CUSTOMER_EVIDENCE_BOOK'] as const;
    const artifacts=new AssessmentStoredArtifactRepo(this.client,this.access,this.store);
    for(let i=0;i<refs.length;i++){
      const ref=refs[i]!,current=await artifacts.forCustomerPackage(candidate.caseId,ref.artifactId),a=current.artifact;
      const origin=await this.client.query<{purpose:string;review_payload_hash:string;disclosure_hash:string|null;derivation_json:unknown}>(`SELECT purpose,review_payload_hash,disclosure_hash,derivation_json
        FROM public.paid_assessment_standalone_artifact_command_v1 WHERE artifact_id=$1 AND case_id=$2`,[ref.artifactId,candidate.caseId]);
      const o=origin.rows[0];
      if(origin.rows.length!==1||!o||o.purpose!=='CUSTOMER_CANDIDATE'||o.review_payload_hash!==candidate.reviewPayloadHash||
        o.disclosure_hash!==candidate.disclosureHash)stop('ASSESSMENT_CUSTOMER_ARTIFACT_PURPOSE_MISMATCH');
      if(ref.format==='DOCX'){
        if(o.derivation_json!==null)stop('ASSESSMENT_CUSTOMER_ARTIFACT_LINEAGE_MISMATCH');
      }else{
        const lineage=assessmentPdfLineageSchema.parse(o.derivation_json);
        if(lineage.format!==ref.format||lineage.outputSha256!==ref.sha256)stop('ASSESSMENT_CUSTOMER_ARTIFACT_LINEAGE_MISMATCH');
        if(ref.format==='PDF'&&(lineage.format!=='PDF'||lineage.sourceArtifactId!==candidate.word.artifactId||
          lineage.sourceVersion!==candidate.word.version||lineage.sourceGeneration!==candidate.word.generation||
          lineage.sourceSha256!==candidate.word.sha256||candidate.pdfSourceSha256!==candidate.word.sha256||
          contentHash(lineage.converter)!==candidate.converterIdentityHash))stop('ASSESSMENT_CUSTOMER_ARTIFACT_LINEAGE_MISMATCH');
      }
      buildStandaloneReviewAuthority({artifact:a,review,authenticatedActor:this.access.principal_id,serverAt:await this.now(),permissions:[]});
      if(a.status!=='INTERNALLY_APPROVED'||a.generatedBy!==candidate.authorId||a.version!==ref.version||a.format!==ref.format||
        a.artifactSha256!==ref.sha256||current.location.generation!==ref.generation||current.location.sizeBytes!==ref.sizeBytes||
        current.bytes.length!==ref.sizeBytes||sha(current.bytes)!==ref.sha256)stop('ASSESSMENT_CUSTOMER_CANDIDATE_ARTIFACT_MISMATCH');
    }
    const candidateHash=contentHash(candidate);
    await this.client.query(`INSERT INTO public.paid_assessment_customer_candidate_v1
      (id,case_id,version,review_id,candidate_json,candidate_hash,disclosure_json,author_id,created_at)
      VALUES($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9)`,[candidate.candidateId,candidate.caseId,candidate.version,candidate.reviewId,
      JSON.stringify(candidate),candidateHash,JSON.stringify(disclosure),candidate.authorId,candidate.createdAt]);
    for(let i=0;i<refs.length;i++){
      const ref=refs[i]!;await this.client.query(`INSERT INTO public.paid_assessment_customer_artifact_manifest_v1
        (candidate_id,artifact_id,role,review_payload_hash,disclosure_hash,artifact_sha256,object_generation)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,[candidate.candidateId,ref.artifactId,roles[i],candidate.reviewPayloadHash,
        candidate.disclosureHash,ref.sha256,ref.generation]);
    }
    return {candidate,candidateHash,customerReleaseAllowed:false as const};
  }

  private async existing(requestId:string,event:unknown){
    const result=await this.client.query<EventRow>(`SELECT request_id,event_json,created_at
      FROM public.paid_assessment_customer_delivery_event_v1 WHERE request_id=$1`,[uuid.parse(requestId)]);
    if(!result.rows[0])return null;
    // A retry has a new server clock, not a new command. Compare semantic
    // content only; return original immutable time and outcome.
    const comparable=(value:unknown)=>{
      const {at:_at,...body}=z.object({at:z.string().optional()}).passthrough().parse(value);
      return body;
    };
    if(contentHash(comparable(result.rows[0].event_json))!==contentHash(comparable(event)))stop('ASSESSMENT_CUSTOMER_REQUEST_CONFLICT');
    return result.rows[0].event_json;
  }

  async approve(requestIdInput:string,approvalInput:unknown){
    assertLocalAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_APPROVE_INTERNAL');
    const requestId=uuid.parse(requestIdInput),approval=customerApprovalSchema.parse(approvalInput);
    const {candidate,candidateHash,disclosure}=await this.load(approval.candidateId);
    if(approval.approvedBy!==this.access.principal_id||approval.approvedBy===candidate.authorId||approval.candidateHash!==candidateHash)
      stop('ASSESSMENT_CUSTOMER_APPROVAL_AUTHORITY_DENIED');
    const review=await this.resolveReview(candidate,disclosure);
    const approvedAt=await this.now();
    const artifacts=new AssessmentStoredArtifactRepo(this.client,this.access,this.store);
    for(const ref of [candidate.word,candidate.pdf,candidate.evidenceBook]){
      const exact=await artifacts.forCustomerPackage(candidate.caseId,ref.artifactId),a=exact.artifact;
      buildStandaloneReviewAuthority({artifact:a,review,authenticatedActor:this.access.principal_id,serverAt:approvedAt,permissions:[]});
      if(a.status!=='INTERNALLY_APPROVED'||a.generatedBy!==candidate.authorId||a.events.at(-1)?.actor!==this.access.principal_id||
        a.version!==ref.version||a.format!==ref.format||a.artifactSha256!==ref.sha256||exact.location.generation!==ref.generation||
        exact.bytes.length!==ref.sizeBytes||sha(exact.bytes)!==ref.sha256)stop('ASSESSMENT_CUSTOMER_CANDIDATE_ARTIFACT_MISMATCH');
    }
    const event={action:'APPROVED_INTERNAL',candidateId:candidate.candidateId,actorId:approval.approvedBy,candidateHash,
      disclosureReviewed:approval.disclosureReviewed,visualQualityReviewed:approval.visualQualityReviewed};
    const found=await this.existing(requestId,event);if(found)return found;
    await this.client.query(`INSERT INTO public.paid_assessment_customer_delivery_event_v1
      (id,candidate_id,sequence,request_id,action,actor_id,event_json,created_at)
      VALUES($1,$2,1,$3,'APPROVED_INTERNAL',$4,$5::jsonb,$6)`,[randomUUID(),candidate.candidateId,requestId,approval.approvedBy,JSON.stringify(event),approvedAt]);
    return event;
  }

  async authorizeRelease(candidateIdInput:string,commandInput:unknown){
    assertLocalAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_RELEASE');
    const command=customerReleaseCommandSchema.parse(commandInput),loaded=await this.load(candidateIdInput),p=loaded.candidate;
    const approved=await this.client.query<EventRow>(`SELECT request_id,event_json,created_at FROM public.paid_assessment_customer_delivery_event_v1
      WHERE candidate_id=$1 AND sequence=1 AND action='APPROVED_INTERNAL'`,[p.candidateId]);
    const e=approved.rows[0];if(!e)stop('ASSESSMENT_CUSTOMER_APPROVAL_REQUIRED');
    const review=await this.resolveReview(p,loaded.disclosure);
    const resolveRecipient=this.deps.resolveRecipient??resolveExistingCaseRecipient;
    const recipient=recipientSchema.parse(await resolveRecipient(this.client,this.access,command.recipientId));
    const approval=customerApprovalSchema.parse({candidateId:p.candidateId,candidateHash:loaded.candidateHash,
      approvedBy:(e.event_json as {actorId?:unknown}).actorId,approvedAt:at(e.created_at),
      disclosureReviewed:(e.event_json as {disclosureReviewed?:unknown}).disclosureReviewed,
      visualQualityReviewed:(e.event_json as {visualQualityReviewed?:unknown}).visualQualityReviewed});
    const manifest=await this.client.query<{artifact_id:string;role:string;artifact_sha256:string;object_generation:string;review_payload_hash:string;disclosure_hash:string}>(`SELECT artifact_id,role,artifact_sha256,object_generation,review_payload_hash,disclosure_hash
      FROM public.paid_assessment_customer_artifact_manifest_v1 WHERE candidate_id=$1 ORDER BY role`,[p.candidateId]);
    if(manifest.rows.length!==3)stop('ASSESSMENT_CUSTOMER_MANIFEST_INCOMPLETE');
    const repo=new AssessmentStoredArtifactRepo(this.client,this.access,this.store),artifacts=[];
    for(const ref of [p.word,p.pdf,p.evidenceBook]){
      const m=manifest.rows.find(x=>x.artifact_id===ref.artifactId);
      const expectedRole=ref.format==='DOCX'?'CUSTOMER_WORD_SOURCE':ref.format==='PDF'?'CUSTOMER_PDF_MASTER':'CUSTOMER_EVIDENCE_BOOK';
      if(!m||m.role!==expectedRole||m.review_payload_hash!==p.reviewPayloadHash||m.disclosure_hash!==p.disclosureHash||m.artifact_sha256!==ref.sha256||m.object_generation!==ref.generation)stop('ASSESSMENT_CUSTOMER_MANIFEST_MISMATCH');
      const exact=await repo.forCustomerPackage(p.caseId,ref.artifactId);
      buildStandaloneReviewAuthority({artifact:exact.artifact,review,authenticatedActor:this.access.principal_id,serverAt:await this.now(),permissions:[]});
      artifacts.push({artifact:exact.artifact,generation:exact.location.generation,bytes:exact.bytes});
    }
    const event=buildCustomerReleaseAuthorization({candidate:p,approval,command,current:{caseId:p.caseId,candidateId:p.candidateId,
      reviewId:review.reviewId,reviewRevision:review.revision,reviewPayloadHash:review.payloadHash,
      disclosureHash:p.disclosureHash,principalId:this.access.principal_id,permission:'DELIVERABLE_RELEASE',...recipient,serverAt:await this.now()},artifacts});
    const json={...event,actorId:event.actorId};
    const found=await this.existing(command.requestId,json);if(found)return found;
    await this.client.query(`INSERT INTO public.paid_assessment_customer_delivery_event_v1
      (id,candidate_id,sequence,request_id,action,actor_id,event_json,created_at)
      VALUES($1,$2,2,$3,'RELEASE_AUTHORIZED',$4,$5::jsonb,$6)`,[randomUUID(),p.candidateId,command.requestId,
      this.access.principal_id,JSON.stringify(json),event.at]);
    return json;
  }

  async recordDeliveryOutcome(candidateIdInput:string,commandInput:unknown){
    assertLocalAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_RELEASE');
    const command=customerDeliveryOutcomeCommandSchema.parse(commandInput),loaded=await this.load(candidateIdInput),candidate=loaded.candidate;
    const releaseResult=await this.client.query<EventRow>(`SELECT request_id,event_json,created_at FROM public.paid_assessment_customer_delivery_event_v1
      WHERE candidate_id=$1 AND sequence=2 AND action='RELEASE_AUTHORIZED'`,[candidate.candidateId]);
    const row=releaseResult.rows[0];if(!row)stop('ASSESSMENT_CUSTOMER_RELEASE_REQUIRED');
    const release=z.object({action:z.literal('RELEASE_AUTHORIZED'),requestId:uuid,candidateId:uuid,candidateHash:hash,caseId:uuid,
      actorId:uuid,at:z.string().datetime(),recipientId:uuid,method:z.enum(['AUTHORIZED_SECURE_TRANSFER','IN_PERSON']),reason:z.string(),
      deliverables:z.array(z.unknown()).length(2),deliveryRecorded:z.literal(false)}).passthrough().parse(row.event_json);
    if(command.action==='DELIVERY_RECORDED'){
      if(!this.deps.verifyDeliveryEvidence)stop('ASSESSMENT_CUSTOMER_DELIVERY_EVIDENCE_VERIFIER_REQUIRED');
      const refs=z.array(z.object({sha256:hash}).passthrough()).length(2).parse(release.deliverables),expected=refs.map(x=>x.sha256);
      const verified=await this.deps.verifyDeliveryEvidence({id:command.evidence.id,kind:command.evidence.kind,candidateId:candidate.candidateId,
        recipientId:release.recipientId,method:release.method,deliverableSha256s:expected});
      if(!(verified.bytes instanceof Uint8Array)||sha(verified.bytes)!==command.evidence.sha256||verified.candidateId!==candidate.candidateId||
        verified.recipientId!==release.recipientId||verified.method!==release.method||contentHash(verified.deliverableSha256s)!==contentHash(expected))
        stop('ASSESSMENT_CUSTOMER_DELIVERY_EVIDENCE_MISMATCH');
    }
    const event=buildCustomerDeliveryOutcome({candidate,release:release as ReturnType<typeof buildCustomerReleaseAuthorization>,command,
      current:{principalId:this.access.principal_id,permission:'DELIVERABLE_RELEASE',serverAt:await this.now()}});
    const found=await this.existing(command.requestId,event);if(found)return found;
    await this.client.query(`INSERT INTO public.paid_assessment_customer_delivery_event_v1
      (id,candidate_id,sequence,request_id,action,actor_id,event_json,created_at)
      VALUES($1,$2,3,$3,$4,$5,$6::jsonb,$7)`,[randomUUID(),candidate.candidateId,command.requestId,event.action,
      this.access.principal_id,JSON.stringify(event),event.at]);
    return event;
  }
}
