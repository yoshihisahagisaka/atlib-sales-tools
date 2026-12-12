import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { WscSalesService } from '../services/wscSalesService';

const input = z.object({
  name: z.string().trim().min(1).max(500),
  url: z.string().trim().min(1).max(2_000),
  companyEmail: z.string().trim().email().max(254).optional(),
  mailDomain: z.string().trim().max(253).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.mailDomain && !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(value.mailDomain)) ctx.addIssue({ code: 'custom', path: ['mailDomain'], message: 'INVALID_MAIL_DOMAIN' });
});
const csvSource = z.object({ source: z.string().min(1).max(2_000_000) }).strict();

const nativeImport = Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<unknown>;
const wscCsv = () => nativeImport(pathToFileURL(path.resolve(__dirname, '../wsc/vendor/tools/wsc-phase2a/csv.mjs')).href) as Promise<{ parseCompaniesCsv(source: string): { companies: Array<{ name: string; url: string; mailDomain?: string }>; errors: Array<{ row: number; code: string }> } }>;

function actor(req: Request): string { return req.staffEmail ?? 'unknown-staff'; }
function internalErrorDetail(error: unknown): { name: string; message: string } {
  if (!(error instanceof Error)) return { name: 'UnknownError', message: 'non-error rejection' };
  const message = error.message
    .replace(/https?:\/\/\S+/gi, '[URL]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
    .replace(/\b(password|secret|token|authorization)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 500);
  return { name: error.name.slice(0, 100), message };
}
function sendError(res: Response, error: unknown): void {
  const code = error instanceof Error ? error.message : 'WSC_INTERNAL_ERROR';
  if (code.startsWith('WSC_') || code.startsWith('URL_') || code.startsWith('DNS_') || code.startsWith('EXTERNAL_')) {
    res.status(422).json({ error: code }); return;
  }
  console.error(JSON.stringify({ event: 'wsc_diagnosis_failed', ...internalErrorDetail(error) }));
  res.status(500).json({ error: '診断レポートの生成に失敗しました。管理担当者へお問い合わせください。' });
}

export function createAdminWebSecurityCheckRouter(service: WscSalesService): Router {
  const router = Router();
  router.post('/diagnose', async (req, res) => {
    const parsed = input.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'INVALID_REQUEST' }); return; }
    try {
      const { companyEmail, ...diagnosis } = parsed.data;
      const derived = companyEmail?.split('@')[1]?.toLowerCase();
      const result = await service.diagnose({ ...diagnosis, mailDomain: diagnosis.mailDomain || derived, executor: actor(req) });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`);
      res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(result.pdf);
    } catch (error) { sendError(res, error); }
  });
  // The completed WSC parser validates the CSV once. The browser subsequently
  // calls /diagnose serially; no batch diagnosis endpoint exists.
  router.post('/csv-validate', async (req, res) => {
    const parsed = csvSource.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'INVALID_REQUEST' }); return; }
    try {
      const parsedCsv = (await wscCsv()).parseCompaniesCsv(parsed.data.source);
      res.json({ companies: parsedCsv.companies, errors: parsedCsv.errors });
    } catch (error) { sendError(res, error); }
  });
  return router;
}
