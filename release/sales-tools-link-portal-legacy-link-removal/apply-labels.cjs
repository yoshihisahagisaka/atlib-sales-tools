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
const checkOnly=process.argv[2]==="--check";
const plans=[];
for(const [name,list] of Object.entries(rules)){
  const path=dir+name,st=fs.lstatSync(path);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)throw Error("INVALID_FILE:"+name);
  const before=fs.readFileSync(path);
  let s=before.toString("utf8");
  if(!Buffer.from(s,"utf8").equals(before))throw Error("INVALID_UTF8:"+name);
  const blob=crypto.createHash("sha1").update("blob "+before.length+"\0").update(before).digest("hex");
  if(expected[name]&&blob!==expected[name])throw Error("BASE_BLOB_MISMATCH:"+name);
  for(const [from,to,n=1] of list){
    if(s.split(from).length!==n+1)throw Error("MARKER_MISMATCH:"+name);
    s=s.split(from).join(to);
  }
  plans.push({name,path,st,before,after:Buffer.from(s,"utf8")});
}
for(const {name,path,st,before,after} of plans){
  if(!checkOnly){
    fs.writeFileSync(path,after,{flag:"r+"});
    const now=fs.statSync(path);
    if(!fs.readFileSync(path).equals(after)||st.mode!==now.mode||st.uid!==now.uid||st.gid!==now.gid)throw Error("WRITE_VERIFY_FAILED:"+name);
  }
  console.log(JSON.stringify({path:name,before:crypto.createHash("sha256").update(before).digest("hex"),after:crypto.createHash("sha256").update(after).digest("hex")}));
}
