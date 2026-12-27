import {Router,raw, type Request,type Response} from 'express';
import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod/v3';
import type {} from '../middleware/staffAuth';
import {withLocalAssessmentCaseAccess,AssessmentCaseAccessError,type AssessmentPermission,type LocalAssessmentCaseAccess} from '../services/assessmentCaseAccess';
import type {PaidAssessmentPreparationSelectionRepo} from '../services/paidAssessmentPreparationSelectionRepo';
import {WorkspaceDraftError,type AssessmentWorkspaceDraftRepo} from '../services/assessmentWorkspaceDraftRepo';

import {AssessmentLocalEvidenceRepo} from '../services/assessmentLocalEvidenceRepo';
import {AssessmentLocalTextSourceRepo} from '../services/assessmentLocalTextSourceRepo';
import {assessmentOriginalReader,type AssessmentDocumentServices} from '../services/assessmentLocalDocumentSourceRepo';
import {ingestAssessmentDocument} from '../services/assessmentDocumentIngest';
import {localAssessmentSourceSchema} from '../domain/paidAssessmentLocalEvidence';
import {AssessmentStandaloneReviewRepo} from '../services/assessmentStandaloneReviewRepo';
import {standaloneReviewCommandSchema,standaloneReviewInput} from '../domain/paidAssessmentStandaloneReviewCommand';
import {renderPaidAssessmentWordDraft} from '../services/paidAssessmentWordDraft';
import {renderPaidAssessmentExecutiveSlidesDraft} from '../services/paidAssessmentExecutiveSlidesDraft';
import {AssessmentStoredArtifactRepo} from '../services/assessmentStoredArtifactRepo';
import {buildStandaloneReviewAuthority} from '../services/assessmentStandaloneArtifactBinding';
import type {AssessmentArtifactStore} from '../services/assessmentArtifactStorage';
import {generateStandaloneAssessmentArtifact,standaloneGenerateCommandSchema,customerPdfReportCommandSchema,assertStandaloneDerivativeCurrent} from '../services/assessmentStandaloneArtifactWorkflow';
import {CUSTOMER_PDF_APPROVAL_REASON,customerPdfReportLineageSchema,type AssessmentPdfConverter} from '../services/assessmentStandalonePdf';
import {CUSTOMER_PDF_SELF_APPROVAL_PREFIX,isCustomerPdfSelfApprovalReason,isApprovedCustomerPdf,sameDeliverableActor} from '../domain/paidAssessmentDeliverableReview';
import type {AssessmentCustomerPdfRenderer} from '../services/assessmentCustomerHtmlPdf';
import {AssessmentCustomerDeliveryRepo,type CustomerDeliveryEvidenceVerifier} from '../services/assessmentCustomerDeliveryRepo';
import {customerApprovalSchema,customerCandidateSchema,customerDeliveryOutcomeCommandSchema,customerReleaseCommandSchema} from '../domain/paidAssessmentCustomerDelivery';
import {customerDisclosureSelectionSchema} from '../domain/paidAssessmentCustomerDisclosure';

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

