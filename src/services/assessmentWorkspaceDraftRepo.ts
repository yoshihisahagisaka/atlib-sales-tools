import {randomUUID} from 'node:crypto';
import {assertAssessmentCaseAccess,assertLocalAssessmentCaseAccess,type AssessmentCaseAccess,type LocalAssessmentCaseAccess} from './assessmentCaseAccess';
import type {PoolClient} from 'pg';
import {z} from 'zod/v3';
import {contentHash} from '../domain/diagnosisReport';
import {buildWorkspaceSnapshot,workspaceDraftSchema,workspaceRebindRecordSchema,workspaceWriteSchema,type WorkspaceSnapshot,type WorkspaceWrite,type WorkspaceRebindRecord} from '../domain/paidAssessmentWorkspaceDraft';
import {rebindWorkspaceDraft,workspaceRebindSchema,type WorkspaceRebindInput,type WorkspaceRebindIssue} from '../domain/paidAssessmentWorkspaceRebind';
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
  rebindCandidate?(caseId:string,actor:string):Promise<{saved:StoredWorkspaceDraft;
    priorItems:Array<{id:string;sections:string[];summary:string|null}>;
    currentPreparationItems:Array<{id:string;topic:string;purpose:string;state:string}>}|null>;
  rebind?(caseId:string,actor:string,input:WorkspaceRebindInput):Promise<{saved:StoredWorkspaceDraft;issues:WorkspaceRebindIssue[];reviewCarryForward:false}>;
}
const snapshotSchema=z.object({draft:workspaceDraftSchema,patterns:z.array(masterBodySchema.extend({
  id:patternIdSchema,revision:z.number().int().positive().max(2147483647)}).strict()).max(100),
  rebindHistory:z.array(workspaceRebindRecordSchema).max(100).optional()}).strict();
