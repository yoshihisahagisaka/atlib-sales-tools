import catalog from './paidAssessmentBudgetCatalog.json';

export type BudgetTaxBasis = 'EXCLUDING_TAX' | 'INCLUDING_TAX';
export interface BudgetLine {
  id: string;
  catalogId: string | null;
  name: string;
  initialYen: number | null;
  monthlyYen: number | null;
}
export interface BudgetInput {
  title: string;
  taxBasis: BudgetTaxBasis;
  firstYearMonths: number | null;
  lines: readonly BudgetLine[];
}
export function getBudgetCatalog(){return structuredClone(catalog);}
const catalogIds=new Set(catalog.flatMap(g=>g.items.map(i=>i.id)));
function text(v:unknown,max:number){if(typeof v!=='string'||!v.trim()||v.trim().length>max)throw new TypeError('Invalid text');return v.trim();}
function amount(v:unknown):number|null{
  if(v===null)return null;
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0)throw new TypeError('Invalid yen');
  return v;
}
function safe(v:number){if(!Number.isSafeInteger(v)||v<0)throw new TypeError('Unsafe total');return v;}
function sum(values:readonly (number|null)[]){
  const knownYen=values.reduce<number>((s,v)=>safe(s+(v??0)),0);
  const unknownCount=values.filter(v=>v===null).length;
  return {knownYen,unknownCount,totalYen:values.length>0&&unknownCount===0?knownYen:null};
}
export function calculateBudget(input:BudgetInput){
  if(!input||typeof input!=='object'||!Array.isArray(input.lines)||input.lines.length>200)throw new TypeError('Invalid budget');
  const title=text(input.title,200);
  if(input.taxBasis!=='EXCLUDING_TAX'&&input.taxBasis!=='INCLUDING_TAX')throw new TypeError('Invalid tax basis');
  const months=input.firstYearMonths;
  if(months!==null&&(!Number.isInteger(months)||months<0||months>12))throw new TypeError('Invalid months');
  const ids=new Set<string>();
  const lines=input.lines.map((l:BudgetLine)=>{
    if(!l||typeof l!=='object')throw new TypeError('Invalid line');
    const id=text(l.id,100);if(ids.has(id))throw new TypeError('Duplicate line ID');ids.add(id);
    if(l.catalogId!==null&&!catalogIds.has(l.catalogId))throw new TypeError('Unknown catalog item');
    return {id,catalogId:l.catalogId,name:text(l.name,200),initialYen:amount(l.initialYen),monthlyYen:amount(l.monthlyYen)};
  });
  const initial=sum(lines.map(l=>l.initialYen)),monthly=sum(lines.map(l=>l.monthlyYen));
  const firstYearYen=initial.totalYen===null||monthly.totalYen===null||months===null?null:safe(initial.totalYen+safe(monthly.totalYen*months));
  const annualRunningYen=monthly.totalYen===null?null:safe(monthly.totalYen*12);
  return {title,taxBasis:input.taxBasis,firstYearMonths:months,lines,initial,monthly,firstYearYen,annualRunningYen,
    kind:'BUDGET_ESTIMATE_NOT_QUOTE' as const};
}
