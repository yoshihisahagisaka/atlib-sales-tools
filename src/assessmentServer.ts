import express, {type ErrorRequestHandler} from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import {z} from 'zod/v3';
import type {Pool} from 'pg';
import {createAssessmentPool,loadProductionAssessmentDatabaseConfig} from './db/assessmentPool';
import {StaffAuthService} from './services/staffAuthService';
import {createStaffAuthRouter} from './routes/staffAuth';
import {requireStaffAuth} from './middleware/staffAuth';
import {createAdminAssessmentAuthorizedWorkspaceRouter} from './routes/adminAssessmentAuthorizedWorkspace';
import {createAdminAssessmentFormalRouter} from './routes/adminAssessmentFormal';
import {createAdminAssessmentBudgetRouter} from './routes/adminAssessmentBudget';
import {PaidAssessmentPreparationSelectionRepo} from './services/paidAssessmentPreparationSelectionRepo';
import {AssessmentWorkMasterRepo} from './services/assessmentWorkMasterRepo';
import {AssessmentWorkspaceDraftRepo} from './services/assessmentWorkspaceDraftRepo';
import {GcsAssessmentArtifactStore,GcsAssessmentDocumentStore,type AssessmentArtifactStore} from './services/assessmentArtifactStorage';

import type {AssessmentDocumentServices} from './services/assessmentLocalDocumentSourceRepo';
import {BoundedAssessmentDocumentInspector} from './services/assessmentDocumentInspector';
import {createAssessmentRemoteScanner} from './services/assessmentSupportTransport';
import type {AssessmentPdfConverter} from './services/assessmentStandalonePdf';
import {renderAssessmentCustomerPdf,type AssessmentCustomerPdfRenderer} from './services/assessmentCustomerHtmlPdf';

const workspacePath='/admin/assessment-workspace.html';
const base='/api/admin/it-management-kaizen';
const project='msp-zabbix';
const serviceAccount='sales-tools-assessment-production@msp-zabbix.iam.gserviceaccount.com';
const artifactBucket='msp-zabbix-assessment-production-deliverables-an1';
const originalsBucket='msp-zabbix-assessment-production-originals-an1';
const files=[workspacePath,'/admin/assessment-workspace.css','/admin/assessment-workspace.js','/admin/assessment-formal-panel.js','/css/style.css'] as const;
function reject():never{throw new Error('ASSESSMENT_PRIVATE_RUNTIME_CONFIG_REJECTED');}
function exactOrigin(value:string):string{
  const u=new URL(value);
  if(u.protocol!=='https:'||u.origin!==value||u.username||u.password||u.port||!u.hostname.includes('.'))return reject();
  return u.origin;
}
export function loadPrivateAssessmentRuntimeConfig(env:NodeJS.ProcessEnv){
  const required=(k:string)=>{const v=env[k];if(!v||v!==v.trim())return reject();return v;};
  if(env.NODE_ENV!=='production'||env.ASSESSMENT_RUNTIME_MODE!=='PRIVATE_INTERNAL_ACCEPTANCE'||
     env.P2B_EXECUTION_AUTHORIZED!=='false'||
     ['DB_MIGRATION_PASSWORD','DB_MIGRATION_USER','DB_SOCKET_PATH','GOOGLE_APPLICATION_CREDENTIALS','SMTP_PASSWORD',
      'GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET','STAFF_JWT_SECRET'].some(k=>env[k]!==undefined))return reject();
  const db=loadProductionAssessmentDatabaseConfig(env);
  const origin=exactOrigin(required('ASSESSMENT_ORIGIN'));
  const staffAuth={googleClientId:required('ASSESSMENT_GOOGLE_OAUTH_CLIENT_ID'),
    googleClientSecret:required('ASSESSMENT_GOOGLE_OAUTH_CLIENT_SECRET'),
    jwtSecret:required('ASSESSMENT_STAFF_JWT_SECRET')};
  if(staffAuth.jwtSecret.length<32||staffAuth.jwtSecret===staffAuth.googleClientSecret||
     [db.password,staffAuth.jwtSecret,staffAuth.googleClientSecret].some(v=>v.startsWith('change-me')))return reject();
  const port=Number(env.PORT??'8080');
  if(!Number.isInteger(port)||port<1||port>65535)return reject();
  // Separate opt-in for private Scanner acceptance. Customer direct HTML/PDF
  // is a distinct private acceptance capability; never bind an Office converter.
  const scanKeys=['ASSESSMENT_SCANNER_ORIGIN','ASSESSMENT_SCANNER_IMAGE_DIGEST','ASSESSMENT_SCANNER_SIGNATURE_SHA256'] as const;
  let scanner:{origin:string;imageDigest:string;signatureVersion:string}|undefined;
  if(env.ASSESSMENT_DOCUMENT_SUPPORT_MODE==='PRIVATE_SCANNER_ACCEPTANCE'){
    scanner={origin:required(scanKeys[0]),imageDigest:required(scanKeys[1]),signatureVersion:required(scanKeys[2])};
    if(!/^sha256:[0-9a-f]{64}$/.test(scanner.imageDigest)||! /^[0-9a-f]{64}$/.test(scanner.signatureVersion))return reject();
  }else if(env.ASSESSMENT_DOCUMENT_SUPPORT_MODE!==undefined||scanKeys.some(k=>env[k]!==undefined))return reject();
  if(['ASSESSMENT_PDF_ORIGIN','ASSESSMENT_PDF_IMAGE_DIGEST','ASSESSMENT_PDF_FONT_MANIFEST_SHA256','ASSESSMENT_PDF_VERSION'].some(k=>env[k]!==undefined))return reject();
  if(env.ASSESSMENT_CUSTOMER_PDF_MODE!==undefined&&env.ASSESSMENT_CUSTOMER_PDF_MODE!=='PRIVATE_HTML_ACCEPTANCE')return reject();
  return {db,origin,staffAuth,port,scanner,customerPdf:env.ASSESSMENT_CUSTOMER_PDF_MODE==='PRIVATE_HTML_ACCEPTANCE'};
}
type StaffConfig=ReturnType<typeof loadPrivateAssessmentRuntimeConfig>['staffAuth'];

