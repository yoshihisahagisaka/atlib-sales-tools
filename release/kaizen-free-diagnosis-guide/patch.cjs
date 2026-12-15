'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const guide = '/app/public/it-management-kaizen/free-diagnosis/';
// PR #172 previously proved that the Windows checkout may use uniform CRLF.
// Accept only the exact reviewed Git blob or its deterministic CRLF byte encoding.
// Both raw SHA-256 variants are independently derived from the approved Git bytes.
const original = {
  'index.html': {
    blob: '8318d370db583a396b127f7371fe64a81bcef89f',
    LF: '43d964eb79b0bda36133cc6c26191c8c36fa34702ff99417889a7b37eddf9332',
    CRLF: '5def6e968b7550c6439b725aecfaa188054b5e5e40beade2eab36e5456959493',
  },
  'app.js': {
    blob: '734fc2d58f5fc822bff96b68366c3e9f01f90b57',
    LF: 'd8a696b90ea02bfda5484cecd56333cb6fb99883d55eac8997a19db15fa3ddc3',
    CRLF: '1e8c578b863d3675c96467cdeb6fcc698aa7af1d756aa6af3e224a3b660b4a8e',
  },
};
const gitBlob = bytes => crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
function inspectEol(source) {
  // Same uniform-EOL contract as release/sales-tools-link-portal-legacy-link-removal/apply-labels.cjs.
  const crlf = (source.match(/\r\n/g)||[]).length;
  const lf = (source.match(/\n/g)||[]).length;
  const cr = (source.match(/\r/g)||[]).length;
  if (cr !== crlf || (crlf > 0 && crlf !== lf)) throw Error('MIXED_OR_UNSUPPORTED_EOL');
  return {eol:crlf>0?'CRLF':'LF', normalized:crlf>0?source.replace(/\r\n/g,'\n'):source};
}
function verifyBaseline(file, bytes, expected) {
  const raw = sha(bytes);
  console.log(JSON.stringify({file,bytes:bytes.length,rawSha256:raw}));
  const source = bytes.toString('utf8');
  assert.ok(Buffer.from(source,'utf8').equals(bytes),'STOP: invalid UTF8 '+file);
  const {eol, normalized} = inspectEol(source);
  const canonical = Buffer.from(normalized,'utf8');
  // Require both exact raw encoding and original source identity; no whitespace/content relaxation.
  assert.equal(raw,expected[eol],'STOP: unrelated production baseline '+file);
  assert.equal(sha(canonical),expected.LF,'STOP: canonical SHA256 mismatch '+file);
  const normalizedBlob = gitBlob(canonical);
  assert.equal(normalizedBlob,expected.blob,'STOP: canonical Git blob mismatch '+file);
  console.log('KAIZEN_BASELINE=PASS',JSON.stringify({file,eol,rawSha256:raw,normalizedBlob}));
}
function patch(source) {
  const re = /^([ \t]*)app\.use\(([\w$.]+)\.static\(([\w$.]+)\.join\(__dirname,\s*['"]\.\.\/public['"]\)\)\);[ \t]*$/gm;
  const matches = [...source.matchAll(re)];
  assert.equal(matches.length, 1, 'STOP: expected exactly one existing public static mount');
  const [anchor, indent, express, p] = matches[0];
  assert.match(source.slice(0, matches[0].index), /adminAuthGate/, 'STOP: preexisting admin mount missing');
  const block = [
    'app.use(' + express + '.static(' + p + ".join(__dirname, '../public'), {",
    '  setHeaders: (res, filePath) => {',
    "    if (filePath !== " + p + ".join(__dirname, '../public/it-management-kaizen/free-diagnosis/index.html')) return;",
    '    const canonicalHost = value =>',
    "      typeof value === 'string' && /^sales\\.atlib\\.jp(?::443)?$/iu.test(value);",
    '    const host = res.req?.headers.host;',
    "    const forwarded = res.req?.headers['x-forwarded-host'];",
    "    if (process.env.K_SERVICE !== 'sales-tools' ||",
    '        !canonicalHost(host) ||',
    '        (forwarded !== undefined && !canonicalHost(forwarded))) {',
    "      res.setHeader('X-Robots-Tag', 'noindex, nofollow');",
    '    }',
    '  },',
    '}));',
  ].map(line => indent + line).join('\n');
  const start = matches[0].index;
  const result = source.slice(0, start) + block + source.slice(start + anchor.length);
  assert.equal(result.slice(0, start) + anchor + result.slice(start + block.length), source);
  new vm.Script(result);
  return result;
}
function selfTest() {
  const lf = Buffer.from('alpha\nbeta\n','utf8');
  const crlf = Buffer.from('alpha\r\nbeta\r\n','utf8');
  const expected = {blob:gitBlob(lf),LF:sha(lf),CRLF:sha(crlf)};
  verifyBaseline('LF fixture',lf,expected);
  verifyBaseline('CRLF fixture',crlf,expected);
  for (const invalid of [
    Buffer.from('alpha\r\nbeta\n'),
    Buffer.from('alpha\rbeta\n'),
    Buffer.from('alpha\nBETA\n'),
    Buffer.from('alpha\nbeta'),
    Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),lf]),
    Buffer.from([0xff,0xfe]),
  ]) assert.throws(()=>verifyBaseline('rejected fixture',invalid,expected));
  assert.throws(()=>verifyBaseline('wrong Git blob fixture',lf,{...expected,blob:'0'.repeat(40)}));
  console.log('KAIZEN_BASELINE_FIXTURE=PASS (LF/CRLF 2 positive; 7 negative)');
  const fixture = "app.use('/admin', ...adminAuthGate, express.static(path.join(__dirname, '../public/admin')));\n" +
    "app.use(express.static(path.join(__dirname, '../public')));\n";
  const compiled = fixture.replaceAll('express.static','express_1.default.static').replaceAll('path.join','path_1.default.join');
  for (const [src, aliases] of [[fixture, {express:null,path}], [compiled, {express_1:{default:null},path_1:{default:path}}]]) {
    let callback;
    const express = {static: (dir, options) => { if(options) callback = options.setHeaders; return () => {}; }};
    if ('express' in aliases) aliases.express=express; else aliases.express_1.default=express;
    const env = {};
    vm.runInNewContext(patch(src), { ...aliases, __dirname:'/app/dist', app:{use(){}}, adminAuthGate:[], process:{env} });
    assert.equal(typeof callback,'function');
    const target = path.join('/app/dist','../public/it-management-kaizen/free-diagnosis/index.html');
    for (const [service, host, forwarded, file, expected] of [
      ['sales-tools','sales.atlib.jp',undefined,target,undefined],
      ['sales-tools','sales.atlib.jp:443','sales.atlib.jp',target,undefined],
      ['sales-tools','SALES.ATLIB.JP',undefined,target,undefined],
      ['sales-tools','preview.a.run.app',undefined,target,'noindex, nofollow'],
      ['sales-tools','sales.atlib.jp','preview.a.run.app',target,'noindex, nofollow'],
      ['sales-tools','sales.atlib.jp','sales.atlib.jp, preview.a.run.app',target,'noindex, nofollow'],
      ['sales-tools',undefined,undefined,target,'noindex, nofollow'],
      ['sales-tools-staging','sales.atlib.jp',undefined,target,'noindex, nofollow'],
      [undefined,'sales.atlib.jp',undefined,target,'noindex, nofollow'],
      ['sales-tools-staging','preview.a.run.app',undefined,'/app/public/admin/index.html',undefined],
      ['sales-tools-staging','preview.a.run.app',undefined,'/app/public/it-management-kaizen/free-diagnosis/app.js',undefined],
    ]) {
      env.K_SERVICE=service;
      let actual;
      callback({req:{headers:{host,'x-forwarded-host':forwarded}},setHeader:(key,value)=>{assert.equal(key,'X-Robots-Tag'); actual=value;}},file);
      assert.equal(actual,expected,JSON.stringify([service,host,forwarded,file]));
    }
  }
  assert.throws(()=>patch(fixture + fixture));
  assert.throws(()=>patch('const x = 1;'));
  console.log('KAIZEN_INDEX_GUARD_FIXTURE=PASS (22 cases plus anchor rejection)');
}
selfTest();
if (process.argv.includes('--self-test')) process.exit(0);
for (const [file, expected] of Object.entries(original)) verifyBaseline(file,fs.readFileSync(guide+file),expected);
for (const file of ['guide.css','it-management-kaizen-logo-v1.png']) assert.equal(fs.existsSync(guide+file),false,'STOP: unexpected existing '+file);
const server = fs.readFileSync('/app/dist/server.js','utf8');
const result = patch(server);
if (process.argv.includes('--check')) {
  console.log('KAIZEN_OVERLAY_PREFLIGHT=PASS',JSON.stringify({before:sha(server),after:sha(result)}));
  process.exit(0);
}
fs.mkdirSync('/overlay-out',{recursive:true});
fs.writeFileSync('/overlay-out/server.js', result, {mode:0o644});
fs.chmodSync('/overlay-out/server.js',0o644);
console.log('KAIZEN_RUNTIME_PATCH=PASS',JSON.stringify({before:sha(server),after:sha(result)}));
