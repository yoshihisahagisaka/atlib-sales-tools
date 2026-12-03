import { Router } from 'express';
import { z } from 'zod/v3';
import { calculateBudget,getBudgetCatalog } from '../domain/paidAssessmentBudget';
import type {} from '../middleware/staffAuth';
import {budgetInputSchema as input,budgetSaveSchema} from '../domain/paidAssessmentBudgetSchema';
import {BudgetDraftError,type BudgetDraftStore} from '../services/assessmentBudgetDraftRepo';
export function createAdminAssessmentBudgetRouter(drafts?:BudgetDraftStore){
  const router=Router();
  router.use((req,res,next)=>{res.set('Cache-Control','no-store');if(!req.staffEmail){res.status(401).json({error:'STAFF_REQUIRED'});return;}next();});
  router.get('/catalog',(_req,res)=>{res.json({groups:getBudgetCatalog(),persistenceEnabled:!!drafts});});
  router.post('/calculate',(req,res)=>{
    if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return;}
    const parsed=input.safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:'INVALID_BUDGET'});return;}
    try{res.json({budget:calculateBudget(parsed.data)});}catch{res.status(400).json({error:'INVALID_BUDGET'});}
  });
  const uuid=z.string().uuid();
  function reply(res:import('express').Response,error:unknown){
    if(error instanceof BudgetDraftError){res.status(error.status).json({error:error.code});return;}
    res.status(503).json({error:'BUDGET_STORAGE_UNAVAILABLE'});
  }
  router.use('/drafts',(req,res,next)=>{
    if(!drafts){res.status(404).json({error:'DRAFT_STORAGE_DISABLED'});return;}
    if(req.method!=='GET'){
      if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return;}
      if(req.get('x-assessment-budget')!=='1'||req.get('sec-fetch-site')==='cross-site'){
        res.status(403).json({error:'INVALID_WRITE_CONTEXT'});return;
      }
    }
    next();
  });
  router.get('/drafts',async(req,res)=>{
    try{res.json({drafts:await drafts!.list(req.staffEmail!)});}catch(e){reply(res,e);}
  });
  router.get('/drafts/:id',async(req,res)=>{
    const id=uuid.safeParse(req.params.id);
    if(!id.success){res.status(400).json({error:'INVALID_BUDGET_ID'});return;}
    try{res.json({saved:await drafts!.latest(req.staffEmail!,id.data)});}catch(e){reply(res,e);}
  });
  router.post('/drafts',async(req,res)=>{
    const body=input.safeParse(req.body);
    if(!body.success){res.status(400).json({error:'INVALID_BUDGET'});return;}
    try{res.status(201).json({saved:await drafts!.create(req.staffEmail!,body.data)});}catch(e){reply(res,e);}
  });
  router.post('/drafts/:id/revisions',async(req,res)=>{
    const id=uuid.safeParse(req.params.id),body=budgetSaveSchema.safeParse(req.body);
    if(!id.success||!body.success){res.status(400).json({error:'INVALID_BUDGET'});return;}
    try{res.json({saved:await drafts!.save(req.staffEmail!,id.data,body.data.expectedVersion,body.data.input)});}catch(e){reply(res,e);}
  });
  router.post('/drafts/:id/duplicate',async(req,res)=>{
    const id=uuid.safeParse(req.params.id),body=z.object({expectedVersion:z.number().int().positive().max(2147483647),title:z.string().trim().min(1).max(200)}).strict().safeParse(req.body);
    if(!id.success||!body.success){res.status(400).json({error:'INVALID_BUDGET'});return;}
    try{res.status(201).json({saved:await drafts!.duplicate(req.staffEmail!,id.data,body.data.expectedVersion,body.data.title)});}catch(e){reply(res,e);}
  });
  // Copies an exact owner-scoped saved revision as an unreviewed estimate.
  // This endpoint cannot mutate an Assessment or assert evidence.
  router.post('/drafts/:id/import-preview',async(req,res)=>{
    const id=uuid.safeParse(req.params.id),body=z.object({expectedVersion:z.number().int().positive().max(2147483647)}).strict().safeParse(req.body);
    if(!id.success||!body.success){res.status(400).json({error:'INVALID_BUDGET'});return;}
    try{
      const saved=await drafts!.latest(req.staffEmail!,id.data);
      if(saved.version!==body.data.expectedVersion){res.status(409).json({error:'BUDGET_VERSION_CONFLICT'});return;}
      res.json({source:{id:saved.id,version:saved.version,title:saved.input.title},budget:calculateBudget(saved.input)});
    }catch(e){reply(res,e);}
  });
  return router;
}
