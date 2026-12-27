'use strict';
// Existing editor integration. Server capability discovery, not a URL flag.
// In production the formal router is still deliberately unmounted.
(()=>{
 const root=document.getElementById('formal-panel');if(!root)return;
 const endpoint='/api/admin/it-management-kaizen/formal/'+encodeURIComponent(caseId);
 let current=null,busy=false,loaded=false,editorOpen=false,editorDirty=false;
 const status=el('p');status.setAttribute('role','status');
 const evidenceBox=el('div'),reviewBox=el('div'),artifactBox=el('div'),editorBox=el('div');
 const heading=el('h3','正式審査・成果物（社内限定）');
 const actions=el('div');actions.className='work-actions';
 const intro=el('p','保存済みの改善設計を使い、確認済み根拠を選んで審査します。顧客提出はできません。');
 root.append(heading,intro,status,actions,evidenceBox,reviewBox,editorBox,artifactBox);
 const headers={'Content-Type':'application/json','X-Assessment-Formal':'1'};
 async function send(suffix,data,binary=false){
  const response=await fetch(endpoint+suffix,{method:'POST',credentials:'same-origin',cache:'no-store',headers,body:JSON.stringify(data)});
  if(!response.ok){let msg='HTTP '+response.status;try{msg=(await response.json()).error||msg;}catch{}throw Error(msg);}
  return binary?response:response.json();
 }
 function saved(){
  if(!context?.persistenceEnabled||!version||dirty||saving)throw Error('先に下書きを保存してください。');
  return {selectionId:context.selection.id,selectionVersion:context.selection.version,workspaceVersion:version};
 }
 function exact(){
  const s=saved();
  if(!current||s.selectionId!==current.source.selectionId||s.selectionVersion!==current.source.selectionVersion||s.workspaceVersion!==current.source.workspaceVersion)
   throw Error('保存版が変わりました。正式審査を再読込してください。');
  return current.source;
 }
 const lines=v=>v.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 function required(input,label){const v=input.value.trim();if(!v)throw Error(label+'を入力してください。');return v;}
 function text(parent,label,value=''){return field(parent,label,'textarea',value,{maxLength:4000,rows:2});}
 function section(parent,label){const node=el('div');node.className='work-source';node.append(el('h4',label));parent.append(node);return node;}
 function guarded(fn){
  return async()=>{if(busy)return;busy=true;status.textContent='処理中';
   try{await fn();}catch(e){status.textContent='処理できません：'+e.message;}finally{busy=false;}
  };
 }
 function selectEvidence(parent,label,kinds){
  const choices=current.evidence.filter(e=>kinds.includes(e.kind));
  const input=selectField(parent,label,[['','選択してください'],...choices.map(e=>[e.reference.id,e.kind+'：'+e.statement.slice(0,160)])],'');
  return ()=>{const chosen=choices.find(e=>e.reference.id===input.value);if(!chosen)throw Error(label+'を選択してください。');return chosen;};
 }
 async function refresh({discover=false}={}){
  if(editorDirty&&!discover&&!window.confirm('未保存の正式審査入力を破棄して再読込しますか？'))return;
  let s;try{s=saved();}catch(e){if(!discover)throw e;return;}
  let response;
  try{response=await send('/source-current',s);}catch(e){if(!loaded&&discover)return;throw e;}
  if(response.kind!=='FORMAL_CURRENT_SOURCE'||response.customerReleaseAllowed!==false)throw Error('FORMAL_SOURCE_INVALID');
  if(dirty||saving||version!==s.workspaceVersion)return;
  current=response;loaded=true;heading.textContent=current.customerPdfEnabled?'正式審査・レポート':'正式審査・成果物（社内限定）';
  if(current.customerPdfEnabled)intro.textContent='確認済みの内容からレポートを作成し、承認済みPDFを取得します。';root.hidden=false;editorOpen=false;editorDirty=false;editorBox.replaceChildren();
  // Once the formal panel is available, legacy preview buttons are not the
  // formal workflow. Existing preview-only mode is unchanged otherwise.
  by('output-word').hidden=true;by('output-slides').hidden=true;
  renderEvidence();renderReview();await renderArtifacts();
  status.textContent='保存済み v'+s.workspaceVersion+'｜正式審査・社内限定';
 }
 actions.append(button('正式審査を再読込',guarded(()=>refresh())));
 function renderEvidence(){
  evidenceBox.replaceChildren();evidenceBox.append(el('h4','根拠の登録・確認'));
  const form=section(evidenceBox,'ヒアリング・調査記録');
  const type=selectField(form,'取得元',[['INTERVIEW_RECORD','ヒアリング記録'],['SYSTEM_OBSERVATION','システム調査記録']],'INTERVIEW_RECORD');
  const original=text(form,'原文・観測記録'),statement=text(form,'確認対象の内容');
  original.maxLength=65536;
  const kind=selectField(form,'記録種別',[['OBSERVATION','観察'],['UNKNOWN','未確認']],'OBSERVATION');
  form.append(button('根拠を記録',guarded(async()=>{
   exact();if(editorDirty)throw Error('先に審査入力を保存または破棄してください。');
   const payload={sourceKind:type.value,text:original.value,statement:required(statement,'確認対象'),kind:kind.value};
   if(!payload.text.trim())throw Error('原文を入力してください。');
   await send('/evidence/text',payload);await refresh();
  })));
  if(current.documentEvidenceEnabled){
   const box=section(evidenceBox,'提供資料（PDF / XLSX）');
   const file=el('input');file.type='file';file.accept='.pdf,.xlsx';box.append(file);
   const note=el('p','32 MiBまで。検査に合格した原本だけを記録できます。');box.append(note);
   let source=null,uploading=false;
   const content=text(box,'確認対象の内容');
   const record=button('資料の観察を記録',guarded(async()=>{
    exact();if(editorDirty||!source)throw Error('保存済みの検査済み資料が必要です。');
    const payload={source,statement:required(content,'確認対象'),kind:'OBSERVATION'};
    record.disabled=true;
    try{await send('/evidence/document/record',payload);await refresh();}
    catch(e){status.textContent='記録結果を確認してください。再送せず一覧を再読込してください。';throw e;}
   }));record.disabled=true;
   file.addEventListener('change',()=>{source=null;record.disabled=true;});
   const upload=button('資料を登録・検査',guarded(async()=>{
    exact();if(editorDirty||uploading)throw Error('先に審査入力を保存または破棄してください。');
    const selected=file.files?.[0];
    if(!selected||selected.size<5||selected.size>32*1024*1024)throw Error('PDFまたはXLSX（32 MiBまで）を選択してください。');
    const fmt=/\.pdf$/i.test(selected.name)?'PDF':/\.xlsx$/i.test(selected.name)?'XLSX':null;
    if(!fmt)throw Error('対応していない形式です。');
    uploading=true;upload.disabled=true;file.disabled=true;record.disabled=true;source=null;
    try{
     const hex=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await selected.arrayBuffer()))).map(x=>x.toString(16).padStart(2,'0')).join('');
     const key='assessment-document:'+caseId+':'+fmt+':'+hex;
     let requestId=sessionStorage.getItem(key);if(!requestId){requestId=crypto.randomUUID();sessionStorage.setItem(key,requestId);}
     const response=await fetch(endpoint+'/evidence/document/upload',{method:'POST',credentials:'same-origin',cache:'no-store',
      headers:{'Content-Type':'application/octet-stream','X-Assessment-Formal':'1','X-Assessment-Request-Id':requestId,'X-Assessment-Document-Format':fmt},body:selected});
     if(!response.ok)throw Error('資料登録の結果を確認してください。');
     const result=await response.json();
     if(result.status!=='FINALIZED'||result.source?.sha256!==hex){note.textContent='結果確認が必要です。再アップロードは行いません。';return;}
     source=result.source;record.disabled=false;note.textContent='検査済み原本を登録しました。対象内容を記録してください。';
    }finally{uploading=false;upload.disabled=false;file.disabled=false;}
   }));
   box.append(upload,record);
  }
  for(const e of current.evidence){
   const row=section(evidenceBox,e.kind==='FACT'?'確認済み事実':e.kind==='EVIDENCE'?'確認済み根拠':e.kind==='UNKNOWN'?'未確認':'観察記録');
   row.append(el('p',e.statement));
   if(e.kind==='OBSERVATION'){
    const originalBox=el('div'),confirmActions=el('div');confirmActions.className='work-actions';confirmActions.hidden=true;
    row.append(button('原文を確認',guarded(async()=>{
     exact();
     if(e.sourceKind==='DOCUMENT'){
      const response=await send('/evidence/document/original',{reference:e.reference},true);
      const ext=response.headers.get('X-Assessment-Original-Format');
      if(!['pdf','xlsx'].includes(ext))throw Error('原本形式を確認できません。');
      const url=URL.createObjectURL(await response.blob()),link=el('a');link.href=url;link.download='assessment-original.'+ext;
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      originalBox.replaceChildren(el('p','取得した原本と対象内容を照合してください。'));
     }else{
      const data=await send('/evidence/original',{reference:e.reference});
      if(data.result.statement!==e.statement)throw Error('確認対象が変更されました。再読込してください。');
      const original=el('p',data.result.original);original.style.whiteSpace='pre-wrap';originalBox.replaceChildren(original);
     }
     confirmActions.hidden=false;
     status.textContent='原文と確認対象を照合してください。';
    })),originalBox,confirmActions);
    for(const [value,label] of [['FACT','事実として確認'],['EVIDENCE','根拠として確認']]){
     confirmActions.append(button(label,guarded(async()=>{
      exact();if(editorDirty)throw Error('先に審査入力を保存または破棄してください。');
      if(!window.confirm('原文を照合し、この内容を'+label+'しますか？'))return;
      await send('/evidence/confirm',{reference:e.reference,kind:value});await refresh();
     })));
    }
   }
  }
 }
 function renderReview(){
  reviewBox.replaceChildren();reviewBox.append(el('h4','保存済み審査'));
  const old=current.review;
  const same=old&&Object.keys(current.source).every(k=>old.source[k]===current.source[k]);
  reviewBox.append(el('p',same?'審査版 v'+old.revision+'（内部審査・未納品）':'現在の保存版に対応する審査を作成してください。'));
  reviewBox.append(button('正式審査を入力',guarded(async()=>{
   exact();if(editorDirty&&!window.confirm('現在の未保存入力を破棄しますか？'))return;
   buildEditor();status.textContent='確認済み根拠と判断内容を入力してください。';
  })));
  if(same&&current.customerPdfEnabled)reviewBox.append(button('レポートPDFを生成',guarded(async()=>{
   exact();if(editorDirty)throw Error('未保存の審査入力があります。');
   if(!window.confirm('審査で使用した確認済み根拠から、顧客向けPDFを作成します。承認後に提出用PDFを取得できます。'))return;
   const requestId=derivativeRequest(old.id+':customer-report');
   const result=await send('/artifacts/generate',{requestId,reviewId:old.id,reviewPayloadHash:old.payloadHash,
     format:'PDF',purpose:'CUSTOMER_CANDIDATE',mode:'CUSTOMER_REPORT'});
   await renderArtifacts();status.textContent=result.status==='FINALIZED'?'レポートPDFを作成しました。別の担当者が内容・表示を確認して承認してください。':'結果確認が必要です。';
  })));
  if(same&&!current.customerPdfEnabled)for(const [format,label] of [['DOCX','Word'],['PPTX','PowerPoint']]){
   reviewBox.append(button(label+'成果物を確定',guarded(async()=>{
    exact();if(editorDirty)throw Error('未保存の審査入力があります。');
    // Keep the same request UUID across refresh/retry, without saving raw data.
    const key='assessment-generation:'+caseId+':'+old.id+':'+format;
    let requestId=sessionStorage.getItem(key);if(!requestId){requestId=crypto.randomUUID();sessionStorage.setItem(key,requestId);}
    const result=await send('/artifacts/generate',{requestId,reviewId:old.id,reviewPayloadHash:old.payloadHash,format});
    status.textContent=result.status==='FINALIZED'?'成果物を確定しました。':'結果確認が必要です。同じ要求の再送で再アップロードしません。';
    await renderArtifacts();
   })));
  }
 }
 function derivativeRequest(key){
  const full='assessment-derivative:'+caseId+':'+key;
  let id=sessionStorage.getItem(full);if(!id){id=crypto.randomUUID();sessionStorage.setItem(full,id);}return id;
 }
 function buildEditor(){
  editorBox.replaceChildren();editorOpen=true;editorDirty=false;
  const src=exact(),draft=current.workspace.draft,prep=current.preparation;
  const items=new Map([...prep.confirmed,...prep.toConfirm,...prep.unknownWithoutAction].map(i=>[i.id,i]));
  const notes=new Map((draft.researchNotes||[]).map(n=>[n.preparationItemId,n]));
  const optionAnalysis=new Map((draft.analysis?.options||[]).map(o=>[o.optionId,o]));
  const scenarioAnalysis=new Map((draft.analysis?.scenarios||[]).map(o=>[o.scenarioId,o]));
  const form=section(editorBox,'審査入力（保存済み改善案・シナリオを再利用）');
  const summary=text(form,'経営者向け要約'),questions=text(form,'経営判断事項（1行1件）'),scope=text(form,'投資比較の範囲');
  const purpose=text(form,'報告書の目的','経営判断に必要な改善方針・投資比較');
  const tax=selectField(form,'税区分',[['EXCLUDING_TAX','税別'],['INCLUDING_TAX','税込']],'EXCLUDING_TAX');
  const used=[...new Set(draft.options.flatMap(o=>optionAnalysis.get(o.id)?.preparationItemIds||[]))];
  if(!used.length||!draft.options.length||!(draft.scenarios||[]).length){editorBox.replaceChildren();throw Error('保存済みの関連調査・改善案・シナリオが必要です。');}
  const gaps=used.map((id,i)=>{
   const item=items.get(id);if(!item)throw Error('関連調査が見つかりません。');
   const node=section(form,'現状・GAP：'+item.topic);
   const fact=selectEvidence(node,'確認済みの現状',['FACT']);
   const difference=text(node,'GAP（顧客向けの確認内容）',notes.get(id)?.gapMemo||'');
   const rationale=text(node,'差分の判断根拠');
   const assessment=selectField(node,'判断',[['','選択してください'],['DIFFERENCE','差分あり'],['NO_DIFFERENCE','差分なし'],['UNDETERMINED','未確認']],'');
   return {id:'gap-'+(i+1),itemId:id,area:item.area,fact,difference,rationale,assessment};
  });
  const options=draft.options.map((o,i)=>{
   const analysis=optionAnalysis.get(o.id);if(!analysis?.preparationItemIds.length)throw Error('関連調査を保存してください：'+o.text.title);
   const node=section(form,'改善案：'+o.text.title);
   const assumptions=text(node,'残る前提・未確認事項（1行1件）',analysis.remainingAssumptions||'');
   const actor=selectField(node,'実行主体候補',[['','選択してください'],['CUSTOMER','顧客内製'],['EXISTING_VENDOR','既存ベンダー'],['OTHER_VENDOR','他社'],['ATLIB','atLIB'],['COMBINATION','組合せ']],'');
   const causes=analysis.preparationItemIds.map((id,j)=>{
    const gap=gaps.find(g=>g.itemId===id),box=section(node,'原因仮説：'+items.get(id)?.topic);
    const statement=text(box,'原因仮説',analysis.causeHypothesis||''),reason=text(box,'仮説の判断理由'),e=selectEvidence(box,'裏付けとなる確認済み根拠',['FACT','EVIDENCE']);
    const note=text(box,'根拠と仮説の関係');
    const relation=selectField(box,'関係',[['','選択してください'],['SUPPORTS','支持'],['CONTRADICTS','反証']],'');
    const open=text(box,'残る確認事項（1行1件）');
    return {id:'cause-'+(i+1)+'-'+(j+1),gap,statement,reason,e,note,relation,open};
   });
   return {option:o,analysis,actor,assumptions,causes};
  });
  const scenarios=(draft.scenarios||[]).map(s=>{
   const a=scenarioAnalysis.get(s.id);if(!a)throw Error('年度別計画を保存してください：'+s.title);
   const node=section(form,'シナリオ：'+s.title);
   const budget=selectEvidence(node,'投資算定根拠',['FACT','EVIDENCE']),budgetNote=text(node,'算定条件・参考見積の範囲');
   const risks=text(node,'リスク（1行1件）'),assumptions=text(node,'残る前提（1行1件）');
   const years=a.years.map((y,i)=>{
    const box=section(node,(i+1)+'年目：'+y.theme);
    const planned=s.allocations.map(a=>draft.options.find(o=>o.id===a.optionId)).filter(o=>o&&({'EARLY':1,'YEAR_1':1,'YEAR_2':2,'YEAR_3':3}[o.timing]===i+1)).map(o=>o.text.title);
    return {saved:y,purpose:text(box,'年度の目的'),activities:text(box,'主な取組（1行1件）',planned.join('\n')),
     verification:text(box,'到達状態の確認方法'),prerequisites:text(box,'実現条件（1行1件）'),risks:text(box,'年度のリスク（1行1件）'),questions:text(box,'残る確認事項（1行1件）')};
   });
   return {s,a,budget,budgetNote,risks,assumptions,years};
  });
  const criteria=[],matrix=section(form,'目指す未来への適合度比較');
  function addCriterion(){
   const node=section(matrix,'評価軸 '+(criteria.length+1)),title=text(node,'評価軸'),rationale=text(node,'評価軸を設ける理由');
   const values=scenarios.map(s=>({id:s.s.id,rating:selectField(node,s.s.title+'の評価',[['','選択してください'],['HIGH','◎ 高い適合'],['SUFFICIENT','○ 十分'],['PARTIAL','△ 一部'],['DIFFICULT','× 困難'],['NEEDS_CONFIRMATION','要確認']],''),
    reason:text(node,s.s.title+'の評価理由'),evidence:selectEvidence(node,s.s.title+'の評価根拠',['FACT','EVIDENCE'])}));
   criteria.push({id:'criterion-'+criteria.length,title,rationale,values});
  }
  addCriterion();matrix.append(button('評価軸を追加',()=>{if(criteria.length<20){addCriterion();editorDirty=true;}}));
  const recommendation=selectField(form,'推奨候補（任意）',[['','推奨候補なし'],...scenarios.map(s=>[s.s.id,s.s.title])],'');
  const recReason=text(form,'推奨理由'),recConditions=text(form,'実現条件（1行1件）'),recAlternatives=text(form,'別案を選ぶ条件（1行1件）');
  form.addEventListener('input',()=>{editorDirty=true;});form.addEventListener('change',()=>{editorDirty=true;});
  form.append(button('正式審査を保存',guarded(async()=>{
   exact();
   const future=prep.future,statements=[{id:'future',kind:'FUTURE',text:future.statement,sourceRefs:[future.source],relatedRefs:[]}];
   const gapInputs=gaps.map(g=>{
    const f=g.fact(),difference=required(g.difference,'GAP'),rationale=required(g.rationale,'差分の判断根拠'),assessment=required(g.assessment,'判断');
    statements.push({id:'fact-'+g.id,kind:'VERIFIED_FACT_REFERENCE',text:f.statement,sourceRefs:[f.reference],relatedRefs:[{kind:'GAP',id:g.id}]});
    return {id:g.id,area:g.area,futureCriterion:future,current:{statement:f.statement,source:f.reference,verification:'VERIFIED_REFERENCE'},
     comparison:{statement:difference,rationale,sourceIds:[...new Set([future.source.id,f.reference.id])],assessment}};
   });
   const causes=options.flatMap(o=>o.causes.map(c=>({id:c.id,gapId:c.gap.id,statement:required(c.statement,'原因仮説'),rationale:required(c.reason,'判断理由'),
    evidence:[{source:c.e().reference,relation:required(c.relation,'根拠の関係'),verification:'VERIFIED_REFERENCE',note:required(c.note,'根拠との関係')}],openQuestions:lines(c.open.value)})));
   const optionInputs=options.map(o=>({optionId:o.option.id,gapIds:o.causes.map(c=>c.gap.id),rootCauseHypothesisIds:o.causes.map(c=>c.id),
    assumptions:lines(o.assumptions.value),dependencies:[],actorCandidates:[required(o.actor,'実行主体候補')]}));
   const scenarioInputs=scenarios.map(s=>({scenarioId:s.s.id,managementPriority:{statement:s.a.priority,source:future.source},rationale:s.a.rationale,
    expectedDirection:s.a.expectedDirection,tradeoffs:[s.a.tradeoffs].filter(Boolean),risks:lines(s.risks.value),assumptions:lines(s.assumptions.value),
    years:s.years.map((y,i)=>({title:y.saved.theme,purpose:required(y.purpose,'年度の目的'),
     activities:(()=>{const values=lines(y.activities.value);if(!values.length)required(y.activities,'主な取組');return values;})(),
     expectedChange:y.saved.expectedState,verificationApproach:required(y.verification,'確認方法'),prerequisites:lines(y.prerequisites.value),risks:lines(y.risks.value),
     reassessmentTrigger:y.saved.reassessment,openQuestions:lines(y.questions.value)})),
    budgetReview:{source:s.budget().reference,note:required(s.budgetNote,'算定条件')}}));
   for(const e of current.evidence.filter(x=>x.kind==='UNKNOWN'))statements.push({id:'unknown-'+e.reference.id,kind:'UNKNOWN',text:e.statement,sourceRefs:[e.reference],relatedRefs:[]});
   const comparison={criteria:criteria.map(c=>({id:c.id,futureStatementId:'future',title:required(c.title,'評価軸'),rationale:required(c.rationale,'評価軸の理由')})),
    scenarioIds:scenarios.map(s=>s.s.id),evaluations:criteria.flatMap(c=>c.values.map(v=>({criterionId:c.id,scenarioId:v.id,rating:required(v.rating,'評価'),
      rationale:required(v.reason,'評価理由'),sourceRefs:[v.evidence().reference]})))};
   if(recommendation.value)comparison.recommendation={scenarioId:recommendation.value,rationale:required(recReason,'推奨理由'),conditions:lines(recConditions.value),alternativeConditions:lines(recAlternatives.value)};
   const command={source:src,input:{caseId,workspaceHash:src.workspaceHash,gaps:gapInputs,causes,options:optionInputs,scenarios:scenarioInputs,
     scope:required(scope,'投資比較範囲'),taxBasis:tax.value,report:{reportId:caseId,customerLabel:current.customerLabel,purpose:required(purpose,'報告書の目的'),
      statements,sections:[{id:'context',title:'目指す未来・確認済み事実',narrative:'確認した事実と未確認事項を区別して記載します。',statementIds:statements.map(s=>s.id)}],futureComparison:comparison}},
     editorial:{summary:required(summary,'経営者向け要約'),decisionQuestions:lines(questions.value)}};
   await send('/review/record',command);editorDirty=false;await refresh();status.textContent='正式審査を保存しました。';
  })));
 }
 function renderEvidenceBookControls(){
  if(current?.customerPdfEnabled||!current?.pdfCandidateEnabled||!current.review||!Object.keys(current.source).every(k=>current.review.source[k]===current.source[k]))return;
  const old=current.review,box=section(artifactBox,'根拠資料集（Evidence Book・内部確認用）');
  box.append(el('p','正式審査で使用した確認済み情報から、収録してよい内容だけを選択してください。原文は収録しません。顧客提出には別の承認が必要です。'));
  const checks=current.evidence.filter(e=>['FACT','EVIDENCE'].includes(e.kind)).map(e=>{
   const label=el('label'),check=el('input');check.type='checkbox';check.style.width='auto';check.style.display='inline-block';
   label.append(check,document.createTextNode(' '+e.statement));box.append(label);return {check,reference:e.reference};
  });
  box.append(button('根拠資料集を生成',guarded(async()=>{
   exact();if(editorDirty)throw Error('未保存の審査入力があります。');
   const references=checks.filter(x=>x.check.checked).map(x=>x.reference);
   if(!references.length||references.length>100)throw Error('収録する根拠を1～100件選択してください。');
   if(!window.confirm('選択した確認済み情報の記述を根拠資料集に収録しますか？'))return;
   const requestId=derivativeRequest(old.id+':book:'+references.map(r=>r.id+':'+r.version+':'+r.hash).join(','));
   const result=await send('/artifacts/generate',{requestId,reviewId:old.id,reviewPayloadHash:old.payloadHash,format:'EVIDENCE_BOOK',references});
   await renderArtifacts();status.textContent=result.status==='FINALIZED'?'根拠資料集を確定しました。':'結果確認が必要です。再送しても再アップロードしません。';
  })));
 }
 async function renderArtifacts(){
  artifactBox.replaceChildren();artifactBox.append(el('h4','確定済み成果物'));
  let result;try{result=await send('/artifacts/list',{});}catch(e){artifactBox.append(el('p','成果物一覧を取得できません：'+e.message));return;}
  for(const a of result.items){
   const row=section(artifactBox,(a.customerReport?'レポートPDF':a.format)+' v'+a.version+'｜'+({INTERNAL_REVIEW:'承認待ち',INTERNALLY_APPROVED:'承認済み',RETURNED:'差戻し',SUPERSEDED:'旧版'}[a.status]||a.status));
   const expected={expectedVersion:a.version,expectedArtifactSha256:a.sha256};
   row.append(button('社内確認用ダウンロード',guarded(async()=>{
    const response=await send('/artifacts/'+encodeURIComponent(a.artifactId)+'/download-internal',expected,true);
    if(response.headers.get('X-Assessment-Output-Status')!=='INTERNAL_ONLY')throw Error('OUTPUT_STATUS_INVALID');
    const url=URL.createObjectURL(await response.blob()),link=el('a');link.href=url;
    link.download='assessment-internal-v'+a.version+'.'+(a.format==='DOCX'?'docx':a.format==='PPTX'?'pptx':'pdf');
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    status.textContent='社内確認用ファイルを取得しました。';
   })));
   if(current?.customerPdfEnabled&&a.customerPdfApproved&&current.review?.id===a.reviewId&&current.review?.payloadHash===a.reviewPayloadHash)
    row.append(button('承認済みPDFをダウンロード',guarded(async()=>{
     exact();if(editorDirty)throw Error('未保存の審査入力があります。');
     const response=await send('/artifacts/'+encodeURIComponent(a.artifactId)+'/download-approved-pdf',expected,true);
     if(response.headers.get('X-Assessment-Output-Status')!=='CUSTOMER_APPROVED_PDF')throw Error('OUTPUT_STATUS_INVALID');
     const url=URL.createObjectURL(await response.blob()),link=el('a');link.href=url;link.download='assessment-approved-v'+a.version+'.pdf';
     document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
     status.textContent='承認済みPDFを取得しました。';
    })));
   if(!current?.customerPdfEnabled&&current?.pdfCandidateEnabled&&a.format==='DOCX'&&a.status==='INTERNALLY_APPROVED'&&current.review?.id===a.reviewId&&current.review?.payloadHash===a.reviewPayloadHash)
    row.append(button('承認済みWordからPDFを生成',guarded(async()=>{
     exact();if(editorDirty)throw Error('未保存の審査入力があります。');
     const requestId=derivativeRequest(a.reviewId+':pdf:'+a.artifactId+':'+a.version+':'+a.sha256);
     const result=await send('/artifacts/generate',{requestId,reviewId:a.reviewId,reviewPayloadHash:a.reviewPayloadHash,format:'PDF',
       source:{artifactId:a.artifactId,version:a.version,sha256:a.sha256}});
     await renderArtifacts();status.textContent=result.status==='FINALIZED'?'PDFを確定しました。別途内部承認が必要です。':'結果確認が必要です。再送しても再アップロードしません。';
    })));
   if(a.status==='INTERNAL_REVIEW'&&(!a.customerReport||current?.customerPdfEnabled))row.append(button(a.customerReport?(a.generatedByMe?'自己承認':'レポートを承認'):'内部承認',guarded(async()=>{
    let reason=a.customerReport?'顧客向けPDFの内容・開示範囲・表示を確認済み':null;
    if(!window.confirm(a.customerReport?'確認用PDFを読み、内容・顧客への開示範囲・表示を確認しましたか？ 承認後は権限のある担当者が提出用PDFを取得できます。':'成果物を確認し、内部承認しますか？ 顧客提出ではありません。'))return;
    if(a.customerReport&&a.generatedByMe){
     const why=window.prompt('原則は別担当者による承認です。自己承認する理由を入力してください。');
     if(why===null)return;
     if(!why.trim())throw Error('自己承認理由を入力してください。');
     reason+=' / SELF_APPROVAL: '+why.trim();
     if(reason.length>2000)throw Error('自己承認理由が長すぎます。');
    }
    await send('/artifacts/'+encodeURIComponent(a.artifactId)+'/approve-internal',{...expected,reviewId:a.reviewId,reviewPayloadHash:a.reviewPayloadHash,reason});
    await renderArtifacts();status.textContent=a.customerReport?'レポートを承認しました。':'内部承認しました。顧客提出不可。';
   })));
  }
  renderEvidenceBookControls();
 }
 window.addEventListener('assessment-workspace-saved',()=>{if(!loaded&&!busy)void refresh({discover:true}).catch(()=>{});else if(loaded)status.textContent='保存版が変わった場合は正式審査を再読込してください。';});
 window.addEventListener('beforeunload',e=>{if(editorDirty){e.preventDefault();e.returnValue='';}});
 // Covers deferred script ordering if the original editor loaded before us.
 if(context?.persistenceEnabled&&version)void refresh({discover:true}).catch(()=>{});
})();
