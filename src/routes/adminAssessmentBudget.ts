import { Router } from 'express';
import { z } from 'zod';
import { calculateBudget,getBudgetCatalog } from '../domain/paidAssessmentBudget';
import type {} from '../middleware/staffAuth';
const yen=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable();
const input=z.object({title:z.string().trim().min(1).max(200),taxBasis:z.enum(['EXCLUDING_TAX','INCLUDING_TAX']),
  firstYearMonths:z.number().int().min(0).max(12).nullable(),
  lines:z.array(z.object({id:z.string().trim().min(1).max(100),catalogId:z.string().nullable(),
    name:z.string().trim().min(1).max(200),initialYen:yen,monthlyYen:yen}).strict()).max(200)}).strict();
export function createAdminAssessmentBudgetRouter(){
  const router=Router();
  router.use((req,res,next)=>{res.set('Cache-Control','no-store');if(!req.staffEmail){res.status(401).json({error:'STAFF_REQUIRED'});return;}next();});
  router.get('/catalog',(_req,res)=>{res.json({groups:getBudgetCatalog()});});
  router.post('/calculate',(req,res)=>{
    if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return;}
    const parsed=input.safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:'INVALID_BUDGET'});return;}
    try{res.json({budget:calculateBudget(parsed.data)});}catch{res.status(400).json({error:'INVALID_BUDGET'});}
  });
  return router;
}
