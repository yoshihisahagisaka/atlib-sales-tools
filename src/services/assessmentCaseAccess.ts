import type {Pool,PoolClient} from 'pg';
import {z} from 'zod/v3';
import type {StaffVerifiedIdentity} from './staffAuthService';
export const assessmentPermissionSchema=z.enum(['WORK_READ','WORK_WRITE','EVIDENCE_RECORD','EVIDENCE_CONFIRM','EVIDENCE_REVOKE','EVIDENCE_REVIEW','DELIVERABLE_RESERVE','DELIVERABLE_GENERATE','DELIVERABLE_RECONCILE','DELIVERABLE_READ','DELIVERABLE_RETURN','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_SUPERSEDE','DELIVERABLE_RELEASE']);
export type AssessmentPermission=z.infer<typeof assessmentPermissionSchema>;
const uuid=z.string().uuid();
const rowSchema=z.object({case_id:uuid,tenant_id:uuid,organization_id:uuid,service_id:uuid,support_target_id:uuid,
  mapping_revision:z.number().int().positive(),principal_id:uuid,factact_actor_id:uuid}).strict();
const localRowSchema=z.object({case_id:uuid,tenant_id:z.null(),organization_id:z.null(),service_id:z.null(),support_target_id:z.null(),
  mapping_revision:z.number().int().positive(),principal_id:uuid,factact_actor_id:z.null()}).strict();
type CoreAssessmentCaseAccess=Readonly<z.infer<typeof rowSchema>&{permission:AssessmentPermission}>;
export type LocalAssessmentCaseAccess=Readonly<z.infer<typeof localRowSchema>&{permission:AssessmentPermission}>;
export type AssessmentCaseAccess=CoreAssessmentCaseAccess|LocalAssessmentCaseAccess;
// A transaction-scoped server capability, not a serializable request credential.
const activeAccess=new WeakMap<AssessmentCaseAccess,PoolClient>();
export function assertAssessmentCaseAccess(client:PoolClient,access:AssessmentCaseAccess,permission:AssessmentPermission):void{
  if(activeAccess.get(access)!==client||access.permission!==permission)
    throw new AssessmentCaseAccessError('ASSESSMENT_OPERATION_ACCESS_DENIED');
}
export function assertLocalAssessmentCaseAccess(client:PoolClient,access:AssessmentCaseAccess,permission:AssessmentPermission):asserts access is LocalAssessmentCaseAccess{
  assertAssessmentCaseAccess(client,access,permission);
  if(access.tenant_id!==null||access.factact_actor_id!==null)
    throw new AssessmentCaseAccessError('ASSESSMENT_LOCAL_AUTHORITY_REQUIRED');
}
export class AssessmentCaseAccessError extends Error{
  constructor(readonly code:string){super(code);this.name='AssessmentCaseAccessError';}
}
/** Trusted server session identity only. Never pass request body/header data.
 * One transaction/client for authorization and domain writes. Do not call an
 * existing repository that obtains a different pool connection in callback.
 * Unavailable resolver/mapping denies; no fallback to email or broad staff role.
 */
export async function withAssessmentCaseAccess<T>(pool:Pick<Pool,'connect'>,caseId:string,
  identity:StaffVerifiedIdentity|undefined,permission:AssessmentPermission,
  work:(client:PoolClient,access:CoreAssessmentCaseAccess)=>Promise<T>):Promise<T>{
  return runAssessmentCaseAccess(pool,caseId,identity,permission,'CORE',(client,access)=>{
    if(access.tenant_id===null)throw new AssessmentCaseAccessError('ASSESSMENT_CORE_AUTHORITY_REQUIRED');
    return work(client,access);
  });
}
/** Explicit standalone mode, not fallback on a failed Core authorization. */
export async function withLocalAssessmentCaseAccess<T>(pool:Pick<Pool,'connect'>,caseId:string,
  identity:StaffVerifiedIdentity|undefined,permission:AssessmentPermission,
  work:(client:PoolClient,access:LocalAssessmentCaseAccess)=>Promise<T>):Promise<T>{
  return runAssessmentCaseAccess(pool,caseId,identity,permission,'LOCAL',(client,access)=>{
    assertLocalAssessmentCaseAccess(client,access,permission);
    return work(client,access);
  });
}
async function runAssessmentCaseAccess<T>(pool:Pick<Pool,'connect'>,caseId:string,
  identity:StaffVerifiedIdentity|undefined,permission:AssessmentPermission,mode:'CORE'|'LOCAL',
  work:(client:PoolClient,access:AssessmentCaseAccess)=>Promise<T>):Promise<T>{
  if(!identity||identity.issuer!=='https://accounts.google.com'||typeof identity.subject!=='string'||!identity.subject.trim()||identity.subject.length>255)
    throw new AssessmentCaseAccessError('ASSESSMENT_VERIFIED_IDENTITY_REQUIRED');
  const id=uuid.parse(caseId),operation=assessmentPermissionSchema.parse(permission);
  // Capture the verified identity before any asynchronous work.
  const issuer=identity.issuer,subject=identity.subject;
  const client=await pool.connect();
  let access:AssessmentCaseAccess|undefined;
  async function resolve(){
    const statement=mode==='LOCAL'?'SELECT * FROM public.resolve_local_paid_assessment_case_access($1::uuid,$2,$3,$4)':'SELECT * FROM public.resolve_paid_assessment_case_access($1::uuid,$2,$3,$4)';
    const result=await client.query(statement,[id,issuer,subject,operation]);
    if(result.rows.length!==1)throw new AssessmentCaseAccessError('ASSESSMENT_CASE_ACCESS_DENIED');
    const row=mode==='LOCAL'?localRowSchema.parse(result.rows[0]):rowSchema.parse(result.rows[0]);
    if(row.case_id!==id)throw new AssessmentCaseAccessError('ASSESSMENT_CASE_ACCESS_DENIED');
    return row;
  }
  try{
    await client.query('BEGIN');
    const initial=await resolve();
    access=Object.freeze({...initial,permission:operation});
    activeAccess.set(access,client);
    const value=await work(client,access);
    activeAccess.delete(access);
    // Shared locks serialize mapping/grant mutation, but do not stop expiry.
    // Recheck time-dependent authority and exact scope before commit.
    const final=await resolve();
    if(JSON.stringify(initial)!==JSON.stringify(final))
      throw new AssessmentCaseAccessError('ASSESSMENT_CASE_AUTHORITY_CHANGED');
    await client.query('COMMIT');return value;
  }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}
  finally{if(access)activeAccess.delete(access);client.release();}
}
