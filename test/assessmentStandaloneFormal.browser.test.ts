import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import {mkdirSync,readFileSync} from 'node:fs';
import {createIsolatedAssessmentPdfConverter} from './support/assessmentIsolatedPdfConverter';
import express from 'express';
import cookieParser from 'cookie-parser';
import {chromium,type Page} from 'playwright';
import {Pool,type PoolClient} from 'pg';
import {contentHash} from '../src/domain/diagnosisReport';
import {createAdminAssessmentWorkspaceRouter} from '../src/routes/adminAssessmentWorkspace';
import {createAdminAssessmentFormalRouter} from '../src/routes/adminAssessmentFormal';
import {StaffAuthService} from '../src/services/staffAuthService';
import {requireStaffAuth} from '../src/middleware/staffAuth';
import {assertAssessmentCaseAccess,withLocalAssessmentCaseAccess,type AssessmentCaseAccess} from '../src/services/assessmentCaseAccess';
import {AssessmentStoredArtifactRepo} from '../src/services/assessmentStoredArtifactRepo';
import {PaidAssessmentPreparationSelectionRepo,type PreparationSelectionView} from '../src/services/paidAssessmentPreparationSelectionRepo';
import {AssessmentWorkspaceDraftRepo} from '../src/services/assessmentWorkspaceDraftRepo';
import {seedRealAssessmentSource} from './support/assessmentRealSourceFixture';
import type {StoredWorkspaceDraft} from '../src/services/assessmentWorkspaceDraftRepo';
import {assessmentArtifactKey,type AssessmentArtifactLocation,type AssessmentArtifactStore,type AssessmentArtifactTarget} from '../src/services/assessmentArtifactStorage';
import {createAssessmentModelCase} from './fixtures/assessmentModelCase';

const connectionString=process.env.ASSESSMENT_FORMAL_PG_URL;
const run=connectionString?test:test.skip;
const livePdf=process.env.ASSESSMENT_FORMAL_LIVE_PDF==='1';
const fixtureSelectionId='99999999-9999-4999-8999-999999999999';
const realSource=process.env.ASSESSMENT_FORMAL_REAL_SOURCE==='1';
const author={email:'author@example.test',subject:'assessment-ui-author'};
const approver={email:'approver@example.test',subject:'assessment-ui-approver'};

class IsolatedCreateOnlyStore implements AssessmentArtifactStore{
  private generation=0;
  readonly objects=new Map<string,{bytes:Buffer;location:AssessmentArtifactLocation}>();
  async create(target:AssessmentArtifactTarget,bytes:Uint8Array){
    const key=assessmentArtifactKey(target);if(this.objects.has(key))throw new TypeError('ISOLATED_OBJECT_EXISTS');
    const value=Buffer.from(bytes),location={bucket:'assessment-isolated-acceptance',key,generation:String(++this.generation),
      sizeBytes:value.length,sha256:createHash('sha256').update(value).digest('hex')};
    this.objects.set(key,{bytes:value,location});return location;
  }
  async read(target:AssessmentArtifactTarget,location:AssessmentArtifactLocation){
    const found=this.objects.get(assessmentArtifactKey(target));
    if(!found||JSON.stringify(found.location)!==JSON.stringify(location))throw new TypeError('ISOLATED_OBJECT_MISMATCH');
    return Buffer.from(found.bytes);
  }
}

async function selectAll(page:Page,label:string,value:string){
  const fields=page.getByLabel(label,{exact:true});for(let i=0;i<await fields.count();i++)await fields.nth(i).selectOption(value);
}
async function fillAll(page:Page,label:string,value:string){
  const fields=page.getByLabel(label,{exact:true});for(let i=0;i<await fields.count();i++)await fields.nth(i).fill(value);
}

