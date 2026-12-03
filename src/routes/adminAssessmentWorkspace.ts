import { Router, type Response } from 'express';
import { z } from 'zod/v3';
import type {} from '../middleware/staffAuth';
import { suggestWorkThemes, workTargets } from '../domain/paidAssessmentWorkTool';
import { getBudgetCatalog } from '../domain/paidAssessmentBudget';
import { PaidAssessmentPreparationSelectionError, type PaidAssessmentPreparationSelectionRepo } from '../services/paidAssessmentPreparationSelectionRepo';
import type { AssessmentWorkMasterStore } from '../services/assessmentWorkMasterRepo';

import {annualBudgetPreviewSchema,buildAnnualBudgetPreview} from '../domain/paidAssessmentAnnualBudgetPreview';
import {buildWorkspaceReviewPreparation} from '../domain/paidAssessmentWorkspaceReviewPreparation';
import {buildWorkspaceInternalOutput} from '../domain/paidAssessmentWorkspaceInternalOutput';
import {renderPaidAssessmentWordDraft} from '../services/paidAssessmentWordDraft';
import {renderPaidAssessmentExecutiveSlidesDraft} from '../services/paidAssessmentExecutiveSlidesDraft';
import {workspaceWriteSchema} from '../domain/paidAssessmentWorkspaceDraft';
import {workspaceRebindSchema} from '../domain/paidAssessmentWorkspaceRebind';
import {WorkspaceDraftError,type WorkspaceDraftStore} from '../services/assessmentWorkspaceDraftRepo';