/** Internal acceptance only. No legacy pool, router, static directory, SMTP,
 * migration runner or customer-release verifier. Scanner and converter ports
 * are optional; the direct HTML/PDF route is explicit private opt-in only. */
export function createPrivateAssessmentApp(deps:{
  pool:Pool;origin:string;staffAuth:StaffConfig;artifacts:AssessmentArtifactStore;
  publicRoot?:string;documents?:AssessmentDocumentServices;converter?:AssessmentPdfConverter;customerPdfRenderer?:AssessmentCustomerPdfRenderer;enableCustomerRelease?:boolean;
}){
  const origin=exactOrigin(deps.origin);
  const app=express();
  const auth=new StaffAuthService(deps.staffAuth.jwtSecret);
  const preparation=new PaidAssessmentPreparationSelectionRepo(deps.pool);
  const master=new AssessmentWorkMasterRepo(deps.pool);
  const workspace=new AssessmentWorkspaceDraftRepo(preparation,master);
  const root=deps.publicRoot??path.join(__dirname,'../public');
  app.disable('x-powered-by');
  app.set('case sensitive routing',true);
  app.set('strict routing',true);
  app.use((_req,res,next)=>{
    res.set('Cache-Control','no-store').set('X-Content-Type-Options','nosniff')
       .set('Referrer-Policy','no-referrer').set('X-Frame-Options','DENY');
    next();
  });
  // Process liveness only, without DB/object/credential disclosure.
  app.get('/healthz',(_req,res)=>{res.status(200).type('text/plain').send('ok');});
  app.use((req,res,next)=>{
    if(req.get('host')!==new URL(origin).host){res.status(421).end();return;}
    next();
  });
  app.use(cookieParser());
  app.use('/auth',createStaffAuthRouter(auth,{staffAuth:deps.staffAuth},true,{origin,workspacePath}));
  app.get('/',(_req,res)=>{res.redirect(workspacePath);});
  const verified=requireStaffAuth(auth);
  app.use('/api',verified,(req,res,next)=>{
    if(!req.staffIdentity){res.status(401).json({error:'ASSESSMENT_VERIFIED_IDENTITY_REQUIRED'});return;}
    if(req.method!=='GET'&&req.method!=='POST'){res.status(405).end();return;}
    if(req.method==='POST'&&(req.get('origin')!==origin||req.get('sec-fetch-site')==='cross-site')){
      res.status(403).json({error:'INVALID_WRITE_CONTEXT'});return;
    }
    next();
  },express.json({limit:'2mb',strict:true}));
  app.use(base+'/workspace',createAdminAssessmentAuthorizedWorkspaceRouter(deps.pool,origin));
  app.use(base+'/formal',createAdminAssessmentFormalRouter({pool:deps.pool,preparation,workspace,
    expectedOrigin:origin,enableLocalTextEvidence:true,enableStandaloneReview:true,
    standaloneArtifactStore:deps.artifacts,documents:deps.documents,standalonePdfConverter:deps.converter,customerPdfRenderer:deps.customerPdfRenderer,enableCustomerRelease:deps.enableCustomerRelease===true&&!!deps.customerPdfRenderer}));
  // Pure calculation; do not mount any persisted budget or master write APIs.
  const budget=createAdminAssessmentBudgetRouter();
  app.use(base+'/work-budget',(req,res,next)=>{
    if((req.path==='/calculate'&&req.method==='POST')||(req.path==='/catalog'&&req.method==='GET')){next();return;}
    res.status(404).json({error:'DRAFT_STORAGE_DISABLED'});
  },budget);
  for(const url of files){
    app.get(url,verified,(req,res)=>{
      if(!req.staffIdentity){res.status(401).end();return;}
      res.sendFile(url.slice(1),{root,dotfiles:'deny',cacheControl:false});
    });
  }
  app.use((_req,res)=>{res.status(404).json({error:'NOT_FOUND'});});
  const errors:ErrorRequestHandler=(err,_req,res,next)=>{
    if(res.headersSent){next(err);return;}
    const status=typeof err?.status==='number'&&[400,413,415].includes(err.status)?err.status:503;
    res.status(status).json({error:status===503?'ASSESSMENT_UNAVAILABLE':'INVALID_REQUEST'});
  };
  app.use(errors);
  return app;
}

