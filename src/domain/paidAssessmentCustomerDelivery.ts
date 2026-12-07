import {createHash} from 'node:crypto';
import {z} from 'zod/v3';
import {contentHash} from './diagnosisReport';
import {validateStoredDeliverableArtifact,type DeliverableArtifact} from './paidAssessmentDeliverableReview';
const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/),date=z.string().datetime();
const artifactRef=z.object({artifactId:uuid,version:z.number().int().positive(),format:z.enum(['DOCX','PDF','EVIDENCE_BOOK']),
 generation:z.string().regex(/^[1-9][0-9]{0,29}$/),sha256:hash,sizeBytes:z.number().int().positive().max(32*1024*1024)}).strict();
export const customerCandidateSchema=z.object({candidateId:uuid,caseId:uuid,version:z.number().int().positive(),
 reviewId:uuid,reviewRevision:z.number().int().positive(),reviewPayloadHash:hash,disclosureHash:hash,
 authorId:uuid,createdAt:date,word:artifactRef,pdf:artifactRef,evidenceBook:artifactRef.nullable(),
 pdfSourceSha256:hash,converterIdentityHash:hash}).strict().superRefine((p,ctx)=>{
 if(p.word.format!=='DOCX'||p.pdf.format!=='PDF'||(p.evidenceBook&&p.evidenceBook.format!=='EVIDENCE_BOOK')||
   p.pdfSourceSha256!==p.word.sha256||new Set([p.word.artifactId,p.pdf.artifactId,...(p.evidenceBook?[p.evidenceBook.artifactId]:[])]).size!==(p.evidenceBook?3:2))
   ctx.addIssue({code:z.ZodIssueCode.custom,message:'Customer package lineage mismatch'});
});
export type CustomerCandidate=z.infer<typeof customerCandidateSchema>;
export const customerApprovalSchema=z.object({candidateId:uuid,candidateHash:hash,approvedBy:uuid,approvedAt:date,
 disclosureReviewed:z.literal(true),visualQualityReviewed:z.literal(true)}).strict();
export const customerReleaseCommandSchema=z.object({requestId:uuid,expectedCandidateHash:hash,
 recipientId:uuid,method:z.enum(['AUTHORIZED_SECURE_TRANSFER','IN_PERSON']),reason:z.string().trim().min(1).max(2000)}).strict();
type Command=z.infer<typeof customerReleaseCommandSchema>;
type ApprovedArtifact={artifact:DeliverableArtifact;generation:string;bytes:Uint8Array};
/** Trusted server-only validation contract. All current data must come from
 * freshly resolved case grant, persisted candidate/approval/recipient and exact
 * generation reads in a live transaction. NOT a client payload or authority
 * resolver. No release or external transmission in this function. */
export function buildCustomerReleaseAuthorization(input:{
 candidate:CustomerCandidate;approval:z.infer<typeof customerApprovalSchema>;command:Command;
 current:{caseId:string;reviewId:string;reviewRevision:number;reviewPayloadHash:string;disclosureHash:string;
  candidateId:string;recipientId:string;recipientActive:boolean;allowedMethods:readonly Command['method'][];
  principalId:string;permission:'DELIVERABLE_RELEASE';serverAt:string};
 artifacts:readonly ApprovedArtifact[];
}){
 const p=customerCandidateSchema.parse(input.candidate),approval=customerApprovalSchema.parse(input.approval),
   cmd=customerReleaseCommandSchema.parse(input.command),c=input.current,candidateHash=contentHash(p);
 const stop=(why:string):never=>{throw new TypeError(why);};
 if(c.permission!=='DELIVERABLE_RELEASE'||!uuid.safeParse(c.principalId).success||c.principalId===p.authorId||
   approval.approvedBy===p.authorId)stop('ASSESSMENT_CUSTOMER_RELEASE_AUTHORITY_DENIED');
 // The same distinct human may approve and separately authorize release.
 if(c.caseId!==p.caseId||c.candidateId!==p.candidateId||c.reviewId!==p.reviewId||c.reviewRevision!==p.reviewRevision||
   c.reviewPayloadHash!==p.reviewPayloadHash||c.disclosureHash!==p.disclosureHash||
   approval.candidateId!==p.candidateId||approval.candidateHash!==candidateHash||cmd.expectedCandidateHash!==candidateHash)
   stop('ASSESSMENT_CUSTOMER_RELEASE_STALE');
 if(c.recipientId!==cmd.recipientId||!c.recipientActive||!c.allowedMethods.includes(cmd.method))
   stop('ASSESSMENT_CUSTOMER_RELEASE_RECIPIENT_DENIED');
 const at=date.parse(c.serverAt);
 if(Date.parse(approval.approvedAt)<Date.parse(p.createdAt)||Date.parse(at)<Date.parse(approval.approvedAt))
   stop('ASSESSMENT_CUSTOMER_RELEASE_TIME_INVALID');
 const expected=[p.word,p.pdf,...(p.evidenceBook?[p.evidenceBook]:[])];
 if(input.artifacts.length!==expected.length)stop('ASSESSMENT_CUSTOMER_RELEASE_ARTIFACT_SET_MISMATCH');
 for(const ref of expected){
  const matches=input.artifacts.filter(x=>x.artifact.artifactId===ref.artifactId);
  if(matches.length!==1)stop('ASSESSMENT_CUSTOMER_RELEASE_ARTIFACT_SET_MISMATCH');
  const current=matches[0]!,a=validateStoredDeliverableArtifact(current.artifact);
  if(a.caseId!==p.caseId||a.version!==ref.version||a.format!==ref.format||a.status!=='INTERNALLY_APPROVED'||
    a.generatedBy!==p.authorId||a.events.at(-1)?.actor!==approval.approvedBy||
    a.generatedBy===a.events.at(-1)?.actor||a.artifactSha256!==ref.sha256||current.generation!==ref.generation||
    !(current.bytes instanceof Uint8Array)||current.bytes.byteLength!==ref.sizeBytes||
    createHash('sha256').update(current.bytes).digest('hex')!==ref.sha256||
    Date.parse(approval.approvedAt)<Date.parse(a.events.at(-1)!.at))stop('ASSESSMENT_CUSTOMER_RELEASE_ARTIFACT_MISMATCH');
 }
 // Editable originals are deliberately not in the authorized delivery list.
 return {action:'RELEASE_AUTHORIZED' as const,requestId:cmd.requestId,candidateId:p.candidateId,candidateHash,
   caseId:p.caseId,actorId:c.principalId,at,recipientId:cmd.recipientId,method:cmd.method,reason:cmd.reason,
   deliverables:[p.pdf,...(p.evidenceBook?[p.evidenceBook]:[])],deliveryRecorded:false as const};
}
