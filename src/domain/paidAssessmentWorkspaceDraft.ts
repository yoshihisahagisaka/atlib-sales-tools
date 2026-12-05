import {z} from 'zod/v3';
import {getBudgetCatalog} from './paidAssessmentBudget';
import {suggestWorkThemes,workTargets,type WorkPattern} from './paidAssessmentWorkTool';
import type {PreparationOutput} from './paidAssessmentPreparation';
const target=z.string().refine(v=>workTargets.some(t=>t.key===v));
const id=z.string().trim().min(1).max(100);
const text=z.string().max(4000);
const yen=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable();
const tax=z.enum(['EXCLUDING_TAX','INCLUDING_TAX']);
const lens=z.enum(['ELIMINATE','AUTOMATE','STANDARDIZE','DELEGATE','RETAIN','ORGANIZE']);
const catalogIds=new Set(getBudgetCatalog().flatMap(g=>g.items.map(i=>i.id)));
const months=z.number().int().min(0).max(12).nullable();
export const workspaceScenarioAllocationSchema=z.object({optionId:id,runningMonths:z.tuple([months,months,months])}).strict();
// Drafts can be incomplete. Keep the field optional, not defaulted: existing
// append-only JSON and its hash must decode without any implicit new fields.
export const workspaceScenarioDraftSchema=z.object({
  id,title:z.string().max(200),sharedCostsReviewed:z.boolean(),
  allocations:z.array(workspaceScenarioAllocationSchema).max(100),
}).strict();
// Assessment working notes only. The source's verification state belongs to
// preparation/Core, never to this input. No raw evidence files or credentials.
export const workspaceResearchNoteSchema=z.object({
  preparationItemId:z.string().min(1).max(200),
  progress:z.enum(['NOT_STARTED','COLLECTING','ORGANIZED']),
  summary:text,referenceNote:z.string().max(1000),gapMemo:text,nextCheck:text,
}).strict();
// Explicit human analysis inputs, not verification or customer approval.
const reviewYearSchema=z.object({theme:z.string().max(200),expectedState:text,reassessment:text}).strict();
const optionAnalysisSchema=z.object({
  optionId:id,preparationItemIds:z.array(z.string().min(1).max(200)).max(100),
  causeHypothesis:text,remainingAssumptions:text,
}).strict();
const scenarioAnalysisSchema=z.object({
  scenarioId:id,priority:text,rationale:text,expectedDirection:text,tradeoffs:text,
  years:z.tuple([reviewYearSchema,reviewYearSchema,reviewYearSchema]),
}).strict();
export const workspaceAnalysisSchema=z.object({
  options:z.array(optionAnalysisSchema).max(100),
  scenarios:z.array(scenarioAnalysisSchema).max(10),
}).strict();
export const workspaceDraftSchema=z.object({
  links:z.array(z.object({preparationItemId:z.string().min(1).max(200),targetKey:target}).strict()).max(100),
  options:z.array(z.object({
    id,targetKey:target,patternRef:z.object({id,revision:z.number().int().positive().max(2147483647)}).strict().nullable(),
    area:z.enum(['TECHNOLOGY','OPERATION','MANAGEMENT']).nullable(),lens:lens.nullable(),
    timing:z.enum(['EARLY','YEAR_1','YEAR_2','YEAR_3']).nullable(),
    text:z.object({title:z.string().max(200),description:text,expectedChange:text,verificationApproach:text,conditions:text,risks:text}).strict(),
    why:text,initialYen:yen,monthlyYen:yen,taxBasis:tax,basis:text,
    budgetLines:z.array(z.object({id,catalogId:z.string().refine(v=>catalogIds.has(v)).nullable(),
      name:z.string().max(200),initialYen:yen,monthlyYen:yen}).strict()).max(200),
  }).strict()).max(100),
  scenarios:z.array(workspaceScenarioDraftSchema).max(10).optional(),
  researchNotes:z.array(workspaceResearchNoteSchema).max(100).optional(),
  analysis:workspaceAnalysisSchema.optional(),
  viewTarget:target.optional(),
}).strict();
export const workspaceWriteSchema=z.object({
  selectionId:z.string().uuid(),selectionVersion:z.number().int().positive().max(2147483647),
  expectedVersion:z.number().int().nonnegative().max(2147483646),draft:workspaceDraftSchema,
}).strict();
export type WorkspaceDraft=z.infer<typeof workspaceDraftSchema>;
export type WorkspaceWrite=z.infer<typeof workspaceWriteSchema>;
const historyHash=z.string().regex(/^[0-9a-f]{64}$/);
export const workspaceRebindRecordSchema=z.object({
  from:z.object({selectionId:z.string().uuid(),selectionVersion:z.number().int().positive(),workspaceVersion:z.number().int().positive(),snapshotHash:historyHash}).strict(),
  to:z.object({selectionId:z.string().uuid(),selectionVersion:z.number().int().positive(),preparationHash:historyHash}).strict(),
  actor:z.string().trim().min(1).max(200),recordedAt:z.string().datetime(),
  mappings:z.array(z.object({fromPreparationItemId:z.string().min(1).max(200),
    disposition:z.enum(['SAME_TARGET','REMAP','KEEP_UNLINKED','EXCLUDE']),toPreparationItemId:z.string().min(1).max(200).nullable()}).strict()).max(100),
  issues:z.array(z.object({fromPreparationItemId:z.string().min(1).max(200),code:z.enum(['EXCLUDED','UNLINKED','RECONFIRM_REQUIRED']),
    affected:z.array(z.enum(['THEME_LINK','RESEARCH_NOTE','OPTION_ANALYSIS'])).max(3)}).strict()).max(100),
  detached:z.object({links:workspaceDraftSchema.shape.links,researchNotes:z.array(workspaceResearchNoteSchema).max(100),
    analysisReferences:z.array(z.object({optionId:id,preparationItemId:z.string().min(1).max(200)}).strict()).max(1000)}).strict(),
}).strict();
export interface WorkspaceRebindRecord {
  from:{selectionId:string;selectionVersion:number;workspaceVersion:number;snapshotHash:string};
  to:{selectionId:string;selectionVersion:number;preparationHash:string};
  actor:string;recordedAt:string;
  mappings:Array<{fromPreparationItemId:string;disposition:'SAME_TARGET'|'REMAP'|'KEEP_UNLINKED'|'EXCLUDE';toPreparationItemId:string|null}>;
  issues:Array<{fromPreparationItemId:string;code:'EXCLUDED'|'UNLINKED'|'RECONFIRM_REQUIRED';affected:string[]}>;
  detached:{links:WorkspaceDraft['links'];researchNotes:NonNullable<WorkspaceDraft['researchNotes']>;analysisReferences:Array<{optionId:string;preparationItemId:string}>};
}
export interface WorkspaceSnapshot {draft:WorkspaceDraft;patterns:WorkPattern[];rebindHistory?:WorkspaceRebindRecord[]}
export function buildWorkspaceSnapshot(input:WorkspaceDraft,preparation:PreparationOutput,
  current:readonly WorkPattern[],previous:readonly WorkPattern[]=[]):WorkspaceSnapshot{
  const draft=workspaceDraftSchema.parse(input);
  suggestWorkThemes(preparation,draft.links);
  if(new Set(draft.links.map(l=>l.preparationItemId)).size!==draft.links.length)throw new TypeError('Duplicate theme mapping');
  if(new Set(draft.options.map(o=>o.id)).size!==draft.options.length)throw new TypeError('Duplicate option ID');
  const sourceIds=new Set([...preparation.confirmed,...preparation.toConfirm,...preparation.unknownWithoutAction].map(i=>i.id));
  const noted=new Set<string>();
  for(const note of draft.researchNotes??[]){
    if(!sourceIds.has(note.preparationItemId))throw new TypeError('Unknown research item');
    if(noted.has(note.preparationItemId))throw new TypeError('Duplicate research item');
    noted.add(note.preparationItemId);
  }
  const optionsById=new Map(draft.options.map(o=>[o.id,o]));
  const scenarioIds=new Set<string>();
  const startYears={EARLY:1,YEAR_1:1,YEAR_2:2,YEAR_3:3} as const;
  for(const scenario of draft.scenarios??[]){
    if(scenarioIds.has(scenario.id))throw new TypeError('Duplicate scenario ID');
    scenarioIds.add(scenario.id);
    const selected=new Set<string>();
    for(const allocation of scenario.allocations){
      if(selected.has(allocation.optionId))throw new TypeError('Duplicate scenario option');
      selected.add(allocation.optionId);
      const option=optionsById.get(allocation.optionId);
      if(!option)throw new TypeError('Unknown scenario option');
      const start=option.timing===null?null:startYears[option.timing];
      if(start!==null&&allocation.runningMonths.some((m,i)=>i+1<start&&m!==null&&m!==0))
        throw new TypeError('Running costs before planned start');
    }
  }
  const analyzedOptions=new Set<string>(),analyzedScenarios=new Set<string>();
  for(const analysis of draft.analysis?.options??[]){
    if(!optionsById.has(analysis.optionId))throw new TypeError('Unknown analysis option');
    if(analyzedOptions.has(analysis.optionId))throw new TypeError('Duplicate analysis option');
    analyzedOptions.add(analysis.optionId);
    if(new Set(analysis.preparationItemIds).size!==analysis.preparationItemIds.length)throw new TypeError('Duplicate analysis source');
    if(analysis.preparationItemIds.some(id=>!sourceIds.has(id)))throw new TypeError('Unknown analysis source');
  }
  for(const analysis of draft.analysis?.scenarios??[]){
    if(!scenarioIds.has(analysis.scenarioId))throw new TypeError('Unknown analysis scenario');
    if(analyzedScenarios.has(analysis.scenarioId))throw new TypeError('Duplicate analysis scenario');
    analyzedScenarios.add(analysis.scenarioId);
  }
  const found=new Map<string,WorkPattern>();
  for(const option of draft.options){
    if(new Set(option.budgetLines.map(l=>l.id)).size!==option.budgetLines.length)throw new TypeError('Duplicate budget line');
    if(!option.patternRef)continue;
    const ref=option.patternRef;
    const matches=(p:WorkPattern)=>p.id===ref.id&&p.revision===ref.revision&&p.targetKey===option.targetKey;
    const pattern=previous.find(matches)??current.find(p=>matches(p)&&p.active&&p.status==='REVIEWED');
    if(!pattern)throw new TypeError('Unknown or stale pattern revision');
    found.set(JSON.stringify([ref.id,ref.revision]),structuredClone(pattern));
  }
  return {draft,patterns:[...found.values()]};
}

/** Rebuilds the review/output source without dropping server-persisted rebind
 * history. The history remains part of the exact content hash, but is never
 * copied into customer-facing statements by this function. */
export function normalizeWorkspaceSnapshot(snapshot:WorkspaceSnapshot,preparation:PreparationOutput):WorkspaceSnapshot{
  const normalized=buildWorkspaceSnapshot(snapshot.draft,preparation,[],snapshot.patterns);
  if(snapshot.rebindHistory===undefined)return normalized;
  const history=z.array(workspaceRebindRecordSchema).max(100).parse(structuredClone(snapshot.rebindHistory));
  return {...normalized,rebindHistory:history};
}
