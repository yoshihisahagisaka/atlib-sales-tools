'use strict';
const api='/api/admin/it-management-kaizen/work-budget';
const by=id=>document.getElementById(id);
let groups=[],next=1,revision=0,busy=false;
const rows=new Map();
const fmt=value=>value===null?'未算定':value.toLocaleString('ja-JP')+'円';
function node(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
function numeric(input){if(input.value==='')return null;const n=Number(input.value);if(!Number.isSafeInteger(n)||n<0)throw Error('金額・月数は0以上の整数で入力してください。');return n;}
function resetTotals(){for(const id of ['initial','monthly','first','annual'])by(id).textContent='未集計';for(const id of ['initial-note','monthly-note'])by(id).textContent='';}
function changed(){revision++;resetTotals();by('error').textContent='';}
function field(parent,label,type,id,value,cssClass){
  const wrapper=node('div');if(cssClass)wrapper.className=cssClass;
  const l=node('label',label);l.htmlFor=id;const control=node('input');control.id=id;control.type=type;control.value=value;
  if(type==='number'){control.min='0';control.step='1';control.inputMode='numeric';}else{control.required=true;control.maxLength=200;}
  wrapper.append(l,control);parent.append(wrapper);return control;
}
function addLine(item){
  if(rows.size>=200){by('error').textContent='費用項目は200件までです。';return;}
  const id='line-'+next++;const row=node('div');row.className='budget-line';
  const name=field(row,'費用項目名','text',id+'-name',item?.name||'','line-name');
  const initial=field(row,'イニシャル（円）','number',id+'-initial','');
  const monthly=field(row,'ランニング（円/月）','number',id+'-monthly','');
  const remove=node('button','削除');remove.type='button';remove.addEventListener('click',()=>{rows.delete(id);row.remove();changed();});
  row.append(remove);by('lines').append(row);rows.set(id,{id,catalogId:item?.id??null,name,initial,monthly});changed();name.focus();
}
function fillItems(){by('item').replaceChildren();const group=groups.find(g=>g.id===by('group').value);for(const i of group?.items||[])by('item').add(new Option(i.name,i.id));}
async function request(url,opts){const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...opts});if(!response.ok)throw Error('HTTP '+response.status);return response.json();}
by('group').addEventListener('change',fillItems);
by('add').addEventListener('click',()=>{const item=groups.flatMap(g=>g.items).find(i=>i.id===by('item').value);if(item)addLine(item);});
by('other').addEventListener('click',()=>addLine(null));
by('budget').addEventListener('input',changed);
by('budget').addEventListener('change',changed);
by('budget').addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;busy=true;by('error').textContent='';resetTotals();const current=revision;
  try{
    const payload={title:by('title').value,taxBasis:by('tax').value,firstYearMonths:numeric(by('months')),
      lines:[...rows.values()].map(r=>({id:r.id,catalogId:r.catalogId,name:r.name.value,initialYen:numeric(r.initial),monthlyYen:numeric(r.monthly)}))};
    const {budget}=await request(api+'/calculate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    if(current!==revision)return;
    for(const key of ['initial','monthly']){
      const total=budget[key];by(key).textContent=fmt(total.totalYen);
      by(key+'-note').textContent=total.unknownCount?'入力済み小計 '+fmt(total.knownYen)+'／未算定 '+total.unknownCount+'件':'';
    }
    by('first').textContent=fmt(budget.firstYearYen);by('annual').textContent=fmt(budget.annualRunningYen);
  }catch(error){if(current===revision)by('error').textContent='集計できません：'+error.message;}
  finally{busy=false;}
});
(async()=>{try{const data=await request(api+'/catalog');groups=data.groups;for(const g of groups)by('group').add(new Option(g.label,g.id));fillItems();by('budget').hidden=false;by('status').textContent='費用項目を選択してください。';}catch(error){by('status').textContent='概算予算機能を利用できません：'+error.message;}})();
