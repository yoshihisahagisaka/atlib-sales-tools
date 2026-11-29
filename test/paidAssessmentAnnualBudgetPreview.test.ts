import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAnnualBudgetPreview,type AnnualBudgetPreviewInput} from '../src/domain/paidAssessmentAnnualBudgetPreview';
const sample:AnnualBudgetPreviewInput={options:[
  {id:'a',timing:'EARLY',initialYen:400000,monthlyYen:20000,taxBasis:'EXCLUDING_TAX',basis:'synthetic estimate'},
  {id:'b',timing:'YEAR_2',initialYen:300000,monthlyYen:10000,taxBasis:'EXCLUDING_TAX',basis:'synthetic estimate'},
],scenarios:[{id:'s',title:'Option A',sharedCostsReviewed:true,allocations:[
  {optionId:'a',runningMonths:[6,12,12]},{optionId:'b',runningMonths:[0,3,12]}
]}]};
const calc=(v=sample)=>buildAnnualBudgetPreview(v).scenarios[0]!;
test('early is year one; initial only once; explicit recurring months and scenario isolation',()=>{
  const before=structuredClone(sample);
  const a=calc();
  assert.deepEqual(a.years.map(y=>y.annual?.totalYen),[520000,570000,360000]);
  assert.equal(a.threeYearYen,1450000);assert.deepEqual(a.issues,[]);
  assert.deepEqual(sample,before);
  const all=buildAnnualBudgetPreview({...sample,scenarios:[sample.scenarios[0]!,{id:'other',title:'Other',sharedCostsReviewed:true,allocations:[{optionId:'b',runningMonths:[0,0,0]}]}]});
  assert.equal(all.scenarios[1]!.threeYearYen,300000);assert.equal(all.scenarios[0]!.threeYearYen,1450000);
});
test('unknown periods and costs preserve known annual components without inventing totals',()=>{
  const a=calc({...sample,options:[{...sample.options[0]!,initialYen:null},sample.options[1]!],
    scenarios:[{...sample.scenarios[0]!,allocations:[{optionId:'a',runningMonths:[6,null,12]},{optionId:'b',runningMonths:[0,3,12]}]}]});
  assert.equal(a.years[0]!.annual?.totalYen,null);assert.equal(a.years[0]!.annual?.knownYen,120000);
  assert.equal(a.years[1]!.annual?.totalYen,null);assert.equal(a.threeYearYen,null);
  assert.ok(a.issues.includes('RUNNING_PERIOD_UNCONFIRMED'));assert.ok(a.issues.includes('COST_UNKNOWN'));
});
test('zero stays zero; unplaced options never imply a free plan',()=>{
  const a=calc({options:[{...sample.options[0]!,initialYen:0,monthlyYen:0}],scenarios:[{id:'s',title:'s',sharedCostsReviewed:true,allocations:[{optionId:'a',runningMonths:[null,null,null]}]}]});
  assert.equal(a.threeYearYen,0);
  const b=calc({...sample,options:[{...sample.options[0]!,timing:null},sample.options[1]!]});
  assert.equal(b.threeYearYen,null);assert.ok(b.issues.includes('TIMING_UNASSIGNED'));
});
test('mixed tax is not summed and unresolved shared costs and basis are flagged',()=>{
  const a=calc({...sample,options:[{...sample.options[0]!,basis:''},{...sample.options[1]!,taxBasis:'INCLUDING_TAX'}],
    scenarios:[{...sample.scenarios[0]!,sharedCostsReviewed:false}]});
  assert.equal(a.threeYearYen,null);assert.equal(a.taxBasis,null);assert.equal(a.years[0]!.annual,null);
  assert.ok(a.issues.includes('MIXED_TAX_BASIS'));assert.ok(a.issues.includes('SHARED_COSTS_UNCONFIRMED'));assert.ok(a.issues.includes('COST_BASIS_UNCONFIRMED'));
});
test('reject duplicate/foreign options, invalid months and unsafe totals',()=>{
  const s=sample.scenarios[0]!,a=s.allocations[0]!;
  for(const allocations of [[a,a],[{...a,optionId:'unknown'}],[{optionId:'b',runningMonths:[1,0,0] as [number,number,number]}],[{...a,runningMonths:[13,0,0] as [number,number,number]}]])
    assert.throws(()=>calc({...sample,scenarios:[{...s,allocations}]}));
  assert.throws(()=>calc({...sample,options:[sample.options[0]!,sample.options[0]!]}));
  assert.throws(()=>calc({...sample,options:[{...sample.options[0]!,monthlyYen:Number.MAX_SAFE_INTEGER},sample.options[1]!]}));
});
