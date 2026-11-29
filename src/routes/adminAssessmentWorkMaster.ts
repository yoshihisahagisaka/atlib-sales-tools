import { Router, type Response } from 'express';
import { masterWriteSchema, patternIdSchema, WorkMasterError, type AssessmentWorkMasterStore } from '../services/assessmentWorkMasterRepo';
import { workTargets } from '../domain/paidAssessmentWorkTool';

// Mount only beneath the existing staff auth gate. Editors are explicitly allowlisted, fail closed.
export function createAdminAssessmentWorkMasterRouter(repo:AssessmentWorkMasterStore,editors:ReadonlySet<string>):Router{
  const router=Router();
  function reply(res:Response,error:unknown){
    if(error instanceof WorkMasterError){res.status(error.status).json({error:error.code});return;}
    res.status(503).json({error:'WORK_MASTER_UNAVAILABLE'});
  }
  router.get('/patterns',async(req,res)=>{
    if(!req.staffEmail){res.status(401).json({error:'STAFF_REQUIRED'});return;}
    try{res.set('Cache-Control','no-store').json({targets:workTargets,patterns:(await repo.list()).filter(p=>p.active&&p.status==='REVIEWED')});}
    catch(error){reply(res,error);}
  });
  router.use((req,res,next)=>{
    if(!req.staffEmail||!editors.has(req.staffEmail.trim().toLowerCase())){res.status(403).json({error:'MASTER_EDITOR_REQUIRED'});return;}
    res.set('Cache-Control','no-store');next();
  });
  router.get('/',async(_req,res)=>{
    try{res.json({targets:workTargets,patterns:await repo.list()});}catch(error){reply(res,error);}
  });
  router.post('/:id/revisions',async(req,res)=>{
    if(!req.is('application/json')){res.status(415).json({error:'JSON_REQUIRED'});return;}
    // JSON only + custom same-origin header; reject explicitly cross-site browser requests.
    if(req.get('x-assessment-work-master')!=='1'||req.get('sec-fetch-site')==='cross-site'){
      res.status(403).json({error:'INVALID_WRITE_CONTEXT'});return;
    }
    const id=patternIdSchema.safeParse(req.params.id), body=masterWriteSchema.safeParse(req.body);
    if(!id.success||!body.success){res.status(400).json({error:'INVALID_MASTER'});return;}
    try{res.status(201).json({pattern:await repo.save(id.data,body.data,req.staffEmail!)});}catch(error){reply(res,error);}
  });
  return router;
}
