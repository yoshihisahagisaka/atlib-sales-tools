import { Router } from 'express';
import { z } from 'zod';
import { generalKinds, generalSalesStates, type SecumieGeneralAdminRepo } from '../services/secumieGeneralAdminRepo';

const kind=z.enum(generalKinds);
const salesStatus=z.enum(generalSalesStates);
const filters=z.object({kind:kind.optional(),companyName:z.string().trim().max(150).optional(),diagnosisStatus:z.enum(['RECEIVED','COMPLETED','FAILED']).optional(),consultationStatus:z.enum(['NONE','REQUESTED']).optional(),salesStatus:salesStatus.optional(),utmSource:z.string().max(200).optional(),utmMedium:z.string().max(200).optional(),utmCampaign:z.string().max(200).optional(),utmContent:z.string().max(200).optional(),utmTerm:z.string().max(200).optional(),limit:z.coerce.number().int().min(1).max(100).default(50),offset:z.coerce.number().int().min(0).max(100000).default(0)}).strict();
const key=z.object({kind,id:z.string().uuid()}).strict();
const edit=z.object({status:salesStatus,note:z.string().trim().max(2000)}).strict();
export function createAdminSecumieGeneralRouter(repo:Pick<SecumieGeneralAdminRepo,'list'|'detail'|'updateSales'|'linkCompany'|'unlinkCompany'>):Router{
 const router=Router();
 router.use((req,res,next)=>{
  res.setHeader('Cache-Control','no-store');
  if(!req.staffEmail){res.status(401).json({code:'STAFF_AUTH_REQUIRED'});return;}
  if(!['GET','HEAD','OPTIONS'].includes(req.method)&&(req.get('sec-fetch-site')==='cross-site'||req.get('x-secumie-staff-command')!=='1')){res.status(403).json({code:'STAFF_COMMAND_REQUIRED'});return;}
  next();
 });
 router.get('/leads',async(req,res)=>{
  const p=filters.safeParse(req.query);
  if(!p.success){res.status(400).json({code:'INVALID_REQUEST'});return;}
  try{const {utmSource,utmMedium,utmCampaign,utmContent,utmTerm,...rest}=p.data;const has=[utmSource,utmMedium,utmCampaign,utmContent,utmTerm].some(v=>v!==undefined);res.json(await repo.list({...rest,...(has?{initiativeUtm:{source:utmSource??null,medium:utmMedium??null,campaign:utmCampaign??null,content:utmContent??null,term:utmTerm??null}}:{})}));}catch{res.status(503).json({code:'SERVICE_UNAVAILABLE'});}
 });
 router.get('/leads/:kind/:id',async(req,res)=>{
  const p=key.safeParse(req.params);
  if(!p.success){res.status(400).json({code:'INVALID_REQUEST'});return;}
  try{const row=await repo.detail(p.data.kind,p.data.id);if(!row){res.sendStatus(404);return;}res.json(row);}catch{res.status(503).json({code:'SERVICE_UNAVAILABLE'});}
 });
 router.patch('/leads/:kind/:id/sales',async(req,res)=>{
  const p=key.safeParse(req.params),v=edit.safeParse(req.body);
  if(!p.success||!v.success){res.status(400).json({code:'INVALID_REQUEST'});return;}
  try{const changed=await repo.updateSales(p.data.kind,p.data.id,{...v.data,actor:req.staffEmail!});res.sendStatus(changed?204:404);}catch{res.status(503).json({code:'SERVICE_UNAVAILABLE'});}
 });
 router.post('/leads/:kind/:id/company-link',async(req,res)=>{
  const p=key.safeParse(req.params),v=z.object({targetKind:kind,targetId:z.string().uuid(),confirmed:z.literal(true)}).strict().safeParse(req.body);
  if(!p.success||!v.success){res.status(400).json({code:'INVALID_REQUEST'});return;}
  try{const linked=await repo.linkCompany(p.data.kind,p.data.id,{targetKind:v.data.targetKind,targetId:v.data.targetId,actor:req.staffEmail!});if(!linked){res.sendStatus(404);return;}res.json(linked);}
  catch(e){const code=e instanceof Error?e.message:'';if(['SAME_LEAD','TEST_BOUNDARY','GROUP_MERGE_NOT_ALLOWED'].includes(code)){res.status(409).json({code});return;}res.status(503).json({code:'SERVICE_UNAVAILABLE'});}
 });
 router.delete('/leads/:kind/:id/company-link',async(req,res)=>{
  const p=key.safeParse(req.params),v=z.object({confirmed:z.literal(true)}).strict().safeParse(req.body);
  if(!p.success||!v.success){res.status(400).json({code:'INVALID_REQUEST'});return;}
  try{res.sendStatus(await repo.unlinkCompany(p.data.kind,p.data.id,req.staffEmail!)?204:404);}catch{res.status(503).json({code:'SERVICE_UNAVAILABLE'});}
 });
 return router;
}