const caseIdSchema=z.string().uuid();
const themesSchema=z.object({
  selectionId:z.string().uuid(), selectionVersion:z.number().int().positive(),
  links:z.array(z.object({preparationItemId:z.string().min(1).max(200),targetKey:z.string().min(1).max(100)}).strict()).max(1200),
}).strict();
// Preview only: source selection is re-read through the existing eligibility and provenance checks.
export function createAdminAssessmentWorkspaceRouter(
  preparation:Pick<PaidAssessmentPreparationSelectionRepo,'latest'>,
  master:Pick<AssessmentWorkMasterStore,'list'>,
  drafts?:WorkspaceDraftStore,
){
  const router=Router();
  router.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    if(!req.staffEmail){res.status(401).json({error:'STAFF_REQUIRED'});return;}
    next();
  });
  function reply(res:Response,error:unknown){
    if(error instanceof PaidAssessmentPreparationSelectionError||error instanceof WorkspaceDraftError){res.status(error.status).json({error:error.code});return;}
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
        preparation:view.preparation,customerLabel:view.customerLabel??null,targets:workTargets,patterns,budgetCatalog:getBudgetCatalog(),persistenceEnabled:!!drafts});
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
  router.get('/:caseId/draft',async(req,res)=>{
    if(!drafts){res.status(404).json({error:'DRAFT_STORAGE_DISABLED'});return;}
    const id=caseIdSchema.safeParse(req.params.caseId);
    if(!id.success){res.status(400).json({error:'INVALID_CASE_ID'});return;}
    try{res.json({saved:await drafts.latest(id.data,req.staffEmail!)});}
    catch(error){reply(res,error);}
  });
  router.get('/:caseId/draft/rebind-candidate',async(req,res)=>{
    if(!drafts?.rebindCandidate){res.status(404).json({error:'DRAFT_REBIND_DISABLED'});return;}
    const id=caseIdSchema.safeParse(req.params.caseId);
    if(!id.success){res.status(400).json({error:'INVALID_CASE_ID'});return;}
    try{res.json({candidate:await drafts.rebindCandidate(id.data,req.staffEmail!)});}
    catch(error){reply(res,error);}
  });
  router.post('/:caseId/draft',async(req,res)=>{
    if(!drafts){res.status(404).json({error:'DRAFT_STORAGE_DISABLED'});return;}
    if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return;}
    if(req.get('x-assessment-workspace')!=='1'||req.get('sec-fetch-site')==='cross-site'){
      res.status(403).json({error:'INVALID_WRITE_CONTEXT'});return;
    }
    const id=caseIdSchema.safeParse(req.params.caseId),body=workspaceWriteSchema.safeParse(req.body);
    if(!id.success||!body.success){res.status(400).json({error:'INVALID_WORKSPACE'});return;}
    try{res.json({saved:await drafts.save(id.data,req.staffEmail!,body.data)});}
    catch(error){reply(res,error);}
  });
  router.post('/:caseId/draft/rebind',async(req,res)=>{
    if(!drafts?.rebind){res.status(404).json({error:'DRAFT_REBIND_DISABLED'});return;}
    if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return;}
    if(req.get('x-assessment-workspace')!=='1'||req.get('sec-fetch-site')==='cross-site'){
      res.status(403).json({error:'INVALID_WRITE_CONTEXT'});return;
    }
    const id=caseIdSchema.safeParse(req.params.caseId),body=workspaceRebindSchema.safeParse(req.body);
    if(!id.success||!body.success){res.status(400).json({error:'INVALID_REBIND'});return;}
    try{res.status(201).json(await drafts.rebind(id.data,req.staffEmail!,body.data));}
    catch(error){reply(res,error);}
  });
  // Human-entered preview; it never persists data or claims evidence-backed approval.
  router.post('/:caseId/annual-budget-preview',async(req,res)=>{
    if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return;}
    const id=caseIdSchema.safeParse(req.params.caseId);
    const body=z.object({selectionId:z.string().uuid(),selectionVersion:z.number().int().positive(),
      input:annualBudgetPreviewSchema}).strict().safeParse(req.body);
    if(!id.success||!body.success){res.status(400).json({error:'INVALID_BUDGET_PREVIEW'});return;}
    try{
      const view=await preparation.latest(id.data,req.staffEmail!);
      if(!view.saved||!view.preparation||view.saved.id!==body.data.selectionId||view.saved.version!==body.data.selectionVersion){
        res.status(409).json({error:'PREPARATION_STALE'});return;
      }
      try{res.json({preview:buildAnnualBudgetPreview(body.data.input)});}
      catch{res.status(400).json({error:'INVALID_BUDGET_PREVIEW'});}
    }catch(error){reply(res,error);}
  });
  router.post('/:caseId/review-preparation',async(req,res)=>{
    if(!drafts){res.status(404).json({error:'DRAFT_STORAGE_DISABLED'});return;}
    if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return;}
    const id=caseIdSchema.safeParse(req.params.caseId);
    const body=z.object({selectionId:z.string().uuid(),selectionVersion:z.number().int().positive(),
      expectedVersion:z.number().int().positive()}).strict().safeParse(req.body);
    if(!id.success||!body.success){res.status(400).json({error:'INVALID_REVIEW_REQUEST'});return;}
    try{
      const view=await preparation.latest(id.data,req.staffEmail!);
      if(!view.saved||!view.preparation||view.saved.id!==body.data.selectionId||view.saved.version!==body.data.selectionVersion){
        res.status(409).json({error:'PREPARATION_STALE'});return;
      }
      const saved=await drafts.latest(id.data,req.staffEmail!);
      if(!saved||saved.selectionId!==body.data.selectionId||saved.selectionVersion!==body.data.selectionVersion||saved.version!==body.data.expectedVersion){
        res.status(409).json({error:'WORKSPACE_VERSION_CONFLICT'});return;
      }
      try{res.json({version:saved.version,review:buildWorkspaceReviewPreparation(saved.snapshot,view.preparation)});}
      catch{res.status(400).json({error:'INVALID_REVIEW_PREPARATION'});}
    }catch(error){reply(res,error);}
  });
  // Exact saved revision; internal preview only, no output persistence or customer release.
  router.post('/:caseId/internal-output',async(req,res)=>{
    if(!drafts){res.status(404).json({error:'DRAFT_STORAGE_DISABLED'});return;}
    if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return;}
    if(req.get('x-assessment-workspace')!=='1'||req.get('sec-fetch-site')==='cross-site'){
      res.status(403).json({error:'INVALID_WRITE_CONTEXT'});return;
    }
    const id=caseIdSchema.safeParse(req.params.caseId);
    const body=z.object({selectionId:z.string().uuid(),selectionVersion:z.number().int().positive(),
      expectedVersion:z.number().int().positive(),format:z.enum(['docx','pptx'])}).strict().safeParse(req.body);
    if(!id.success||!body.success){res.status(400).json({error:'INVALID_OUTPUT_REQUEST'});return;}
    try{
      const view=await preparation.latest(id.data,req.staffEmail!);
      if(!view.saved||!view.preparation||view.saved.id!==body.data.selectionId||view.saved.version!==body.data.selectionVersion){
        res.status(409).json({error:'PREPARATION_STALE'});return;
      }
      const saved=await drafts.latest(id.data,req.staffEmail!);
      if(!saved||saved.selectionId!==body.data.selectionId||saved.selectionVersion!==body.data.selectionVersion||saved.version!==body.data.expectedVersion){
        res.status(409).json({error:'WORKSPACE_VERSION_CONFLICT'});return;
      }
      if(!view.customerLabel?.trim()){res.status(409).json({error:'CUSTOMER_LABEL_UNAVAILABLE'});return;}
      let output;
      try{
        const source=buildWorkspaceInternalOutput(saved.snapshot,view.preparation,saved.version,view.customerLabel);
        output=body.data.format==='docx'?await renderPaidAssessmentWordDraft(source.assessment,source.layout)
          :await renderPaidAssessmentExecutiveSlidesDraft({assessment:source.assessment,slides:[]},source.layout);
      }catch(error){
        if(error instanceof TypeError){res.status(422).json({error:'INTERNAL_OUTPUT_INPUT_OR_SIZE_LIMIT'});return;}
        throw error;
      }
      // No subsequent save/approval or state transition. Filename is renderer-sanitized.
      res.set('Content-Type',output.mimeType).set('Content-Disposition','attachment; filename="'+output.filename+'"')
        .set('X-Content-Type-Options','nosniff').set('X-Assessment-Workspace-Version',String(saved.version))
        .set('X-Assessment-Output-Status','INTERNAL_REVIEW_DRAFT').send(output.bytes);
    }catch(error){reply(res,error);}
  });
  return router;
}
