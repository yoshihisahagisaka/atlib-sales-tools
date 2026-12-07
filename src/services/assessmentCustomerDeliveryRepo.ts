import {createHash,randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod/v3';
import {contentHash} from '../domain/diagnosisReport';
import {buildCustomerReleaseAuthorization,customerApprovalSchema,customerCandidateSchema,customerReleaseCommandSchema,
  type CustomerCandidate} from '../domain/paidAssessmentCustomerDelivery';
import {assertLocalAssessmentCaseAccess,type LocalAssessmentCaseAccess} from './assessmentCaseAccess';
import type {AssessmentArtifactStore} from './assessmentArtifactStorage';
import {AssessmentStoredArtifactRepo} from './assessmentStoredArtifactRepo';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const disclosureSchema=z.object({disclosureHash:hash}).passthrough();
type CandidateRow={candidate_json:unknown;candidate_hash:string;disclosure_json:unknown};
type EventRow={request_id:string;event_json:unknown;created_at:Date|string};
function stop(code:string):never{throw new TypeError(code);}
function at(value:Date|string){const d=value instanceof Date?value:new Date(value);if(!Number.isFinite(d.getTime()))stop('ASSESSMENT_CUSTOMER_EVENT_TIME_INVALID');return d.toISOString();}
function sha(bytes:Uint8Array){return createHash('sha256').update(bytes).digest('hex');}

/** Server-only customer package repository. Construct inside an authorized
 * local case transaction. It records authorization only; it never transmits
 * bytes and cannot record a delivery outcome. */
export class AssessmentCustomerDeliveryRepo{
  constructor(private readonly client:PoolClient,private readonly access:LocalAssessmentCaseAccess,
    private readonly store:AssessmentArtifactStore){}

  private async load(candidateId:string){
    const result=await this.client.query<CandidateRow>(`SELECT candidate_json,candidate_hash,disclosure_json
      FROM public.paid_assessment_customer_candidate_v1 WHERE id=$1 AND case_id=$2`,[uuid.parse(candidateId),this.access.case_id]);
    if(result.rows.length!==1)stop('ASSESSMENT_CUSTOMER_CANDIDATE_NOT_FOUND');
    const row=result.rows[0]!,candidate=customerCandidateSchema.parse(row.candidate_json),candidateHash=contentHash(candidate);
    if(candidate.caseId!==this.access.case_id||row.candidate_hash!==candidateHash)stop('ASSESSMENT_CUSTOMER_CANDIDATE_INTEGRITY_MISMATCH');
    const disclosure=disclosureSchema.parse(row.disclosure_json);
    if(disclosure.disclosureHash!==candidate.disclosureHash)stop('ASSESSMENT_CUSTOMER_DISCLOSURE_INTEGRITY_MISMATCH');
    return {candidate,candidateHash,disclosure};
  }

  async insertCandidate(candidateInput:CustomerCandidate,disclosureInput:unknown){
    assertLocalAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_RECONCILE');
    const candidate=customerCandidateSchema.parse(structuredClone(candidateInput)),disclosure=disclosureSchema.parse(structuredClone(disclosureInput));
    if(candidate.caseId!==this.access.case_id||candidate.authorId!==this.access.principal_id||disclosure.disclosureHash!==candidate.disclosureHash)
      stop('ASSESSMENT_CUSTOMER_CANDIDATE_AUTHORITY_MISMATCH');
    const refs=[candidate.word,candidate.pdf,candidate.evidenceBook],roles=['CUSTOMER_WORD_SOURCE','CUSTOMER_PDF_MASTER','CUSTOMER_EVIDENCE_BOOK'] as const;
    const artifacts=new AssessmentStoredArtifactRepo(this.client,this.access,this.store);
    for(let i=0;i<refs.length;i++){
      const ref=refs[i]!,current=await artifacts.forCustomerPackage(candidate.caseId,ref.artifactId),a=current.artifact;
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
    if(contentHash(result.rows[0].event_json)!==contentHash(event))stop('ASSESSMENT_CUSTOMER_REQUEST_CONFLICT');
    return result.rows[0].event_json;
  }

  async approve(requestIdInput:string,approvalInput:unknown){
    assertLocalAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_APPROVE_INTERNAL');
    const requestId=uuid.parse(requestIdInput),approval=customerApprovalSchema.parse(approvalInput);
    const {candidate,candidateHash}=await this.load(approval.candidateId);
    if(approval.approvedBy!==this.access.principal_id||approval.approvedBy===candidate.authorId||approval.candidateHash!==candidateHash)
      stop('ASSESSMENT_CUSTOMER_APPROVAL_AUTHORITY_DENIED');
    const event={action:'APPROVED_INTERNAL',candidateId:candidate.candidateId,actorId:approval.approvedBy,candidateHash,
      disclosureReviewed:approval.disclosureReviewed,visualQualityReviewed:approval.visualQualityReviewed};
    const found=await this.existing(requestId,event);if(found)return found;
    await this.client.query(`INSERT INTO public.paid_assessment_customer_delivery_event_v1
      (id,candidate_id,sequence,request_id,action,actor_id,event_json,created_at)
      VALUES($1,$2,1,$3,'APPROVED_INTERNAL',$4,$5::jsonb,$6)`,[randomUUID(),candidate.candidateId,requestId,approval.approvedBy,JSON.stringify(event),approval.approvedAt]);
    return event;
  }

  async authorizeRelease(candidateIdInput:string,commandInput:unknown,currentInput:{recipientId:string;recipientActive:boolean;
    allowedMethods:readonly ('AUTHORIZED_SECURE_TRANSFER'|'IN_PERSON')[];serverAt:string}){
    assertLocalAssessmentCaseAccess(this.client,this.access,'DELIVERABLE_RELEASE');
    const command=customerReleaseCommandSchema.parse(commandInput),loaded=await this.load(candidateIdInput),p=loaded.candidate;
    const approved=await this.client.query<EventRow>(`SELECT request_id,event_json,created_at FROM public.paid_assessment_customer_delivery_event_v1
      WHERE candidate_id=$1 AND sequence=1 AND action='APPROVED_INTERNAL'`,[p.candidateId]);
    const e=approved.rows[0];if(!e)stop('ASSESSMENT_CUSTOMER_APPROVAL_REQUIRED');
    const latest=await this.client.query<{id:string;revision:number;payload_hash:string}>(`SELECT id,revision,payload_hash
      FROM public.paid_assessment_standalone_review_v1 WHERE case_id=$1 ORDER BY revision DESC LIMIT 1`,[p.caseId]);
    const currentReview=latest.rows[0];
    if(!currentReview||currentReview.id!==p.reviewId||currentReview.revision!==p.reviewRevision||currentReview.payload_hash!==p.reviewPayloadHash)
      stop('ASSESSMENT_CUSTOMER_REVIEW_NOT_CURRENT');
    const approval=customerApprovalSchema.parse({candidateId:p.candidateId,candidateHash:loaded.candidateHash,
      approvedBy:(e.event_json as {actorId?:unknown}).actorId,approvedAt:at(e.created_at),
      disclosureReviewed:(e.event_json as {disclosureReviewed?:unknown}).disclosureReviewed,
      visualQualityReviewed:(e.event_json as {visualQualityReviewed?:unknown}).visualQualityReviewed});
    const manifest=await this.client.query<{artifact_id:string;role:string;artifact_sha256:string;object_generation:string}>(`SELECT artifact_id,role,artifact_sha256,object_generation
      FROM public.paid_assessment_customer_artifact_manifest_v1 WHERE candidate_id=$1 ORDER BY role`,[p.candidateId]);
    if(manifest.rows.length!==3)stop('ASSESSMENT_CUSTOMER_MANIFEST_INCOMPLETE');
    const repo=new AssessmentStoredArtifactRepo(this.client,this.access,this.store),artifacts=[];
    for(const ref of [p.word,p.pdf,p.evidenceBook]){
      const m=manifest.rows.find(x=>x.artifact_id===ref.artifactId);
      if(!m||m.artifact_sha256!==ref.sha256||m.object_generation!==ref.generation)stop('ASSESSMENT_CUSTOMER_MANIFEST_MISMATCH');
      const exact=await repo.forCustomerPackage(p.caseId,ref.artifactId);
      artifacts.push({artifact:exact.artifact,generation:exact.location.generation,bytes:exact.bytes});
    }
    const event=buildCustomerReleaseAuthorization({candidate:p,approval,command,current:{caseId:p.caseId,candidateId:p.candidateId,
      reviewId:currentReview.id,reviewRevision:currentReview.revision,reviewPayloadHash:currentReview.payload_hash,
      disclosureHash:p.disclosureHash,principalId:this.access.principal_id,permission:'DELIVERABLE_RELEASE',...currentInput},artifacts});
    const json={...event,actorId:event.actorId};
    const found=await this.existing(command.requestId,json);if(found)return found;
    await this.client.query(`INSERT INTO public.paid_assessment_customer_delivery_event_v1
      (id,candidate_id,sequence,request_id,action,actor_id,event_json,created_at)
      VALUES($1,$2,2,$3,'RELEASE_AUTHORIZED',$4,$5::jsonb,$6)`,[randomUUID(),p.candidateId,command.requestId,
      this.access.principal_id,JSON.stringify(json),event.at]);
    return json;
  }
}
