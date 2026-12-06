import {Router, type Response} from 'express';
import type {Pool} from 'pg';
import {z} from 'zod/v3';
import type {} from '../middleware/staffAuth';
import {withLocalAssessmentCaseAccess,AssessmentCaseAccessError} from '../services/assessmentCaseAccess';
import type {PaidAssessmentPreparationSelectionRepo} from '../services/paidAssessmentPreparationSelectionRepo';
import {WorkspaceDraftError,type AssessmentWorkspaceDraftRepo} from '../services/assessmentWorkspaceDraftRepo';

const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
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

  // POST is intentional: the exact expected immutable revision is supplied,
  // but identity and authority always come from the authenticated server session.
  router.post('/:caseId/source-snapshot',async(req,res)=>{
    if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return;}
    if(req.get('origin')!==expectedOrigin||req.get('x-assessment-formal')!=='1'||req.get('sec-fetch-site')==='cross-site'){
      res.status(403).json({error:'INVALID_FORMAL_REQUEST_CONTEXT'});return;
    }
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
  return router;
}
