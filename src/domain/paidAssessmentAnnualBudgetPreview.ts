import {z} from 'zod';
import {workspaceDraftSchema} from './paidAssessmentWorkspaceDraft';

const option=workspaceDraftSchema.shape.options.element.pick({
  id:true,timing:true,initialYen:true,monthlyYen:true,taxBasis:true,basis:true,
});
const months=z.number().int().min(0).max(12).nullable();
const allocation=z.object({optionId:z.string().trim().min(1).max(100),
  runningMonths:z.tuple([months,months,months])}).strict();
export const annualBudgetPreviewSchema=z.object({
  options:z.array(option).max(100),
  scenarios:z.array(z.object({id:z.string().trim().min(1).max(100),title:z.string().trim().min(1).max(200),
    sharedCostsReviewed:z.boolean(),allocations:z.array(allocation).min(1).max(100)}).strict()).max(10),
}).strict();
export type AnnualBudgetPreviewInput=z.infer<typeof annualBudgetPreviewSchema>;
type Amount=number|null;
const startYears={EARLY:1,YEAR_1:1,YEAR_2:2,YEAR_3:3} as const;
const yearNumbers=[1,2,3] as const;
function safe(n:number):number{
  if(!Number.isSafeInteger(n)||n<0)throw new TypeError('Budget exceeds safe range');
  return n;
}
function sum(values:readonly Amount[]){
  const knownYen=values.reduce<number>((n,v)=>safe(n+(v??0)),0);
  const unknownCount=values.filter(v=>v===null).length;
  return {knownYen,unknownCount,totalYen:unknownCount===0?knownYen:null};
}
// Preview only. Start year is the explicit budget reservation convention for initial
// costs; it does not assert the payment date, completion, or actual execution.
export function buildAnnualBudgetPreview(input:AnnualBudgetPreviewInput){
  const value=annualBudgetPreviewSchema.parse(input);
  const byId=new Map(value.options.map(o=>[o.id,o]));
  if(byId.size!==value.options.length)throw new TypeError('Duplicate improvement option');
  if(new Set(value.scenarios.map(s=>s.id)).size!==value.scenarios.length)throw new TypeError('Duplicate scenario');
  return {kind:'INTERNAL_BUDGET_PREVIEW_NOT_QUOTE' as const,initialAllocation:'PLANNED_START_YEAR' as const,
    scenarios:value.scenarios.map(s=>{
      const selected=new Set<string>(),taxBases=new Set<string>(),issues=new Set<string>();
      const details=s.allocations.map(a=>{
        if(selected.has(a.optionId))throw new TypeError('Duplicate scenario option');
        selected.add(a.optionId);
        const o=byId.get(a.optionId);
        if(!o)throw new TypeError('Unknown scenario option');
        taxBases.add(o.taxBasis);
        const start=o.timing===null?null:startYears[o.timing];
        if(start===null)issues.add('TIMING_UNASSIGNED');
        if(o.initialYen===null||o.monthlyYen===null)issues.add('COST_UNKNOWN');
        if((o.initialYen!==null||o.monthlyYen!==null)&&!o.basis.trim())issues.add('COST_BASIS_UNCONFIRMED');
        const years=yearNumbers.map((year,i)=>{
          const m=a.runningMonths[i]!;
          if(start!==null&&year<start&&m!==null&&m!==0)throw new TypeError('Running costs before planned start');
          if(start===null)return {year,initialYen:null,monthlyYen:null,runningMonths:m,annualYen:null};
          const initialYen=year===start?o.initialYen:0;
          const runningMonths=year<start?0:m;
          if(year>=start&&runningMonths===null&&o.monthlyYen!==0)issues.add('RUNNING_PERIOD_UNCONFIRMED');
          const monthlyYen=runningMonths===0||o.monthlyYen===0?0:
            runningMonths===null||o.monthlyYen===null?null:safe(o.monthlyYen*runningMonths);
          const annualYen=initialYen===null||monthlyYen===null?null:safe(initialYen+monthlyYen);
          return {year,initialYen,monthlyYen,runningMonths,annualYen};
        });
        return {optionId:o.id,timing:o.timing,taxBasis:o.taxBasis,years};
      });
      const mixed=taxBases.size!==1;
      if(mixed)issues.add('MIXED_TAX_BASIS');
      if(!s.sharedCostsReviewed)issues.add('SHARED_COSTS_UNCONFIRMED');
      const years=yearNumbers.map((year,i)=>{
        const initial=sum(details.map(d=>d.years[i]!.initialYen));
        const running=sum(details.map(d=>d.years[i]!.monthlyYen));
        const annual=sum(details.flatMap(d=>[d.years[i]!.initialYen,d.years[i]!.monthlyYen]));
        return {year,initial:mixed?null:initial,running:mixed?null:running,annual:mixed?null:annual};
      });
      const total=mixed?null:sum(years.map(y=>y.annual!.totalYen));
      // Known components are not a complete total. No claim of approval/evidence.
      const threeYearYen=total?.totalYen??null;
      return {id:s.id,title:s.title,optionIds:[...selected],taxBasis:mixed?null:details[0]!.taxBasis,
        details,years,threeYearYen,issues:[...issues],sharedCostsReviewed:s.sharedCostsReviewed};
    })};
}
