import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {contentHash} from '../domain/diagnosisReport';
import {buildWorkspaceSnapshot,workspaceDraftSchema,workspaceWriteSchema,type WorkspaceSnapshot,type WorkspaceWrite} from '../domain/paidAssessmentWorkspaceDraft';
import {masterBodySchema,patternIdSchema,type AssessmentWorkMasterStore} from './assessmentWorkMasterRepo';
import type {PaidAssessmentPreparationSelectionRepo,PreparationSelectionView,SavedPreparationSelection} from './paidAssessmentPreparationSelectionRepo';

export class WorkspaceDraftError extends Error{
  constructor(readonly status:number,readonly code:string){super(code);}
}
export interface StoredWorkspaceDraft {
  version:number;selectionId:string;selectionVersion:number;snapshot:WorkspaceSnapshot;
}
export interface WorkspaceDraftStore{
  latest(caseId:string,actor:string):Promise<StoredWorkspaceDraft|null>;
  save(caseId:string,actor:string,input:WorkspaceWrite):Promise<StoredWorkspaceDraft>;
}
const snapshotSchema=z.object({draft:workspaceDraftSchema,patterns:z.array(masterBodySchema.extend({
  id:patternIdSchema,revision:z.number().int().positive().max(2147483647)}).strict()).max(100)}).strict();
type Row={source_case_id:string;handoff_id:string;selection_id:string;selection_version:number;version:number;draft_json:unknown;draft_hash:string};
const columns='source_case_id,handoff_id,selection_id,selection_version,version,draft_json,draft_hash';
function decode(row:Row,saved:SavedPreparationSelection):StoredWorkspaceDraft{
  if(row.source_case_id!==saved.sourceCaseId||row.handoff_id!==saved.handoffId||
      row.selection_id!==saved.id||row.selection_version!==saved.version)
    throw new WorkspaceDraftError(409,'WORKSPACE_SOURCE_STALE');
  const parsed=snapshotSchema.safeParse(row.draft_json);
  if(!parsed.success||!Number.isInteger(row.version)||row.version<1||contentHash(parsed.data)!==row.draft_hash)
    throw new WorkspaceDraftError(409,'WORKSPACE_INTEGRITY_MISMATCH');
  return {version:row.version,selectionId:row.selection_id,selectionVersion:row.selection_version,snapshot:parsed.data};
}
function prepared(view:PreparationSelectionView){
  if(!view.saved||!view.preparation)throw new WorkspaceDraftError(409,'PREPARATION_REQUIRED');
  return {saved:view.saved,preparation:view.preparation};
}
export class AssessmentWorkspaceDraftRepo implements WorkspaceDraftStore{
  constructor(private readonly preparation:Pick<PaidAssessmentPreparationSelectionRepo,'withLockedLatest'>,
    private readonly master:Pick<AssessmentWorkMasterStore,'list'>){}
  private async prior(client:PoolClient,saved:SavedPreparationSelection){
    const result=await client.query<Row>(`SELECT ${columns} FROM paid_assessment_workspace_draft_v1 WHERE handoff_id=$1 ORDER BY version DESC LIMIT 1`,[saved.handoffId]);
    return result.rows[0]?decode(result.rows[0],saved):null;
  }
  async latest(caseId:string,actor:string){
    return this.preparation.withLockedLatest(caseId,actor,async(client,view)=>{
      const {saved}=prepared(view);return this.prior(client,saved);
    });
  }
  async save(caseId:string,actor:string,input:WorkspaceWrite){
    const parsed=workspaceWriteSchema.safeParse(input);
    if(!parsed.success)throw new WorkspaceDraftError(400,'INVALID_WORKSPACE');
    const value=parsed.data,current=await this.master.list();
    return this.preparation.withLockedLatest(caseId,actor,async(client,view)=>{
      const {saved,preparation}=prepared(view);
      if(saved.id!==value.selectionId||saved.version!==value.selectionVersion)
        throw new WorkspaceDraftError(409,'PREPARATION_STALE');
      const previous=await this.prior(client,saved);
      if((previous?.version??0)!==value.expectedVersion)throw new WorkspaceDraftError(409,'WORKSPACE_VERSION_CONFLICT');
      let snapshot:WorkspaceSnapshot;
      try{snapshot=buildWorkspaceSnapshot(value.draft,preparation,current,previous?.snapshot.patterns);}
      catch{throw new WorkspaceDraftError(400,'INVALID_WORKSPACE_REFERENCES');}
      const hash=contentHash(snapshot);
      if(previous&&contentHash(previous.snapshot)===hash)return previous;
      const result=await client.query<Row>(
        `INSERT INTO paid_assessment_workspace_draft_v1(id,source_case_id,handoff_id,selection_id,selection_version,version,draft_json,draft_hash,created_by_user_id)
         VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9) RETURNING ${columns}`,
        [randomUUID(),saved.sourceCaseId,saved.handoffId,saved.id,saved.version,value.expectedVersion+1,JSON.stringify(snapshot),hash,actor]);
      if(!result.rows[0])throw new WorkspaceDraftError(409,'WORKSPACE_WRITE_FAILED');
      return decode(result.rows[0],saved);
    });
  }
}
