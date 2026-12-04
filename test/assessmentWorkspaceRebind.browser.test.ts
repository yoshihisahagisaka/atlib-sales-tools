import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFileSync} from 'node:fs';
import express from 'express';
import {chromium} from 'playwright';
import {Pool} from 'pg';
import type {PoolClient} from 'pg';
import {contentHash} from '../src/domain/diagnosisReport';
import type {WorkspaceSnapshot} from '../src/domain/paidAssessmentWorkspaceDraft';
import {createAdminAssessmentWorkspaceRouter} from '../src/routes/adminAssessmentWorkspace';
import {AssessmentWorkspaceDraftRepo,WorkspaceDraftError} from '../src/services/assessmentWorkspaceDraftRepo';
import type {PreparationSelectionView} from '../src/services/paidAssessmentPreparationSelectionRepo';

const connectionString=process.env.ASSESSMENT_REBIND_PG_URL;
const run=connectionString?test:test.skip;
const caseId='11111111-1111-4111-8111-111111111111',oldSelection='22222222-2222-4222-8222-222222222222',newSelection='33333333-3333-4333-8333-333333333333';
const source={kind:'CUSTOMER_STATEMENT' as const,id:'source',version:1};
const current:PreparationSelectionView={customerLabel:'Synthetic Rebind Company',saved:{id:newSelection,sourceCaseId:caseId,handoffId:'44444444-4444-4444-8444-444444444444',version:2,selection:{futureEntryIndex:0,candidates:[]},selectionHash:'a'.repeat(64),createdByUserId:'staff',createdAt:'2026-12-04T00:00:00Z'},preparation:{caseId,sourceRefs:{decision:{id:'decision',version:1,contextHash:'a'.repeat(64)},report:{id:'report',version:1,contentHash:'b'.repeat(64),approvalSnapshotHash:'c'.repeat(64)}},future:{statement:'判断を早くする',source},confirmed:[],toConfirm:[{id:'new-note',area:'OPERATION',topic:'入退社管理',purpose:'手順と証跡を再確認',state:'UNKNOWN',source}],unknownWithoutAction:[]},agenda:null};
const oldSnapshot:WorkspaceSnapshot={patterns:[],draft:{links:[{preparationItemId:'old-note',targetKey:'IDENTITY'}],options:[],researchNotes:[{preparationItemId:'old-note',progress:'ORGANIZED',summary:'旧版の調査メモ',referenceNote:'資料A',gapMemo:'未確認',nextCheck:'再確認'}]}};

run('real PostgreSQL and desktop/mobile browser preserve stale draft, detached note and rebind audit',async()=>{
  const pool=new Pool({connectionString:connectionString!});
  try{
    await pool.query('CREATE TABLE it_management_diagnosis_case_v2(id uuid PRIMARY KEY)');
    await pool.query('CREATE TABLE paid_assessment_source_handoff_v2(id uuid PRIMARY KEY,source_case_id uuid NOT NULL REFERENCES it_management_diagnosis_case_v2(id))');
    await pool.query('CREATE TABLE paid_assessment_preparation_selection_v1(id uuid PRIMARY KEY)');
    await pool.query(readFileSync(path.resolve(__dirname,'../prototypes/paid-assessment-work-tool/workspace-drafts.sql'),'utf8'));
    await pool.query('INSERT INTO it_management_diagnosis_case_v2(id) VALUES($1)',[caseId]);
    await pool.query('INSERT INTO paid_assessment_source_handoff_v2(id,source_case_id) VALUES($1,$2)',[current.saved!.handoffId,caseId]);
    await pool.query('INSERT INTO paid_assessment_preparation_selection_v1(id) VALUES($1),($2)',[oldSelection,newSelection]);
    const preparation={latest:async(id:string)=>{if(id!==caseId)throw new WorkspaceDraftError(404,'CASE_NOT_FOUND');return current;},
      withLockedLatest:async<T>(id:string,_actor:string,fn:(client:PoolClient,view:PreparationSelectionView)=>Promise<T>)=>{
        if(id!==caseId)throw new WorkspaceDraftError(404,'CASE_NOT_FOUND');const client=await pool.connect();try{await client.query('BEGIN');const value=await fn(client,current);await client.query('COMMIT');return value;}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
      }};
    const repo=new AssessmentWorkspaceDraftRepo(preparation,{list:async()=>[]});
    const app=express();app.use(express.json());app.use((req,_res,next)=>{req.staffEmail='operator@example.test';next();});
    app.use('/api/admin/it-management-kaizen/workspace',createAdminAssessmentWorkspaceRouter(preparation,{list:async()=>[]},repo));
    app.use('/admin',express.static(path.resolve(__dirname,'../public/admin')));
    const server=app.listen(0,'127.0.0.1');if(!server.listening)await new Promise<void>(resolve=>server.once('listening',resolve));
    const address=server.address();if(!address||typeof address==='string')throw Error('server');const url=`http://127.0.0.1:${address.port}/admin/assessment-workspace.html?caseId=${caseId}`;
    const browser=await chromium.launch({headless:true});
    try{
      for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
        // Disposable test reset by migration owner; runtime TRUNCATE remains forbidden.
        await pool.query('TRUNCATE paid_assessment_workspace_draft_v1');
        await pool.query(`INSERT INTO paid_assessment_workspace_draft_v1(id,source_case_id,handoff_id,selection_id,selection_version,version,draft_json,draft_hash,created_by_user_id)
          VALUES(gen_random_uuid(),$1,$2,$3,1,4,$4,$5,'old-user')`,[caseId,current.saved!.handoffId,oldSelection,JSON.stringify(oldSnapshot),contentHash(oldSnapshot)]);
        const page=await browser.newPage({viewport});page.on('dialog',dialog=>dialog.accept());await page.goto(url);
        await page.getByRole('heading',{name:'準備情報更新後の下書き再接続'}).waitFor();
        assert.equal(await page.getByLabel('old-note の対応').inputValue(),'KEEP_UNLINKED:');
        await page.getByRole('button',{name:'対応内容を確認'}).click();
        await page.locator('#rebind-history').waitFor();
        await assert.doesNotReject(page.locator('#rebind-history').getByText('旧版の調査メモ').waitFor());
        const rows=await pool.query<{version:number;draft_json:WorkspaceSnapshot}>('SELECT version,draft_json FROM paid_assessment_workspace_draft_v1 ORDER BY version');
        assert.deepEqual(rows.rows.map(row=>row.version),[4,5]);assert.equal(rows.rows[0]!.draft_json.draft.researchNotes?.[0]?.summary,'旧版の調査メモ');
        assert.equal(rows.rows[1]!.draft_json.rebindHistory?.[0]?.detached.researchNotes[0]?.summary,'旧版の調査メモ');
        assert.equal(rows.rows[1]!.draft_json.rebindHistory?.[0]?.actor,'operator@example.test');await page.close();
      }
    }finally{await browser.close();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
  }finally{await pool.end();}
});
