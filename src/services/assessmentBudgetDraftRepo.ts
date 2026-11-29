import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {contentHash} from '../domain/diagnosisReport';
import {calculateBudget,type BudgetInput} from '../domain/paidAssessmentBudget';
import {budgetInputSchema} from '../domain/paidAssessmentBudgetSchema';
export class BudgetDraftError extends Error{
  constructor(readonly status:number,readonly code:string){super(code);}
}
export interface SavedBudgetDraft{ id:string;version:number;input:BudgetInput;copiedFrom:{id:string;version:number}|null;updatedAt:string }
export interface BudgetDraftStore{
  list(actor:string):Promise<{id:string;version:number;title:string;updatedAt:string}[]>;
  latest(actor:string,id:string):Promise<SavedBudgetDraft>;
  create(actor:string,input:BudgetInput):Promise<SavedBudgetDraft>;
  save(actor:string,id:string,expectedVersion:number,input:BudgetInput):Promise<SavedBudgetDraft>;
  duplicate(actor:string,id:string,expectedVersion:number,title:string):Promise<SavedBudgetDraft>;
}
type Row={budget_id:string;version:number;input_json:unknown;input_hash:string;copied_from_id:string|null;copied_from_version:number|null;created_at:Date|string};
const columns='budget_id,version,input_json,input_hash,copied_from_id,copied_from_version,created_at';
function owner(actor:string){const email=actor.trim().toLowerCase();if(!email)throw new BudgetDraftError(403,'STAFF_REQUIRED');return email;}
function normalize(input:unknown):BudgetInput{
  const parsed=budgetInputSchema.safeParse(input);if(!parsed.success)throw new BudgetDraftError(400,'INVALID_BUDGET');
  try{const {title,taxBasis,firstYearMonths,lines}=calculateBudget(parsed.data);return {title,taxBasis,firstYearMonths,lines};}
  catch{throw new BudgetDraftError(400,'INVALID_BUDGET');}
}
function decode(row:Row):SavedBudgetDraft{
  let input:BudgetInput;try{input=normalize(row.input_json);}catch{throw new BudgetDraftError(409,'BUDGET_INTEGRITY_MISMATCH');}
  if(!Number.isInteger(row.version)||row.version<1||contentHash(input)!==row.input_hash||
    ((row.copied_from_id===null)!==(row.copied_from_version===null)))throw new BudgetDraftError(409,'BUDGET_INTEGRITY_MISMATCH');
  return {id:row.budget_id,version:row.version,input,
    copiedFrom:row.copied_from_id===null?null:{id:row.copied_from_id,version:row.copied_from_version!},
    updatedAt:new Date(row.created_at).toISOString()};
}
export class AssessmentBudgetDraftRepo implements BudgetDraftStore{
  constructor(private readonly pool:Pool){}
  async list(actor:string){
    const {rows}=await this.pool.query<Row>(
      `SELECT ${columns} FROM (SELECT DISTINCT ON (budget_id) ${columns} FROM paid_assessment_budget_draft_v1 WHERE owner_email=$1 ORDER BY budget_id,version DESC) current_rows ORDER BY created_at DESC,budget_id LIMIT 100`,[owner(actor)]);
    return rows.map(r=>{const d=decode(r);return {id:d.id,version:d.version,title:d.input.title,updatedAt:d.updatedAt};});
  }
  private async read(db:Pick<Pool,'query'>|PoolClient,actor:string,id:string){
    const {rows}=await db.query<Row>(`SELECT ${columns} FROM paid_assessment_budget_draft_v1 WHERE owner_email=$1 AND budget_id=$2 ORDER BY version DESC LIMIT 1`,[actor,id]);
    if(!rows[0])throw new BudgetDraftError(404,'BUDGET_NOT_FOUND');return decode(rows[0]);
  }
  async latest(actor:string,id:string){return this.read(this.pool,owner(actor),id);}
  private async insert(db:Pick<Pool,'query'>|PoolClient,actor:string,id:string,version:number,input:BudgetInput,from:SavedBudgetDraft['copiedFrom']){
    const {rows}=await db.query<Row>(`INSERT INTO paid_assessment_budget_draft_v1(budget_id,version,owner_email,input_json,input_hash,copied_from_id,copied_from_version)
      VALUES($1,$2,$3,$4::jsonb,$5,$6,$7) RETURNING ${columns}`,[id,version,actor,JSON.stringify(input),contentHash(input),from?.id??null,from?.version??null]);
    if(!rows[0])throw new BudgetDraftError(409,'BUDGET_WRITE_FAILED');return decode(rows[0]);
  }
  async create(actor:string,input:BudgetInput){return this.insert(this.pool,owner(actor),randomUUID(),1,normalize(input),null);}
  private async locked<T>(actor:string,id:string,expectedVersion:number,fn:(client:PoolClient,prior:SavedBudgetDraft,email:string)=>Promise<T>){
    const email=owner(actor);const client=await this.pool.connect();
    try{
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('assessment-budget-draft'),hashtext($1))",[id]);
      const prior=await this.read(client,email,id);
      if(prior.version!==expectedVersion)throw new BudgetDraftError(409,'BUDGET_VERSION_CONFLICT');
      const result=await fn(client,prior,email);await client.query('COMMIT');return result;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}
    finally{client.release();}
  }
  async save(actor:string,id:string,expectedVersion:number,input:BudgetInput){
    const normalized=normalize(input);
    return this.locked(actor,id,expectedVersion,async(client,prior,email)=>{
      if(contentHash(prior.input)===contentHash(normalized))return prior;
      return this.insert(client,email,id,prior.version+1,normalized,prior.copiedFrom);
    });
  }
  async duplicate(actor:string,id:string,expectedVersion:number,title:string){
    return this.locked(actor,id,expectedVersion,(client,prior,email)=>
      this.insert(client,email,randomUUID(),1,normalize({...prior.input,title}),{id:prior.id,version:prior.version}));
  }
}