function validateSnapshotForWrite(snapshot:WorkspaceSnapshot):WorkspaceSnapshot{
  const parsed=snapshotSchema.safeParse(snapshot);
  if(!parsed.success)throw new WorkspaceDraftError(400,'INVALID_WORKSPACE_SNAPSHOT');
  return parsed.data;
}
type Row={source_case_id:string;handoff_id:string;selection_id:string;selection_version:number;version:number;draft_json:unknown;draft_hash:string};
const columns='source_case_id,handoff_id,selection_id,selection_version,version,draft_json,draft_hash';
function decodeRaw(row:Row):StoredWorkspaceDraft{
  const parsed=snapshotSchema.safeParse(row.draft_json);
  if(typeof row.source_case_id!=='string'||!row.source_case_id||typeof row.handoff_id!=='string'||!row.handoff_id||
      typeof row.selection_id!=='string'||!row.selection_id||!Number.isInteger(row.selection_version)||row.selection_version<1||
      !parsed.success||!Number.isInteger(row.version)||row.version<1||contentHash(parsed.data)!==row.draft_hash)
    throw new WorkspaceDraftError(409,'WORKSPACE_INTEGRITY_MISMATCH');
  return {version:row.version,selectionId:row.selection_id,selectionVersion:row.selection_version,snapshot:parsed.data};
}
function decode(row:Row,saved:SavedPreparationSelection):StoredWorkspaceDraft{
  if(row.source_case_id!==saved.sourceCaseId||row.handoff_id!==saved.handoffId||
      row.selection_id!==saved.id||row.selection_version!==saved.version)
    throw new WorkspaceDraftError(409,'PREPARATION_REBIND_REQUIRED');
  return decodeRaw(row);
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
  /** Formal server candidate: source selection and workspace are loaded on
   * the same authorized client, after the existing case lock. Never route
   * body identity or stored review status can supply authority. */
  async readAuthorizedSnapshot(client:PoolClient,access:AssessmentCaseAccess,
    preparation:Pick<PaidAssessmentPreparationSelectionRepo,'readAuthorizedLatest'>,
    expected:{selectionId:string;selectionVersion:number;workspaceVersion:number;workspaceHash:string}){
    const operation=access.permission;
    if(operation!=='WORK_READ'&&operation!=='EVIDENCE_REVIEW'&&operation!=='DELIVERABLE_GENERATE'&&operation!=='DELIVERABLE_APPROVE_INTERNAL'&&operation!=='DELIVERABLE_RECONCILE'&&!(operation==='DELIVERABLE_RELEASE'&&access.tenant_id===null))
      throw new WorkspaceDraftError(403,'ASSESSMENT_OPERATION_ACCESS_DENIED');
    assertAssessmentCaseAccess(client,access,operation);
    const revision=z.object({selectionId:z.string().uuid(),selectionVersion:z.number().int().positive(),
      workspaceVersion:z.number().int().positive(),workspaceHash:z.string().regex(/^[0-9a-f]{64}$/)}).strict().parse(expected);
    const view=await preparation.readAuthorizedLatest(client,access);
    const {saved}=prepared(view);
    if(saved.sourceCaseId!==access.case_id||saved.id!==revision.selectionId||saved.version!==revision.selectionVersion)
      throw new WorkspaceDraftError(409,'PREPARATION_STALE');
    const workspace=await this.prior(client,saved);
    if(!workspace||workspace.version!==revision.workspaceVersion||contentHash(workspace.snapshot)!==revision.workspaceHash)
      throw new WorkspaceDraftError(409,'WORKSPACE_VERSION_CONFLICT');
    return {view,workspace};
  }
  /** Server-derived revision for the existing editor. No client hash needed
   * for discovery; later formal writes still require the exact returned hash. */
  async readAuthorizedCurrent(client:PoolClient,access:AssessmentCaseAccess,
    preparation:Pick<PaidAssessmentPreparationSelectionRepo,'readAuthorizedLatest'>,
    expected:{selectionId:string;selectionVersion:number;workspaceVersion:number}){
    assertAssessmentCaseAccess(client,access,'WORK_READ');
    const revision=z.object({selectionId:z.string().uuid(),selectionVersion:z.number().int().positive(),
      workspaceVersion:z.number().int().positive()}).strict().parse(expected);
    const view=await preparation.readAuthorizedLatest(client,access),{saved}=prepared(view);
    if(saved.sourceCaseId!==access.case_id||saved.id!==revision.selectionId||saved.version!==revision.selectionVersion)
      throw new WorkspaceDraftError(409,'PREPARATION_STALE');
    const workspace=await this.prior(client,saved);
    if(!workspace||workspace.version!==revision.workspaceVersion)throw new WorkspaceDraftError(409,'WORKSPACE_VERSION_CONFLICT');
    return {view,workspace,workspaceHash:contentHash(workspace.snapshot)};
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
      return this.saveLocked(client,view,actor,value,current);
    });
  }
  private async saveLocked(client:PoolClient,view:PreparationSelectionView,actor:string,value:WorkspaceWrite,
    current:Awaited<ReturnType<AssessmentWorkMasterStore['list']>>){
      const {saved,preparation}=prepared(view);
      if(saved.id!==value.selectionId||saved.version!==value.selectionVersion)
        throw new WorkspaceDraftError(409,'PREPARATION_STALE');
      const previous=await this.prior(client,saved);
      if((previous?.version??0)!==value.expectedVersion)throw new WorkspaceDraftError(409,'WORKSPACE_VERSION_CONFLICT');
      let snapshot:WorkspaceSnapshot;
      try{snapshot=buildWorkspaceSnapshot(value.draft,preparation,current,previous?.snapshot.patterns);}
      catch{throw new WorkspaceDraftError(400,'INVALID_WORKSPACE_REFERENCES');}
      if(previous?.snapshot.rebindHistory)snapshot={...snapshot,rebindHistory:structuredClone(previous.snapshot.rebindHistory)};
      snapshot=validateSnapshotForWrite(snapshot);
      const hash=contentHash(snapshot);
      if(previous&&contentHash(previous.snapshot)===hash)return previous;
      const result=await client.query<Row>(
        `INSERT INTO paid_assessment_workspace_draft_v1(id,source_case_id,handoff_id,selection_id,selection_version,version,draft_json,draft_hash,created_by_user_id)
         VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9) RETURNING ${columns}`,
        [randomUUID(),saved.sourceCaseId,saved.handoffId,saved.id,saved.version,value.expectedVersion+1,JSON.stringify(snapshot),hash,actor]);
      if(!result.rows[0])throw new WorkspaceDraftError(409,'WORKSPACE_WRITE_FAILED');
      return decode(result.rows[0],saved);
  }
  async rebindCandidate(caseId:string,actor:string){
    return this.preparation.withLockedLatest(caseId,actor,async(client,view)=>{
      return this.rebindCandidateLocked(client,view);
    });
  }
  private async rebindCandidateLocked(client:PoolClient,view:PreparationSelectionView){
      const {saved,preparation}=prepared(view);
      const result=await client.query<Row>(`SELECT ${columns} FROM paid_assessment_workspace_draft_v1 WHERE handoff_id=$1 ORDER BY version DESC LIMIT 1`,[saved.handoffId]);
      const row=result.rows[0];
      if(!row)return null;
      if(row.source_case_id!==saved.sourceCaseId||row.handoff_id!==saved.handoffId)
        throw new WorkspaceDraftError(409,'WORKSPACE_INTEGRITY_MISMATCH');
      const prior=decodeRaw(row);
      if(prior.selectionId===saved.id&&prior.selectionVersion===saved.version)return null;
      const sections=new Map<string,Set<string>>();
      const add=(id:string,section:string)=>{const set=sections.get(id)??new Set<string>();set.add(section);sections.set(id,set);};
      prior.snapshot.draft.links.forEach(item=>add(item.preparationItemId,'THEME_LINK'));
      (prior.snapshot.draft.researchNotes??[]).forEach(item=>add(item.preparationItemId,'RESEARCH_NOTE'));
      (prior.snapshot.draft.analysis?.options??[]).forEach(item=>item.preparationItemIds.forEach(id=>add(id,'OPTION_ANALYSIS')));
      const summaries=new Map((prior.snapshot.draft.researchNotes??[]).map(note=>[note.preparationItemId,note.summary||note.referenceNote||null]));
      return {saved:prior,priorItems:[...sections].map(([id,value])=>({id,sections:[...value],summary:summaries.get(id)??null})),
        currentPreparationItems:[...preparation.confirmed,...preparation.toConfirm,...preparation.unknownWithoutAction]
          .map(item=>({id:item.id,topic:item.topic,purpose:item.purpose,state:item.state}))};
  }
  async rebind(caseId:string,actor:string,input:WorkspaceRebindInput){
    const parsed=workspaceRebindSchema.safeParse(input);
    if(!parsed.success)throw new WorkspaceDraftError(400,'INVALID_REBIND');
    const value=parsed.data;
    return this.preparation.withLockedLatest(caseId,actor,async(client,view)=>{
      return this.rebindLocked(client,view,actor,value,()=>this.master.list());
    });
  }
  private async rebindLocked(client:PoolClient,view:PreparationSelectionView,actor:string,value:WorkspaceRebindInput,
    listPatterns:()=>ReturnType<AssessmentWorkMasterStore['list']>){
      const {saved,preparation}=prepared(view);
      if(saved.id!==value.selectionId||saved.version!==value.selectionVersion)
        throw new WorkspaceDraftError(409,'PREPARATION_STALE');
      const result=await client.query<Row>(`SELECT ${columns} FROM paid_assessment_workspace_draft_v1 WHERE handoff_id=$1 ORDER BY version DESC LIMIT 1`,[saved.handoffId]);
      const row=result.rows[0];
      if(!row)throw new WorkspaceDraftError(409,'WORKSPACE_REQUIRED');
      if(row.source_case_id!==saved.sourceCaseId||row.handoff_id!==saved.handoffId)
        throw new WorkspaceDraftError(409,'WORKSPACE_INTEGRITY_MISMATCH');
      const previous=decodeRaw(row);
      if(previous.version!==value.expectedVersion)throw new WorkspaceDraftError(409,'WORKSPACE_VERSION_CONFLICT');
      if(previous.selectionId===saved.id&&previous.selectionVersion===saved.version)
        throw new WorkspaceDraftError(409,'WORKSPACE_ALREADY_CURRENT');
      let rebound;
      try{rebound=rebindWorkspaceDraft(previous.snapshot,preparation,value.mappings);}
      catch{throw new WorkspaceDraftError(400,'INVALID_REBIND_REFERENCES');}
      let snapshot:WorkspaceSnapshot;
      try{snapshot=buildWorkspaceSnapshot(rebound.draft,preparation,await listPatterns(),previous.snapshot.patterns);}
      catch{throw new WorkspaceDraftError(400,'INVALID_WORKSPACE_REFERENCES');}
      const clock=await client.query<{now:Date|string}>('SELECT now() AS now');
      const recordedAt=new Date(clock.rows[0]!.now).toISOString();
      const detached={
        links:previous.snapshot.draft.links.filter(item=>value.mappings.find(mapping=>mapping.fromPreparationItemId===item.preparationItemId)?.toPreparationItemId===null),
        researchNotes:(previous.snapshot.draft.researchNotes??[]).filter(item=>value.mappings.find(mapping=>mapping.fromPreparationItemId===item.preparationItemId)?.toPreparationItemId===null),
        analysisReferences:(previous.snapshot.draft.analysis?.options??[]).flatMap(option=>option.preparationItemIds
          .filter(id=>value.mappings.find(mapping=>mapping.fromPreparationItemId===id)?.toPreparationItemId===null)
          .map(preparationItemId=>({optionId:option.optionId,preparationItemId}))),
      };
      const record:WorkspaceRebindRecord={
        from:{selectionId:previous.selectionId,selectionVersion:previous.selectionVersion,workspaceVersion:previous.version,snapshotHash:contentHash(previous.snapshot)},
        to:{selectionId:saved.id,selectionVersion:saved.version,preparationHash:rebound.targetHash},actor,recordedAt,
        mappings:value.mappings.map(({fromPreparationItemId,disposition,toPreparationItemId})=>({fromPreparationItemId,disposition,toPreparationItemId})),
        issues:rebound.issues,detached,
      };
      snapshot={...snapshot,rebindHistory:[...(previous.snapshot.rebindHistory??[]),record]};
      snapshot=validateSnapshotForWrite(snapshot);
      const next=previous.version+1,hash=contentHash(snapshot);
      const inserted=await client.query<Row>(
        `INSERT INTO paid_assessment_workspace_draft_v1(id,source_case_id,handoff_id,selection_id,selection_version,version,draft_json,draft_hash,created_by_user_id)
         VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9) RETURNING ${columns}`,
        [randomUUID(),saved.sourceCaseId,saved.handoffId,saved.id,saved.version,next,JSON.stringify(snapshot),hash,actor]);
      if(!inserted.rows[0])throw new WorkspaceDraftError(409,'WORKSPACE_WRITE_FAILED');
      return {saved:decode(inserted.rows[0],saved),issues:rebound.issues,reviewCarryForward:false as const};
  }
  async latestAuthorized(client:PoolClient,access:LocalAssessmentCaseAccess,
    preparation:Pick<PaidAssessmentPreparationSelectionRepo,'readAuthorizedLatest'>){
    if(access.permission!=='WORK_READ'&&access.permission!=='DELIVERABLE_GENERATE')
      throw new WorkspaceDraftError(403,'ASSESSMENT_OPERATION_ACCESS_DENIED');
    assertLocalAssessmentCaseAccess(client,access,access.permission);
    const {saved}=prepared(await preparation.readAuthorizedLatest(client,access));
    if(saved.sourceCaseId!==access.case_id)throw new WorkspaceDraftError(403,'ASSESSMENT_OPERATION_ACCESS_DENIED');
    return this.prior(client,saved);
  }
  async saveAuthorized(client:PoolClient,access:LocalAssessmentCaseAccess,
    preparation:Pick<PaidAssessmentPreparationSelectionRepo,'readAuthorizedLatest'>,input:WorkspaceWrite,
    listPatterns:()=>ReturnType<AssessmentWorkMasterStore['list']>){
    assertLocalAssessmentCaseAccess(client,access,'WORK_WRITE');
    const parsed=workspaceWriteSchema.safeParse(input);
    if(!parsed.success)throw new WorkspaceDraftError(400,'INVALID_WORKSPACE');
    const view=await preparation.readAuthorizedLatest(client,access);
    if(prepared(view).saved.sourceCaseId!==access.case_id)throw new WorkspaceDraftError(403,'ASSESSMENT_OPERATION_ACCESS_DENIED');
    return this.saveLocked(client,view,access.principal_id,parsed.data,await listPatterns());
  }
  async rebindCandidateAuthorized(client:PoolClient,access:LocalAssessmentCaseAccess,
    preparation:Pick<PaidAssessmentPreparationSelectionRepo,'readAuthorizedLatest'>){
    assertLocalAssessmentCaseAccess(client,access,'WORK_READ');
    const view=await preparation.readAuthorizedLatest(client,access);
    if(prepared(view).saved.sourceCaseId!==access.case_id)throw new WorkspaceDraftError(403,'ASSESSMENT_OPERATION_ACCESS_DENIED');
    return this.rebindCandidateLocked(client,view);
  }
  async rebindAuthorized(client:PoolClient,access:LocalAssessmentCaseAccess,
    preparation:Pick<PaidAssessmentPreparationSelectionRepo,'readAuthorizedLatest'>,input:WorkspaceRebindInput,
    listPatterns:()=>ReturnType<AssessmentWorkMasterStore['list']>){
    assertLocalAssessmentCaseAccess(client,access,'WORK_WRITE');
    const parsed=workspaceRebindSchema.safeParse(input);
    if(!parsed.success)throw new WorkspaceDraftError(400,'INVALID_REBIND');
    const view=await preparation.readAuthorizedLatest(client,access);
    if(prepared(view).saved.sourceCaseId!==access.case_id)throw new WorkspaceDraftError(403,'ASSESSMENT_OPERATION_ACCESS_DENIED');
    return this.rebindLocked(client,view,access.principal_id,parsed.data,listPatterns);
  }
}
