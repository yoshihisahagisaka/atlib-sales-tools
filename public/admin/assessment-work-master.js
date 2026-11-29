'use strict';
const api='/api/admin/it-management-kaizen/work-master';
const by=id=>document.getElementById(id);
const labels={ELIMINATE:'なくす',AUTOMATE:'自動化する',STANDARDIZE:'標準化する',DELEGATE:'任せる',RETAIN:'残す',ORGANIZE:'整える'};
const fields={description:'改善内容',expectedChange:'期待する変化',verificationApproach:'効果確認方法',conditions:'実現条件・確認事項',risks:'リスク・対応'};
let patterns=[],targets=[],current=null,busy=false,dirty=false;
function element(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
function addField(parent,id,label,tag,attrs={}){
  const row=element('div');row.className='form-row';const l=element('label',label);l.htmlFor=id;
  const control=element(tag);control.id=id;Object.assign(control,attrs);row.append(l,control);parent.append(row);return control;
}
for(const [k,v] of Object.entries(fields))addField(by('text-fields'),k,v,'textarea',{required:true,rows:3,maxLength:4000});
for(const [key,label] of [['initialYen','初期費用'],['monthlyYen','月額費用']])
  for(const [suffix,name] of [['min','下限'],['max','上限']])addField(by('cost-fields'),key+'-'+suffix,label+' '+name+'（円）','input',{type:'number',min:'0',step:'1'});
for(const [k,v] of Object.entries(labels)){const label=element('label');const input=element('input');input.type='checkbox';input.value=k;input.id='lens-'+k;label.append(input,document.createTextNode(' '+v+'　'));by('lenses').append(label);}
function setBusy(v){busy=v;for(const id of ['reload','new','save','cancel','filter'])by(id).disabled=v;}
function canLeave(){return !dirty||window.confirm('編集中の内容を破棄しますか？');}
function render(){
  by('list').replaceChildren();
  const selected=by('filter').value;
  for(const p of patterns.filter(x=>!selected||x.targetKey===selected)){
    const row=element('div');row.className='form-row';
    const button=element('button',p.text.title+'（v'+p.revision+'・'+(p.active?(p.status==='DRAFT'?'未レビュー':'有効'):'無効')+'）');button.type='button';
    button.addEventListener('click',()=>{if(!busy&&canLeave())open(p);});
    row.append(button,element('p',p.id+' / '+p.lenses.map(l=>labels[l]||l).join('・')));by('list').append(row);
  }
}
async function request(url,opts){const res=await fetch(url,{credentials:'same-origin',cache:'no-store',...opts});
  let data;try{data=await res.json();}catch{throw Error('応答を確認できません（HTTP '+res.status+'）');}
  if(!res.ok)throw Error(data.error||'HTTP '+res.status);return data;
}
async function load(){
  setBusy(true);by('notice').textContent='読み込み中';
  try{const data=await request(api);patterns=data.patterns;targets=data.targets;
    const selected=by('filter').value;by('filter').replaceChildren(new Option('すべて',''));by('target').replaceChildren();
    for(const t of targets){by('filter').add(new Option(t.label,t.key));by('target').add(new Option(t.label,t.key));}
    by('filter').value=selected;render();by('notice').textContent=patterns.length+'件';
  }catch(e){by('notice').textContent='読み込めません：'+e.message;}finally{setBusy(false);}
}
function open(p){
  current=p;dirty=false;by('form').reset();by('editor').hidden=false;by('error').textContent='';
  by('id').disabled=!!p;by('id').value=p?.id||'';by('revision').textContent=p?'現在の版：'+p.revision:'新規';
  if(p){by('target').value=p.targetKey;by('area').value=p.area;}else{by('target').value=by('filter').value||targets[0]?.key||'';}
  for(const k of Object.keys(labels))by('lens-'+k).checked=!!p?.lenses.includes(k);
  for(const k of ['title',...Object.keys(fields)])by(k).value=p?.text[k]||'';
  by('investmentTargets').value=p?.investmentTargets||'';by('guidance').value=p?.guidance||'';
  for(const k of ['initialYen','monthlyYen'])for(const n of ['min','max'])by(k+'-'+n).value=p?.referenceCost[k]?.[n]??'';
  for(const k of ['basis','source','taxBasis'])by(k).value=p?.referenceCost[k]??'';
  by('active').checked=p?.active??true;by('status').value=p?.status||'DRAFT';by('editor').scrollIntoView({block:'start'});
}
function range(key){
  const a=by(key+'-min').value,b=by(key+'-max').value;
  if(a===''&&b==='')return null;
  if(a===''||b==='')throw Error('費用の下限・上限を両方入力してください');
  const min=Number(a),max=Number(b);
  if(!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||min<0||max<min)throw Error('費用の範囲が不正です');
  return {min,max};
}
by('form').addEventListener('input',()=>dirty=true);
by('form').addEventListener('change',()=>dirty=true);
by('form').addEventListener('submit',async ev=>{
  ev.preventDefault();if(busy)return;by('error').textContent='';setBusy(true);
  try{
    const selected=Object.keys(labels).filter(k=>by('lens-'+k).checked);if(!selected.length)throw Error('改善視点を選択してください');
    const text=Object.fromEntries(['title',...Object.keys(fields)].map(k=>[k,by(k).value.trim()]));
    const referenceCost={initialYen:range('initialYen'),monthlyYen:range('monthlyYen'),basis:by('basis').value.trim()||null,source:by('source').value.trim()||null,taxBasis:by('taxBasis').value||null};
    const pattern={targetKey:by('target').value,area:by('area').value,lenses:selected,text,investmentTargets:by('investmentTargets').value.trim(),guidance:by('guidance').value.trim(),status:by('status').value,active:by('active').checked,referenceCost};
    const saved=await request(api+'/'+encodeURIComponent(by('id').value)+'/revisions',{method:'POST',headers:{'Content-Type':'application/json','X-Assessment-Work-Master':'1'},body:JSON.stringify({expectedRevision:current?.revision??0,pattern})});
    dirty=false;by('editor').hidden=true;current=null;await load();by('notice').textContent='保存しました：v'+saved.pattern.revision;
  }catch(e){by('error').textContent=e.message==='MASTER_REVISION_CONFLICT'?'他の変更があります。入力内容を確認してから再読込してください。':e.message;}
  finally{setBusy(false);}
});
by('filter').addEventListener('change',render);
by('new').addEventListener('click',()=>{if(!busy&&canLeave())open(null);});
by('cancel').addEventListener('click',()=>{if(!busy&&canLeave()){dirty=false;by('editor').hidden=true;current=null;}});
by('reload').addEventListener('click',()=>{if(!busy&&canLeave()){dirty=false;by('editor').hidden=true;current=null;void load();}});
window.addEventListener('beforeunload',ev=>{if(dirty){ev.preventDefault();ev.returnValue='';}});
void load();
