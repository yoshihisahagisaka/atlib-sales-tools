import type {Pool,PoolClient} from 'pg';
import {z} from 'zod/v3';
import type {StaffVerifiedIdentity} from './staffAuthService';
export const assessmentPermissionSchema=z.enum(['WORK_READ','WORK_WRITE','EVIDENCE_REVIEW','DELIVERABLE_GENERATE','DELIVERABLE_READ','DELIVERABLE_RETURN','DELIVERABLE_APPROVE_INTERNAL','DELIVERABLE_SUPERSEDE']);
export type AssessmentPermission=z.infer<typeof assessmentPermissionSchema>;
const uuid=z.string().uuid();
const rowSchema=z.object({case_id:uuid,tenant_id:uuid,organization_id:uuid,service_id:uuid,support_target_id:uuid,
  mapping_revision:z.number().int().positive(),principal_id:uuid,factact_actor_id:uuid}).strict();
export type AssessmentCaseAccess=z.infer<typeof rowSchema>;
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
  work:(client:PoolClient,access:AssessmentCaseAccess)=>Promise<T>):Promise<T>{
  if(!identity||identity.issuer!=='https://accounts.google.com'||typeof identity.subject!=='string'||!identity.subject.trim()||identity.subject.length>255)
    throw new AssessmentCaseAccessError('ASSESSMENT_VERIFIED_IDENTITY_REQUIRED');
  const id=uuid.parse(caseId),operation=assessmentPermissionSchema.parse(permission);
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const result=await client.query('SELECT * FROM public.resolve_paid_assessment_case_access($1::uuid,$2,$3,$4)',[id,identity.issuer,identity.subject,operation]);
    if(result.rows.length!==1)throw new AssessmentCaseAccessError('ASSESSMENT_CASE_ACCESS_DENIED');
    const access=rowSchema.parse(result.rows[0]);
    if(access.case_id!==id)throw new AssessmentCaseAccessError('ASSESSMENT_CASE_ACCESS_DENIED');
    const value=await work(client,access);
    await client.query('COMMIT');return value;
  }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}
  finally{client.release();}
}
