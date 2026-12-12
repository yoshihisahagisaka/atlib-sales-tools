import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanupPdfRendererResources, pdfBrowserEnvironment, withHardenedPdfPage } from '../src/services/hardenedPdfRenderer';

test('passes only the PDF browser environment allowlist', () => {
  const environment = pdfBrowserEnvironment('/tmp/pdf-profile', {
    PATH: '/usr/bin',
    PLAYWRIGHT_BROWSERS_PATH: '/ms-playwright',
    LANG: 'ja_JP.UTF-8',
    FONTCONFIG_PATH: '/etc/fonts',
    DATABASE_URL: 'postgres://secret',
    SMTP_PASSWORD: 'secret',
    GOOGLE_OAUTH_CLIENT_SECRET: 'secret',
    SLACK_WEBHOOK_DIAGNOSTIC: 'secret',
    NODE_OPTIONS: '--require=/tmp/untrusted.js',
    SystemRoot: 'C:\\Windows',
    LOCALAPPDATA: 'C:\\Users\\test\\AppData\\Local',
  });
  assert.deepEqual(environment, {
    HOME: '/tmp/pdf-profile', TMPDIR: '/tmp/pdf-profile', TMP: '/tmp/pdf-profile', TEMP: '/tmp/pdf-profile',
    PATH: '/usr/bin', PLAYWRIGHT_BROWSERS_PATH: '/ms-playwright', LANG: 'ja_JP.UTF-8', FONTCONFIG_PATH: '/etc/fonts',
    SystemRoot: 'C:\\Windows',
    LOCALAPPDATA: 'C:\\Users\\test\\AppData\\Local',
  });
});

test('cleanup attempts context, browser, and profile independently', async () => {
  const profileDirectory = await mkdtemp(path.join(tmpdir(), 'pdf-cleanup-test-'));
  const attempted: string[] = [];
  const failures = await cleanupPdfRendererResources({
    context: { close: async () => { attempted.push('context'); throw new Error('synthetic context failure'); } },
    browser: { close: async () => { attempted.push('browser'); throw new Error('synthetic browser failure'); } },
    profileDirectory,
  });
  assert.deepEqual(attempted, ['context', 'browser']);
  assert.deepEqual(failures, ['context', 'browser']);
  await assert.rejects(stat(profileDirectory));
});

test('hardened Chromium disables script and all external requests', { timeout: 30_000, skip: process.platform === 'win32' && 'Windows headless shell sandbox cannot create a renderer process' }, async () => {
  await withHardenedPdfPage(async page => {
    await page.setContent(`<!doctype html><html><body>
      <script>
        document.body.dataset.script = 'executed';
        fetch('https://example.invalid/leak');
        new WebSocket('wss://example.invalid/socket');
        navigator.serviceWorker.register('https://example.invalid/worker.js');
      </script>
      <img src="https://example.invalid/image.png"><p lang="ja">日本語PDF</p>
    </body></html>`, { waitUntil: 'load', timeout: 10_000 });
    assert.equal(await page.locator('body').getAttribute('data-script'), null);
    assert.equal(await page.locator('p').textContent(), '日本語PDF');
    assert.equal(await page.locator('img').evaluate(image => Reflect.get(image, 'naturalWidth')), 0);
    const pdf = await page.pdf({ format: 'A4', printBackground: true });
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  });
});

test('hardened Chromium closes after a renderer failure', { timeout: 30_000, skip: process.platform === 'win32' && 'Windows headless shell sandbox cannot create a renderer process' }, async () => {
  await assert.rejects(withHardenedPdfPage(async () => { throw new Error('synthetic renderer failure'); }), /synthetic renderer failure/);
  await withHardenedPdfPage(async page => {
    await page.setContent('<p>recovered</p>');
    assert.equal(await page.locator('p').textContent(), 'recovered');
  });
});
