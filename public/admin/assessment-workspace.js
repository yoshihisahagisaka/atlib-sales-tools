'use strict';
const base='/api/admin/it-management-kaizen';
const by=id=>document.getElementById(id);
const caseId=new URLSearchParams(location.search).get('caseId')||'';
const areaLabels={TECHNOLOGY:'技術',OPERATION:'運用',MANAGEMENT:'管理'};
const lensLabels={ELIMINATE:'なくす',AUTOMATE:'自動化する',STANDARDIZE:'標準化する',DELEGATE:'任せる',RETAIN:'残す',ORGANIZE:'整える'};
const timingLabels={EARLY:'早期着手',YEAR_1:'1年目',YEAR_2:'2年目',YEAR_3:'3年目'};
const fieldLabels={title:'改善案の名称',description:'提案文言',expectedChange:'期待する変化',verificationApproach:'効果確認方法',conditions:'実現条件・確認事項',risks:'リスク・対応'};
const stateLabels={VERIFIED_REFERENCE:'確認済み参照',UNVERIFIED_STATEMENT:'未検証の申告',UNKNOWN:'未確認'};
let context=null,themeRows=[],themeMap=new Map(),drafts=[],next=1,dirty=false,themeSequence=0,editSequence=0,version=0,saving=false;
const path=()=>base+'/workspace/'+encodeURIComponent(caseId);
function el(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
function button(text,fn){const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b;}
function select(entries,value=''){const s=el('select');for(const [k,v] of entries)s.add(new Option(v,k));s.value=value;return s;}
function field(parent,label,type,value='',options={}){
  const wrap=el('label',label);const input=type==='textarea'?el('textarea'):el('input');
  if(type!=='textarea')input.type=type;else input.rows=options.rows||3;
  input.value=value??'';if(type==='number'){input.min='0';input.step='1';input.inputMode='numeric';}
  if(options.maxLength)input.maxLength=options.maxLength;
  wrap.append(input);parent.append(wrap);return input;
}
function selectField(parent,label,entries,value){const w=el('label',label);const s=select(entries,value);s.setAttribute('aria-label',label);w.append(s);parent.append(w);return s;}
function mark(){dirty=true;editSequence++;renderPlan();}
function money(v){return v===null?'未算定':v.toLocaleString('ja-JP')+'円';}
function numberOrNull(input){if(input.value==='')return null;const n=Number(input.value);if(!Number.isSafeInteger(n)||n<0)throw Error('金額は0以上の整数で入力してください。');return n;}
async function request(url,options){const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...options});
  let data;try{data=await response.json();}catch{throw Error('HTTP '+response.status);}
  if(!response.ok)throw Error(data.error||'HTTP '+response.status);return data;
}
function post(url,data){return request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});}
function setOptions(s,entries){s.replaceChildren();for(const [k,v] of entries)s.add(new Option(v,k));}
function renderSources(){
  by('future').textContent='目指す未来：'+context.preparation.future.statement;
  const all=[...context.preparation.confirmed,...context.preparation.toConfirm,...context.preparation.unknownWithoutAction];
  for(const item of all){
    const box=el('div');box.className='work-source';
    box.append(el('strong',item.topic),el('p',(stateLabels[item.state]||item.state)+' / '+(areaLabels[item.area]||item.area)),el('p',item.purpose));
    if(item.confirmation)box.append(el('p','確認事項：'+item.confirmation.question));
    const s=selectField(box,'関連する改善対象',[['','未分類'],...context.targets.map(t=>[t.key,t.label])],'');
    s.addEventListener('change',()=>{dirty=true;editSequence++;themeSequence++;themeMap.clear();by('themes').replaceChildren();renderPatterns();});
    themeRows.push({id:item.id,select:s});by('source-items').append(box);
  }
  if(!all.length)by('source-items').append(el('p','選択された確認対象はありません。改善対象を手動で選択できます。'));
}
async function organize(){
  const sequence=++themeSequence;by('theme-error').textContent='';by('organize').disabled=true;
  try{
    const links=themeRows.filter(r=>r.select.value).map(r=>({preparationItemId:r.id,targetKey:r.select.value}));
    const data=await post(path()+'/themes',{selectionId:context.selection.id,selectionVersion:context.selection.version,links});
    if(sequence!==themeSequence)return;
    themeMap=new Map(data.themes.map(t=>[t.targetKey,t]));by('themes').replaceChildren();
    for(const t of data.themes){const b=button(t.label+'（'+t.items.length+'件）',()=>{by('target').value=t.targetKey;renderPatterns();});by('themes').append(b);}
    if(!data.themes.length)by('themes').append(el('p','対応を選択した確認対象がありません。'));
    renderPatterns();
  }catch(e){if(sequence===themeSequence){by('theme-error').textContent=e.message==='PREPARATION_STALE'?'準備情報が更新されています。編集中の内容を確認し、画面を再読込してください。':'テーマを整理できません：'+e.message;}}
  finally{by('organize').disabled=false;}
}
function renderPatterns(){
  const target=by('target').value,area=by('area').value,lens=by('lens').value;
  const theme=themeMap.get(target);
  by('target-context').textContent=theme?'関連する確認対象：'+theme.items.map(i=>i.topic).join('、'):'確認対象との対応は未設定です。';
  by('patterns').replaceChildren();
  const list=context.patterns.filter(p=>p.targetKey===target&&(!area||p.area===area)&&(!lens||p.lenses.includes(lens)));
  for(const p of list){const box=el('div');box.className='work-pattern';
    box.append(el('strong',p.text.title),el('p',areaLabels[p.area]+' × '+p.lenses.map(l=>lensLabels[l]).join('・')),button('選択して編集',()=>addDraft(p)));
    by('patterns').append(box);}
  by('pattern-status').textContent=list.length?'':'該当するレビュー済みパターンはありません。「その他」で作成できます。';
}
function addDraft(pattern,saved){
  if(drafts.length>=100){by('pattern-status').textContent='改善案は100件までです。';return;}
  const target=saved?.targetKey||by('target').value;
  const box=el('article');box.className='work-draft';
  const heading=el('h3',pattern?.text.title||'自由入力の改善案');box.append(heading);
  const targetLabel=context.targets.find(t=>t.key===target)?.label||target;
  box.append(el('p',targetLabel+' / '+(pattern?pattern.id+' v'+pattern.revision:'標準パターンなし')));
  if(pattern){const g=el('p','判断ポイント：'+pattern.guidance);g.className='work-guidance';box.append(g);}
  const grid=el('div');grid.className='work-grid';box.append(grid);
  const area=selectField(grid,'改善領域',[['','選択'],...Object.entries(areaLabels)],pattern?.area||by('area').value);
  const lens=selectField(grid,'主な改善視点',[['','選択'],...Object.entries(lensLabels)],pattern?.lenses[0]||by('lens').value);
  const timing=selectField(grid,'着手時期',[['','未配置'],...Object.entries(timingLabels)],'');
  const fields={};
  fields.title=field(box,fieldLabels.title,'text',pattern?.text.title||'',{maxLength:200});
  fields.description=field(box,fieldLabels.description,'textarea',pattern?.text.description||'');
  const details=el('details');details.append(el('summary','期待する変化・実現条件・効果確認など'));box.append(details);
  for(const key of ['expectedChange','verificationApproach','conditions','risks'])fields[key]=field(details,fieldLabels[key],'textarea',pattern?.text[key]||'');
  const why=field(details,'顧客固有の採用理由（根拠確認が必要）','textarea','');
  if(pattern)details.append(el('p','主な投資対象：'+pattern.investmentTargets));
  const cost=el('div');cost.className='work-grid';box.append(cost);
  const initial=field(cost,'概算イニシャル（円）','number','');
  const monthly=field(cost,'概算ランニング（円/月）','number','');
  const tax=selectField(cost,'税区分',[['EXCLUDING_TAX','税別'],['INCLUDING_TAX','税込']],'EXCLUDING_TAX');
  const basis=field(box,'算定条件・確認事項（任意）','textarea','',{rows:2});
  const d={id:saved?.id||crypto.randomUUID(),target,patternRef:pattern?{id:pattern.id,revision:pattern.revision}:null,area,lens,timing,fields,why,initial,monthly,tax,basis,box};
  if(saved){
    area.value=saved.area??'';lens.value=saved.lens??'';timing.value=saved.timing??'';
    for(const key of Object.keys(fields))fields[key].value=saved.text[key];
    why.value=saved.why;initial.value=saved.initialYen??'';monthly.value=saved.monthlyYen??'';
    tax.value=saved.taxBasis;basis.value=saved.basis;heading.textContent=fields.title.value||'自由入力の改善案';
  }
  drafts.push(d);addCalculator(d,saved?.budgetLines||[]);
  box.append(button('この改善案を削除',()=>{if(window.confirm('この未保存の改善案を削除しますか？')){drafts=drafts.filter(x=>x!==d);box.remove();mark();}}));
  box.addEventListener('input',()=>{heading.textContent=fields.title.value||'自由入力の改善案';mark();});
  box.addEventListener('change',mark);
  by('drafts').append(box);mark();if(!saved)fields.title.focus();
}
function addCalculator(d,savedLines){
  const details=el('details');details.append(el('summary','簡易見積もりで費用を計算する'));
  const group=selectField(details,'費用分類',context.budgetCatalog.map(g=>[g.id,g.label]),context.budgetCatalog[0]?.id||'');
  const item=selectField(details,'費用項目',[],'');
  function refresh(){const g=context.budgetCatalog.find(x=>x.id===group.value);setOptions(item,(g?.items||[]).map(i=>[i.id,i.name]));}
  group.addEventListener('change',refresh);refresh();
  const lineArea=el('div'),result=el('p'),rows=[];let rev=0,computed=null,busy=false;
  const invalidate=()=>{rev++;computed=null;apply.disabled=true;result.textContent='未集計';};
  function add(i,saved){
    if(rows.length>=200){result.textContent='費用項目は200件までです。';return;}
    const row=el('div');row.className='work-cost-row';
    const name=field(row,'項目名','text',i?.name||'');
    const initial=field(row,'初期（円）','number','');
    const monthly=field(row,'月額（円）','number','');
    const line={id:saved?.id||crypto.randomUUID(),catalogId:saved?saved.catalogId:i?.id??null,name,initial,monthly};
    if(saved){name.value=saved.name;initial.value=saved.initialYen??'';monthly.value=saved.monthlyYen??'';}
    rows.push(line);row.append(button('削除',()=>{rows.splice(rows.indexOf(line),1);row.remove();invalidate();mark();}));
    lineArea.append(row);invalidate();mark();
  }
  const actions=el('div');actions.className='work-actions';
  actions.append(button('追加',()=>add(context.budgetCatalog.flatMap(g=>g.items).find(x=>x.id===item.value))),button('その他',()=>add(null)));
  details.append(actions,lineArea,result);
  const calc=button('集計',async()=>{
    if(busy)return;busy=true;calc.disabled=true;computed=null;apply.disabled=true;result.textContent='集計中';
    const current=rev,tax=d.tax.value;
    try{
      const data=await post(base+'/work-budget/calculate',{title:d.fields.title.value||'概算投資予算',taxBasis:tax,firstYearMonths:null,
        lines:rows.map(r=>({id:r.id,catalogId:r.catalogId,name:r.name.value,initialYen:numberOrNull(r.initial),monthlyYen:numberOrNull(r.monthly)}))});
      if(current!==rev||tax!==d.tax.value)return;
      computed=data.budget;result.textContent='初期 '+money(computed.initial.totalYen)+' / 月額 '+money(computed.monthly.totalYen);
      apply.disabled=computed.initial.totalYen===null||computed.monthly.totalYen===null;
    }catch(e){if(current===rev)result.textContent='集計できません：'+e.message;}finally{busy=false;calc.disabled=false;}
  });
  const apply=button('合計を改善案に反映',()=>{
    if(!computed||computed.taxBasis!==d.tax.value||computed.initial.totalYen===null||computed.monthly.totalYen===null)return;
    if((d.initial.value!==''||d.monthly.value!=='')&&!window.confirm('入力済みの概算費用を集計値で置き換えますか？'))return;
    d.initial.value=String(computed.initial.totalYen);d.monthly.value=String(computed.monthly.totalYen);mark();
    result.textContent+='（反映済み・未保存）';
  });apply.disabled=true;
  details.append(calc,apply);lineArea.addEventListener('input',invalidate);d.tax.addEventListener('change',invalidate);
  d.box.append(details);
  d.budgetRows=rows;
  for(const saved of savedLines)add(null,saved);
}
function renderPlan(){
  by('plan').replaceChildren();
  for(const key of ['EARLY','YEAR_1','YEAR_2','YEAR_3','']){
    const box=el('section');box.className='work-period';
    box.append(el('h3',key==='EARLY'?'1年目｜早期着手':key==='YEAR_1'?'1年目｜その他の活動':timingLabels[key]||'未配置'));
    const list=el('ul');
    for(const d of drafts.filter(x=>x.timing.value===key)){
      let cost;
      try{cost='初期 '+money(numberOrNull(d.initial))+' / 月額 '+money(numberOrNull(d.monthly));}
      catch{cost='金額要確認';}
      list.append(el('li',(d.fields.title.value||'名称未入力')+' — '+cost+'（'+(d.tax.value==='INCLUDING_TAX'?'税込':'税別')+'）'));
    }
    if(list.children.length)box.append(list);else box.append(el('p','該当なし'));
    by('plan').append(box);
  }
}
function snapshot(){
  return {
    links:themeRows.filter(r=>r.select.value).map(r=>({preparationItemId:r.id,targetKey:r.select.value})),
    options:drafts.map(d=>({id:d.id,targetKey:d.target,patternRef:d.patternRef,area:d.area.value||null,lens:d.lens.value||null,
      timing:d.timing.value||null,text:Object.fromEntries(Object.entries(d.fields).map(([k,v])=>[k,v.value])),
      why:d.why.value,initialYen:numberOrNull(d.initial),monthlyYen:numberOrNull(d.monthly),taxBasis:d.tax.value,basis:d.basis.value,
      budgetLines:d.budgetRows.map(r=>({id:r.id,catalogId:r.catalogId,name:r.name.value,initialYen:numberOrNull(r.initial),monthlyYen:numberOrNull(r.monthly)}))}))
  };
}
async function restore(){
  const data=await request(path()+'/draft');
  if(!data.saved)return;
  const saved=data.saved;
  if(saved.selectionId!==context.selection.id||saved.selectionVersion!==context.selection.version)throw Error('WORKSPACE_SOURCE_STALE');
  for(const link of saved.snapshot.draft.links){
    const row=themeRows.find(r=>r.id===link.preparationItemId);
    if(!row)throw Error('WORKSPACE_SOURCE_STALE');
    row.select.value=link.targetKey;
  }
  for(const option of saved.snapshot.draft.options){
    const pattern=option.patternRef?saved.snapshot.patterns.find(p=>p.id===option.patternRef.id&&p.revision===option.patternRef.revision):null;
    if(option.patternRef&&!pattern)throw Error('WORKSPACE_INTEGRITY_MISMATCH');
    addDraft(pattern,option);
  }
  if(saved.snapshot.draft.links.length)await organize();
  version=saved.version;dirty=false;
  by('save-status').textContent='保存済み v'+version;
}
async function save(){
  if(!context?.persistenceEnabled||saving)return;
  saving=true;by('save').disabled=true;
  const sequence=editSequence;by('save-status').textContent='保存中';
  try{
    const payload={selectionId:context.selection.id,selectionVersion:context.selection.version,expectedVersion:version,draft:snapshot()};
    const result=await request(path()+'/draft',{method:'POST',headers:{'Content-Type':'application/json','X-Assessment-Workspace':'1'},body:JSON.stringify(payload)});
    version=result.saved.version;
    if(sequence===editSequence)dirty=false;
    by('save-status').textContent='保存済み v'+version+(dirty?'（保存後の未保存変更あり）':'');
  }catch(e){by('save-status').textContent='保存できません：'+e.message+'。入力内容は保持しています。';}
  finally{saving=false;by('save').disabled=false;}
}
by('save').addEventListener('click',save);
by('organize').addEventListener('click',organize);
for(const id of ['target','area','lens'])by(id).addEventListener('change',renderPatterns);
by('other').addEventListener('click',()=>addDraft(null));
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
(async()=>{
  if(!caseId){by('status').textContent='案件IDがありません。Assessment準備済みの案件から開いてください。';return;}
  try{
    context=await request(path()+'/context');
    setOptions(by('target'),context.targets.map(t=>[t.key,t.label]));
    setOptions(by('area'),[['','すべて'],...Object.entries(areaLabels)]);
    setOptions(by('lens'),[['','すべて'],...Object.entries(lensLabels)]);
    renderSources();
    if(context.persistenceEnabled){await restore();by('save').hidden=false;by('warning').textContent='内部検討用の下書きです。保存は顧客決定・ACT承認・納品を意味しません。';}
    renderPatterns();renderPlan();by('workspace').hidden=false;
    by('status').textContent='準備情報 v'+context.selection.version+'｜内部検討用'+(context.persistenceEnabled?'':'・未保存');
  }catch(e){by('status').textContent='改善設計を開始できません：'+e.message;}
})();