type FormalWorkspaceReader=Pick<AssessmentWorkspaceDraftRepo,'readAuthorizedSnapshot'>&Partial<Pick<AssessmentWorkspaceDraftRepo,'readAuthorizedCurrent'>>;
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
  /** Explicitly injected private store; isolated composition only until release gates. */
  standaloneArtifactStore?:AssessmentArtifactStore;
  /** Explicit isolated converter only. PDF commands deny if unavailable. */
  standalonePdfConverter?:AssessmentPdfConverter;
  customerPdfRenderer?:AssessmentCustomerPdfRenderer;
  /** Approved-PDF download is opt-in. Legacy delivery routes additionally require their verifier. */
  enableCustomerRelease?:boolean;
  customerDeliveryEvidenceVerifier?:CustomerDeliveryEvidenceVerifier;
  documents?:AssessmentDocumentServices;
}){
  const expectedOrigin=new URL(deps.expectedOrigin).origin;
  const router=Router();
  const customerPdfEnabled=deps.enableCustomerRelease===true&&!!deps.customerPdfRenderer&&!!deps.standaloneArtifactStore;
  router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});

  function reply(res:Response,error:unknown){
    if(error instanceof WorkspaceDraftError){res.status(error.status).json({error:error.code});return;}
    if(error instanceof AssessmentCaseAccessError){
      res.status(error.code==='ASSESSMENT_VERIFIED_IDENTITY_REQUIRED'?401:403).json({error:error.code});return;
    }
    if(error instanceof z.ZodError){res.status(400).json({error:'INVALID_FORMAL_SOURCE_REQUEST'});return;}
    res.status(503).json({error:'FORMAL_SOURCE_UNAVAILABLE'});
  }

  function requestContext(req:Request,res:Response,mime='application/json'):boolean{
    if(!req.is(mime)){res.status(415).json({error:mime==='application/json'?'JSON_REQUIRED':'CONTENT_TYPE_REQUIRED'});return false;}
    if(req.get('origin')!==expectedOrigin||req.get('x-assessment-formal')!=='1'||req.get('sec-fetch-site')==='cross-site'){
      res.status(403).json({error:'INVALID_FORMAL_REQUEST_CONTEXT'});return false;
    }
    return true;
  }

  const originalReader=(client:PoolClient,access:LocalAssessmentCaseAccess)=>assessmentOriginalReader(client,access,deps.documents);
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
  // Opt-in metadata discovery for reopening the actual saved workspace.
  // Server derives the hash; later commands still bind the exact revision.
  const readCurrent=deps.workspace.readAuthorizedCurrent?.bind(deps.workspace);
  if(deps.enableStandaloneReview===true&&readCurrent){
    router.post('/:caseId/source-current',async(req,res)=>{
      if(!requestContext(req,res))return;
      const caseId=uuid.safeParse(req.params.caseId),body=sourceRequestSchema.omit({workspaceHash:true}).strict().safeParse(req.body);
      if(!caseId.success||!body.success){res.status(400).json({error:'INVALID_FORMAL_SOURCE_REQUEST'});return;}
      try{
        const result=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'WORK_READ',async(client,access)=>{
          const current=await readCurrent(client,access,deps.preparation,body.data);
          const sources=originalReader(client,access);
          const evidence=await new AssessmentLocalEvidenceRepo(client,access,sources).listCurrent();
          const review=await new AssessmentStandaloneReviewRepo(client,access,deps.preparation,deps.workspace,sources).currentMetadata();
          return {kind:'FORMAL_CURRENT_SOURCE',customerReleaseAllowed:false as const,
            source:{...body.data,workspaceHash:current.workspaceHash},preparation:current.view.preparation,
            workspace:current.workspace.snapshot,customerLabel:current.view.customerLabel??null,evidence,review,
            pdfCandidateEnabled:!!deps.standalonePdfConverter&&!!deps.standaloneArtifactStore,customerPdfEnabled,...(deps.documents&&deps.enableLocalTextEvidence===true?{documentEvidenceEnabled:true}:{})};
        });
        res.json(result);
      }catch(error){reply(res,error);}
    });
  }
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
            const repo=new AssessmentLocalEvidenceRepo(client,access,originalReader(client,access));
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
    router.post('/:caseId/evidence/original',evidenceCommand(z.object({reference:localRef}).strict(),'EVIDENCE_CONFIRM',(repo,_sources,input)=>repo.originalForConfirmation(input.reference)));
    router.post('/:caseId/evidence/confirm',evidenceCommand(confirmEvidence,'EVIDENCE_CONFIRM',(repo,_sources,input)=>repo.confirm(input.reference,input.kind)));
    router.post('/:caseId/evidence/revoke',evidenceCommand(revokeEvidence,'EVIDENCE_REVOKE',async(repo,_sources,input)=>{await repo.revoke(input.reference,input.reason);return {revoked:true};}));
  }
  const documents=deps.documents;
  if(deps.enableLocalTextEvidence===true&&documents){
    // Content-type, CSRF and verified identity before reading the binary body.
    router.post('/:caseId/evidence/document/upload',(req,res,next)=>{
      if(!requestContext(req,res,'application/octet-stream'))return;
      if(!req.staffIdentity){res.status(401).json({error:'ASSESSMENT_VERIFIED_IDENTITY_REQUIRED'});return;}
      if(req.get('content-encoding')&&req.get('content-encoding')!=='identity'){res.status(415).end();return;}
      next();
    },raw({type:'application/octet-stream',limit:32*1024*1024,inflate:false}),async(req,res)=>{
      const id=uuid.safeParse(req.params.caseId),requestId=uuid.safeParse(req.get('x-assessment-request-id')),
        format=z.enum(['PDF','XLSX']).safeParse(req.get('x-assessment-document-format'));
      if(!id.success||!requestId.success||!format.success||!Buffer.isBuffer(req.body)){res.status(400).json({error:'INVALID_DOCUMENT_UPLOAD'});return;}
      try{
        const result=await ingestAssessmentDocument({...documents,pool:deps.pool},id.data,req.staffIdentity,requestId.data,format.data,req.body);
        res.status(result.status==='FINALIZED'?201:202).json(result);
      }catch(error){reply(res,error);}
    });
    router.post('/:caseId/evidence/document/record',async(req,res)=>{
      if(!requestContext(req,res))return;
      const id=uuid.safeParse(req.params.caseId),body=z.object({source:localAssessmentSourceSchema,statement:z.string().trim().min(1).max(4000),
        kind:z.enum(['OBSERVATION','UNKNOWN'])}).strict().safeParse(req.body);
      if(!id.success||!body.success||body.data.source.kind!=='DOCUMENT'){res.status(400).json({error:'INVALID_DOCUMENT_OBSERVATION'});return;}
      try{
        const result=await withLocalAssessmentCaseAccess(deps.pool,id.data,req.staffIdentity,'EVIDENCE_RECORD',(client,access)=>
          new AssessmentLocalEvidenceRepo(client,access,originalReader(client,access)).record(body.data));
        res.status(201).json({result,customerReleaseAllowed:false});
      }catch(error){reply(res,error);}
    });
    router.post('/:caseId/evidence/document/original',async(req,res)=>{
      if(!requestContext(req,res))return;
      const id=uuid.safeParse(req.params.caseId),body=z.object({reference:localRef}).strict().safeParse(req.body);
      if(!id.success||!body.success){res.status(400).json({error:'INVALID_DOCUMENT_REFERENCE'});return;}
      try{
        const bytes=await withLocalAssessmentCaseAccess(deps.pool,id.data,req.staffIdentity,'EVIDENCE_CONFIRM',(client,access)=>
          new AssessmentLocalEvidenceRepo(client,access,originalReader(client,access)).documentForConfirmation(body.data.reference));
        const suffix=bytes.subarray(0,5).toString('ascii')==='%PDF-'?'pdf':'xlsx';
        res.set('Content-Type','application/octet-stream').set('Content-Disposition','attachment; filename="assessment-original.'+suffix+'"')
          .set('X-Content-Type-Options','nosniff').set('X-Assessment-Original-Format',suffix).send(bytes);
      }catch(error){reply(res,error);}
    });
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
          const sources=originalReader(client,access);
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
          const repository=new AssessmentStandaloneReviewRepo(client,access,deps.preparation,deps.workspace,originalReader(client,access));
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
  const privateStore=deps.standaloneArtifactStore;
  if(deps.enableStandaloneReview===true&&privateStore){
    router.post('/:caseId/artifacts/generate',async(req,res)=>{
      if(!requestContext(req,res))return;
      const caseId=uuid.safeParse(req.params.caseId),body=standaloneGenerateCommandSchema.safeParse(req.body);
      const direct=customerPdfReportCommandSchema.omit({disclosure:true}).safeParse(req.body);
      if(!caseId.success||(!direct.success&&(!body.success||'mode' in body.data))){res.status(400).json({error:'INVALID_STANDALONE_GENERATION_COMMAND'});return;}
      if(direct.success&&!customerPdfEnabled){res.status(404).json({error:'NOT_FOUND'});return;}
      if(customerPdfEnabled&&!direct.success&&body.success&&'purpose' in body.data){res.status(404).json({error:'NOT_FOUND'});return;}
      try{
        // Reuse the sources already selected in the formal review. Do not
        // introduce a second evidence-selection screen or include raw originals.
        const command=direct.success?await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'DELIVERABLE_GENERATE',async(client,access)=>{
          const sources=originalReader(client,access);
          const review=await new AssessmentStandaloneReviewRepo(client,access,deps.preparation,deps.workspace,sources)
            .readForArtifact({id:direct.data.reviewId,payloadHash:direct.data.reviewPayloadHash});
          const evidence=new AssessmentLocalEvidenceRepo(client,access,sources);
          const disclosure=[];
          const descriptions={DOCUMENT:'提供資料',INTERVIEW_RECORD:'ヒアリング記録',SYSTEM_OBSERVATION:'システム調査記録'} as const;
          for(const reference of review.confirmation.references){
            const record=await evidence.readCurrent(caseId.data,reference);
            if(record.kind==='FACT'||record.kind==='EVIDENCE')disclosure.push({reference,sourceDescription:descriptions[record.source.kind]});
          }
          return customerPdfReportCommandSchema.parse({...direct.data,disclosure});
        }):standaloneGenerateCommandSchema.parse(req.body);
        const result=await generateStandaloneAssessmentArtifact({pool:deps.pool,preparation:deps.preparation,workspace:deps.workspace,store:privateStore,converter:deps.standalonePdfConverter,customerPdfRenderer:customerPdfEnabled?deps.customerPdfRenderer:undefined,documents:deps.documents},
          caseId.data,req.staffIdentity,command);
        res.status(result.status==='FINALIZED'?201:202).json(result);
      }catch(error){
        if(error instanceof TypeError){res.status(409).json({error:'STANDALONE_GENERATION_CONFLICT'});return;}
        reply(res,error);
      }
    });
    router.post('/:caseId/artifacts/:artifactId/approve-internal',async(req,res)=>{
      if(!requestContext(req,res))return;
      const caseId=uuid.safeParse(req.params.caseId),artifactId=uuid.safeParse(req.params.artifactId);
      const body=z.object({reviewId:uuid,reviewPayloadHash:hash,expectedVersion:z.number().int().positive(),
        expectedArtifactSha256:hash,reason:z.string().trim().min(1).max(2000).nullable()}).strict().safeParse(req.body);
      if(!caseId.success||!artifactId.success||!body.success){res.status(400).json({error:'INVALID_STANDALONE_APPROVAL_COMMAND'});return;}
      try{
        const result=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'DELIVERABLE_APPROVE_INTERNAL',async(client,access)=>{
          // Source locks precede artifact review event lock. No client-supplied
          // actor, approval flag, bytes or current authority.
          const reviews=new AssessmentStandaloneReviewRepo(client,access,deps.preparation,deps.workspace,originalReader(client,access));
          const review=await reviews.readForArtifact({id:body.data.reviewId,payloadHash:body.data.reviewPayloadHash});
          const artifacts=new AssessmentStoredArtifactRepo(client,access,privateStore);
          await artifacts.assertStandaloneApprovalBinding(artifactId.data,review.reviewId,review.payloadHash);
          const current=await artifacts.forInternalApproval(caseId.data,artifactId.data);
          const manifest=await client.query<{derivation_json:unknown;purpose:string;disclosure_hash:string|null;disclosure_json:unknown}>(`SELECT derivation_json,purpose,disclosure_hash,disclosure_json FROM public.paid_assessment_standalone_artifact_command_v1
            WHERE case_id=$1 AND artifact_id=$2`,[caseId.data,artifactId.data]);
          if(manifest.rows.length!==1)throw new TypeError('ASSESSMENT_DERIVATIVE_MANIFEST_MISSING');
          const customerReport=customerPdfReportLineageSchema.safeParse(manifest.rows[0]!.derivation_json).success;
          const self=sameDeliverableActor(access.principal_id,current.artifact.generatedBy);
          if(customerReport?(!customerPdfEnabled||manifest.rows[0]!.purpose!=='CUSTOMER_CANDIDATE'||
            (self?!isCustomerPdfSelfApprovalReason(body.data.reason):body.data.reason!==CUSTOMER_PDF_APPROVAL_REASON)):
            (body.data.reason===CUSTOMER_PDF_APPROVAL_REASON||body.data.reason?.startsWith(CUSTOMER_PDF_SELF_APPROVAL_PREFIX)))
            throw new TypeError('ASSESSMENT_CUSTOMER_PDF_APPROVAL_REQUIRED');
          await assertStandaloneDerivativeCurrent(client,access,privateStore,current.artifact,review,manifest.rows[0]!.derivation_json,manifest.rows[0]!,deps.documents);
          const clock=await client.query<{at:Date|string}>('SELECT clock_timestamp() AS at');
          const raw=clock.rows[0]?.at,at=raw instanceof Date?raw:new Date(raw??'');
          if(!Number.isFinite(at.getTime()))throw new TypeError('ASSESSMENT_APPROVAL_CLOCK_INVALID');
          const authority=buildStandaloneReviewAuthority({artifact:current.artifact,review,authenticatedActor:access.principal_id,
            serverAt:at.toISOString(),permissions:[access.permission]});
          const approved=await artifacts.review(caseId.data,artifactId.data,{action:'APPROVE_INTERNAL',reason:body.data.reason,
            expectedVersion:body.data.expectedVersion,expectedArtifactSha256:body.data.expectedArtifactSha256},authority);
          return {artifactId:approved.artifact.artifactId,version:approved.artifact.version,status:approved.artifact.status,customerReleaseAllowed:false};
        });
        res.json(result);
      }catch(error){
        if(error instanceof TypeError){res.status(409).json({error:'STANDALONE_APPROVAL_CONFLICT'});return;}
        reply(res,error);
      }
    });
    router.post('/:caseId/artifacts/list',async(req,res)=>{
      if(!requestContext(req,res))return;
      const caseId=uuid.safeParse(req.params.caseId),body=z.object({}).strict().safeParse(req.body);
      if(!caseId.success||!body.success){res.status(400).json({error:'INVALID_STANDALONE_LIST_COMMAND'});return;}
      try{
        const items=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'DELIVERABLE_READ',async(client,access)=>
          new AssessmentStoredArtifactRepo(client,access,privateStore).listStandalone());
        res.json({items,customerReleaseAllowed:false});
      }catch(error){reply(res,error);}
    });
    router.post('/:caseId/artifacts/:artifactId/download-internal',async(req,res)=>{
      if(!requestContext(req,res))return;
      const caseId=uuid.safeParse(req.params.caseId),artifactId=uuid.safeParse(req.params.artifactId);
      const body=z.object({expectedVersion:z.number().int().positive(),expectedArtifactSha256:hash}).strict().safeParse(req.body);
      if(!caseId.success||!artifactId.success||!body.success){res.status(400).json({error:'INVALID_STANDALONE_DOWNLOAD_COMMAND'});return;}
      try{
        const output=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'DELIVERABLE_READ',async(client,access)=>{
          const current=await new AssessmentStoredArtifactRepo(client,access,privateStore).latest(caseId.data,artifactId.data);
          const artifact=current.artifact;
          if(artifact.version!==body.data.expectedVersion||artifact.artifactSha256!==body.data.expectedArtifactSha256)
            throw new TypeError('ASSESSMENT_DOWNLOAD_VERSION_CONFLICT');
          const bytes=await privateStore.read({caseId:artifact.caseId,artifactId:artifact.artifactId,version:artifact.version,format:artifact.format},current.location);
          return {artifact,bytes};
        });
        const ext={DOCX:'docx',PPTX:'pptx',PDF:'pdf',EVIDENCE_BOOK:'pdf'}[output.artifact.format];
        res.set('Content-Type','application/octet-stream').set('Content-Disposition','attachment; filename="assessment-internal-'+output.artifact.artifactId+'.'+ext+'"')
          .set('X-Content-Type-Options','nosniff').set('X-Assessment-Output-Status','INTERNAL_ONLY').send(output.bytes);
      }catch(error){
        if(error instanceof TypeError){res.status(409).json({error:'STANDALONE_DOWNLOAD_CONFLICT'});return;}
        reply(res,error);
      }
    });
    // No delivery package, recipient, external receipt, or new DB state.
    // Current case authority and immutable PDF approval are enough.
    if(customerPdfEnabled)router.post('/:caseId/artifacts/:artifactId/download-approved-pdf',async(req,res)=>{
      if(!requestContext(req,res))return;
      const caseId=uuid.safeParse(req.params.caseId),artifactId=uuid.safeParse(req.params.artifactId);
      const body=z.object({expectedVersion:z.number().int().positive(),expectedArtifactSha256:hash}).strict().safeParse(req.body);
      if(!caseId.success||!artifactId.success||!body.success){res.status(400).json({error:'INVALID_STANDALONE_DOWNLOAD_COMMAND'});return;}
      try{
        const output=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'DELIVERABLE_RELEASE',async(client,access)=>{
          const manifests=await client.query<{review_id:string;review_payload_hash:string;purpose:string;disclosure_hash:string|null;disclosure_json:unknown;derivation_json:unknown}>(`SELECT review_id,review_payload_hash,purpose,disclosure_hash,disclosure_json,derivation_json
            FROM public.paid_assessment_standalone_artifact_command_v1 WHERE case_id=$1 AND artifact_id=$2`,[caseId.data,artifactId.data]);
          const manifest=manifests.rows[0];
          if(manifests.rows.length!==1||!manifest||manifest.purpose!=='CUSTOMER_CANDIDATE'||!customerPdfReportLineageSchema.safeParse(manifest.derivation_json).success)
            throw new TypeError('ASSESSMENT_CUSTOMER_PDF_REQUIRED');
          const review=await new AssessmentStandaloneReviewRepo(client,access,deps.preparation,deps.workspace,originalReader(client,access))
            .readForArtifact({id:manifest.review_id,payloadHash:manifest.review_payload_hash});
          const {artifact,location,bytes}=await new AssessmentStoredArtifactRepo(client,access,privateStore).forCustomerPackage(caseId.data,artifactId.data);
          if(!isApprovedCustomerPdf(artifact)||
            artifact.version!==body.data.expectedVersion||artifact.artifactSha256!==body.data.expectedArtifactSha256||
            location.sha256!==artifact.artifactSha256||bytes.length!==location.sizeBytes||createHash('sha256').update(bytes).digest('hex')!==artifact.artifactSha256||
            bytes.subarray(0,5).toString('ascii')!=='%PDF-')throw new TypeError('ASSESSMENT_CUSTOMER_PDF_NOT_APPROVED');
          buildStandaloneReviewAuthority({artifact,review,authenticatedActor:access.principal_id,serverAt:new Date().toISOString(),permissions:[]});
          await assertStandaloneDerivativeCurrent(client,access,privateStore,artifact,review,manifest.derivation_json,manifest,deps.documents);
          return {artifact,bytes};
        });
        res.set('Content-Type','application/pdf').set('Content-Disposition','attachment; filename="assessment-approved-'+output.artifact.artifactId+'.pdf"')
          .set('X-Content-Type-Options','nosniff').set('X-Assessment-Output-Status','CUSTOMER_APPROVED_PDF').send(output.bytes);
      }catch(error){
        if(error instanceof TypeError){res.status(409).json({error:'STANDALONE_DOWNLOAD_CONFLICT'});return;}
        reply(res,error);
      }
    });
    // The simplified private commercial mode never mounts the old delivery package API.
    if(!customerPdfEnabled){
    const customerRepo=(client:Parameters<Parameters<typeof withLocalAssessmentCaseAccess>[4]>[0],access:Parameters<Parameters<typeof withLocalAssessmentCaseAccess>[4]>[1])=>
      new AssessmentCustomerDeliveryRepo(client,access,privateStore,{preparation:deps.preparation,workspace:deps.workspace,
        sources:originalReader(client,access),verifyDeliveryEvidence:deps.customerDeliveryEvidenceVerifier});
    router.post('/:caseId/customer-candidates',async(req,res)=>{
      if(!requestContext(req,res))return;
      const caseId=uuid.safeParse(req.params.caseId),body=z.object({candidate:customerCandidateSchema,
        disclosure:z.object({disclosureHash:hash,selection:customerDisclosureSelectionSchema}).strict()}).strict().safeParse(req.body);
      if(!caseId.success||!body.success){res.status(400).json({error:'INVALID_CUSTOMER_CANDIDATE_COMMAND'});return;}
      try{
        const result=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'DELIVERABLE_RECONCILE',(client,access)=>
          customerRepo(client,access).insertCandidate(body.data.candidate,body.data.disclosure));
        res.status(201).json(result);
      }catch(error){if(error instanceof TypeError){res.status(409).json({error:'CUSTOMER_CANDIDATE_CONFLICT'});return;}reply(res,error);}
    });
    router.post('/:caseId/customer-candidates/:candidateId/approve',async(req,res)=>{
      if(!requestContext(req,res))return;
      const caseId=uuid.safeParse(req.params.caseId),candidateId=uuid.safeParse(req.params.candidateId),body=z.object({requestId:uuid,approval:customerApprovalSchema}).strict().safeParse(req.body);
      if(!caseId.success||!candidateId.success||!body.success||body.data.approval.candidateId!==candidateId.data){res.status(400).json({error:'INVALID_CUSTOMER_APPROVAL_COMMAND'});return;}
      try{
        const result=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'DELIVERABLE_APPROVE_INTERNAL',(client,access)=>
          customerRepo(client,access).approve(body.data.requestId,body.data.approval));
        res.json(result);
      }catch(error){if(error instanceof TypeError){res.status(409).json({error:'CUSTOMER_APPROVAL_CONFLICT'});return;}reply(res,error);}
    });
    if(deps.enableCustomerRelease===true&&deps.customerDeliveryEvidenceVerifier){
      router.post('/:caseId/customer-candidates/:candidateId/authorize-release',async(req,res)=>{
        if(!requestContext(req,res))return;
        const caseId=uuid.safeParse(req.params.caseId),candidateId=uuid.safeParse(req.params.candidateId),command=customerReleaseCommandSchema.safeParse(req.body);
        if(!caseId.success||!candidateId.success||!command.success){res.status(400).json({error:'INVALID_CUSTOMER_RELEASE_COMMAND'});return;}
        try{
          const result=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'DELIVERABLE_RELEASE',(client,access)=>
            customerRepo(client,access).authorizeRelease(candidateId.data,command.data));
          res.json(result);
        }catch(error){if(error instanceof TypeError){res.status(409).json({error:'CUSTOMER_RELEASE_CONFLICT'});return;}reply(res,error);}
      });
      router.post('/:caseId/customer-candidates/:candidateId/delivery-outcome',async(req,res)=>{
        if(!requestContext(req,res))return;
        const caseId=uuid.safeParse(req.params.caseId),candidateId=uuid.safeParse(req.params.candidateId),command=customerDeliveryOutcomeCommandSchema.safeParse(req.body);
        if(!caseId.success||!candidateId.success||!command.success){res.status(400).json({error:'INVALID_CUSTOMER_DELIVERY_OUTCOME'});return;}
        try{
          const result=await withLocalAssessmentCaseAccess(deps.pool,caseId.data,req.staffIdentity,'DELIVERABLE_RELEASE',(client,access)=>
            customerRepo(client,access).recordDeliveryOutcome(candidateId.data,command.data));
          res.status(201).json(result);
        }catch(error){if(error instanceof TypeError){res.status(409).json({error:'CUSTOMER_DELIVERY_OUTCOME_CONFLICT'});return;}reply(res,error);}
      });
    }
    }
  }
  return router;
}
