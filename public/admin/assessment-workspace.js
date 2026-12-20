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
const stageSections={collect:['work-collect'],design:['work-design'],plan:['work-plan','work-scenarios'],output:['work-review','work-output']};
let activeStage='collect',selectedOption=null,selectedScenario=null,targetExplicit=false;
function showStage(stage){
  if(!stageSections[stage])return;
  activeStage=stage;
  for(const [key,ids] of Object.entries(stageSections))for(const id of ids)by(id).hidden=key!==stage;
  for(const b of document.querySelectorAll('[data-stage]'))b.setAttribute('aria-pressed',String(b.dataset.stage===stage));
}
function renderWorkSummary(){
  if(!context)return;
  const count=collectResearchNotes().filter(n=>n.progress==='ORGANIZED').length;
  by('work-counts').textContent='収集整理 '+count+'/'+themeRows.length+'件 ｜ 改善案 '+drafts.length+'件 ｜ シナリオ '+scenarioCards.length+'件';
  by('draft-count').textContent='選択中の改善対象：'+drafts.filter(d=>d.target===by('target').value).length+'件（全'+drafts.length+'件）';
  if(!saving)by('save-status').textContent=dirty?'未保存の変更あり（保存版 v'+version+'）':version?'保存済み v'+version:'未保存';
}
function refreshDraftList(){
  const target=by('target').value;
  for(const d of drafts){
    d.box.hidden=d.target!==target;
    if(!d.editor)continue;
    d.summary.textContent=(d.fields.title.value||'名称未入力')+' ｜ '+(timingLabels[d.timing.value]||'未配置')+' ｜ 初期 '+(d.initial.value===''?'未算定':d.initial.value+'円')+' / 月額 '+(d.monthly.value===''?'未算定':d.monthly.value+'円');
    d.editor.hidden=selectedOption!==d.id;
    d.summary.setAttribute('aria-expanded',String(!d.editor.hidden));
  }
  renderWorkSummary();
}
function compactEditor(entry,kind){
  const editor=el('div');editor.className='work-editor';
  while(entry.box.firstChild)editor.append(entry.box.firstChild);
  const summary=button('',()=>{
    if(kind==='option'){selectedOption=selectedOption===entry.id?null:entry.id;refreshDraftList();}
    else{selectedScenario=selectedScenario===entry.id?null:entry.id;refreshScenarios();}
  });
  summary.className='work-card-summary';editor.id='editor-'+entry.id;summary.setAttribute('aria-controls',editor.id);
  entry.box.append(summary,editor);entry.editor=editor;entry.summary=summary;
}
function refreshScenarios(){
  for(const s of scenarioCards){if(!s.editor)continue;s.summary.textContent=(s.title.value||'名称未入力')+' ｜ '+[...s.rows.values()].filter(r=>r.checkbox.checked).length+'件の改善案';s.editor.hidden=selectedScenario!==s.id;s.summary.setAttribute('aria-expanded',String(!s.editor.hidden));}
  renderWorkSummary();
}
function chooseTarget(value){by('target').value=value;targetExplicit=true;dirty=true;editSequence++;if(!drafts.some(d=>d.id===selectedOption&&d.target===value))selectedOption=drafts.find(d=>d.target===value)?.id??null;invalidateReview();renderPatterns();}
function mark(){dirty=true;editSequence++;renderPlan();syncScenarioOptions();invalidateComparison(true);invalidateReview();refreshDraftList();refreshScenarios();}
function money(v){return v===null?'未算定':v.toLocaleString('ja-JP')+'円';}
function numberOrNull(input){if(input.value==='')return null;const n=Number(input.value);if(!Number.isSafeInteger(n)||n<0)throw Error('金額は0以上の整数で入力してください。');return n;}
async function request(url,options){const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...options});
  let data;try{data=await response.json();}catch{throw Error('HTTP '+response.status);}
  if(!response.ok)throw Error(data.error||'HTTP '+response.status);return data;
}
function post(url,data){return request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});}
function setOptions(s,entries){s.replaceChildren();for(const [k,v] of entries)s.add(new Option(v,k));}
let researchDataPresent=false;
const researchProgressLabels={NOT_STARTED:'未着手',COLLECTING:'収集中',ORGANIZED:'整理済み（事実確認とは別）'};
function researchChanged(){
  researchDataPresent=true;dirty=true;editSequence++;invalidateReview();
  if(context){renderResearchContext();renderWorkSummary();}
}
function collectResearchNotes(){
  return themeRows.map(r=>({preparationItemId:r.id,progress:r.progress.value,summary:r.summary.value,
    referenceNote:r.referenceNote.value,gapMemo:r.gapMemo.value,nextCheck:r.nextCheck.value}))
    .filter(n=>n.progress!=='NOT_STARTED'||[n.summary,n.referenceNote,n.gapMemo,n.nextCheck].some(v=>v!==''));
}
function renderResearchContext(){
  const root=by('research-context');root.replaceChildren();
  const rows=themeRows.filter(r=>r.select.value===by('target').value);
  for(const r of rows){
    const box=el('div');box.className='work-source';
    box.append(el('strong',r.topic),el('p','収集作業：'+researchProgressLabels[r.progress.value]+' ／ 元情報：'+(stateLabels[r.state]||r.state)));
    for(const [title,value] of [['収集内容',r.summary.value],['資料の参照先',r.referenceNote.value],['GAP検討メモ',r.gapMemo.value],['残る確認事項',r.nextCheck.value]]){
      if(value.trim())box.append(el('p',title+'：'+value));
    }
    root.append(box);
  }
}
function renderSources(){
  by('future').textContent='目指す未来：'+context.preparation.future.statement;
  const all=[...context.preparation.confirmed,...context.preparation.toConfirm,...context.preparation.unknownWithoutAction];
  for(const item of all){
    const box=el('div');box.className='work-source';
    box.append(el('strong',item.topic),el('p',(stateLabels[item.state]||item.state)+' / '+(areaLabels[item.area]||item.area)),el('p',item.purpose));
    if(item.confirmation)box.append(el('p','確認事項：'+item.confirmation.question));
    const s=selectField(box,'関連する改善対象',[['','未分類'],...context.targets.map(t=>[t.key,t.label])],'');
    s.addEventListener('change',()=>{dirty=true;editSequence++;invalidateReview();themeSequence++;themeMap.clear();by('themes').replaceChildren();renderPatterns();});
    const details=el('details');details.append(el('summary','収集・確認メモ（内部作業用）'));box.append(details);
    const progress=selectField(details,'収集作業の進捗',Object.entries(researchProgressLabels),'NOT_STARTED');
    const summary=field(details,'収集内容・ヒアリング要旨','textarea','',{rows:3,maxLength:4000});
    const referenceNote=field(details,'資料名・保管場所・参照先（機密情報は入力しない）','text','',{maxLength:1000});
    const gapMemo=field(details,'GAP・改善の検討メモ','textarea','',{rows:3,maxLength:4000});
    const nextCheck=field(details,'残る確認事項','textarea','',{rows:2,maxLength:4000});
    details.addEventListener('input',researchChanged);details.addEventListener('change',researchChanged);
    themeRows.push({id:item.id,topic:item.topic,state:item.state,select:s,progress,summary,referenceNote,gapMemo,nextCheck});
    by('source-items').append(box);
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
    for(const t of data.themes){const b=button(t.label+'（'+t.items.length+'件）',()=>{chooseTarget(t.targetKey);showStage('design');});by('themes').append(b);}
    if(!data.themes.length)by('themes').append(el('p','対応を選択した確認対象がありません。'));
    renderPatterns();
  }catch(e){if(sequence===themeSequence){by('theme-error').textContent=e.message==='PREPARATION_STALE'?'準備情報が更新されています。編集中の内容を確認し、画面を再読込してください。':'テーマを整理できません：'+e.message;}}
  finally{by('organize').disabled=false;}
}
function renderPatterns(){
  const target=by('target').value,area=by('area').value,lens=by('lens').value;
  const theme=themeMap.get(target);
  by('target-context').textContent=theme?'関連する確認対象：'+theme.items.map(i=>i.topic).join('、'):'確認対象との対応は未設定です。';
  renderResearchContext();
  refreshDraftList();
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
  drafts.push(d);addCalculator(d,saved?.budgetLines||[]);addOptionAnalysis(d);
  box.append(button('この改善案を削除',()=>{if(window.confirm('この未保存の改善案を削除しますか？')){drafts=drafts.filter(x=>x!==d);box.remove();mark();}}));
  box.addEventListener('input',()=>{heading.textContent=fields.title.value||'自由入力の改善案';mark();});
  box.addEventListener('change',mark);
  compactEditor(d,'option');if(!saved||selectedOption===null)selectedOption=d.id;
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
  const transfer=el('details');transfer.append(el('summary','保存済みの単独見積もりを取り込む'));
  const help=el('p','本人が保存した見積もりから費用明細・初期／月額合計・税区分をコピーします。発生月数はシナリオで別途設定します。元の見積もりとは連動しません。');
  transfer.append(help);
  const picker=selectField(transfer,'保存済み見積もり',[['','一覧を取得してください']],'');
  const status=el('p');status.setAttribute('role','status');let entries=[],importBusy=false;
  const load=button('保存済み一覧を取得',async()=>{
    if(importBusy)return;
    importBusy=true;load.disabled=true;copy.disabled=true;status.textContent='読込中';
    try{
      const data=await request(base+'/work-budget/drafts');
      entries=data.drafts;setOptions(picker,[['','選択してください'],...entries.map(x=>[x.id,x.title+'（v'+x.version+'）'])]);
      status.textContent=entries.length?'見積もりを選択してください。':'保存済みの見積もりはありません。';
    }catch(e){entries=[];setOptions(picker,[['','取得できません']]);status.textContent='一覧を取得できません：'+e.message;}
    finally{importBusy=false;load.disabled=false;copy.disabled=!entries.length;}
  });
  const copy=button('選択した見積もりを反映',async()=>{
    const selected=entries.find(x=>x.id===picker.value);
    if(!selected||importBusy)return;
    importBusy=true;load.disabled=true;copy.disabled=true;
    const sequence=editSequence;
    try{
      const data=await request(base+'/work-budget/drafts/'+encodeURIComponent(selected.id)+'/import-preview',{
        method:'POST',headers:{'Content-Type':'application/json','X-Assessment-Budget':'1'},
        body:JSON.stringify({expectedVersion:selected.version})});
      if(sequence!==editSequence||!drafts.includes(d)){status.textContent='入力が変わりました。再実行してください。';return;}
      const b=data.budget;
      if(!window.confirm('費用明細・初期／月額費用・税区分・算定条件を「'+data.source.title+'」の保存版 v'+data.source.version+' で置き換えますか？ 未算定は空欄になります。'))return;
      rows.splice(0,rows.length);lineArea.replaceChildren();
      d.tax.value=b.taxBasis;
      for(const row of b.lines)add(null,{...row,id:crypto.randomUUID()});
      d.initial.value=b.initial.totalYen??'';d.monthly.value=b.monthly.totalYen??'';
      d.basis.value='単独概算見積もり「'+data.source.title+'」からコピー（ID '+data.source.id+' / v'+data.source.version+'）。算定根拠未審査。発生月数は別途確認。';
      invalidate();mark();status.textContent='反映しました。案件下書きを保存してください。';
    }catch(e){status.textContent='取り込めません：'+e.message+'。現在の入力は保持されています。';}
    finally{importBusy=false;load.disabled=false;copy.disabled=!entries.length;}
  });copy.disabled=true;
  transfer.append(load,copy,status);
  if(context.dedicatedAssessmentRuntime){
    details.append(el('p','専用Assessmentでは保存済み単独見積もりの取り込みは利用できません。簡易見積もりの集計は利用できます。'));
  }else details.append(transfer);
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
    ...(scenarioDataPresent?{scenarios:collectScenarioDrafts()}:{}),
    ...(researchDataPresent?{researchNotes:collectResearchNotes()}:{}),
    ...(analysisDataPresent?{analysis:collectAnalysis()}:{}),
    ...(targetExplicit?{viewTarget:by('target').value}:{}),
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
  researchDataPresent=Object.prototype.hasOwnProperty.call(saved.snapshot.draft,'researchNotes');
  for(const note of saved.snapshot.draft.researchNotes||[]){
    const row=themeRows.find(r=>r.id===note.preparationItemId);
    if(!row)throw Error('WORKSPACE_RESEARCH_REFERENCE_MISMATCH');
    for(const key of ['progress','summary','referenceNote','gapMemo','nextCheck'])row[key].value=note[key];
  }
  for(const option of saved.snapshot.draft.options){
    const pattern=option.patternRef?saved.snapshot.patterns.find(p=>p.id===option.patternRef.id&&p.revision===option.patternRef.revision):null;
    if(option.patternRef&&!pattern)throw Error('WORKSPACE_INTEGRITY_MISMATCH');
    addDraft(pattern,option);
  }
  if(saved.snapshot.draft.links.length)await organize();
  scenarioDataPresent=Object.prototype.hasOwnProperty.call(saved.snapshot.draft,'scenarios');
  for(const scenario of saved.snapshot.draft.scenarios||[])addScenario(scenario);
  restoreAnalysis(saved.snapshot.draft.analysis);
  targetExplicit=saved.snapshot.draft.viewTarget!==undefined;
  const target=saved.snapshot.draft.viewTarget||saved.snapshot.draft.options[0]?.targetKey||saved.snapshot.draft.links[0]?.targetKey;
  if(target&&context.targets.some(t=>t.key===target))by('target').value=target;
  selectedOption=drafts.find(d=>d.target===by('target').value)?.id??null;
  selectedScenario=scenarioCards[0]?.id??null;
  if(drafts.length)showStage('design');
  version=saved.version;dirty=false;refreshDraftList();refreshScenarios();
  by('save-status').textContent='保存済み v'+version;
  const history=saved.snapshot.rebindHistory||[];
  let historyBox=by('rebind-history');
  if(!historyBox){historyBox=document.createElement('div');historyBox.id='rebind-history';historyBox.className='status warning';by('save-status').after(historyBox);}
  historyBox.hidden=!history.length;
  if(history.length){const last=history.at(-1),unlinked=last.detached.researchNotes.map(note=>note.preparationItemId+'：'+(note.summary||'旧メモ')).join('、');
    historyBox.textContent='再接続履歴 '+history.length+'件｜旧下書き v'+last.from.workspaceVersion+' → 現在 v'+version+'｜実施者 '+last.actor+'｜再確認が必要'+(unlinked?'｜未接続保持：'+unlinked:'');}
}
async function offerPreparationRebind(){
  const data=await request(path()+'/draft/rebind-candidate');
  if(!data.candidate)return false;
  const {saved,priorItems,currentPreparationItems}=data.candidate;
  const overlay=document.createElement('div');overlay.style='position:fixed;inset:0;background:#0008;z-index:1000;overflow:auto;padding:3vh 3vw';
  const panel=document.createElement('section');panel.style='max-width:900px;margin:auto;background:white;padding:24px;border-radius:10px';overlay.append(panel);
  panel.innerHTML='<h2>準備情報更新後の下書き再接続</h2><p>旧準備情報 v'+saved.selectionVersion+'・下書き v'+saved.version+' から、準備情報 v'+context.selection.version+' へ新しい下書き版を作成します。旧版は変更しません。</p><p><strong>根拠確認・審査・承認は引き継がれません。</strong> 各項目の対応を指定してください。</p>';
  const history=saved.snapshot.rebindHistory||[];
  if(history.length){
    const details=document.createElement('details'),summary=document.createElement('summary');
    summary.textContent='過去の再接続履歴と切離し情報（'+history.length+'件）';details.append(summary);
    for(const record of history){
      const item=document.createElement('section');item.style='border-top:1px solid #ccd6e0;padding:10px 0';
      item.append(el('strong','下書き v'+record.from.workspaceVersion+'｜準備 v'+record.from.selectionVersion+' → v'+record.to.selectionVersion+'｜'+record.actor+'｜'+record.recordedAt));
      const mappings=el('ul');for(const mapping of record.mappings)mappings.append(el('li',mapping.fromPreparationItemId+' → '+(mapping.toPreparationItemId||mapping.disposition)));item.append(mappings);
      const detached=[...record.detached.researchNotes.map(note=>'調査メモ '+note.preparationItemId+'：'+(note.summary||'要約なし')),
        ...record.detached.links.map(link=>'テーマ対応 '+link.preparationItemId),...record.detached.analysisReferences.map(ref=>'分析参照 '+ref.optionId+' / '+ref.preparationItemId)];
      if(detached.length){item.append(el('p','切離し保持：'));const list=el('ul');for(const value of detached)list.append(el('li',value));item.append(list);}
      details.append(item);
    }
    panel.append(details);
  }
  const rows=[];
  for(const prior of priorItems){
    const row=document.createElement('div');row.style='border-top:1px solid #ccd6e0;padding:14px 0';
    const title=document.createElement('strong');title.textContent=prior.id+'（'+prior.sections.join('、')+'）';row.append(title);
    if(prior.summary){const summary=document.createElement('p');summary.textContent='旧メモ：'+prior.summary;row.append(summary);}
    const select=document.createElement('select');select.setAttribute('aria-label',prior.id+' の対応');
    const add=(value,label)=>{const option=document.createElement('option');option.value=value;option.textContent=label;select.append(option);};
    if(currentPreparationItems.some(item=>item.id===prior.id))add('SAME_TARGET:'+prior.id,'同一IDの対象へ継続（再確認が必要）');
    currentPreparationItems.filter(item=>item.id!==prior.id).forEach(item=>add('REMAP:'+item.id,'別対象へ対応：'+item.topic+'｜'+item.purpose+'｜'+item.state));
    add('KEEP_UNLINKED:','対応先未確定として旧情報を保持');add('EXCLUDE:','対象外と判断（旧版・履歴には保持）');
    select.value='KEEP_UNLINKED:';
    row.append(document.createElement('br'),select);panel.append(row);rows.push({prior,select});
  }
  const actions=document.createElement('div');actions.style='display:flex;gap:12px;margin-top:20px';
  const submit=document.createElement('button');submit.textContent='対応内容を確認';
  const cancel=document.createElement('button');cancel.textContent='中止';cancel.type='button';actions.append(submit,cancel);panel.append(actions);document.body.append(overlay);
  const mappings=await new Promise((resolve,reject)=>{
    cancel.onclick=()=>{overlay.remove();reject(Error('PREPARATION_REBIND_CONFIRMATION_REQUIRED'));};
    submit.onclick=()=>{const value=rows.map(({prior,select})=>{const [disposition,target]=select.value.split(':');return {fromPreparationItemId:prior.id,disposition,toPreparationItemId:target||null,confirmedByUser:true};});
      const text=value.map(item=>item.fromPreparationItemId+' → '+(item.toPreparationItemId||item.disposition)).join('\n');
      if(!window.confirm('以下の対応で新しい版を作成します。旧版は保持されます。\n\n'+text)){return;}overlay.remove();resolve(value);};
  });
  const result=await request(path()+'/draft/rebind',{method:'POST',headers:{'Content-Type':'application/json','X-Assessment-Workspace':'1'},body:JSON.stringify({
    selectionId:context.selection.id,selectionVersion:context.selection.version,expectedVersion:saved.version,mappings,
  })});
  window.alert('再接続版 v'+result.saved.version+' を作成しました。\n'+(result.issues.map(issue=>issue.fromPreparationItemId+'：'+issue.code).join('\n')||'追加確認事項なし')+'\n根拠審査・承認は再確認が必要です。');
  window.location.reload();return true;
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
    window.dispatchEvent(new Event('assessment-workspace-saved'));
  }catch(e){by('save-status').textContent='保存できません：'+e.message+'。入力内容は保持しています。';}
  finally{saving=false;by('save').disabled=false;}
}

