import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type Page } from 'playwright';

const inheritedEnvironment = [
  'PATH',
  'PLAYWRIGHT_BROWSERS_PATH',
  'LANG',
  'LC_ALL',
  'FONTCONFIG_FILE',
  'FONTCONFIG_PATH',
  'LD_LIBRARY_PATH',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'SystemRoot',
  'WINDIR',
  'LOCALAPPDATA',
  'APPDATA',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
] as const;

export function pdfBrowserEnvironment(
  profileDirectory: string,
  source: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const environment: Record<string, string> = {
    HOME: profileDirectory,
    TMPDIR: profileDirectory,
    TMP: profileDirectory,
    TEMP: profileDirectory,
  };
  for (const name of inheritedEnvironment) {
    const value = source[name];
    if (value) environment[name] = value;
  }
  return environment;
}

export async function withHardenedPdfPage<T>(operation: (page: Page) => Promise<T>): Promise<T> {
  const profileDirectory = await mkdtemp(path.join(tmpdir(), 'sales-tools-pdf-'));
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true,
      env: pdfBrowserEnvironment(profileDirectory),
    });
    const context = await browser.newContext({
      javaScriptEnabled: false,
      serviceWorkers: 'block',
    });
    try {
      const page = await context.newPage();
      // Create the initial about:blank page before the catch-all route. Blocking
      // that browser-internal bootstrap navigation prevents Chromium startup.
      await context.route('**/*', route => route.abort('blockedbyclient'));
      // WebSocket and service-worker creation require JavaScript, which is disabled
      // for the static report context. The catch-all request route additionally
      // blocks HTTP(S), file and other external resource acquisition.
      return await operation(page);
    } finally {
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await rm(profileDirectory, { recursive: true, force: true });
  }
}
