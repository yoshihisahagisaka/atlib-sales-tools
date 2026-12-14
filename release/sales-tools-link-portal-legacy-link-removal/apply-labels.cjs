const fs=require("node:fs"),crypto=require("node:crypto");
const dir="/app/public/admin/";
const rules={
  "index.html": [
    [
      "<a href=\"/admin/it-management-diagnosis.html\">IT経営診断管理</a>",
      ""
    ],
    [
      "<a href=\"/admin/secumie-general-leads.html\">WEB・Insight リード管理</a>",
      "<a href=\"/admin/secumie-general-leads.html\">無料診断管理</a>"
    ],
    [
      "<title>atLIB Sales Tools | 営業ポータル</title>",
      "<title>atLIBサービスポータル</title>"
    ],
    [
      "<p class=\"eyebrow\">atLIB Sales Tools</p><h1>営業ポータル</h1>",
      "<h1>atLIBサービスポータル</h1>"
    ],
    [
      "<section class=\"portal-section\" aria-labelledby=\"services-heading\">\n<h2 id=\"services-heading\">サービス管理・営業資料</h2>\n<div class=\"portal-grid\">\n<article class=\"card portal-card\"><h3>IT経営KAIZEN</h3><div class=\"admin-nav portal-links\"><a href=\"/admin/free-diagnosis-v1.html\">無料診断管理</a><a href=\"https://drive.google.com/drive/folders/1RFrzTmsFRsdeYLnL8B2mZMv0VXRlwO-l?usp=sharing\" target=\"_blank\" rel=\"noopener noreferrer\">営業資料（Google Drive）</a></div></article>\n<article class=\"card portal-card\"><h3>業務KAIZEN</h3><div class=\"admin-nav portal-links\"><a href=\"/admin/business-web-consultation-leads.html\">無料相談管理</a><a href=\"https://drive.google.com/drive/folders/1Yoog-B1j0RE1sh9jddddzo5hd95j9WiH?usp=drive_link\" target=\"_blank\" rel=\"noopener noreferrer\">営業資料（Google Drive）</a></div></article>\n<article class=\"card portal-card\"><h3>SECU:MIE</h3><div class=\"admin-nav portal-links\"><a href=\"/admin/secumie-general-leads.html\">無料診断管理</a><a href=\"https://drive.google.com/drive/folders/1jZbueNC3lV1cSihRjrIFzV7tA01Fbdvm?usp=drive_link\" target=\"_blank\" rel=\"noopener noreferrer\">営業資料（Google Drive）</a></div></article>\n<article class=\"card portal-card\"><h3>Secure Guard</h3><div class=\"admin-nav portal-links\"><p class=\"portal-note\">管理リンク未設定</p><a href=\"https://drive.google.com/drive/folders/1Hz8n5Ex1Gz7yaoNN9kJf1v7AgH1w3ES0?usp=drive_link\" target=\"_blank\" rel=\"noopener noreferrer\">営業資料（Google Drive）</a></div></article>\n<article class=\"card portal-card\"><h3>Secure Send</h3><div class=\"admin-nav portal-links\"><p class=\"portal-note\">管理リンク未設定</p><a href=\"https://drive.google.com/drive/folders/1jiD0FcudQBTUwCF5vtUch1QPSgMYHvWS?usp=drive_link\" target=\"_blank\" rel=\"noopener noreferrer\">営業資料（Google Drive）</a></div></article>\n<article class=\"card portal-card\"><h3>InfraVision</h3><div class=\"admin-nav portal-links\"><a href=\"/admin/infravision-partner-leads.html\">パートナー案件管理</a><a href=\"https://drive.google.com/drive/folders/1aO5qo_C5ohblhEL9znp_u4myWIl8bjk2?usp=drive_link\" target=\"_blank\" rel=\"noopener noreferrer\">営業資料（Google Drive）</a></div></article>\n<article class=\"card portal-card\"><h3>FACTACT</h3><div class=\"admin-nav portal-links\"><p class=\"portal-note\">管理リンク未設定</p><a href=\"https://drive.google.com/drive/folders/1eFYjEuNUFvdjOxUae_SH4AMAUgJhFN0u?usp=drive_link\" target=\"_blank\" rel=\"noopener noreferrer\">営業資料（Google Drive）</a></div></article>\n<article class=\"card portal-card\"><h3>カジュアルコンサル</h3><div class=\"admin-nav portal-links\"><p class=\"portal-note\">管理リンク未設定</p><a href=\"https://drive.google.com/drive/folders/1OgAG1pTPgySHlW6tG9ZI3ROiA-p7oJze?usp=drive_link\" target=\"_blank\" rel=\"noopener noreferrer\">営業資料（Google Drive）</a></div></article>\n<article class=\"card portal-card\"><h3>UTM・ネットワーク</h3><div class=\"admin-nav portal-links\"><p class=\"portal-note\">管理リンク未設定</p><a href=\"https://drive.google.com/drive/folders/1pn-xOB2KjCEaAmh-bYHeO8mCuBfOiDWJ?usp=drive_link\" target=\"_blank\" rel=\"noopener noreferrer\">営業資料（Google Drive）</a></div></article>\n</div></section>",
      "<section class=\"portal-section\" aria-labelledby=\"services-heading\">\n<h2 id=\"services-heading\">サービス管理</h2>\n<div class=\"portal-grid\">\n<article class=\"card portal-card\"><h3>IT経営KAIZEN</h3><div class=\"admin-nav portal-links\"><a href=\"/admin/free-diagnosis-v1.html\">無料診断管理</a></div></article>\n<article class=\"card portal-card\"><h3>業務KAIZEN</h3><div class=\"admin-nav portal-links\"><a href=\"/admin/business-web-consultation-leads.html\">無料相談管理</a></div></article>\n<article class=\"card portal-card\"><h3>SECU:MIE</h3><div class=\"admin-nav portal-links\"><a href=\"/admin/secumie-general-leads.html\">無料診断管理</a></div></article>\n<article class=\"card portal-card\"><h3>InfraVision</h3><div class=\"admin-nav portal-links\"><a href=\"/admin/infravision-partner-leads.html\">パートナー案件管理</a></div></article>\n<article class=\"card portal-card\"><h3>Web開発</h3><div class=\"admin-nav portal-links\"><a href=\"/admin/web-development-partner-leads.html\">パートナー案件管理</a></div></article>\n</div></section>"
    ],
    [
      "<section class=\"portal-section\" aria-labelledby=\"common-heading\"><h2 id=\"common-heading\">共通営業支援</h2><div class=\"card portal-card\"><nav class=\"admin-nav\" aria-label=\"共通営業支援\"><a href=\"/admin/marketing-initiatives.html\">施策管理</a>\n<a href=\"/admin/estimates.html\">原価見積ツール</a>\n<a href=\"/admin/market-rates.html\">市場価格管理</a>\n<a href=\"/admin/isms-diagnostic.html\">ISMS支援診断</a>\n<a href=\"/admin/web-security-check.html\">WEBセキュリティ診断</a>\n<a href=\"/admin/free-hearing-assessment.html\">無料Gap診断</a>\n<a href=\"/admin/kaizen-diagnostic.html\">情シスKAIZEN診断</a>\n<a href=\"/admin/kaizen-assessment.html\">情シスKAIZEN 60分診断</a>\n<a href=\"/admin/web-development-partner-leads.html\">Web開発パートナー案件管理</a>\n<a href=\"https://sites.google.com/atlib.jp/atlib-training/%E3%83%9B%E3%83%BC%E3%83%A0\" target=\"_blank\" rel=\"noopener noreferrer\">研修・マニュアル</a>\n<a href=\"https://drive.google.com/drive/folders/1h5d7mzVFCwYwjNZSgdkivS-qTlqhuCpB\" target=\"_blank\" rel=\"noopener noreferrer\">営業資料（Google Drive）</a>\n<a href=\"https://drive.google.com/drive/folders/1nMatqfP1_UqafOw2GqF2Pmb76IGhgnFz?usp=drive_link\" target=\"_blank\" rel=\"noopener noreferrer\">共通営業資料</a>\n<a href=\"https://drive.google.com/drive/folders/1U_LaurdwduboCAYY_f0QuKkOlLBC3Nr-?usp=drive_link\" target=\"_blank\" rel=\"noopener noreferrer\">国連協・共同購買資料</a></nav></div></section>",
      "<section class=\"portal-section\" aria-labelledby=\"common-heading\"><h2 id=\"common-heading\">共通営業支援</h2><div class=\"card portal-card\"><nav class=\"admin-nav\" aria-label=\"共通営業支援\"><a href=\"/admin/marketing-initiatives.html\">施策管理</a>\n<a href=\"https://sites.google.com/atlib.jp/atlib-training/%E3%83%9B%E3%83%BC%E3%83%A0\" target=\"_blank\" rel=\"noopener noreferrer\">研修・マニュアル</a>\n<a href=\"https://drive.google.com/drive/folders/1h5d7mzVFCwYwjNZSgdkivS-qTlqhuCpB\" target=\"_blank\" rel=\"noopener noreferrer\">営業資料</a></nav></div></section>"
    ]
  ],
  "secumie-general-leads.html": [
    [
      "SECU:MIE｜リード・営業管理",
      "SECU:MIE｜無料診断管理",
      2
    ],
    [
      "<a href=\"/admin/\">Sales Tools</a>",
      "<a href=\"/admin/\">atLIBサービスポータルへ戻る</a>"
    ]
  ],
  "business-web-consultation-leads.html": [
    [
      "<a href=\"/admin/\">営業ポータルへ戻る</a>",
      "<a href=\"/admin/\">atLIBサービスポータルへ戻る</a>"
    ],
    [
      "<th>Direction</th>",
      "<th>改善の方向性</th>"
    ],
    [
      "const esc=s=>",
      "const directionLabel=s=>({DETERMINED:'方向性提示済み（詳細参照）',TO_BE_CLARIFICATION:'目指す状態の確認が必要',SCOPE_CLARIFICATION:'対象範囲の確認が必要'}[s]||'要確認');const esc=s=>"
    ],
    [
      "${esc(x.direction||'-')} / ${esc(x.directionStatus)}",
      "${esc(directionLabel(x.directionStatus))}"
    ]
  ],
  "free-diagnosis-v1.html": [
    [
      "<a href=\"/admin/\">営業ポータルへ戻る</a>",
      "<a href=\"/admin/\">atLIBサービスポータルへ戻る</a>"
    ]
  ]
};
const expected={
  "index.html": "af670591d7fd58930556d12eba2255ef8220faf1",
  "secumie-general-leads.html": "d1d9a2d66790c9dd813198e4f14761a32773cafc",
  "business-web-consultation-leads.html": "fa578a338f1550ddf6cd855008ef72499dda4c83"
};
const expectedAfter={
  "index.html": "d0c8ac40d2db119399e9ecf8f461223ec55b9775",
  "secumie-general-leads.html": "b785596dbbb4275510282c24c04e645111a46aab",
  "business-web-consultation-leads.html": "c70798b83e1228d6bb974e8d1f46250188460075"
};
const checkOnly=process.argv.length===3&&process.argv[2]==="--check";
if(process.argv.length!==2&&!checkOnly)throw Error("INVALID_ARGUMENT");
function inspect(source){
 const crlf=(source.match(/\r\n/g)||[]).length;
 const lf=(source.match(/\n/g)||[]).length;
 const cr=(source.match(/\r/g)||[]).length;
 if(cr!==crlf||(crlf>0&&crlf!==lf))throw Error("MIXED_OR_UNSUPPORTED_EOL");
 return {eol:crlf>0?"CRLF":"LF",normalized:crlf>0?source.replace(/\r\n/g,"\n"):source};
}
const gitBlob=b=>crypto.createHash("sha1").update("blob "+b.length+"\0").update(b).digest("hex");
const sha256=b=>crypto.createHash("sha256").update(b).digest("hex");
const plans=[],failures=[];
for(const [name,list] of Object.entries(rules)){
  try{
    const path=dir+name,st=fs.lstatSync(path);
    if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)throw Error("INVALID_FILE");
    const before=fs.readFileSync(path);
    const source=before.toString("utf8");
    if(!Buffer.from(source,"utf8").equals(before))throw Error("INVALID_UTF8");
    const rawBlob=gitBlob(before);
    // Record the measured bytes even if the subsequent content gate fails.
    console.log(JSON.stringify({path:name,bytes:before.length,rawBlob,sha256:sha256(before)}));
    let eol="preserve",s=source;
    if(expected[name]){
      // Accept ONLY the exact reviewed LF bytes, or their uniform CRLF encoding.
      const v=inspect(source);eol=v.eol;s=v.normalized;
      const normalizedBlob=gitBlob(Buffer.from(s,"utf8"));
      console.log(JSON.stringify({path:name,eol,normalizedBlob,expectedBlob:expected[name]}));
      if(normalizedBlob!==expected[name])throw Error("BASE_BLOB_MISMATCH");
    }
    for(const [from,to,n=1] of list){
      if(s.split(from).length!==n+1)throw Error("MARKER_MISMATCH");
      s=s.split(from).join(to);
    }
    if(expectedAfter[name]&&gitBlob(Buffer.from(s,"utf8"))!==expectedAfter[name])throw Error("OUTPUT_BLOB_MISMATCH");
    const after=Buffer.from(eol==="CRLF"?s.replace(/\n/g,"\r\n"):s,"utf8");
    plans.push({name,path,st,before,after,eol});
  }catch(e){failures.push(name+":"+e.message);console.error("PORTAL_PREFLIGHT_FAILURE:"+name+":"+e.message)}
}
if(failures.length)throw Error("PORTAL_PREFLIGHT_STOP:"+failures.join(";"));
for(const {name,path,st,before,after,eol} of plans){
  if(!checkOnly){
    fs.writeFileSync(path,after,{flag:"w"});
    const now=fs.statSync(path);
    if(!fs.readFileSync(path).equals(after)||st.mode!==now.mode||st.uid!==now.uid||st.gid!==now.gid)throw Error("WRITE_VERIFY_FAILED:"+name);
  }
  console.log(JSON.stringify({path:name,eol,before:sha256(before),after:sha256(after)}));
}
console.log("PORTAL_LABELS_"+(checkOnly?"PREFLIGHT":"PATCH")+"=PASS");
