import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createAdminWebSecurityCheckRouter } from '../src/routes/adminWebSecurityCheck';
import type { WscSalesService } from '../src/services/wscSalesService';

test('WSC form is scoped, initially empty, and resists employee-email autofill', () => {
  const html = fs.readFileSync(path.resolve('public/admin/web-security-check.html'), 'utf8');
  const script = fs.readFileSync(path.resolve('public/admin/web-security-check.js'), 'utf8');
  const css = fs.readFileSync(path.resolve('public/css/style.css'), 'utf8');
  assert.match(html, /class="page wsc-admin-page"/);
  assert.match(html, /id="single-form" autocomplete="off"/);
  assert.match(html, /id="company"[^>]*type="text"/);
  assert.match(html, /id="url"[^>]*type="url"/);
  assert.match(html, /id="company-email"[^>]*autocomplete="new-password"[^>]*readonly[^>]*value=""/);
  assert.match(html, /id="mail-domain"[^>]*type="text"[^>]*value=""/);
  assert.match(script, /companyEmail\.value = ''/);
  assert.match(script, /mailDomain\.value = ''/);
  assert.match(script, /mailDomain\.value = parts\[1\]\.toLowerCase\(\)/);
  assert.match(css, /\.wsc-admin-page \.form-row input/);
});

test('unexpected PDF failure is logged safely and returned as a fixed Japanese message', async () => {
  const app = express();
  app.use(express.json());
  const service = { diagnose: async () => { throw new Error('page.setContent failed for https://secret.example/ user@example.jp token=raw-value'); } } as unknown as WscSalesService;
  app.use('/api/admin/web-security-check', createAdminWebSecurityCheckRouter(service));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const logs: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { logs.push(args.map(String).join(' ')); };
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/admin/web-security-check/diagnose`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Synthetic', url: 'https://example.org/' }),
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: '診断レポートの生成に失敗しました。管理担当者へお問い合わせください。' });
    assert.equal(logs.length, 1);
    assert.match(logs[0]!, /wsc_diagnosis_failed/);
    assert.doesNotMatch(logs[0]!, /secret\.example|user@example|raw-value/);
    assert.match(logs[0]!, /\[URL\]|\[EMAIL\]|\[REDACTED\]/);
  } finally {
    console.error = original;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
