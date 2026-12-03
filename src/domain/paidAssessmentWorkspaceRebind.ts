import {z} from 'zod/v3';
import {contentHash} from './diagnosisReport';
import {workspaceDraftSchema,type WorkspaceDraft,type WorkspaceSnapshot} from './paidAssessmentWorkspaceDraft';
import type {PreparationOutput} from './paidAssessmentPreparation';

const id=z.string().trim().min(1).max(200);
export const workspaceRebindSchema=z.object({
  selectionId:z.string().uuid(),selectionVersion:z.number().int().positive(),
  expectedVersion:z.number().int().positive(),
  mappings:z.array(z.object({fromPreparationItemId:id,toPreparationItemId:id.nullable(),confirmedByUser:z.literal(true)}).strict()).max(100),
}).strict();
export type WorkspaceRebindInput=z.infer<typeof workspaceRebindSchema>;
export type WorkspaceRebindIssue={fromPreparationItemId:string;code:'REMOVED'|'RECONFIRM_REQUIRED';affected:string[]};

/** Reconnects working notes only after an explicit human mapping. It never
 * carries evidence/review authority; those states are recomputed elsewhere. */
export function rebindWorkspaceDraft(snapshot:WorkspaceSnapshot,preparation:PreparationOutput,
  mappings:WorkspaceRebindInput['mappings']):{draft:WorkspaceDraft;issues:WorkspaceRebindIssue[];sourceHash:string;targetHash:string;reviewCarryForward:false}{
  const draft=workspaceDraftSchema.parse(structuredClone(snapshot.draft));
  const all=[...preparation.confirmed,...preparation.toConfirm,...preparation.unknownWithoutAction];
  const targetIds=new Set(all.map(item=>item.id));
  const byFrom=new Map<string,string|null>();
  for(const mapping of mappings){
    if(byFrom.has(mapping.fromPreparationItemId))throw new TypeError('Duplicate rebind source');
    if(mapping.toPreparationItemId!==null&&!targetIds.has(mapping.toPreparationItemId))throw new TypeError('Unknown rebind target');
    byFrom.set(mapping.fromPreparationItemId,mapping.toPreparationItemId);
  }
  const referenced=new Set<string>([
    ...draft.links.map(item=>item.preparationItemId),
    ...(draft.researchNotes??[]).map(item=>item.preparationItemId),
    ...(draft.analysis?.options??[]).flatMap(item=>item.preparationItemIds),
  ]);
  if([...referenced].some(source=>!byFrom.has(source)))throw new TypeError('Explicit mapping required for every prior preparation item');
  const affected=new Map<string,Set<string>>();
  const note=(source:string,section:string)=>{const set=affected.get(source)??new Set<string>();set.add(section);affected.set(source,set);};
  const remap=(source:string,section:string)=>{note(source,section);return byFrom.get(source)??null;};
  draft.links=draft.links.flatMap(item=>{const target=remap(item.preparationItemId,'THEME_LINK');return target?[{...item,preparationItemId:target}]:[];});
  if(draft.researchNotes)draft.researchNotes=draft.researchNotes.flatMap(item=>{const target=remap(item.preparationItemId,'RESEARCH_NOTE');return target?[{...item,preparationItemId:target}]:[];});
  if(draft.analysis)draft.analysis={...draft.analysis,options:draft.analysis.options.map(item=>({...item,
    preparationItemIds:item.preparationItemIds.flatMap(source=>{const target=remap(source,'OPTION_ANALYSIS');return target?[target]:[];})}))};
  const issues=[...affected].map(([source,sections])=>({fromPreparationItemId:source,
    code:(byFrom.get(source)===null?'REMOVED':'RECONFIRM_REQUIRED') as WorkspaceRebindIssue['code'],affected:[...sections]}));
  return {draft,issues,sourceHash:contentHash(snapshot),targetHash:contentHash(preparation),reviewCarryForward:false};
}
