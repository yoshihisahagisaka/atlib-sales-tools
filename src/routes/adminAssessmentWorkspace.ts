import { Router, type Response } from 'express';
import { z } from 'zod';
import type {} from '../middleware/staffAuth';
import { suggestWorkThemes, workTargets } from '../domain/paidAssessmentWorkTool';
import { getBudgetCatalog } from '../domain/paidAssessmentBudget';
import { PaidAssessmentPreparationSelectionError, type PaidAssessmentPreparationSelectionRepo } from '../services/paidAssessmentPreparationSelectionRepo';
import type { AssessmentWorkMasterStore } from '../services/assessmentWorkMasterRepo';

const caseIdSchema=z.string().uuid();
const themesSchema=z.object({
  selectionId:z.string().uuid(), selectionVersion:z.number().int().positive(),
  links:z.array(z.object({preparationItemId:z.string().min(1).max(200),targetKey:z.string().min(1).max(100)}).strict()).max(1200),
}).strict();
// Preview only: source selection is re-read through the existing eligibility and provenance checks.
export function createAdminAssessmentWorkspaceRouter(
  preparation:Pick<PaidAssessmentPreparationSelectionRepo,'latest'>,
  master:Pick<AssessmentWorkMasterStore,'list'>,
){
  const router=Router();
  router.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    if(!req.staffEmail){res.status(401).json({error:'STAFF_REQUIRED'});return;}
    next();
  });
  function reply(res:Response,error:unknown){
    if(error instanceof PaidAssessmentPreparationSelectionError){res.status(error.status).json({error:error.code});return;}
    res.status(503).json({error:'WORKSPACE_UNAVAILABLE'});
  }
  router.get('/:caseId/context',async(req,res)=>{
    const id=caseIdSchema.safeParse(req.params.caseId);
    if(!id.success){res.status(400).json({error:'INVALID_CASE_ID'});return;}
    try{
      const view=await preparation.latest(id.data,req.staffEmail!);
      if(!view.saved||!view.preparation){res.status(409).json({error:'PREPARATION_REQUIRED'});return;}
      const patterns=(await master.list()).filter(p=>p.active&&p.status==='REVIEWED');
      res.json({kind:'UNSAVED_INTERNAL_WORKSPACE_PREVIEW',selection:{id:view.saved.id,version:view.saved.version},
        preparation:view.preparation,targets:workTargets,patterns,budgetCatalog:getBudgetCatalog()});
    }catch(error){reply(res,error);}
  });
  router.post('/:caseId/themes',async(req,res)=>{
    if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return;}
    const id=caseIdSchema.safeParse(req.params.caseId),body=themesSchema.safeParse(req.body);
    if(!id.success||!body.success){res.status(400).json({error:'INVALID_REQUEST'});return;}
    try{
      const view=await preparation.latest(id.data,req.staffEmail!);
      if(!view.saved||!view.preparation||view.saved.id!==body.data.selectionId||view.saved.version!==body.data.selectionVersion){
        res.status(409).json({error:'PREPARATION_STALE'});return;
      }
      try{res.json({themes:suggestWorkThemes(view.preparation,body.data.links)});}
      catch{res.status(400).json({error:'INVALID_THEME_LINK'});}
    }catch(error){reply(res,error);}
  });
  return router;
}
