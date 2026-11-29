import type { AssessmentArea, PreparationOutput } from './paidAssessmentPreparation';
import type { ActDesignLens, ActOptionReviewResult } from './paidAssessmentActOptionReview';
import type { ManagementScenarioReview } from './paidAssessmentScenarioComparison';
import type { YenRange } from './paidAssessmentInvestmentComparison';
import seed from './paidAssessmentWorkPatternSeed.json';

export const workTargets = Object.freeze(seed.targets.map(t => Object.freeze({...t})));
export type WorkTarget = string;
export type WorkTiming = 'EARLY' | 'YEAR_1' | 'YEAR_2' | 'YEAR_3';
export interface WorkText {
  title: string;
  description: string;
  expectedChange: string;
  verificationApproach: string;
  conditions: string;
  risks: string;
}
export interface ReferenceCost {
  initialYen: YenRange | null;
  monthlyYen: YenRange | null;
  basis: string | null;
  taxBasis: 'EXCLUDING_TAX' | 'INCLUDING_TAX' | null;
  source: string | null;
}
export interface WorkPattern {
  id: string;
  revision: number;
  active: boolean;
  status: 'DRAFT' | 'REVIEWED';
  targetKey: WorkTarget;
  area: AssessmentArea;
  lenses: readonly ActDesignLens[];
  text: WorkText;
  investmentTargets: string;
  guidance: string;
  referenceCost: ReferenceCost;
}
export interface WorkOptionDraft {
  patternRef: { id: string; revision: number } | null;
  targetKey: WorkTarget;
  area: AssessmentArea | null;
  lenses: ActDesignLens[];
  text: WorkText;
  guidance: string;
  investmentTargets: string;
  referenceCost: ReferenceCost;
  // Human-entered customer rationale; never inferred from a template.
  why: string;
  timing: WorkTiming | null;
}
const areas = new Set<string>(['TECHNOLOGY','OPERATION','MANAGEMENT']);
const lenses = new Set<string>(['ELIMINATE','AUTOMATE','STANDARDIZE','DELEGATE','RETAIN','ORGANIZE']);
const timings = new Set<string>(['EARLY','YEAR_1','YEAR_2','YEAR_3']);
const targetKeys = new Set(workTargets.map(t => t.key));
const textKeys = ['title','description','expectedChange','verificationApproach','conditions','risks'] as const;
function nonblank(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(field + ' must be nonblank');
}
function checkTarget(target: string): void {
  if (!targetKeys.has(target)) throw new TypeError('Unknown work target');
}
function range(value: YenRange | null): YenRange | null {
  if (value === null) return null;
  if (!value || !Number.isSafeInteger(value.min) || !Number.isSafeInteger(value.max)
      || value.min < 0 || value.max < value.min) throw new TypeError('Invalid reference cost');
  return {min:value.min,max:value.max};
}
export function copyReferenceCost(value: ReferenceCost): ReferenceCost {
  if (!value || typeof value !== 'object') throw new TypeError('Missing reference cost');
  const initialYen = range(value.initialYen);
  const monthlyYen = range(value.monthlyYen);
  if (value.basis !== null) nonblank(value.basis,'cost basis');
  if (value.source !== null) nonblank(value.source,'cost source');
  if (value.taxBasis !== null && value.taxBasis !== 'EXCLUDING_TAX' && value.taxBasis !== 'INCLUDING_TAX')
    throw new TypeError('Invalid tax basis');
  if ((initialYen !== null || monthlyYen !== null) && (!value.basis || !value.source || value.taxBasis === null))
    throw new TypeError('Numeric reference cost requires basis, source and tax basis');
  return {initialYen,monthlyYen,basis:value.basis,source:value.source,taxBasis:value.taxBasis};
}
function copyPattern(p: WorkPattern): WorkPattern {
  if (!p || typeof p !== 'object') throw new TypeError('Invalid pattern');
  nonblank(p.id,'pattern ID');
  if (!Number.isSafeInteger(p.revision) || p.revision < 1) throw new TypeError('Invalid pattern revision');
  if (typeof p.active !== 'boolean' || !['DRAFT','REVIEWED'].includes(p.status)) throw new TypeError('Invalid pattern state');
  checkTarget(p.targetKey);
  if (!areas.has(p.area) || !Array.isArray(p.lenses) || !p.lenses.length ||
      p.lenses.some(l => !lenses.has(l)) || new Set(p.lenses).size !== p.lenses.length)
    throw new TypeError('Invalid 3x6 classification');
  if (!p.text) throw new TypeError('Missing pattern text');
  for (const key of textKeys) nonblank(p.text[key],key);
  nonblank(p.guidance,'guidance');
  nonblank(p.investmentTargets,'investment targets');
  return {id:p.id,revision:p.revision,active:p.active,status:p.status,targetKey:p.targetKey,
    area:p.area,lenses:[...p.lenses],text:{...p.text},guidance:p.guidance,
    investmentTargets:p.investmentTargets,referenceCost:copyReferenceCost(p.referenceCost)};
}
// Seed is intentionally DRAFT: no approved prices or authority to publish.
// Return detached copies; caller edits cannot modify the seed.
export function loadWorkPatternSeed(): WorkPattern[] {
  return seed.patterns.map(p => copyPattern(p as WorkPattern));
}
export function listWorkPatterns(catalog: readonly WorkPattern[], targetKey: WorkTarget,
  area?: AssessmentArea, lens?: ActDesignLens, includeDraft = false): WorkPattern[] {
  checkTarget(targetKey);
  if (area !== undefined && !areas.has(area)) throw new TypeError('Invalid area');
  if (lens !== undefined && !lenses.has(lens)) throw new TypeError('Invalid lens');
  const current = new Map<string, WorkPattern>();
  const versions = new Set<string>();
  for (const input of catalog) {
    const p = copyPattern(input);
    const key = JSON.stringify([p.id,p.revision]);
    if (versions.has(key)) throw new TypeError('Duplicate pattern revision');
    versions.add(key);
    const previous = current.get(p.id);
    if (!previous || previous.revision < p.revision) current.set(p.id,p);
  }
  return [...current.values()].filter(p => p.active && (includeDraft || p.status === 'REVIEWED') &&
    p.targetKey === targetKey && (area === undefined || p.area === area) &&
    (lens === undefined || p.lenses.includes(lens))).sort((a,b) => a.id.localeCompare(b.id));
}
export function expandWorkPattern(pattern: WorkPattern, includeDraft = false): WorkOptionDraft {
  const p = copyPattern(pattern);
  if (!p.active || (p.status !== 'REVIEWED' && !includeDraft)) throw new TypeError('Pattern not selectable');
  return {patternRef:{id:p.id,revision:p.revision},targetKey:p.targetKey,area:p.area,
    lenses:[...p.lenses],text:{...p.text},guidance:p.guidance,investmentTargets:p.investmentTargets,
    referenceCost:copyReferenceCost(p.referenceCost),why:'',timing:null};
}
export function createFreeWorkOption(targetKey: WorkTarget): WorkOptionDraft {
  checkTarget(targetKey);
  return {patternRef:null,targetKey,area:null,lenses:[],text:{title:'',description:'',expectedChange:'',
    verificationApproach:'',conditions:'',risks:''},guidance:'',investmentTargets:'',
    referenceCost:{initialYen:null,monthlyYen:null,basis:null,taxBasis:null,source:null},why:'',timing:null};
}
// Explicit human-reviewed mapping only; do not classify statements by keyword or promote evidence.
export interface WorkThemeLink { preparationItemId: string; targetKey: WorkTarget }
export function suggestWorkThemes(preparation: PreparationOutput, links: readonly WorkThemeLink[]) {
  const items = [...preparation.confirmed,...preparation.toConfirm,...preparation.unknownWithoutAction];
  const byId = new Map(items.map(i => [i.id,i]));
  if (byId.size !== items.length) throw new TypeError('Duplicate preparation item');
  const groups = new Map<string, Set<string>>();
  for (const link of links) {
    checkTarget(link.targetKey);
    if (!byId.has(link.preparationItemId)) throw new TypeError('Unknown preparation item');
    let ids = groups.get(link.targetKey);
    if (!ids) {ids = new Set(); groups.set(link.targetKey,ids);}
    ids.add(link.preparationItemId);
  }
  return workTargets.filter(t=>groups.has(t.key)).map(t=>({
    targetKey:t.key,label:t.label,
    items:[...groups.get(t.key)!].map(id=>structuredClone(byId.get(id)!)),
  }));
}
export interface WorkPlacement { optionId: string; timing: WorkTiming }
export function buildWorkPlacement(scenario: ManagementScenarioReview['scenarios'][number],
    options: ActOptionReviewResult, placements: readonly WorkPlacement[]) {
  const byId = new Map(options.options.map(o => [o.id,o]));
  if (byId.size !== options.options.length) throw new TypeError('Duplicate ACT option');
  const allowed = new Set(scenario.optionIds);
  if (allowed.size !== scenario.optionIds.length) throw new TypeError('Duplicate scenario option');
  for (const id of allowed) if (!byId.has(id)) throw new TypeError('Unknown scenario ACT');
  const assigned = new Map<string,WorkTiming>();
  for (const p of placements) {
    if (!allowed.has(p.optionId)) throw new TypeError('ACT outside scenario');
    if (!timings.has(p.timing)) throw new TypeError('Invalid timing');
    if (assigned.has(p.optionId)) throw new TypeError('Duplicate placement');
    assigned.set(p.optionId,p.timing);
  }
  const buckets = (timing: WorkTiming) => scenario.optionIds.filter(id=>assigned.get(id)===timing)
    .map(id=>structuredClone(byId.get(id)!));
  return {scenarioId:scenario.id, scenarioState:scenario.state,
    years:[{year:1,early:buckets('EARLY'),activities:buckets('YEAR_1')},
      {year:2,early:[],activities:buckets('YEAR_2')},{year:3,early:[],activities:buckets('YEAR_3')}],
    unassigned:scenario.optionIds.filter(id=>!assigned.has(id)).map(id=>structuredClone(byId.get(id)!))};
}
