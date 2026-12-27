import type {Pool} from 'pg';
import {z} from 'zod/v3';
import {withLocalAssessmentCaseAccess} from './assessmentCaseAccess';
import type {StaffVerifiedIdentity} from './staffAuthService';
import {AssessmentLocalDocumentSourceRepo,uploadReservedAssessmentDocument,type AssessmentDocumentServices} from './assessmentLocalDocumentSourceRepo';
import {localAssessmentSourceSchema} from '../domain/paidAssessmentLocalEvidence';

export async function ingestAssessmentDocument(deps:AssessmentDocumentServices&{pool:Pick<Pool,'connect'>},
 caseInput:string,identity:StaffVerifiedIdentity|undefined,requestInput:string,formatInput:'PDF'|'XLSX',bytes:Buffer){
 const caseId=z.string().uuid().parse(caseInput),requestId=z.string().uuid().parse(requestInput);
 const format=z.enum(['PDF','XLSX']).parse(formatInput),payload=Buffer.from(bytes);
 const initial=await withLocalAssessmentCaseAccess(deps.pool,caseId,identity,'EVIDENCE_RECORD',async(client,access)=>{
  const repo=new AssessmentLocalDocumentSourceRepo(client,access,deps.store,deps.inspector);
  const result=await repo.reserveOnce(requestId,format,payload);
  if(result.created)return {...result,source:null};
  const source=localAssessmentSourceSchema.parse({kind:'DOCUMENT',id:result.reservation.sourceId,version:1,
   sha256:result.reservation.expectedSha256,locator:'全文'});
  // Existing request is NEVER a second GCS create. If already registered,
  // read exact generation again; otherwise reconciliation is required.
  try{await repo.readOriginal(caseId,source);return {...result,source};}
  catch{return {...result,source:null};}
 });
 if(!initial.created)return initial.source?
  {status:'FINALIZED' as const,source:initial.source}:
  {status:'PENDING_RECONCILIATION' as const,sourceId:initial.reservation.sourceId};
 const location=await uploadReservedAssessmentDocument(initial.reservation,payload,deps.store).catch(()=>null);
 if(!location)return {status:'PENDING_RECONCILIATION' as const,sourceId:initial.reservation.sourceId};
 try{
  const source=await withLocalAssessmentCaseAccess(deps.pool,caseId,identity,'EVIDENCE_RECORD',(client,access)=>
   new AssessmentLocalDocumentSourceRepo(client,access,deps.store,deps.inspector).finalize(initial.reservation.sourceId,location));
  return {status:'FINALIZED' as const,source};
 }catch{return {status:'PENDING_RECONCILIATION' as const,sourceId:initial.reservation.sourceId};}
}