/** Use only the service's attached identity. No key/ADC fallback. */
async function metadata(resource:string):Promise<string>{
  const response=await fetch('http://metadata.google.internal/computeMetadata/v1/'+resource,{
    headers:{'Metadata-Flavor':'Google'},redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!response.ok||response.headers.get('metadata-flavor')!=='Google')return reject();
  return response.text();
}
async function start(){
  const config=loadPrivateAssessmentRuntimeConfig(process.env);
  if(await metadata('project/project-id')!==project||
     await metadata('instance/service-accounts/default/email')!==serviceAccount)return reject();
  const pool=createAssessmentPool(config.db);
  pool.on('error',()=>{console.error('ASSESSMENT_POOL_ERROR');});
  const tokenSchema=z.object({access_token:z.string().min(1),token_type:z.literal('Bearer'),expires_in:z.number().positive()});
  const storageToken=async()=>{
    const token=tokenSchema.parse(JSON.parse(await metadata('instance/service-accounts/default/token')));
    return token.access_token;
  };
  const artifacts=new GcsAssessmentArtifactStore(artifactBucket,storageToken);
  const documents=config.scanner?{
    store:new GcsAssessmentDocumentStore(originalsBucket,storageToken),
    inspector:new BoundedAssessmentDocumentInspector(createAssessmentRemoteScanner({...config.scanner,bucket:originalsBucket,
      token:audience=>metadata('instance/service-accounts/default/identity?audience='+encodeURIComponent(audience)+'&format=full')
    }),'ASSESSMENT_CLAMAV_V1')
  }:undefined;
  const app=createPrivateAssessmentApp({pool,origin:config.origin,staffAuth:config.staffAuth,artifacts,documents,
    customerPdfRenderer:config.customerPdf?renderAssessmentCustomerPdf:undefined,enableCustomerRelease:config.customerPdf});
  app.listen(config.port,'0.0.0.0',()=>console.info('ASSESSMENT_PRIVATE_RUNTIME_READY'));
}
if(require.main===module)void start().catch(()=>{console.error('ASSESSMENT_PRIVATE_RUNTIME_START_REJECTED');process.exitCode=1;});
