import { Router } from 'express';
import type { Pool } from 'pg';
import { withLocalAssessmentCaseAccess, AssessmentCaseAccessError } from '../services/assessmentCaseAccess';
import { PaidAssessmentPreparationSelectionRepo } from '../services/paidAssessmentPreparationSelectionRepo';
import { AssessmentWorkMasterRepo } from '../services/assessmentWorkMasterRepo';
import { AssessmentWorkspaceDraftRepo } from '../services/assessmentWorkspaceDraftRepo';
import { createAdminAssessmentWorkspaceRouter, type AssessmentWorkspaceScopeRunner } from './adminAssessmentWorkspace';

/** Only this composition may be mounted on the dedicated Runtime.
 * The original router keeps its response contract; every operation returns
 * data to it only after the existing same-client authority COMMIT. */
export function createAdminAssessmentAuthorizedWorkspaceRouter(pool:Pool,expectedOrigin:string){
  const expected=new URL(expectedOrigin);
  if(expected.protocol!=='https:'||expected.origin!==expectedOrigin)throw new TypeError('ASSESSMENT_ORIGIN_INVALID');
  const origin=expected.origin;
  const preparation=new PaidAssessmentPreparationSelectionRepo(pool);
  const master=new AssessmentWorkMasterRepo(pool);
  const drafts=new AssessmentWorkspaceDraftRepo(preparation,master);
  const router=Router();
  router.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    if(!req.staffIdentity){res.status(401).json({error:'ASSESSMENT_VERIFIED_IDENTITY_REQUIRED'});return;}
    if(req.method==='POST'&&(req.get('origin')!==origin||req.get('sec-fetch-site')==='cross-site')){
      res.status(403).json({error:'INVALID_WRITE_CONTEXT'});return;
    }
    next();
  });
  const run:AssessmentWorkspaceScopeRunner=(req,caseId,permission,work)=>
    withLocalAssessmentCaseAccess(pool,caseId,req.staffIdentity,permission,async(client,access)=>{
      const guard=(id:string)=>{if(id!==access.case_id)throw new AssessmentCaseAccessError('ASSESSMENT_CASE_ACCESS_DENIED');};
      const list=()=>master.listWithClient(client);
      return work({
        preparation:{latest:async(id)=>{guard(id);return preparation.readAuthorizedLatest(client,access);}},
        master:{list},
        drafts:{
          latest:async(id)=>{guard(id);return drafts.latestAuthorized(client,access,preparation);},
          save:async(id,_actor,input)=>{guard(id);return drafts.saveAuthorized(client,access,preparation,input,list);},
          rebindCandidate:async(id)=>{guard(id);return drafts.rebindCandidateAuthorized(client,access,preparation);},
          rebind:async(id,_actor,input)=>{guard(id);return drafts.rebindAuthorized(client,access,preparation,input,list);},
        },
      });
    });
  // The legacy arguments are fail-closed even if a future route accidentally
  // omits the runner. All existing routes must use the runner for DB data.
  const denied=async():Promise<never>=>{throw new AssessmentCaseAccessError('ASSESSMENT_CASE_ACCESS_DENIED');};
  router.use(createAdminAssessmentWorkspaceRouter({latest:denied},{list:denied},{
    latest:denied,save:denied,rebindCandidate:denied,rebind:denied,
  },run));
  return router;
}
