'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

assert.notEqual(process.getuid(), 0, 'verification must run non-root');
const phase = process.argv[2];
const targets = {
  '/app/public/admin/web-security-check.html': '5aebfe95238d12c6df83e6980fc5ce1496f426ee3e57e6ef19832ea9a75ce307',
  '/app/public/admin/web-security-check.js': '6ec0cd0447a4a012bacf53cee16204689e497e52f8f4596814d5484972004a54',
  '/app/public/css/style.css': '853c768d845286d9e4ef3941fef06f5bf2ac06d0a37e95b886f0dd3dbbc8272c',
  '/app/dist/routes/adminWebSecurityCheck.js': '0e650e064795045e8d67a45a9f1ba2ceea2b8167bcf5235656a1dac9ed495354',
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
const stateFile = '/tmp/wsc169-prod-overlay-state.json';
if (phase === 'before') {
  const state = {
    fingerprint: fingerprint(),
    targetHashes: Object.fromEntries(Object.keys(targets).map(file => [file, actual(file)])),
  };
  fs.writeFileSync(stateFile, JSON.stringify(state));
  console.log(`WSC169_PROD_BASELINE=PASS; FINGERPRINT=${state.fingerprint}; TARGETS=${JSON.stringify(state.targetHashes)}`);
} else if (phase === 'after') {
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const [file, expected] of Object.entries(targets)) assert.equal(actual(file), expected, `unexpected overlay content: ${file}`);
  assert.equal(fingerprint(), state.fingerprint, 'non-target application/runtime content changed');
  console.log(`WSC169_ONLY_FOUR_FILES_CHANGED=PASS; FINGERPRINT=${state.fingerprint}`);
} else {
  throw new Error('expected before or after');
}