// Annual budget preview. Persist inputs only; derived amounts are recalculated.
const scenarioCards=[];
let scenarioRevision=0,scenarioBusy=false,scenarioDataPresent=false;
const issueText={
  TIMING_UNASSIGNED:'着手時期が未設定',
  COST_UNKNOWN:'費用が未算定',
  COST_BASIS_UNCONFIRMED:'算定条件・根拠の確認が必要',
  RUNNING_PERIOD_UNCONFIRMED:'ランニング費用の発生月数が未設定',
  MIXED_TAX_BASIS:'税区分が混在しているため集計不可',
  SHARED_COSTS_UNCONFIRMED:'共通費用の重複確認が必要'
};
function scenarioChanged(){scenarioDataPresent=true;dirty=true;editSequence++;invalidateComparison();invalidateReview();refreshScenarios();}
function invalidateComparison(resetShared=false){
  scenarioRevision++;
  if(resetShared)for(const s of scenarioCards)s.shared.checked=false;
  by('scenario-comparison').replaceChildren();
  by('scenario-status').textContent=scenarioCards.length?'未集計・入力内容を確認してください。':'';
}
function syncScenarioOptions(){
  for(const s of scenarioCards){
    const existing=new Set(drafts.map(d=>d.id));
    for(const [id,r] of s.rows)if(!existing.has(id)){r.box.remove();s.rows.delete(id);}
    for(const d of drafts){
      let r=s.rows.get(d.id);
      if(!r){
        const box=el('div');box.className='work-source';
        const label=el('label'),checkbox=el('input');checkbox.type='checkbox';checkbox.style.width='auto';checkbox.style.display='inline-block';
        const caption=el('span');label.append(checkbox,caption);box.append(label);
        const grid=el('div');grid.className='work-grid';box.append(grid);grid.hidden=true;
        const inputs=[1,2,3].map(year=>{const i=field(grid,year+'年目の発生月数','number','');i.max='12';i.placeholder='未算定';return i;});
        r={box,checkbox,caption,grid,inputs};s.rows.set(d.id,r);s.list.append(box);
        checkbox.addEventListener('change',()=>{grid.hidden=!checkbox.checked;s.shared.checked=false;scenarioChanged();});
        for(const i of inputs)i.addEventListener('input',scenarioChanged);
      }
      r.caption.textContent=(d.fields.title.value||'名称未入力')+' ／ '+(timingLabels[d.timing.value]||'着手時期未設定');
      const start=({EARLY:1,YEAR_1:1,YEAR_2:2,YEAR_3:3})[d.timing.value]||null;
      r.inputs.forEach((i,index)=>{const before=start!==null&&index+1<start;
        if(before){i.value='0';i.dataset.before='1';}
        else if(i.dataset.before==='1'){i.value='';delete i.dataset.before;}
        i.disabled=before;
      });
    }
  }
}
function addScenario(saved=null){
  if(scenarioCards.length>=10){by('scenario-status').textContent='シナリオは10件までです。';return;}
  const box=el('article');box.className='work-draft';
  const title=field(box,'シナリオ名','text',saved?saved.title:'シナリオ '+(scenarioCards.length+1),{maxLength:200});
  const list=el('div');box.append(list);
  const label=el('label'),shared=el('input');shared.type='checkbox';shared.style.width='auto';shared.style.display='inline-block';
  label.append(shared,document.createTextNode(' 共通費用の重複計上がないことを確認した'));box.append(label);
  const s={id:saved?.id||crypto.randomUUID(),box,title,list,shared,rows:new Map()};
  scenarioCards.push(s);addScenarioAnalysis(s);
  box.append(button('シナリオを削除',()=>{scenarioCards.splice(scenarioCards.indexOf(s),1);box.remove();scenarioChanged();}));
  title.addEventListener('input',scenarioChanged);shared.addEventListener('change',scenarioChanged);
  compactEditor(s,'scenario');if(!saved||selectedScenario===null)selectedScenario=s.id;
  by('budget-scenarios').append(box);syncScenarioOptions();
  if(saved){for(const a of saved.allocations){const r=s.rows.get(a.optionId);if(!r)throw Error('WORKSPACE_SCENARIO_REFERENCE_MISMATCH');r.checkbox.checked=true;r.grid.hidden=false;r.inputs.forEach((i,index)=>{i.value=a.runningMonths[index]??'';});}s.shared.checked=saved.sharedCostsReviewed;invalidateComparison();}
  else scenarioChanged();
  refreshScenarios();
}
function collectScenarioDrafts(){
  return scenarioCards.map(s=>({id:s.id,title:s.title.value,sharedCostsReviewed:s.shared.checked,
    allocations:[...s.rows].filter(([,r])=>r.checkbox.checked).map(([optionId,r])=>({optionId,runningMonths:r.inputs.map(i=>{
      const n=numberOrNull(i);if(n!==null&&n>12)throw Error('発生月数は0〜12で入力してください。');return n;
    })}))}));
}
function displayAmount(a){
  if(a===null)return '集計不可';
  if(a.totalYen!==null)return money(a.totalYen);
  return '未算定（入力済み '+money(a.knownYen)+'）';
}
async function compareScenarios(){
  if(scenarioBusy)return;
  by('scenario-comparison').replaceChildren();
  if(!scenarioCards.length){by('scenario-status').textContent='シナリオを追加してください。';return;}
  scenarioBusy=true;by('scenario-calculate').disabled=true;
  const revision=scenarioRevision;by('scenario-status').textContent='集計中';
  try{
    const options=drafts.map(d=>({id:d.id,timing:d.timing.value||null,initialYen:numberOrNull(d.initial),monthlyYen:numberOrNull(d.monthly),
      taxBasis:d.tax.value,basis:d.basis.value}));
    const scenarios=collectScenarioDrafts();
    if(scenarios.some(s=>!s.title.trim()||!s.allocations.length))throw Error('シナリオ名と対象の改善案を選択してください。');
    const data=await post(path()+'/annual-budget-preview',{selectionId:context.selection.id,selectionVersion:context.selection.version,input:{options,scenarios}});
    if(revision!==scenarioRevision)return;
    const root=by('scenario-comparison'),table=el('table'),head=el('tr');
    for(const label of ['シナリオ','1年目','2年目','3年目','3年間概算'])head.append(el('th',label));
    table.append(head);
    for(const s of data.preview.scenarios){
      const tr=el('tr');tr.append(el('th',s.title+'（'+(s.taxBasis==='INCLUDING_TAX'?'税込':s.taxBasis==='EXCLUDING_TAX'?'税別':'税区分要確認')+'）'));
      for(const y of s.years)tr.append(el('td',displayAmount(y.annual)));
      tr.append(el('td',money(s.threeYearYen)));table.append(tr);
    }
    root.append(table);
    for(const s of data.preview.scenarios){
      const box=el('section');box.className='work-period';
      box.append(el('h3',s.title+'（'+(s.taxBasis==='INCLUDING_TAX'?'税込':s.taxBasis==='EXCLUDING_TAX'?'税別':'税区分要確認')+'）'));
      for(const y of s.years)box.append(el('p',y.year+'年目：初期 '+displayAmount(y.initial)+' ／ ランニング '+displayAmount(y.running)));
      box.append(el('p',s.issues.length?s.issues.map(k=>issueText[k]||k).join('、'):'計算条件の入力済み。根拠審査・顧客承認は未実施。'));
      root.append(box);
    }
    by('scenario-status').textContent='概算予算の比較（未審査・再計算結果）';
  }catch(e){if(revision===scenarioRevision)by('scenario-status').textContent='集計できません：'+e.message;}
  finally{scenarioBusy=false;by('scenario-calculate').disabled=false;}
}
by('scenario-add').addEventListener('click',()=>addScenario());
by('scenario-calculate').addEventListener('click',compareScenarios);


