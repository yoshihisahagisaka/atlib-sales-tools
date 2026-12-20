import type { Pool, PoolClient } from 'pg';
import { z } from 'zod/v3';
import { copyReferenceCost, loadWorkPatternSeed, workTargets, type WorkPattern } from '../domain/paidAssessmentWorkTool';

const bounded = z.string().trim().min(1).max(4000);
const yen = z.object({min:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  max:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)}).strict();
export const patternIdSchema = z.string().regex(/^[A-Z0-9][A-Z0-9_-]{0,99}$/);
const lens = z.enum(['ELIMINATE','AUTOMATE','STANDARDIZE','DELEGATE','RETAIN','ORGANIZE']);
export const masterBodySchema = z.object({
  active:z.boolean(), status:z.enum(['DRAFT','REVIEWED']),
  targetKey:z.string().refine(v=>workTargets.some(t=>t.key===v)),
  area:z.enum(['TECHNOLOGY','OPERATION','MANAGEMENT']),
  lenses:z.array(lens).min(1).max(6).refine(v=>new Set(v).size===v.length),
  text:z.object({title:z.string().trim().min(1).max(200),description:bounded,expectedChange:bounded,
    verificationApproach:bounded,conditions:bounded,risks:bounded}).strict(),
  investmentTargets:bounded,guidance:bounded,
  referenceCost:z.object({initialYen:yen.nullable(),monthlyYen:yen.nullable(),basis:bounded.nullable(),
    source:bounded.nullable(),taxBasis:z.enum(['EXCLUDING_TAX','INCLUDING_TAX']).nullable()}).strict(),
}).strict();
export const masterWriteSchema = z.object({
  expectedRevision:z.number().int().nonnegative().max(2147483646), pattern:masterBodySchema,
}).strict();
export type MasterWrite = z.infer<typeof masterWriteSchema>;
const storedSchema = masterBodySchema.extend({id:patternIdSchema,revision:z.number().int().positive().max(2147483647)}).strict();
type Row = {pattern_id:string;revision:number;pattern_json:unknown;created_by_user_id:string;created_at:Date|string};
export class WorkMasterError extends Error {
  constructor(readonly status:number, readonly code:string){super(code);this.name='WorkMasterError';}
}
function mapRow(row:Row):WorkPattern{
  const parsed=storedSchema.safeParse(row.pattern_json);
  if(!parsed.success || parsed.data.id!==row.pattern_id || parsed.data.revision!==row.revision)
    throw new WorkMasterError(409,'MASTER_INTEGRITY_MISMATCH');
  try{return {...parsed.data,referenceCost:copyReferenceCost(parsed.data.referenceCost)};}
  catch{throw new WorkMasterError(409,'MASTER_INTEGRITY_MISMATCH');}
}
export interface AssessmentWorkMasterStore {
  list():Promise<WorkPattern[]>;
  save(id:string,write:MasterWrite,actor:string):Promise<WorkPattern>;
}
export class AssessmentWorkMasterRepo implements AssessmentWorkMasterStore {
  constructor(private readonly pool:Pool){}
  async list():Promise<WorkPattern[]>{return this.listWithClient(this.pool);}
  async listWithClient(db:Pick<Pool,'query'>|PoolClient):Promise<WorkPattern[]>{
    const current=new Map(loadWorkPatternSeed().map(p=>[p.id,p]));
    const result=await db.query<Row>(
      'SELECT DISTINCT ON (pattern_id) pattern_id,revision,pattern_json,created_by_user_id,created_at FROM paid_assessment_work_pattern_revision_v1 ORDER BY pattern_id,revision DESC');
    for(const row of result.rows){
      const p=mapRow(row);const seed=current.get(p.id);
      if(seed && p.revision<=seed.revision)throw new WorkMasterError(409,'MASTER_REVISION_CONFLICT');
      current.set(p.id,p);
    }
    return [...current.values()].sort((a,b)=>a.id.localeCompare(b.id));
  }
  private async latest(client:PoolClient,id:string):Promise<WorkPattern|null>{
    const result=await client.query<Row>(
      'SELECT pattern_id,revision,pattern_json,created_by_user_id,created_at FROM paid_assessment_work_pattern_revision_v1 WHERE pattern_id=$1 ORDER BY revision DESC LIMIT 1',[id]);
    const seed=loadWorkPatternSeed().find(p=>p.id===id)??null;
    if(!result.rows[0])return seed;
    const stored=mapRow(result.rows[0]);
    if(seed && stored.revision<=seed.revision)throw new WorkMasterError(409,'MASTER_REVISION_CONFLICT');
    return stored;
  }
  async save(id:string,input:MasterWrite,actor:string):Promise<WorkPattern>{
    const parsed=masterWriteSchema.safeParse(input);
    if(!patternIdSchema.safeParse(id).success || !parsed.success)throw new WorkMasterError(400,'INVALID_MASTER');
    if(!actor.trim())throw new WorkMasterError(403,'STAFF_REQUIRED');
    const write=parsed.data;
    let referenceCost;
    try{referenceCost=copyReferenceCost(write.pattern.referenceCost);}
    catch{throw new WorkMasterError(400,'INVALID_REFERENCE_COST');}
    const client=await this.pool.connect();
    try{
      await client.query('BEGIN');
      // Serialize by pattern ID; optimistic revision prevents overwriting concurrent edits.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('assessment-work-master'),hashtext($1))",[id]);
      const current=await this.latest(client,id);
      if((current?.revision??0)!==write.expectedRevision)throw new WorkMasterError(409,'MASTER_REVISION_CONFLICT');
      const pattern:WorkPattern={...write.pattern,id,revision:write.expectedRevision+1,referenceCost};
      await client.query('INSERT INTO paid_assessment_work_pattern_revision_v1(pattern_id,revision,pattern_json,created_by_user_id) VALUES($1,$2,$3::jsonb,$4)',
        [id,pattern.revision,JSON.stringify(pattern),actor]);
      await client.query('COMMIT');
      return pattern;
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
}
