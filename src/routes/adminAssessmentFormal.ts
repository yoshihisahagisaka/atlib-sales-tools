import {Router, type Request,type Response} from 'express';
import type {Pool} from 'pg';
import {z} from 'zod/v3';
import type {} from '../middleware/staffAuth';
import {withLocalAssessmentCaseAccess,AssessmentCaseAccessError,type AssessmentPermission} from '../services/assessmentCaseAccess';
import type {PaidAssessmentPreparationSelectionRepo} from '../services/paidAssessmentPreparationSelectionRepo';
import {WorkspaceDraftError,type AssessmentWorkspaceDraftRepo} from '../services/assessmentWorkspaceDraftRepo';

import {AssessmentLocalEvidenceRepo} from '../services/assessmentLocalEvidenceRepo';
import {AssessmentLocalTextSourceRepo} from '../services/assessmentLocalTextSourceRepo';
import {AssessmentStandaloneReviewRepo} from '../services/assessmentStandaloneReviewRepo';
import {standaloneReviewCommandSchema,standaloneReviewInput} from '../domain/paidAssessmentStandaloneReviewCommand';
import {renderPaidAssessmentWordDraft} from '../services/paidAssessmentWordDraft';
import {renderPaidAssessmentExecutiveSlidesDraft} from '../services/paidAssessmentExecutiveSlidesDraft';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const localRef=z.object({kind:z.literal('ASSESSMENT_VERIFIED_REFERENCE'),id:uuid,version:z.number().int().positive(),hash}).strict();
const textEvidence=z.object({sourceKind:z.enum(['INTERVIEW_RECORD','SYSTEM_OBSERVATION']),text:z.string().min(1).max(65536),
  statement:z.string().trim().min(1).max(4000),kind:z.enum(['OBSERVATION','UNKNOWN'])}).strict();
const confirmEvidence=z.object({reference:localRef,kind:z.enum(['FACT','EVIDENCE'])}).strict();
const revokeEvidence=z.object({reference:localRef,reason:z.string().trim().min(1).max(2000)}).strict();
const sourceRequestSchema=z.object({
  selectionId:uuid,
  selectionVersion:z.number().int().positive(),
  workspaceVersion:z.number().int().positive(),
  workspaceHash:hash,
}).strict();

type FormalWorkspaceReader=Pick<AssessmentWorkspaceDraftRepo,'readAuthorizedSnapshot'>;
type FormalPreparationReader=Pick<PaidAssessmentPreparationSelectionRepo,'readAuthorizedLatest'>;

/**
 * Candidate formal boundary. The caller must mount verified staff auth before
 * this router and inject the exact repositories used by the operational
 * transaction. It is deliberately not mounted by server.ts.
 */