let analysisDataPresent=false,reviewSequence=0,reviewBusy=false;
function invalidateReview(){
  reviewSequence++;by('review-results').replaceChildren();by('output-status').textContent='';
  by('review-status').textContent='入力変更後は保存してから確認してください。';
}
function analysisChanged(){analysisDataPresent=true;dirty=true;editSequence++;invalidateReview();renderWorkSummary();}
function addOptionAnalysis(d){
  const detail=el('details');detail.append(el('summary','審査準備：関連調査・原因仮説'));
  detail.append(el('p','関連する調査対象を明示的に選択します。選択によって確認済み事実にはなりません。'));
  const checks=new Map();
  for(const row of themeRows){
    const label=el('label'),check=el('input');check.type='checkbox';check.style.width='auto';check.style.display='inline-block';
    label.append(check,document.createTextNode(' '+row.topic+'（'+(stateLabels[row.state]||row.state)+'）'));detail.append(label);checks.set(row.id,check);
  }
  const causeHypothesis=field(detail,'原因仮説（未検証）','textarea','',{rows:2,maxLength:4000});
  const remainingAssumptions=field(detail,'残る前提・不明点','textarea','',{rows:2,maxLength:4000});
  detail.addEventListener('input',analysisChanged);detail.addEventListener('change',analysisChanged);
  d.analysis={checks,causeHypothesis,remainingAssumptions};d.box.append(detail);
}
function addScenarioAnalysis(s){
  const detail=el('details');detail.append(el('summary','経営方針・年度別の到達状態'));
  const fields={};
  for(const [key,label] of [['priority','重視する経営方針'],['rationale','このシナリオを選ぶ理由'],['expectedDirection','期待する変化'],['tradeoffs','制約・トレードオフ']])
    fields[key]=field(detail,label,'textarea','',{rows:2,maxLength:4000});
  const years=[1,2,3].map(n=>{
    const section=el('div');section.className='work-source';section.append(el('strong',n+'年目'));detail.append(section);
    return {theme:field(section,'年度テーマ','text','',{maxLength:200}),
      expectedState:field(section,'目指す到達状態','textarea','',{rows:2,maxLength:4000}),
      reassessment:field(section,'次年度への確認・再判断事項','textarea','',{rows:2,maxLength:4000})};
  });
  detail.addEventListener('input',analysisChanged);detail.addEventListener('change',analysisChanged);
  s.analysis={fields,years};s.box.append(detail);
}
const fieldValues=fields=>Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value]));
function collectAnalysis(){
  return {options:drafts.map(d=>({optionId:d.id,preparationItemIds:[...d.analysis.checks].filter(([,c])=>c.checked).map(([id])=>id),
    causeHypothesis:d.analysis.causeHypothesis.value,remainingAssumptions:d.analysis.remainingAssumptions.value}))
    .filter(o=>o.preparationItemIds.length||o.causeHypothesis||o.remainingAssumptions),
    scenarios:scenarioCards.map(s=>({scenarioId:s.id,...fieldValues(s.analysis.fields),years:s.analysis.years.map(fieldValues)}))
      .filter(s=>[s.priority,s.rationale,s.expectedDirection,s.tradeoffs,...s.years.flatMap(y=>Object.values(y))].some(v=>v!==''))};
}
function restoreAnalysis(input){
  analysisDataPresent=input!==undefined;
  if(!input)return;
  for(const o of input.options){
    const d=drafts.find(d=>d.id===o.optionId);if(!d)throw Error('WORKSPACE_ANALYSIS_REFERENCE_MISMATCH');
    for(const id of o.preparationItemIds){const check=d.analysis.checks.get(id);if(!check)throw Error('WORKSPACE_ANALYSIS_REFERENCE_MISMATCH');check.checked=true;}
    d.analysis.causeHypothesis.value=o.causeHypothesis;d.analysis.remainingAssumptions.value=o.remainingAssumptions;
  }
  for(const a of input.scenarios){
    const s=scenarioCards.find(s=>s.id===a.scenarioId);if(!s)throw Error('WORKSPACE_ANALYSIS_REFERENCE_MISMATCH');
    for(const key of Object.keys(s.analysis.fields))s.analysis.fields[key].value=a[key];
    s.analysis.years.forEach((y,i)=>{for(const k of Object.keys(y))y[k].value=a.years[i][k];});
  }
}
const reviewLabels={CLASSIFICATION_REQUIRED:'改善領域・視点が未設定',OPTION_TEXT_REQUIRED:'改善案・採用理由・効果確認方法を入力',TIMING_REQUIRED:'着手時期が未設定',
  SOURCE_LINK_REQUIRED:'関連調査を選択',RESEARCH_MEMO_REQUIRED:'収集内容・GAPメモを入力',EVIDENCE_REVIEW_REQUIRED:'根拠の確認が必要',
  SCENARIO_SELECTION_REQUIRED:'シナリオ名・改善案を選択',SCENARIO_TEXT_REQUIRED:'経営方針・理由・期待する変化を入力',
  ANNUAL_TEXT_REQUIRED:'年度別テーマ・到達状態・再判断事項を入力',ACT_REVIEW_REQUIRED:'改善案の審査が未完了'};
