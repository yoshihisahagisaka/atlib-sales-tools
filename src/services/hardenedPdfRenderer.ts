import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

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

export type PdfRendererCleanupStage = 'context' | 'browser' | 'profile';

export async function cleanupPdfRendererResources(resources: {
  context?: Pick<BrowserContext, 'close'>;
  browser?: Pick<Browser, 'close'>;
  profileDirectory: string;
}): Promise<PdfRendererCleanupStage[]> {
  const failures: PdfRendererCleanupStage[] = [];
  if (resources.context) {
    try { await resources.context.close(); } catch { failures.push('context'); }
  }
  if (resources.browser) {
    try { await resources.browser.close(); } catch { failures.push('browser'); }
  }
  try {
    await rm(resources.profileDirectory, { recursive: true, force: true });
  } catch {
    failures.push('profile');
  }
  return failures;
}

export async function withHardenedPdfPage<T>(operation: (page: Page) => Promise<T>): Promise<T> {
  const profileDirectory = await mkdtemp(path.join(tmpdir(), 'sales-tools-pdf-'));
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let operationFailed = false;
  try {
    browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true,
      env: pdfBrowserEnvironment(profileDirectory),
    });
    context = await browser.newContext({
      javaScriptEnabled: false,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    // Create the initial about:blank page before the catch-all route. Blocking
    // that browser-internal bootstrap navigation prevents Chromium startup.
    await context.route('**/*', route => route.abort('blockedbyclient'));
    // WebSocket and service-worker creation require JavaScript, which is disabled
    // for the static report context. The catch-all request route additionally
    // blocks HTTP(S), file and other external resource acquisition.
    return await operation(page);
  } catch (error) {
    operationFailed = true;
    throw error;
  } finally {
    const failures = await cleanupPdfRendererResources({ context, browser, profileDirectory });
    if (failures.length) {
      console.error('PDF_RENDERER_CLEANUP_FAILED', { stages: failures });
      if (!operationFailed) throw new Error(`PDF_RENDERER_CLEANUP_FAILED:${failures.join(',')}`);
    }
  }
}
