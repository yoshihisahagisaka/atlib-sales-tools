'use strict';
// Build-time only; never shipped in the final runtime image.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const headings=Object.freeze({
  "business-web-consultation-leads.html": "Business Web 無料相談",
  "estimates.html": "原価見積ツール",
  "free-diagnosis-v1.html": "IT経営KAIZEN 無料診断",
  "free-hearing-assessment.html": "無料Gap診断 回答一覧",
  "infravision-partner-leads.html": "InfraVision パートナーリード",
  "isms-diagnostic.html": "ISMS診断 回答一覧",
  "it-management-diagnosis.html": "無料 IT経営診断 案件一覧",
  "kaizen-assessment.html": "情シスKAIZEN 60分診断 一覧",
  "kaizen-diagnostic.html": "情シスKAIZEN診断 回答一覧",
  "market-rates.html": "相場マスタ",
  "marketing-initiatives.html": "施策管理",
  "web-development-partner-leads.html": "Web Development パートナーリード",
  "web-security-check.html": "Webセキュリティ診断"
});
function bodyMarkup(source) {
  const masked=source.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, m=>" ".repeat(m.length));
  const open=[...masked.matchAll(/<body\b[^>]*>/gi)], close=[...masked.matchAll(/<\/body\s*>/gi)];
  if(open.length!==1||close.length!==1||open[0].index+open[0][0].length>=close[0].index)throw Error("BODY_BOUNDARY_MISMATCH");
  return {masked,start:open[0].index+open[0][0].length,end:close[0].index};
}
function returnLinks(markup) {
  return [...markup.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])\/admin\/(?:index\.html)?\1[^>]*>/gi)];
}
function patch(source, expectedHeading) {
  const {masked,start,end}=bodyMarkup(source);
  const body=masked.slice(start,end);
  const h=[...body.matchAll(/<h1\b[^>]*>[\s\S]*?<\/h1\s*>/gi)];
  if(h.length!==1||h[0][0].replace(/<[^>]*>/g,"").trim()!==expectedHeading)throw Error("H1_CONTRACT_MISMATCH");
  const links=returnLinks(body);
  if(links.length>1)throw Error("DUPLICATE_RETURN_LINK");
  if(links.length===1)return {output:source,offset:null,insertion:"",action:"existing"};
  const offset=start+h[0].index+h[0][0].length;
  const insertion=(source.includes("\r\n")?"\r\n":"\n")+'<p><a href="/admin/">営業ポータルへ戻る</a></p>';
  const output=source.slice(0,offset)+insertion+source.slice(offset);
  if(output.slice(0,offset)+output.slice(offset+insertion.length)!==source)throw Error("INVERSE_MISMATCH");
  const b=bodyMarkup(output);
  if(returnLinks(b.masked.slice(b.start,b.end)).length!==1)throw Error("RETURN_LINK_MISMATCH");
  return {output,offset,insertion,action:"insert"};
}
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const root='/app/public/admin';
const mode=process.argv[2];
if(process.argv.length!==3||!['--check','--write'].includes(mode))throw Error('USAGE: --check or --write');
function readRegular(name){
  const file=path.join(root,name), stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)throw Error('NOT_SINGLE_REGULAR_FILE:'+name);
  const bytes=fs.readFileSync(file), source=bytes.toString('utf8');
  if(!Buffer.from(source,'utf8').equals(bytes))throw Error('INVALID_UTF8:'+name);
  return {file,stat,bytes,source};
}
if(fs.existsSync(path.join(root,'index.html')))throw Error('INDEX_ALREADY_EXISTS');
readRegular('partner-leads.css');
const secu=readRegular('secumie-general-leads.html');
const secuBody=bodyMarkup(secu.source);
if(returnLinks(secuBody.masked.slice(secuBody.start,secuBody.end)).length!==1)throw Error('SECU_EXISTING_RETURN_LINK_MISMATCH');
const plans=Object.entries(headings).map(([name,heading])=>{
  try{
    const original=readRegular(name), result=patch(original.source,heading);
    const after=Buffer.from(result.output,'utf8');
    const start=result.offset===null?null:Buffer.byteLength(original.source.slice(0,result.offset),'utf8');
    const size=Buffer.byteLength(result.insertion,'utf8');
    if(start===null?!after.equals(original.bytes):!Buffer.concat([after.subarray(0,start),after.subarray(start+size)]).equals(original.bytes))throw Error('BYTE_INVERSE_MISMATCH');
    return {name,...original,after,action:result.action};
  }catch(error){throw Error(name+': '+error.message);}
});
// Validate every path before the first write. Existing file permissions and ownership are retained.
for(const item of plans){
  if(mode==='--write'&&item.action==='insert')fs.writeFileSync(item.file,item.after,{flag:'r+'});
  if(mode==='--write'){
    const now=fs.lstatSync(item.file);
    if(!fs.readFileSync(item.file).equals(item.after)||now.mode!==item.stat.mode||now.uid!==item.stat.uid||now.gid!==item.stat.gid)throw Error('WRITE_VERIFY_FAILED:'+item.name);
  }
  console.log(JSON.stringify({path:item.name,action:item.action,before:sha(item.bytes),after:sha(item.after),mode:item.stat.mode&0o777,uid:item.stat.uid,gid:item.stat.gid}));
}
console.log('PORTAL_BASE_HTML_ONLY_'+(mode==='--check'?'PREFLIGHT':'PATCH')+'=PASS');
