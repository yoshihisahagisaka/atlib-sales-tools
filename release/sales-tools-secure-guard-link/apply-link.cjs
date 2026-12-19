'use strict';
// One HTML change only. Reuse the exact UTF-8/LF-or-uniform-CRLF gate from PR #172.
const fs=require('node:fs'),crypto=require('node:crypto');
const FILE='/app/public/admin/index.html';
const BEFORE='d0c8ac40d2db119399e9ecf8f461223ec55b9775';
const AFTER='090a5068aa18ac8eb6e492062cef5f23b7b17f00';
const ANCHOR='<article class="card portal-card"><h3>InfraVision</h3>';
const CARD="<article class=\"card portal-card\"><h3>Secure Guard</h3><div class=\"admin-nav portal-links\"><a href=\"https://guard.atlib.jp/\" target=\"_blank\" rel=\"noopener noreferrer\">管理画面（ログイン）</a></div></article>\n";
const gitBlob=b=>crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const sha256=b=>crypto.createHash('sha256').update(b).digest('hex');
function transform(before){
  const source=before.toString('utf8');
  if(!Buffer.from(source,'utf8').equals(before))throw Error('INVALID_UTF8');
  const crlf=(source.match(/\r\n/g)||[]).length;
  const lf=(source.match(/\n/g)||[]).length;
  const cr=(source.match(/\r/g)||[]).length;
  if(cr!==crlf||(crlf>0&&crlf!==lf))throw Error('MIXED_OR_UNSUPPORTED_EOL');
  const normalized=crlf?source.replace(/\r\n/g,'\n'):source;
  if(gitBlob(Buffer.from(normalized,'utf8'))!==BEFORE)throw Error('BASE_BLOB_MISMATCH');
  if(normalized.split(ANCHOR).length!==2||normalized.includes('https://guard.atlib.jp/'))throw Error('ANCHOR_OR_DUPLICATE');
  const output=normalized.replace(ANCHOR,CARD+ANCHOR);
  if(output.replace(CARD,'')!==normalized||gitBlob(Buffer.from(output,'utf8'))!==AFTER)throw Error('OUTPUT_BLOB_MISMATCH');
  return Buffer.from(crlf?output.replace(/\n/g,'\r\n'):output,'utf8');
}
module.exports={transform};
if(require.main===module){
  const mode=process.argv[2];
  if(process.argv.length!==3||!['--check','--write'].includes(mode))throw Error('USAGE: --check or --write');
  const st=fs.lstatSync(FILE);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)throw Error('INVALID_FILE');
  const before=fs.readFileSync(FILE);
  console.log(JSON.stringify({path:FILE,bytes:before.length,rawBlob:gitBlob(before),sha256:sha256(before)}));
  const after=transform(before);
  if(mode==='--write'){
    fs.writeFileSync(FILE,after,{flag:'w'});
    const now=fs.lstatSync(FILE);
    if(!fs.readFileSync(FILE).equals(after)||now.mode!==st.mode||now.uid!==st.uid||now.gid!==st.gid)throw Error('WRITE_VERIFY_FAILED');
  }
  console.log(JSON.stringify({path:FILE,before:sha256(before),after:sha256(after),mode:st.mode&0o777,uid:st.uid,gid:st.gid}));
  console.log('SECURE_GUARD_LINK_'+(mode==='--check'?'PREFLIGHT':'PATCH')+'=PASS');
}
