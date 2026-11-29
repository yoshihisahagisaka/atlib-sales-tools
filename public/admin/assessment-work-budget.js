'use strict';
const api='/api/admin/it-management-kaizen/work-budget';
const by=id=>document.getElementById(id);
let groups=[],next=1,revision=0,busy=false,dirty=false,saved=null,storageBusy=false;
const rows=new Map();
const fmt=value=>value===null?'未算定':value.toLocaleString('ja-JP')+'円';
function node(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
function numeric(input){if(input.value==='')return null;const n=Number(input.value);if(!Number.isSafeInteger(n)||n<0)throw Error('金額・月数は0以上の整数で入力してください。');return n;}
function resetTotals(){for(const id of ['initial','monthly','first','annual'])by(id).textContent='未集計';for(const id of ['initial-note','monthly-note'])by(id).textContent='';}
function changed(){dirty=true;revision++;resetTotals();by('error').textContent='';}
function field(parent,label,type,id,value,cssClass){
  const wrapper=node('div');if(cssClass)wrapper.className=cssClass;
  const l=node('label',label);l.htmlFor=id;const control=node('input');control.id=id;control.type=type;control.value=value;
  if(type==='number'){control.min='0';control.step='1';control.inputMode='numeric';}else{control.required=true;control.maxLength=200;}
  wrapper.append(l,control);parent.append(wrapper);return control;
}
function addLine(item,stored=null){
  if(rows.size>=200){by('error').textContent='費用項目は200件までです。';return;}
  const id=stored?.id||crypto.randomUUID();const row=node('div');row.className='budget-line';
  const name=field(row,'費用項目名','text',id+'-name',stored?.name??item?.name??'','line-name');
  const initial=field(row,'イニシャル（円）','number',id+'-initial','');
  const monthly=field(row,'ランニング（円/月）','number',id+'-monthly','');
  const remove=node('button','削除');remove.type='button';remove.addEventListener('click',()=>{rows.delete(id);row.remove();changed();});
  row.append(remove);by('lines').append(row);rows.set(id,{id,catalogId:stored?stored.catalogId:item?.id??null,name,initial,monthly});if(stored){initial.value=stored.initialYen??'';monthly.value=stored.monthlyYen??'';}changed();if(!stored)name.focus();
}
function fillItems(){by('item').replaceChildren();const group=groups.find(g=>g.id===by('group').value);for(const i of group?.items||[])by('item').add(new Option(i.name,i.id));}
async function request(url,opts){const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...opts});if(!response.ok){let message='HTTP '+response.status;try{message=(await response.json()).error||message;}catch{}throw Error(message);}return response.json();}
by('group').addEventListener('change',fillItems);
by('add').addEventListener('click',()=>{const item=groups.flatMap(g=>g.items).find(i=>i.id===by('item').value);if(item)addLine(item);});
by('other').addEventListener('click',()=>addLine(null));
by('budget').addEventListener('input',changed);
by('budget').addEventListener('change',changed);
by('budget').addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;busy=true;by('error').textContent='';resetTotals();const current=revision;
  try{
    const payload=collectInput();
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

function collectInput(){return {title:by('title').value,taxBasis:by('tax').value,firstYearMonths:numeric(by('months')),
  lines:[...rows.values()].map(r=>({id:r.id,catalogId:r.catalogId,name:r.name.value,initialYen:numeric(r.initial),monthlyYen:numeric(r.monthly)}))};}
function write(url,body){return request(url,{method:'POST',headers:{'Content-Type':'application/json','X-Assessment-Budget':'1'},body:JSON.stringify(body)});}
function loadInput(input){
  rows.clear();by('lines').replaceChildren();by('title').value=input.title;by('tax').value=input.taxBasis;by('months').value=input.firstYearMonths??'';
  for(const line of input.lines)addLine(null,line);
  changed();dirty=false;
}
function storageControls(disabled){
  for(const id of ['open-draft','new-draft','save-draft','duplicate-draft'])by(id).disabled=disabled;
  if(!disabled)by('duplicate-draft').disabled=!saved;
}
async function refreshList(){
  const data=await request(api+'/drafts');const list=by('saved-list');list.replaceChildren();
  list.add(new Option('選択してください',''));for(const d of data.drafts)list.add(new Option(d.title+'（v'+d.version+'）',d.id));
  list.value=saved?.id||'';
}
async function runStorage(fn){
  if(storageBusy)return;storageBusy=true;storageControls(true);
  try{await fn();}catch(e){by('draft-status').textContent='操作できません：'+e.message+'。入力は保持されています。';}
  finally{storageBusy=false;storageControls(false);}
}
function discard(){return !dirty||window.confirm('未保存の変更を破棄して切り替えますか？');}
by('open-draft').addEventListener('click',()=>runStorage(async()=>{
  const id=by('saved-list').value;if(!id||!discard())return;const current=revision;
  const data=await request(api+'/drafts/'+encodeURIComponent(id));
  if(current!==revision){by('draft-status').textContent='入力が変わったため切替を中止しました。';return;}
  saved=data.saved;loadInput(saved.input);by('draft-status').textContent='保存版 v'+saved.version+' を開きました。';
}));
by('new-draft').addEventListener('click',()=>runStorage(async()=>{
  if(!discard())return;saved=null;loadInput({title:'概算投資予算',taxBasis:'EXCLUDING_TAX',firstYearMonths:null,lines:[]});
  by('saved-list').value='';by('draft-status').textContent='新規見積もり';
}));
by('save-draft').addEventListener('click',()=>runStorage(async()=>{
  const current=revision,input=collectInput();
  const data=saved?await write(api+'/drafts/'+encodeURIComponent(saved.id)+'/revisions',{expectedVersion:saved.version,input}):await write(api+'/drafts',input);
  saved=data.saved;if(current===revision)dirty=false;
  by('draft-status').textContent='保存済み v'+saved.version+(dirty?'（未保存変更あり）':'');
  await refreshList();
}));
by('duplicate-draft').addEventListener('click',()=>runStorage(async()=>{
  if(!saved||dirty){by('draft-status').textContent='先に下書きを保存してください。';return;}
  const title=window.prompt('複製先の計画名',saved.input.title+'（複製）');if(title===null)return;
  const current=revision;const data=await write(api+'/drafts/'+encodeURIComponent(saved.id)+'/duplicate',{expectedVersion:saved.version,title});
  if(current!==revision){await refreshList();by('draft-status').textContent='複製は保存されました。編集中の内容は保持しています。';return;}
  saved=data.saved;loadInput(saved.input);by('draft-status').textContent='複製を作成しました（v1）。';await refreshList();
}));
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});

(async()=>{try{const data=await request(api+'/catalog');groups=data.groups;for(const g of groups)by('group').add(new Option(g.label,g.id));fillItems();by('budget').hidden=false;by('status').textContent='費用項目を選択してください。';if(data.persistenceEnabled){by('draft-panel').hidden=false;by('draft-actions').hidden=false;storageControls(false);try{await refreshList();}catch(e){by('draft-status').textContent='保存済み一覧を取得できません：'+e.message;}}}catch(error){by('status').textContent='概算予算機能を利用できません：'+error.message;}})();
