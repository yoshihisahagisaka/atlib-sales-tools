import { Router } from 'express';
import { z } from 'zod';
import type { BusinessKaizenAnonymousKpiService } from '../services/businessKaizenAnonymousKpiService';

function resolveBusinessKaizenKpiPeriod(input:{from?:string;to?:string;fiscalYear?:number}){
 if(input.fiscalYear!==undefined){const y=input.fiscalYear;return {from:`${y}-02-01T00:00:00+09:00`,toExclusive:`${y+1}-02-01T00:00:00+09:00`};}
 if(!input.from||!input.to||!/^(?:19|20)\d\d-\d\d-\d\d$/.test(input.from)||!/^(?:19|20)\d\d-\d\d-\d\d$/.test(input.to)||input.from>input.to)return null;
 const end=new Date(input.to+'T00:00:00Z');end.setUTCDate(end.getUTCDate()+1);return {from:input.from+'T00:00:00+09:00',toExclusive:end.toISOString()};
}

const query = z.object({
  from: z.string().optional(), to: z.string().optional(), fiscalYear: z.coerce.number().int().optional(),
  environment: z.enum(['PRODUCTION','TEST']).optional(), origin: z.string().url().max(300).optional(),
}).strict();

export function createAdminBusinessKaizenAnonymousKpiRouter(service: BusinessKaizenAnonymousKpiService): Router {
  const router = Router();
  router.get('/', async (req,res) => {
    const parsed = query.safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: 'INVALID_REQUEST' }); return; }
    const period = resolveBusinessKaizenKpiPeriod(parsed.data);
    if (!period) { res.status(400).json({ error: 'INVALID_PERIOD' }); return; }
    try {
      const exclusiveDate = period.toExclusive.slice(0,10);
      const to = new Date(`${exclusiveDate}T00:00:00Z`);
      to.setUTCDate(to.getUTCDate()-1);
      res.json(await service.read({ from: period.from.slice(0,10), to: to.toISOString().slice(0,10),
        environment: parsed.data.environment ?? 'PRODUCTION', origin: parsed.data.origin }));
    } catch { res.status(500).json({ error: 'INTERNAL_ERROR' }); }
  });
  return router;
}