run('existing consultant UI completes formal text evidence, review, immutable artifacts, separate approval and download on desktop/mobile',async()=>{
  const pool=new Pool({connectionString:connectionString!});
  let seeded:Awaited<ReturnType<typeof seedRealAssessmentSource>>|undefined;
  try{
    if(realSource){
      const ownerUrl=process.env.ASSESSMENT_REAL_SOURCE_OWNER_PG_URL;
      if(!ownerUrl)throw Error('ISOLATED_SOURCE_OWNER_REQUIRED');
      const owner=new Pool({connectionString:ownerUrl});
      try{
        const runtime=await pool.query<{name:string;superuser:boolean;bypass:boolean;can_update:boolean}>(`SELECT current_database() AS name,
          r.rolsuper AS superuser,r.rolbypassrls AS bypass,has_table_privilege(current_user,'public.it_management_diagnosis_case_v2','UPDATE') AS can_update
          FROM pg_roles r WHERE r.rolname=current_user`);
        const name=runtime.rows[0]?.name;
        assert.match(name??'',/^assessment_(?:test|acceptance|isolated)_[a-z0-9_]+$/);
        assert.equal((await owner.query('SELECT current_database() AS name')).rows[0]?.name,name);
        assert.deepEqual(runtime.rows[0],{name,superuser:false,bypass:false,can_update:false});
        seeded=await seedRealAssessmentSource(owner,author.subject,['WORK_READ','EVIDENCE_RECORD','EVIDENCE_CONFIRM','EVIDENCE_REVIEW','DELIVERABLE_GENERATE','DELIVERABLE_RESERVE','DELIVERABLE_RECONCILE','DELIVERABLE_READ','DELIVERABLE_APPROVE_INTERNAL']);
        await owner.query(`INSERT INTO public.paid_assessment_case_assignment_v1(case_id,principal_id,issuer,subject,permissions,effective_from,approved_by,approved_at)
          VALUES($1,$2,'https://accounts.google.com',$3,$4::text[],clock_timestamp()-interval '1 minute',$5,clock_timestamp())`,
          [seeded.caseId,randomUUID(),approver.subject,['WORK_READ','DELIVERABLE_READ','DELIVERABLE_APPROVE_INTERNAL'],seeded.actor]);
      }finally{await owner.end();}
    }
  }catch(e){await pool.end();throw e;}
  const fixture=seeded?.model??createAssessmentModelCase(),caseId=seeded?.caseId??fixture.preparation.caseId;
  const saved:StoredWorkspaceDraft=seeded?.saved??{version:1,selectionId:fixtureSelectionId,selectionVersion:1,snapshot:fixture.snapshot};
  const selectionId=saved.selectionId,workspaceHash=contentHash(saved.snapshot);
  const view:PreparationSelectionView={customerLabel:fixture.company,saved:{id:selectionId,sourceCaseId:caseId,handoffId:fixture.handoff.id,
    version:1,selection:fixture.selection,selectionHash:contentHash(fixture.selection),createdByUserId:'fixture',createdAt:'2026-12-06T00:00:00.000Z'},
    preparation:fixture.preparation,agenda:fixture.agenda};
  const check=(client:PoolClient,access:AssessmentCaseAccess)=>{assertAssessmentCaseAccess(client,access,access.permission);assert.equal(access.case_id,caseId);};
  const preparation={latest:async(id:string)=>{assert.equal(id,caseId);return view;},readAuthorizedLatest:async(client:PoolClient,access:AssessmentCaseAccess)=>{check(client,access);return view;}};
  const drafts={latest:async(id:string)=>{assert.equal(id,caseId);return saved;},save:async(id:string)=>{assert.equal(id,caseId);return saved;}};
  const workspace={
    readAuthorizedCurrent:async(client:PoolClient,access:AssessmentCaseAccess,_p:unknown,expected:{selectionId:string;selectionVersion:number;workspaceVersion:number})=>{
      check(client,access);assert.deepEqual(expected,{selectionId,selectionVersion:1,workspaceVersion:1});return {view,workspace:saved,workspaceHash};
    },
    readAuthorizedSnapshot:async(client:PoolClient,access:AssessmentCaseAccess,_p:unknown,expected:{selectionId:string;selectionVersion:number;workspaceVersion:number;workspaceHash:string})=>{
      check(client,access);assert.deepEqual(expected,{selectionId,selectionVersion:1,workspaceVersion:1,workspaceHash});return {view,workspace:saved};
    },
  };
  const actualPreparation=new PaidAssessmentPreparationSelectionRepo(pool);
  const actualWorkspace=new AssessmentWorkspaceDraftRepo(actualPreparation,{list:async()=>[]});
  const converter=livePdf?await createIsolatedAssessmentPdfConverter():undefined;
  const total=livePdf?4:2;
  const store=new IsolatedCreateOnlyStore(),auth=new StaffAuthService('isolated-acceptance-secret-at-least-32-bytes');
  const app=express();app.use(express.json({limit:'1mb'}));app.use(cookieParser());app.use(requireStaffAuth(auth));
  const server=app.listen(0,'127.0.0.1');if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
  const address=server.address() as AddressInfo,origin=`http://127.0.0.1:${address.port}`;
  if(realSource){
    // Test-only read composition for the existing editor. The formal API below
    // uses the actual repos directly. Never mount this adapter in production.
    // Legacy write/output/rebind routes are deliberately disabled, not granted
    // broad SQL UPDATE or authorized by staff email alone.
    app.use('/api/admin/it-management-kaizen/workspace',(req,res,next)=>{
      if(!((req.method==='GET'&&/^\/[^/]+\/(context|draft)$/.test(req.path))||
        (req.method==='POST'&&/^\/[^/]+\/themes$/.test(req.path)))){
        res.status(403).json({error:'ISOLATED_LEGACY_OPERATION_DISABLED'});return;
      }
      const read=(id:string)=>withLocalAssessmentCaseAccess(pool,id,req.staffIdentity,'WORK_READ',(client,access)=>
        actualWorkspace.readAuthorizedCurrent(client,access,actualPreparation,{selectionId:saved.selectionId,selectionVersion:saved.selectionVersion,workspaceVersion:saved.version}));
      const actualRead={latest:async(id:string)=>(await read(id)).view};
      const actualDraftRead={latest:async(id:string)=>(await read(id)).workspace,
        save:async()=>{throw Error('ISOLATED_LEGACY_WRITE_DISABLED');}};
      return createAdminAssessmentWorkspaceRouter(actualRead,{list:async()=>[]},actualDraftRead)(req,res,next);
    });
  }else app.use('/api/admin/it-management-kaizen/workspace',createAdminAssessmentWorkspaceRouter(preparation,{list:async()=>[]},drafts));
  app.use('/api/admin/it-management-kaizen/formal',createAdminAssessmentFormalRouter({pool,preparation:realSource?actualPreparation:preparation,
    workspace:realSource?actualWorkspace:workspace,expectedOrigin:origin,
    enableLocalTextEvidence:true,enableStandaloneReview:true,standaloneArtifactStore:store,standalonePdfConverter:converter}));
  app.use(express.static(path.resolve(__dirname,'../public')));
  const playwrightEndpoint=process.env.ASSESSMENT_PLAYWRIGHT_WS_ENDPOINT;
  const browser=playwrightEndpoint?await chromium.connect(playwrightEndpoint):await chromium.launch({headless:true}),
    screens=path.resolve(process.env.ASSESSMENT_ACCEPTANCE_OUTPUT??'test-results/assessment-formal-ui');
  mkdirSync(screens,{recursive:true});
  try{
    for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
      const context=await browser.newContext({viewport,acceptDownloads:true});
      const authorToken=auth.issueSessionToken({email:author.email,identity:{issuer:'https://accounts.google.com',subject:author.subject}});
      await context.addCookies([{name:'staff_session',value:authorToken,url:origin,httpOnly:true,sameSite:'Lax'}]);
      const page=await context.newPage();page.on('dialog',dialog=>dialog.accept());
      await page.goto(`${origin}/admin/assessment-workspace.html?caseId=${caseId}`);
      await page.locator('#workspace:not([hidden])').waitFor();
      await page.locator('button[data-stage="output"]').click();
      await page.getByRole('heading',{name:'正式審査・成果物（社内限定）'}).waitFor();
      if(viewport.width>1000){
        const facts=fixture.review.gaps.map(g=>({statement:g.current.statement,kind:'FACT' as const}));
        const budgets=fixture.review.scenarios.map(s=>({statement:s.budgetReview!.note+'［'+s.scenarioId+'］',kind:'EVIDENCE' as const}));
        for(const item of [...facts,...budgets]){
          await page.getByLabel('原文・観測記録',{exact:true}).fill('原文確認記録：'+item.statement);
          await page.getByLabel('確認対象の内容',{exact:true}).fill(item.statement);
          await page.getByRole('button',{name:'根拠を記録'}).click();
          const row=page.locator('#formal-panel .work-source').filter({hasText:item.statement}).last();
          await row.getByRole('button',{name:'原文を確認'}).click();
          await row.getByRole('button',{name:item.kind==='FACT'?'事実として確認':'根拠として確認'}).click();
          await page.getByText(item.kind==='FACT'?'確認済み事実':'確認済み根拠',{exact:true}).last().waitFor();
        }
        await page.getByRole('button',{name:'正式審査を入力'}).click();
        await page.getByLabel('経営者向け要約').fill('確認済み記録に基づく経営判断用の比較です。');
        await page.getByLabel('経営判断事項（1行1件）').fill('段階的な改善案を選択するか');
        await page.getByLabel('投資比較の範囲').fill('三年間の改善案と運用費用');
        const factSelects=page.getByLabel('確認済みの現状',{exact:true});
        for(let i=0;i<await factSelects.count();i++)await factSelects.nth(i).selectOption({label:'FACT：'+fixture.review.gaps[i]!.current.statement});
        await fillAll(page,'差分の判断根拠','確認済み現状と経営者のFutureを比較した判断です。');
        await selectAll(page,'判断','DIFFERENCE');await selectAll(page,'実行主体候補','COMBINATION');
        await fillAll(page,'仮説の判断理由','確認済み記録との関係を担当者が判断しました。');
        const support=page.getByLabel('裏付けとなる確認済み根拠',{exact:true});
        for(let i=0;i<await support.count();i++)await support.nth(i).selectOption({label:'FACT：'+fixture.review.gaps[i]!.current.statement});
        await fillAll(page,'根拠と仮説の関係','確認済み記録が仮説を支持します。');await selectAll(page,'関係','SUPPORTS');
        const budgetSelects=page.getByLabel('投資算定根拠',{exact:true});
        for(let i=0;i<await budgetSelects.count();i++)await budgetSelects.nth(i).selectOption({label:'EVIDENCE：'+budgets[i]!.statement});
        await fillAll(page,'算定条件・参考見積の範囲','社内確認済みの前提条件です。');
        await fillAll(page,'年度の目的','保存済み計画の到達状態を実現する。');
        const activities=page.getByLabel('主な取組（1行1件）',{exact:true});for(let i=0;i<await activities.count();i++)if(!(await activities.nth(i).inputValue()).trim())await activities.nth(i).fill('既存施策の運用と効果を確認する。');
        await fillAll(page,'到達状態の確認方法','担当者が記録と指標を確認する。');
        const criterion=page.getByRole('heading',{name:'評価軸 1'}).locator('..');
        await criterion.locator('textarea').nth(0).fill('経営者のFutureへの適合');await criterion.locator('textarea').nth(1).fill('経営判断に必要な比較軸です。');
        const ratings=page.locator('#formal-panel select').filter({has:page.locator('option[value="HIGH"]')});for(let i=0;i<await ratings.count();i++)await ratings.nth(i).selectOption('HIGH');
        const evalReasons=page.locator('#formal-panel label').filter({hasText:'の評価理由'}).locator('textarea');for(let i=0;i<await evalReasons.count();i++)await evalReasons.nth(i).fill('確認済み根拠とFutureに基づく評価です。');
        const evalEvidence=page.locator('#formal-panel label').filter({hasText:'の評価根拠'}).locator('select');for(let i=0;i<await evalEvidence.count();i++)await evalEvidence.nth(i).selectOption({index:1});
        await page.getByRole('button',{name:'正式審査を保存'}).click();await page.getByText(/審査版 v1/).waitFor();
        for(const format of ['Word','PowerPoint']){await page.getByRole('button',{name:format+'成果物を確定'}).click();await page.getByText(/成果物を確定しました。/).waitFor();}
        assert.equal(store.objects.size,2);
        const artifactIds=[...store.objects.keys()].map(key=>key.split('/')[3]!);
        await withLocalAssessmentCaseAccess(pool,caseId,{issuer:'https://accounts.google.com',subject:approver.subject},'DELIVERABLE_APPROVE_INTERNAL',async(client,access)=>{
          await assert.rejects(new AssessmentStoredArtifactRepo(client,access,store).assertStandaloneApprovalBinding(artifactIds[0]!,randomUUID(),'0'.repeat(64)),/REVIEW_BINDING_STALE/);
        });
        await page.reload();await page.locator('#workspace:not([hidden])').waitFor();await page.locator('button[data-stage="output"]').click();
        await page.getByRole('heading',{name:'正式審査・成果物（社内限定）'}).waitFor();
        await page.getByText(/DOCX v1/).waitFor();await page.getByText(/PPTX v1/).waitFor();
        const selfApprove=await page.getByRole('button',{name:'内部承認'}).first().click();void selfApprove;
        await page.getByText(/処理できません/).waitFor();
        const approverToken=auth.issueSessionToken({email:approver.email,identity:{issuer:'https://accounts.google.com',subject:approver.subject}});
        await context.addCookies([{name:'staff_session',value:approverToken,url:origin,httpOnly:true,sameSite:'Lax'}]);await page.reload();
        await page.locator('#workspace:not([hidden])').waitFor();await page.locator('button[data-stage="output"]').click();
        await page.getByRole('heading',{name:'正式審査・成果物（社内限定）'}).waitFor();
        const approvals=page.getByRole('button',{name:'内部承認'});while(await approvals.count()){await approvals.first().click();await page.getByText(/内部承認しました/).waitFor();}
        assert.equal(await page.getByText(/内部承認済み/).count(),2);
        if(livePdf){
          // Switch to the author for generation. Conversion is of bytes
          // generated in THIS run, never a previous fixed output.
          await context.addCookies([{name:'staff_session',value:authorToken,url:origin,httpOnly:true,sameSite:'Lax'}]);
          await page.reload();await page.locator('#workspace:not([hidden])').waitFor();await page.locator('button[data-stage="output"]').click();
          await page.getByRole('button',{name:'承認済みWordからPDFを生成'}).click();
          await page.getByText('PDFを確定しました。別途内部承認が必要です。',{exact:true}).waitFor({timeout:180000});
          const book=page.getByRole('heading',{name:'根拠資料集（Evidence Book・内部確認用）'}).locator('..');
          const checks=book.getByRole('checkbox');assert.equal(await checks.count(),12);
          for(let i=0;i<await checks.count();i++)await checks.nth(i).check();
          await book.getByRole('button',{name:'根拠資料集を生成'}).click();
          await page.getByText('根拠資料集を確定しました。',{exact:true}).waitFor({timeout:180000});
          assert.equal(store.objects.size,4);
          await context.addCookies([{name:'staff_session',value:approverToken,url:origin,httpOnly:true,sameSite:'Lax'}]);
          await page.reload();await page.locator('#workspace:not([hidden])').waitFor();await page.locator('button[data-stage="output"]').click();
          await page.getByText(/PDF v1/).first().waitFor();
          const derivedApprovals=page.getByRole('button',{name:'内部承認'});
          assert.equal(await derivedApprovals.count(),2);
          while(await derivedApprovals.count()){await derivedApprovals.first().click();await page.getByText(/内部承認しました/).waitFor();}
          assert.equal(await page.getByText(/内部承認済み/).count(),4);
        }
        const rows=page.locator('#formal-panel .work-source').filter({hasText:/内部承認済み/});
        for(let i=0;i<await rows.count();i++){
          const download=page.waitForEvent('download');await rows.nth(i).getByRole('button',{name:'社内ダウンロード'}).click();
          const item=await download,target=path.join(screens,`${viewport.width}-${i}-${item.suggestedFilename()}`);await item.saveAs(target);
          const actual=createHash('sha256').update(readFileSync(target)).digest('hex');
          assert.ok([...store.objects.values()].some(o=>o.location.sha256===actual),'download must equal a stored generation');
        }
        await page.screenshot({path:path.join(screens,`${viewport.width}-accepted.png`),fullPage:true});
      }else{
        await page.getByText(/審査版 v1/).waitFor();assert.equal(await page.getByText(/内部承認済み/).count(),total);
        const mobileRows=page.getByRole('heading',{name:/^(DOCX|PPTX|PDF|EVIDENCE_BOOK) v\d/}).locator('..');
        for(let i=0;i<await mobileRows.count();i++){
          const download=page.waitForEvent('download');await mobileRows.nth(i).getByRole('button').first().click();
          const item=await download,target=path.join(screens,`390-${i}-${item.suggestedFilename()}`);await item.saveAs(target);
          const actual=createHash('sha256').update(readFileSync(target)).digest('hex');
          assert.ok([...store.objects.values()].some(o=>o.location.sha256===actual),'mobile download must equal a stored generation');
        }
        await page.screenshot({path:path.join(screens,'390-accepted.png'),fullPage:true});
      }
      await context.close();
    }
    const client=await pool.connect();try{
      await client.query('BEGIN');await client.query('SELECT * FROM public.resolve_local_paid_assessment_case_access($1,$2,$3,$4)',
        [caseId,'https://accounts.google.com',approver.subject,'DELIVERABLE_READ']);
      const persisted=await client.query<{artifacts:string;approved:string}>(`SELECT
        (SELECT count(*)::text FROM public.paid_assessment_deliverable_artifact_v1) artifacts,
        (SELECT count(DISTINCT artifact_id)::text FROM public.paid_assessment_deliverable_review_event_v1 WHERE action='APPROVED_INTERNAL') approved`);
      assert.deepEqual(persisted.rows[0],{artifacts:String(total),approved:String(total)});await client.query('ROLLBACK');
    }finally{client.release();}
  }finally{await browser.close();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));await pool.end();}
});
