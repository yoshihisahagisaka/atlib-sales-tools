import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { WscHtmlService, type WscHtmlServiceOptions } from './wscHtmlService';

export interface WscDiagnosisResult { pdf: Buffer; filename: string }
export interface WscSalesServiceOptions extends WscHtmlServiceOptions { renderPdf?: (html: string) => Promise<Buffer> }
const safeFilename = (name: string): string => name.replace(/[\\/:*?"<>|]/g, '_').trim() || '名称未設定';

export class WscPdfCapacityError extends Error {
  constructor() {
    super('WSC_PDF_CAPACITY_EXCEEDED');
    this.name = 'WscPdfCapacityError';
  }
}

export class WscPdfConcurrencyLimiter {
  private active = 0;

  constructor(private readonly maximum = 1) {}

  async run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.active >= this.maximum) throw new WscPdfCapacityError();
    this.active += 1;
    try {
      return await operation();
    } finally {
      this.active -= 1;
    }
  }
}

export async function renderWscPdf(html: string): Promise<Buffer> {
  const logo = `data:image/png;base64,${fs.readFileSync(path.resolve(__dirname, '../wsc/vendor/tools/wsc-vs1/assets/secumie-web.png')).toString('base64')}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    await context.route('**/*', route => /^https?:/i.test(route.request().url()) ? route.abort() : route.continue());
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load', timeout: 30_000 });
    await page.emulateMedia({ media: 'print' });
    let timer: NodeJS.Timeout | undefined;
    try {
      return Buffer.from(await Promise.race([
        page.pdf({
          format: 'A4', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true,
          headerTemplate: '<div></div>',
          footerTemplate: `<div style="width:100%;padding:0 13mm;display:flex;align-items:center;justify-content:space-between;border-top:1px solid #DCE5F0;font:8px sans-serif;color:#1F3556"><img src="${logo}" style="width:82px;height:24px;object-fit:contain"><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
        }),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('WSC_PDF_TIMEOUT')), 60_000); }),
      ]));
    } finally {
      if (timer) clearTimeout(timer);
    }
  } finally {
    await browser.close();
  }
}

export class WscSalesService {
  constructor(
    private readonly options: WscSalesServiceOptions = {},
    private readonly pdfLimiter = new WscPdfConcurrencyLimiter(),
  ) {}
  async diagnose(input: { name: string; url: string; executor: string; mailDomain?: string }): Promise<WscDiagnosisResult> {
    const { html } = await new WscHtmlService(this.options).diagnose(input);
    const pdf = await this.pdfLimiter.run(() => (this.options.renderPdf ?? renderWscPdf)(html));
    return { pdf, filename: `${safeFilename(input.name)}_Webセキュリティ診断レポート.pdf` };
  }
}