async function checkReview(){
  if(reviewBusy)return;
  if(!context?.persistenceEnabled||!version||dirty||saving){by('review-status').textContent='先に下書きを保存してください。';return;}
  const seq=++reviewSequence,requestedVersion=version;
  reviewBusy=true;by('review-check').disabled=true;by('review-results').replaceChildren();by('review-status').textContent='確認中';
  try{
    const data=await post(path()+'/review-preparation',{selectionId:context.selection.id,selectionVersion:context.selection.version,expectedVersion:requestedVersion});
    if(seq!==reviewSequence||dirty||version!==requestedVersion)return;
    const root=by('review-results');
    for(const [title,entries] of [['改善案',data.review.options],['シナリオ',data.review.scenarios]]){
      root.append(el('h3',title));if(!entries.length)root.append(el('p','未作成'));
      for(const item of entries){
        const section=el('div');section.className='work-source';section.append(el('strong',item.title||'名称未入力'));
        if(item.reviewState)section.append(el('p',item.reviewState==='BLOCKED_BY_GAP_EVIDENCE'?'根拠不足のため審査未完了':'審査準備中'));
        const ul=el('ul');for(const key of item.issues)ul.append(el('li',reviewLabels[key]||key));section.append(ul);root.append(section);
      }
    }
    by('review-status').textContent='保存版 v'+data.version+'｜内部審査準備・顧客提出不可';
  }catch(e){if(seq===reviewSequence)by('review-status').textContent='確認できません：'+e.message;}
  finally{reviewBusy=false;by('review-check').disabled=false;}
}
by('review-check').addEventListener('click',checkReview);
let outputBusy=false;
async function exportInternal(format){
  if(outputBusy)return;
  if(!context?.persistenceEnabled||!version||dirty||saving){by('output-status').textContent='先に下書きを保存してください。';return;}
  const requestedVersion=version,sequence=editSequence;
  outputBusy=true;
  by('output-word').disabled=true;by('output-slides').disabled=true;by('output-status').textContent='内部確認用ファイルを作成中';
  try{
    const response=await fetch(path()+'/internal-output',{method:'POST',credentials:'same-origin',cache:'no-store',
      headers:{'Content-Type':'application/json','X-Assessment-Workspace':'1'},
      body:JSON.stringify({selectionId:context.selection.id,selectionVersion:context.selection.version,expectedVersion:requestedVersion,format})});
    if(!response.ok){let reason='HTTP '+response.status;try{reason=(await response.json()).error||reason;}catch{}throw Error(reason);}
    if(response.headers.get('X-Assessment-Output-Status')!=='INTERNAL_REVIEW_DRAFT'||response.headers.get('X-Assessment-Workspace-Version')!==String(requestedVersion))
      throw Error('OUTPUT_VERSION_MISMATCH');
    const blob=await response.blob();
    if(sequence!==editSequence||dirty||version!==requestedVersion){by('output-status').textContent='入力が変わりました。保存後に再実行してください。';return;}
    const url=URL.createObjectURL(blob),link=el('a');link.href=url;link.download='assessment-workspace-v'+requestedVersion+'.internal-draft.'+format;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    by('output-status').textContent='保存版 v'+requestedVersion+' の内部確認用ファイルを作成しました。';
  }catch(e){by('output-status').textContent=e.message==='INTERNAL_OUTPUT_INPUT_OR_SIZE_LIMIT'?'出力できません。文章の長さ・シナリオ数・入力内容を確認してください。':'出力できません：'+e.message;}
  finally{outputBusy=false;by('output-word').disabled=false;by('output-slides').disabled=false;}
}
by('output-word').addEventListener('click',()=>exportInternal('docx'));
by('output-slides').addEventListener('click',()=>exportInternal('pptx'));

