'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

assert.notEqual(process.getuid(), 0, 'verification must run non-root');
const phase = process.argv[2];
const targets = {
  '/app/public/admin/web-security-check.html': ['6cd190e126c1a0b47624eb54e8acaf2db12b9fe0d61aa6fa6f2b1c282795c224', '5aebfe95238d12c6df83e6980fc5ce1496f426ee3e57e6ef19832ea9a75ce307'],
  '/app/public/admin/web-security-check.js': ['e28e3eccbeff9f50d3720de6e45bfdcd443dad3d95a85b09a5b27ad2dcd10a3f', '6ec0cd0447a4a012bacf53cee16204689e497e52f8f4596814d5484972004a54'],
  '/app/public/css/style.css': ['bfb34c6ed407b1058449d954342671fd686d428c0f933967a1da033e9345b556', '853c768d845286d9e4ef3941fef06f5bf2ac06d0a37e95b886f0dd3dbbc8272c'],
  '/app/dist/routes/adminWebSecurityCheck.js': ['df195f37d3f4b4e1baae09b4b7c2eb818d11c4f2a382c52a5eb3339c5c6e3f7a', '0e650e064795045e8d67a45a9f1ba2ceea2b8167bcf5235656a1dac9ed495354'],
};
const excluded = new Set(Object.keys(targets));
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const actual = file => sha256(fs.readFileSync(file));
function fingerprint() {
  const hash = crypto.createHash('sha256');
  function visit(file) {
    if (excluded.has(file)) return;
    const stat = fs.lstatSync(file);
    hash.update(JSON.stringify([file, stat.mode, stat.uid, stat.gid, stat.isSymbolicLink() ? fs.readlinkSync(file) : null]) + '\n');
    if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) visit(path.join(file, name));
    else if (stat.isFile()) hash.update(sha256(fs.readFileSync(file)));
  }
  visit('/app');
  return hash.digest('hex');
}
const stateFile = '/tmp/wsc169-overlay-state.json';
if (phase === 'before') {
  for (const [file, [before]] of Object.entries(targets)) assert.equal(actual(file), before, `unapproved baseline: ${file}`);
  const state = { fingerprint: fingerprint() };
  fs.writeFileSync(stateFile, JSON.stringify(state));
  console.log(`WSC169_APPROVED_BASELINE=PASS; FINGERPRINT=${state.fingerprint}`);
} else if (phase === 'after') {
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const [file, [, after]] of Object.entries(targets)) assert.equal(actual(file), after, `unexpected overlay content: ${file}`);
  assert.equal(fingerprint(), state.fingerprint, 'non-target application/runtime content changed');
  console.log(`WSC169_ONLY_FOUR_FILES_CHANGED=PASS; FINGERPRINT=${state.fingerprint}`);
} else {
  throw new Error('expected before or after');
}