export function createAdminAssessmentFormalRouter(deps:{
  pool:Pick<Pool,'connect'>;
  preparation:FormalPreparationReader;
  workspace:FormalWorkspaceReader;
  expectedOrigin:string;
  /** Test/staging composition must opt in; default source-only factory. */
  enableLocalTextEvidence?:boolean;
  /** Isolated formal text workflow; no customer release or production mount. */
  enableStandaloneReview?:boolean;
}){
  const expectedOrigin=new URL(deps.expectedOrigin).origin;
  const router=Router();
  router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});

  function reply(res:Response,error:unknown){
    if(error instanceof WorkspaceDraftError){res.status(error.status).json({error:error.code});return;}
    if(error instanceof AssessmentCaseAccessError){
      res.status(error.code==='ASSESSMENT_VERIFIED_IDENTITY_REQUIRED'?401:403).json({error:error.code});return;
    }
    if(error instanceof z.ZodError){res.status(400).json({error:'INVALID_FORMAL_SOURCE_REQUEST'});return;}
    res.status(503).json({error:'FORMAL_SOURCE_UNAVAILABLE'});
  }

  function requestContext(req:Request,res:Response):boolean{
    if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return false;}
    if(req.get('origin')!==expectedOrigin||req.get('x-assessment-formal')!=='1'||req.get('sec-fetch-site')==='cross-site'){
      res.status(403).json({error:'INVALID_FORMAL_REQUEST_CONTEXT'});return false;
    }
    return true;
  }

  // POST is intentional: the exact expected immutable revision is supplied,
  // but identity and authority always come from the authenticated server session.
  router.post('/:caseId/source-snapshot',async(req,res)=>{
    if(!requestContext(req,res))return;
    const caseId=uuid.safeParse(req.params.caseId),body=sourceRequestSchema.safeParse(req.body);
    if(!caseId.success||!body.success){res.status(400).json({error:'INVALID_FORMAL_SOURCE_REQUEST'});return;}
    try{
      const result=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'WORK_READ',
        (client,access)=>deps.workspace.readAuthorizedSnapshot(client,access,deps.preparation,body.data));
      res.json({
        kind:'FORMAL_SOURCE_SNAPSHOT',
        customerReleaseAllowed:false,
        selection:{id:result.workspace.selectionId,version:result.workspace.selectionVersion},
        workspace:{version:result.workspace.version,hash:body.data.workspaceHash,snapshot:result.workspace.snapshot},
        preparation:result.view.preparation,
        customerLabel:result.view.customerLabel??null,
      });
    }catch(error){reply(res,error);}
  });
  // Only explicitly enabled candidate. Existing formal snapshot is unchanged.
  // Text original + observation are atomic, not customer-approved facts.
  if(deps.enableLocalTextEvidence===true){
    function evidenceCommand<T>(schema:z.ZodType<T>,permission:AssessmentPermission,
      run:(repo:AssessmentLocalEvidenceRepo,sources:AssessmentLocalTextSourceRepo,input:T)=>Promise<unknown>){
      return async(req:Request,res:Response)=>{
        if(!requestContext(req,res))return;
        const caseId=uuid.safeParse(req.params.caseId),body=schema.safeParse(req.body);
        if(!caseId.success||!body.success){res.status(400).json({error:'INVALID_LOCAL_EVIDENCE_REQUEST'});return;}
        try{
          const result=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,permission,async(client,access)=>{
            const sources=new AssessmentLocalTextSourceRepo(client,access);
            const repo=new AssessmentLocalEvidenceRepo(client,access,sources);
            return run(repo,sources,body.data);
          });
          res.json({result,customerReleaseAllowed:false});
        }catch(error){
          if(error instanceof TypeError&&/^ASSESSMENT_LOCAL_/.test(error.message)){res.status(409).json({error:'LOCAL_EVIDENCE_CONFLICT'});return;}
          reply(res,error);
        }
      };
    }
    router.post('/:caseId/evidence/text',evidenceCommand(textEvidence,'EVIDENCE_RECORD',async(repo,sources,input)=>{
      const source=await sources.recordOriginal({kind:input.sourceKind,text:input.text});
      return repo.record({kind:input.kind,statement:input.statement,source});
    }));
    router.post('/:caseId/evidence/confirm',evidenceCommand(confirmEvidence,'EVIDENCE_CONFIRM',(repo,_sources,input)=>repo.confirm(input.reference,input.kind)));
    router.post('/:caseId/evidence/revoke',evidenceCommand(revokeEvidence,'EVIDENCE_REVOKE',async(repo,_sources,input)=>{await repo.revoke(input.reference,input.reason);return {revoked:true};}));
  }
  if(deps.enableStandaloneReview===true){
    router.post('/:caseId/review/record',async(req,res)=>{
      if(!requestContext(req,res))return;
      const caseId=uuid.safeParse(req.params.caseId),body=standaloneReviewCommandSchema.safeParse(req.body);
      if(!caseId.success||!body.success||body.data.input.caseId!==caseId.data||
        body.data.input.workspaceHash!==body.data.source.workspaceHash){
        res.status(400).json({error:'INVALID_STANDALONE_REVIEW_COMMAND'});return;
      }
      try{
        const result=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'EVIDENCE_REVIEW',async(client,access)=>{
          const sources=new AssessmentLocalTextSourceRepo(client,access);
          const repository=new AssessmentStandaloneReviewRepo(client,access,deps.preparation,deps.workspace,sources);
          return repository.record(body.data.source,standaloneReviewInput(body.data),body.data.editorial);
        });
        res.status(201).json(result);
      }catch(error){
        if(error instanceof TypeError){res.status(409).json({error:'STANDALONE_REVIEW_CONFLICT'});return;}
        reply(res,error);
      }
    });
    // Immediate internal preview from persisted, current review. This is NOT
    // a stored artifact or an approval, and cannot be used for customer release.
    router.post('/:caseId/review/preview',async(req,res)=>{
      if(!requestContext(req,res))return;
      const caseId=uuid.safeParse(req.params.caseId),body=z.object({id:uuid,payloadHash:hash,format:z.enum(['DOCX','PPTX'])}).strict().safeParse(req.body);
      if(!caseId.success||!body.success){res.status(400).json({error:'INVALID_STANDALONE_PREVIEW_COMMAND'});return;}
      try{
        const output=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'DELIVERABLE_GENERATE',async(client,access)=>{
          const repository=new AssessmentStandaloneReviewRepo(client,access,deps.preparation,deps.workspace,new AssessmentLocalTextSourceRepo(client,access));
          const current=await repository.readForArtifact({id:body.data.id,payloadHash:body.data.payloadHash});
          return body.data.format==='DOCX'?renderPaidAssessmentWordDraft(current.assessment,current.layout):
            renderPaidAssessmentExecutiveSlidesDraft({assessment:current.assessment,slides:[]},current.layout);
        });
        res.set('Content-Type',output.mimeType).set('Content-Disposition','attachment; filename="'+output.filename+'"')
          .set('X-Content-Type-Options','nosniff').set('X-Assessment-Output-Status','INTERNAL_REVIEW_DRAFT').send(output.bytes);
      }catch(error){
        if(error instanceof TypeError){res.status(409).json({error:'STANDALONE_PREVIEW_CONFLICT'});return;}
        reply(res,error);
      }
    });
  }
  return router;
}
