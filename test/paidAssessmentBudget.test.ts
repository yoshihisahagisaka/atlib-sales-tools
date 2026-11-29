import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateBudget,getBudgetCatalog,type BudgetInput} from '../src/domain/paidAssessmentBudget';
const sample:BudgetInput={title:'synthetic',taxBasis:'EXCLUDING_TAX',firstYearMonths:12,lines:[
  {id:'a',catalogId:'RESEARCH-01',name:'調査',initialYen:100000,monthlyYen:0},
  {id:'b',catalogId:null,name:'その他',initialYen:500000,monthlyYen:20000}]};
test('catalog has 7 groups and 34 unique items without prices',()=>{
  const c=getBudgetCatalog();assert.equal(c.length,7);
  const items=c.flatMap(g=>g.items);assert.equal(items.length,34);assert.equal(new Set(items.map(i=>i.id)).size,34);
  assert.ok(items.every(i=>Object.keys(i).length===2));c[0]!.items[0]!.name='changed';assert.notEqual(getBudgetCatalog()[0]!.items[0]!.name,'changed');
});
test('manual amounts sum separately and use explicit first-year months',()=>{
  const before=structuredClone(sample);const result=calculateBudget(sample);
  assert.equal(result.initial.totalYen,600000);assert.equal(result.monthly.totalYen,20000);
  assert.equal(result.firstYearYen,840000);assert.equal(result.annualRunningYen,240000);
  assert.equal(calculateBudget({...sample,firstYearMonths:3}).firstYearYen,660000);
  assert.equal(calculateBudget({...sample,firstYearMonths:null}).firstYearYen,null);
  assert.deepEqual(sample,before);
});
test('missing and zero are distinct, known subtotal is not a total',()=>{
  const r=calculateBudget({...sample,lines:[sample.lines[0]!,{...sample.lines[1]!,initialYen:null}]});
  assert.equal(r.initial.totalYen,null);assert.equal(r.initial.knownYen,100000);assert.equal(r.initial.unknownCount,1);
  assert.equal(r.monthly.totalYen,20000);assert.equal(r.firstYearYen,null);
  const z=calculateBudget({...sample,lines:[{...sample.lines[0]!,initialYen:0,monthlyYen:0}]});assert.equal(z.firstYearYen,0);
  assert.equal(calculateBudget({...sample,lines:[]}).initial.totalYen,null);
});
test('reject invalid amounts, duplicates, catalog IDs, months and overflow',()=>{
  const a=sample.lines[0]!;
  for(const v of [-1,1.2,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>calculateBudget({...sample,lines:[{...a,initialYen:v}]}));
  assert.throws(()=>calculateBudget({...sample,lines:[a,a]}));
  assert.throws(()=>calculateBudget({...sample,lines:[{...a,catalogId:'missing'}]}));
  assert.throws(()=>calculateBudget({...sample,firstYearMonths:13}));
  assert.throws(()=>calculateBudget({...sample,lines:[{...a,monthlyYen:Number.MAX_SAFE_INTEGER}]}));
});
