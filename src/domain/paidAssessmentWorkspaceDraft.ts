import {z} from 'zod';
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
}).strict();
export const workspaceWriteSchema=z.object({
  selectionId:z.string().uuid(),selectionVersion:z.number().int().positive().max(2147483647),
  expectedVersion:z.number().int().nonnegative().max(2147483646),draft:workspaceDraftSchema,
}).strict();
export type WorkspaceDraft=z.infer<typeof workspaceDraftSchema>;
export type WorkspaceWrite=z.infer<typeof workspaceWriteSchema>;
export interface WorkspaceSnapshot {draft:WorkspaceDraft;patterns:WorkPattern[]}
export function buildWorkspaceSnapshot(input:WorkspaceDraft,preparation:PreparationOutput,
  current:readonly WorkPattern[],previous:readonly WorkPattern[]=[]):WorkspaceSnapshot{
  const draft=workspaceDraftSchema.parse(input);
  suggestWorkThemes(preparation,draft.links);
  if(new Set(draft.links.map(l=>l.preparationItemId)).size!==draft.links.length)throw new TypeError('Duplicate theme mapping');
  if(new Set(draft.options.map(o=>o.id)).size!==draft.options.length)throw new TypeError('Duplicate option ID');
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