by('save').addEventListener('click',save);
by('organize').addEventListener('click',organize);
by('target').addEventListener('change',()=>chooseTarget(by('target').value));
for(const id of ['area','lens'])by(id).addEventListener('change',renderPatterns);
for(const b of document.querySelectorAll('[data-stage]'))b.addEventListener('click',()=>showStage(b.dataset.stage));
by('other').addEventListener('click',()=>addDraft(null));
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
(async()=>{
  if(!caseId){by('status').textContent='案件IDがありません。Assessment準備済みの案件から開いてください。';return;}
  try{
    context=await request(path()+'/context');
    if(context.dedicatedAssessmentRuntime){
      for(const link of document.querySelectorAll('a[href="/admin/assessment-work-budget.html"]'))link.remove();
    }
    setOptions(by('target'),context.targets.map(t=>[t.key,t.label]));
    setOptions(by('area'),[['','すべて'],...Object.entries(areaLabels)]);
    setOptions(by('lens'),[['','すべて'],...Object.entries(lensLabels)]);
    renderSources();
    if(context.persistenceEnabled){
      try{await restore();}catch(error){if(error.message!=='PREPARATION_REBIND_REQUIRED'||!await offerPreparationRebind())throw error;return;}
      by('save').hidden=false;by('review-check').hidden=false;by('output-word').hidden=false;by('output-slides').hidden=false;by('warning').textContent='内部検討用の下書きです。保存は顧客決定・ACT承認・納品を意味しません。';
    }
    by('work-customer').textContent=context.customerLabel||'Assessment案件';by('work-goal').textContent='目指す未来：'+context.preparation.future.statement;
    renderPatterns();renderPlan();showStage(activeStage);by('workspace').hidden=false;
    by('status').textContent='準備情報 v'+context.selection.version+'｜内部検討用'+(context.persistenceEnabled?'':'・未保存');
    window.dispatchEvent(new Event('assessment-workspace-saved'));
  }catch(e){by('status').textContent='改善設計を開始できません：'+e.message;}
})();
