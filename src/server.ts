import path from 'path';
import express from 'express';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import pino from 'pino';
import { loadConfig } from './config';
import { createPool } from './db/pool';
import { Mailer } from './services/mailer';
import { IsmsDiagnosticRepo } from './services/ismsDiagnosticRepo';
import { FreeHearingAssessmentRepo } from './services/freeHearingAssessmentRepo';
import { KaizenDiagnosticRepo } from './services/kaizenDiagnosticRepo';
import { KaizenAssessmentRepo } from './services/kaizenAssessmentRepo';
import { KaizenAssessmentAiService } from './services/kaizenAssessmentAiService';
import { MarketRateRepo } from './services/marketRateRepo';
import { EstimatePreconditionRepo } from './services/estimatePreconditionRepo';
import { EstimateRepo } from './services/estimateRepo';
import { AiAssistService } from './services/aiAssistService';
import { StaffAuthService } from './services/staffAuthService';
import { createIsmsDiagnosticRouter } from './routes/ismsDiagnostic';
import { createAdminIsmsDiagnosticRouter } from './routes/adminIsmsDiagnostic';
import { createFreeHearingAssessmentRouter } from './routes/freeHearingAssessment';
import { createAdminFreeHearingAssessmentRouter } from './routes/adminFreeHearingAssessment';
import { createKaizenDiagnosticRouter } from './routes/kaizenDiagnostic';
import { createAdminKaizenDiagnosticRouter } from './routes/adminKaizenDiagnostic';
import { createKaizenAssessmentRouter } from './routes/kaizenAssessment';
import { createAdminKaizenAssessmentRouter } from './routes/adminKaizenAssessment';
import { createAdminMarketRatesRouter } from './routes/adminMarketRates';
import { createAdminEstimatePreconditionsRouter } from './routes/adminEstimatePreconditions';
import { createAdminEstimatesRouter } from './routes/adminEstimates';
import { createAdminEstimateAiAssistRouter } from './routes/adminEstimateAiAssist';
import { createStaffAuthRouter } from './routes/staffAuth';
import { requireStaffAuth } from './middleware/staffAuth';
import { createIpRateLimiter } from './middleware/rateLimit';
import { ItManagementDiagnosisRepo } from './services/itManagementDiagnosisRepo';
import { createItManagementDiagnosisRouter } from './routes/itManagementDiagnosis';
import { createAdminItManagementDiagnosisRouter } from './routes/adminItManagementDiagnosis';
import { safeAccessRequest, safeAccessResponse } from './middleware/diagnosisLogging';
import { safeRequestError } from './middleware/safeRequestError';
import { sendSlackNotification } from './services/slackNotifier';
import { DiagnosisPreparationRepo } from './services/diagnosisPreparationRepo';
import { AnthropicPreDiagnosisProvider } from './services/preDiagnosisProvider';
import { DiagnosisWorkspaceRepo } from './services/diagnosisWorkspaceRepo';
import { AnthropicInterviewProvider } from './services/interviewAssistantProvider';
import { InterviewAssistantWorker } from './services/interviewAssistantWorker';
import { DiagnosisReviewRepo } from './services/diagnosisReviewRepo';
import { AnthropicPostDiagnosisProvider } from './services/postDiagnosisProvider';
import { PostDiagnosisWorker } from './services/postDiagnosisWorker';
import {DiagnosisAssessmentRepo} from './services/diagnosisAssessmentRepo';
import { DiagnosisReportRepo } from './services/diagnosisReportRepo';
import { AnthropicReportDraftProvider } from './services/reportDraftProvider';
import { ReportDraftWorker } from './services/reportDraftWorker';
import { PreDiagnosisWorker } from './services/preDiagnosisWorker';
import { InfraVisionPartnerLeadRepo } from './services/infravisionPartnerLeadRepo';
import { WebDevelopmentPartnerLeadRepo } from './services/webDevelopmentPartnerLeadRepo';
import { createInfraVisionPartnerLeadRouter } from './routes/infravisionPartnerLead';
import { createWebDevelopmentPartnerLeadRouter } from './routes/webDevelopmentPartnerLead';
import { createTimeRexWebhookRouter } from './routes/timerexWebhook';
import { createAdminInfraVisionPartnerLeadRouter } from './routes/adminInfraVisionPartnerLead';
import { createAdminWebDevelopmentPartnerLeadRouter } from './routes/adminWebDevelopmentPartnerLead';
import { BusinessWebConsultationLeadRepo } from './services/businessWebConsultationLeadRepo';
import { createBusinessWebConsultationLeadRouter } from './routes/businessWebConsultationLead';
import { createAdminBusinessWebConsultationLeadRouter } from './routes/adminBusinessWebConsultationLead';
import { FreeDiagnosisSalesLauncherRepo } from './services/freeDiagnosisSalesLauncherRepo';
import { SalesCustomerRepo } from './services/salesCustomerRepo';
import { createAdminSalesCustomersRouter } from './routes/adminSalesCustomers';
import { FreeDiagnosisRuleBasedCaseRepo } from './services/freeDiagnosisRuleBasedCaseRepo';
import { Vs1ReviewReportFeedbackRepo } from './services/vs1ReviewReportFeedbackRepo';
import { createAdminFreeDiagnosisRuleBasedV1Router } from './routes/adminFreeDiagnosisRuleBasedV1';
import { PublicCustomerSelfSubmissionService } from './services/publicCustomerSelfSubmissionService';
import { createPublicCustomerSelfFreeDiagnosisRouter } from './routes/publicCustomerSelfFreeDiagnosis';
import { FreeDiagnosisDesignV2PersistenceRepo } from './services/freeDiagnosisDesignV2PersistenceRepo';
import { FreeDiagnosisDesignV2EntryAdapter } from './services/freeDiagnosisDesignV2EntryAdapter';
import { StaffProxyDesignV2SubmissionService } from './services/staffProxyDesignV2SubmissionService';
import { FreeDiagnosisDesignV2ApiService } from './services/freeDiagnosisDesignV2ApiService';
import { createAdminFreeDiagnosisDesignV2Router } from './routes/adminFreeDiagnosisDesignV2';
import { PaidAssessmentSourceHandoffRepo } from './services/paidAssessmentSourceHandoffRepo';
import { PaidAssessmentPreparationSelectionRepo } from './services/paidAssessmentPreparationSelectionRepo';
import { createAdminPaidAssessmentSourceHandoffRouter } from './routes/adminPaidAssessmentSourceHandoff';
import { createAdminAssessmentWorkMasterRouter } from './routes/adminAssessmentWorkMaster';
import { AssessmentWorkMasterRepo } from './services/assessmentWorkMasterRepo';
import { createAdminAssessmentBudgetRouter } from './routes/adminAssessmentBudget';
import { AssessmentBudgetDraftRepo } from './services/assessmentBudgetDraftRepo';
import { createAdminAssessmentWorkspaceRouter } from './routes/adminAssessmentWorkspace';
import { AssessmentWorkspaceDraftRepo } from './services/assessmentWorkspaceDraftRepo';
import { FreeDiagnosisDesignV2ReportPdfService } from './services/freeDiagnosisDesignV2ReportPdf';
import { MarketingInitiativeRepo } from './services/marketingInitiativeRepo';
import { createAdminMarketingInitiativeRouter } from './routes/adminMarketingInitiative';
import { TestCaseManagementRepo } from './services/testCaseManagementRepo';
import { WscSalesService } from './services/wscSalesService';
import { createAdminWebSecurityCheckRouter } from './routes/adminWebSecurityCheck';
import { ItKaizenPortalKpiAdapter } from './services/itKaizenPortalKpiAdapter';
import { createAdminPortalKpisRouter } from './routes/adminPortalKpis';

async function main(): Promise<void> {
  const config = await loadConfig();
  const logger = pino({ level: config.nodeEnv === 'production' ? 'info' : 'debug' });

  const pool = createPool(config);
  pool.on('error',()=>logger.error({event:'database_pool_error'},'Database connection failed'));
  const mailer = new Mailer(config.smtp);
  const ismsDiagnosticRepo = new IsmsDiagnosticRepo(pool);
  const freeHearingAssessmentRepo = new FreeHearingAssessmentRepo(pool);
  const kaizenDiagnosticRepo = new KaizenDiagnosticRepo(pool);
  const infraVisionPartnerLeadRepo = new InfraVisionPartnerLeadRepo(pool);
  const webDevelopmentPartnerLeadRepo = new WebDevelopmentPartnerLeadRepo(pool);
  const businessWebConsultationLeadRepo = new BusinessWebConsultationLeadRepo(pool);
  const freeDiagnosisSalesLauncherRepo = new FreeDiagnosisSalesLauncherRepo(pool);
  const salesCustomerRepo = new SalesCustomerRepo(pool);
  const marketingInitiativeRepo = new MarketingInitiativeRepo(pool);
  const testCaseManagementRepo = new TestCaseManagementRepo(pool);
  const itKaizenPortalKpiAdapter = new ItKaizenPortalKpiAdapter(pool);
  const freeDiagnosisRuleBasedCaseRepo = new FreeDiagnosisRuleBasedCaseRepo(pool);
  const vs1ReviewReportFeedbackRepo = new Vs1ReviewReportFeedbackRepo(pool);
  const freeDiagnosisDesignV2PersistenceRepo = new FreeDiagnosisDesignV2PersistenceRepo(pool);
  const freeDiagnosisDesignV2EntryAdapter = new FreeDiagnosisDesignV2EntryAdapter(freeDiagnosisDesignV2PersistenceRepo);
  const publicCustomerSelfSubmissionService = new PublicCustomerSelfSubmissionService(pool, freeDiagnosisDesignV2EntryAdapter);
  const staffProxyDesignV2SubmissionService = new StaffProxyDesignV2SubmissionService(pool, freeDiagnosisDesignV2EntryAdapter);
  const freeDiagnosisDesignV2ReportPdfService = new FreeDiagnosisDesignV2ReportPdfService(pool);
  const freeDiagnosisDesignV2ApiService = new FreeDiagnosisDesignV2ApiService(freeDiagnosisRuleBasedCaseRepo, freeDiagnosisDesignV2PersistenceRepo, vs1ReviewReportFeedbackRepo, freeDiagnosisDesignV2ReportPdfService);
  const paidAssessmentSourceHandoffRepo = new PaidAssessmentSourceHandoffRepo(pool);
  const paidAssessmentPreparationSelectionRepo = new PaidAssessmentPreparationSelectionRepo(pool);
  const kaizenAssessmentRepo = new KaizenAssessmentRepo(pool);
  const kaizenAssessmentAiService = new KaizenAssessmentAiService(config.aiAssist.anthropicApiKey);
  const marketRateRepo = new MarketRateRepo(pool);
  const estimatePreconditionRepo = new EstimatePreconditionRepo(pool);
  const estimateRepo = new EstimateRepo(pool);
  const aiAssistService = new AiAssistService(config.aiAssist.anthropicApiKey, marketRateRepo, estimatePreconditionRepo);
  const staffAuthService = new StaffAuthService(config.staffAuth.jwtSecret);
  const wscSalesService = new WscSalesService();
  const itManagementDiagnosisRepo = new ItManagementDiagnosisRepo(pool);
  const preparationRepo = new DiagnosisPreparationRepo(pool);
  const preparationProvider = new AnthropicPreDiagnosisProvider(config.aiAssist.anthropicApiKey);
  const preparationWorker = new PreDiagnosisWorker(preparationRepo, preparationProvider);
  const preparation = { repo: preparationRepo, provider: preparationProvider, worker: preparationWorker };
  const workspaceRepo = new DiagnosisWorkspaceRepo(pool);
  const interviewProvider = new AnthropicInterviewProvider(config.aiAssist.anthropicApiKey);
  const interviewWorker = new InterviewAssistantWorker(preparationRepo,workspaceRepo,interviewProvider);
  const workspace = { repo:workspaceRepo,provider:interviewProvider,worker:interviewWorker };
  const reviewRepo = new DiagnosisReviewRepo(pool);
  const postDiagnosisProvider = new AnthropicPostDiagnosisProvider(config.aiAssist.anthropicApiKey);
  const postDiagnosisWorker = new PostDiagnosisWorker(preparationRepo,reviewRepo,postDiagnosisProvider);
  const review = {repo:reviewRepo,provider:postDiagnosisProvider,worker:postDiagnosisWorker};
  const assessment = new DiagnosisAssessmentRepo(pool);
  const reportRepo = new DiagnosisReportRepo(pool);
  const reportProvider = new AnthropicReportDraftProvider(config.aiAssist.anthropicApiKey);
  const reportWorker = new ReportDraftWorker(preparationRepo,reportRepo,reportProvider);
  const report = {repo:reportRepo,provider:reportProvider,worker:reportWorker};
  const notifySurveyCompleted = async (id: string): Promise<void> => {
    const detailUrl = `${config.portalBaseUrl}/admin/it-management-diagnosis-detail.html?id=${id}`;
    await Promise.all([
      mailer.sendItManagementSurveyNotification(config.diagnosticNotifyEmail, detailUrl),
      sendSlackNotification(config.slack.webhookDiagnostic, `【無料 IT経営診断】アンケート回答完了\n提供：atLIB株式会社\n${detailUrl}`),
    ]);
  };
  const notifyPublicCustomerSelfCreated = async (_caseId: string): Promise<void> => {
    const detailUrl = `${config.portalBaseUrl}/admin/free-diagnosis-v1.html`;
    await sendSlackNotification(config.slack.webhookDiagnostic, `【無料 IT経営診断】アンケート回答完了\n提供：atLIB株式会社\n${detailUrl}`);
  };

  const app = express();
  // Cloud Run本番ではGoogle Front Endが1ホップ手前でTLS終端しX-Forwarded-Forを付与するため、
  // req.ipが正しいクライアントIPを指すようにtrust proxyを有効化する（IPレート制限で使用）。
  app.set('trust proxy', true);
  app.use(pinoHttp({ logger, serializers: { req: safeAccessRequest, res: safeAccessResponse } }));
  // AI提案機能はbase64 PDFを受け取るためデフォルトの100KB上限では足りない。グローバルlimitを
  // 上げると公開・無認証のisms-diagnostic等のDoS耐性を弱めるため、このパスだけ個別に
  // 大きめのexpress.json()を先にマウントする（body-parserは同一リクエストの二重パースを
  // no-opにするため、下のグローバルexpress.json()と共存してよい。msp-customer-portalと同じ対応）。
  app.use('/api/admin/estimates/ai-assist', express.json({ limit: '15mb' }));
  // 60分診断の文字起こし貼り付けはデフォルトの100KB上限を超えることがある。
  // グローバルより前に、このパスだけ大きめのexpress.json()を先にマウントする（見積AIと同じ対応）。
  app.use('/api/admin/kaizen-assessment', express.json({ limit: '2mb' }));
  // Staff-only WSC CSV validation sends the source once, while actual
  // diagnostics remain individual requests. Keep the larger body scope narrow.
  app.use('/api/admin/web-security-check', express.json({ limit: '2mb' }));
  app.use('/api/admin/it-management-kaizen/workspace', express.json({ limit: '2mb' }));
  app.use(express.json());
  app.use(cookieParser());

  app.get('/healthz', (_req, res) => res.status(200).send('ok'));
  app.use('/api/it-management-diagnosis', createItManagementDiagnosisRouter(itManagementDiagnosisRepo, notifySurveyCompleted));

  // Google Workspaceログイン（無認証でアクセスできる必要がある）
  app.use('/auth', createStaffAuthRouter(staffAuthService, config, config.nodeEnv === 'production'));

  app.use(
    '/api/isms-diagnostic',
    createIsmsDiagnosticRouter(
      ismsDiagnosticRepo,
      mailer,
      config.diagnosticNotifyEmail,
      config.portalBaseUrl,
      config.slack.webhookDiagnostic,
    ),
  );

  // 無料Gap診断: 見込み客が自分で回答する公開フォームの受け口（無認証・IPレート制限のみ）。
  // 結果表（スコア・提案候補サービス）は返さず、スタッフが /admin/ 配下の結果シートで確認する。
  app.use('/api/free-hearing-assessment', createFreeHearingAssessmentRouter(freeHearingAssessmentRepo));

  // 情シスKAIZEN診断: corporate-site LP（www.atlib.jp/joshisu-kaizen/）向けの姉妹版。
  // /request-link のみ LP からのクロスオリジンPOSTを受けるためルーター内でCORSを個別付与している。
  app.use('/api/kaizen-diagnostic', createKaizenDiagnosticRouter(kaizenDiagnosticRepo, mailer, config));
  app.use('/api/infravision-partner-leads', createInfraVisionPartnerLeadRouter(infraVisionPartnerLeadRepo, mailer, config));
  app.use('/api/web-development-partner-leads', createWebDevelopmentPartnerLeadRouter(webDevelopmentPartnerLeadRepo, mailer, config));
  app.use(
    '/api/business-web-consultation-leads',
    createBusinessWebConsultationLeadRouter(businessWebConsultationLeadRepo, mailer, config),
  );
  // TimeRex Standard運用中は予約状態を管理画面で手動更新する。\n  // Premiumへアップグレードし、任意URLパラメータ(lead_id)のWebhook受信を実機検証した後に有効化する。\n  // app.use('/api/webhooks/timerex/infravision-partner', createTimeRexWebhookRouter(infraVisionPartnerLeadRepo));

  // 情シスKAIZEN｜60分無料診断（V5）: LP→事前アンケート→担当者主導の60分診断→PDF/PPTXレポート。
  // 事前アンケートは sales.atlib.jp 自ドメインの kaizen-assessment-intake.html から呼ばれる（CORS不要）。
  app.use('/api/kaizen-assessment', createKaizenAssessmentRouter(kaizenAssessmentRepo, mailer, config));

  // 管理画面（Google Workspace認証保護、2026-08-25にBasic Authから移行）。
  // ブルートフォース対策として同じIPレート制限を認証チェックの前段にも適用する。
  const adminAuthGate = [
    createIpRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 300 }),
    requireStaffAuth(staffAuthService),
  ];
  app.use('/api/admin/it-management-diagnosis', ...adminAuthGate,
    createAdminItManagementDiagnosisRouter(itManagementDiagnosisRepo, notifySurveyCompleted, preparation, workspace, review, report, assessment));
  app.use('/api/admin/isms-diagnostic', ...adminAuthGate, createAdminIsmsDiagnosticRouter(ismsDiagnosticRepo));
  app.use(
    '/api/admin/free-hearing-assessment',
    ...adminAuthGate,
    createAdminFreeHearingAssessmentRouter(freeHearingAssessmentRepo),
  );
  app.use(
    '/api/admin/kaizen-diagnostic',
    ...adminAuthGate,
    createAdminKaizenDiagnosticRouter(kaizenDiagnosticRepo),
  );
  app.use(
    '/api/admin/kaizen-assessment',
    ...adminAuthGate,
    createAdminKaizenAssessmentRouter(kaizenAssessmentRepo, kaizenAssessmentAiService),
  );
  app.use('/api/admin/market-rates', ...adminAuthGate, createAdminMarketRatesRouter(marketRateRepo));
  app.use('/api/admin/web-security-check', ...adminAuthGate, createAdminWebSecurityCheckRouter(wscSalesService));
  app.use(
    '/api/admin/estimate-preconditions',
    ...adminAuthGate,
    createAdminEstimatePreconditionsRouter(estimatePreconditionRepo),
  );
  // /api/admin/estimates/ai-assist は /api/admin/estimates よりも先にマウントすること
  // （逆順だとadminEstimatesRouter側で該当ルートが見つからずフォールスルーする挙動に依存してしまうため）。
  app.use(
    '/api/admin/estimates/ai-assist',
    ...adminAuthGate,
    createAdminEstimateAiAssistRouter(aiAssistService),
  );
  app.use('/api/admin/estimates', ...adminAuthGate, createAdminEstimatesRouter(estimateRepo));
  app.use('/api/admin/infravision-partner-leads', ...adminAuthGate, createAdminInfraVisionPartnerLeadRouter(infraVisionPartnerLeadRepo));
  app.use('/api/admin/web-development-partner-leads', ...adminAuthGate, createAdminWebDevelopmentPartnerLeadRouter(webDevelopmentPartnerLeadRepo));
  app.use(
    '/api/admin/business-web-consultation-leads',
    ...adminAuthGate,
    createAdminBusinessWebConsultationLeadRouter(businessWebConsultationLeadRepo),
  );
  // IT経営KAIZEN 無料診断 Rule-Based v1, Production Vertical Slice 1 (Internal Dogfooding
  // and the thin Public Customer Self entry adapter. Both use the same deterministic core.
  app.use('/api/public/it-management-kaizen/free-diagnosis-v1', createPublicCustomerSelfFreeDiagnosisRouter(publicCustomerSelfSubmissionService, config.publicIntakeEnabled, notifyPublicCustomerSelfCreated));
  app.use(
    '/api/admin/free-diagnosis-v1',
    ...adminAuthGate,
    createAdminFreeDiagnosisRuleBasedV1Router(freeDiagnosisSalesLauncherRepo, freeDiagnosisRuleBasedCaseRepo, vs1ReviewReportFeedbackRepo,
      staffProxyDesignV2SubmissionService, testCaseManagementRepo, new Set(config.testCaseAdminEmails)),
  );
  app.use('/api/admin/marketing-initiatives', ...adminAuthGate,
    createAdminMarketingInitiativeRouter(marketingInitiativeRepo, freeDiagnosisSalesLauncherRepo));
  app.use('/api/admin/sales-customers', ...adminAuthGate,
    createAdminSalesCustomersRouter(salesCustomerRepo));
  app.use('/api/admin/portal-kpis', ...adminAuthGate,
    createAdminPortalKpisRouter(itKaizenPortalKpiAdapter));
  app.use(
    '/api/admin/free-diagnosis-v1',
    ...adminAuthGate,
    createAdminFreeDiagnosisDesignV2Router(freeDiagnosisDesignV2ApiService),
  );
  app.use('/api/admin/it-management-kaizen/assessment-source-handoffs', ...adminAuthGate,
    createAdminPaidAssessmentSourceHandoffRouter(paidAssessmentSourceHandoffRepo, paidAssessmentPreparationSelectionRepo));
  // Explicit opt-in: candidate DDL must be rehearsed and admitted by the shared migration/ACL gate first.
  if (process.env.ASSESSMENT_WORK_MASTER_ENABLED === 'true') {
    const masterEditors = new Set((process.env.ASSESSMENT_WORK_MASTER_ADMIN_EMAILS ?? '')
      .split(',').map(value => value.trim().toLowerCase()).filter(Boolean));
    app.use('/api/admin/it-management-kaizen/work-master', ...adminAuthGate,
      createAdminAssessmentWorkMasterRouter(new AssessmentWorkMasterRepo(pool), masterEditors));
  }
  if (process.env.ASSESSMENT_WORK_BUDGET_ENABLED === 'true') {
    app.use('/api/admin/it-management-kaizen/work-budget', ...adminAuthGate, createAdminAssessmentBudgetRouter(process.env.ASSESSMENT_WORK_BUDGET_DRAFT_ENABLED==='true'?new AssessmentBudgetDraftRepo(pool):undefined));
  }
  if (process.env.ASSESSMENT_WORKSPACE_ENABLED === 'true'
    && process.env.ASSESSMENT_WORK_MASTER_ENABLED === 'true'
    && process.env.ASSESSMENT_WORK_BUDGET_ENABLED === 'true') {
    const workMaster = new AssessmentWorkMasterRepo(pool);
    const draftStore = process.env.ASSESSMENT_WORKSPACE_DRAFT_ENABLED === 'true'
      ? new AssessmentWorkspaceDraftRepo(paidAssessmentPreparationSelectionRepo, workMaster) : undefined;
    app.use('/api/admin/it-management-kaizen/workspace', ...adminAuthGate,
      createAdminAssessmentWorkspaceRouter(paidAssessmentPreparationSelectionRepo, workMaster, draftStore));
  }
  // 静的HTML側もスタッフ認証で保護する。この行は下の一般static配信より前に置くこと
  // （逆順だと未認証で/admin/*.htmlが一般static経由で読めてしまう）。
  app.use('/admin', ...adminAuthGate, express.static(path.join(__dirname, '../public/admin')));

  app.use(express.static(path.join(__dirname, '../public')));
  app.use(safeRequestError);

  app.listen(config.port, () => {
    logger.info(`sales-tools listening on :${config.port}`);
  });
  const pollReport = () => { void reportWorker.tick().catch(() => logger.warn({ event: 'report_worker_failed' }, 'Report worker failed')); };
  pollReport(); setInterval(pollReport,5000).unref();
  const pollPostDiagnosis = () => { void postDiagnosisWorker.tick().catch(() => logger.warn({ event: 'post_diagnosis_worker_failed' }, 'Post diagnosis worker failed')); };
  pollPostDiagnosis(); setInterval(pollPostDiagnosis,5000).unref();
  const pollInterview = () => { void interviewWorker.tick().catch(() => logger.warn({ event: 'interview_worker_failed' }, 'Interview worker failed')); };
  pollInterview(); setInterval(pollInterview,5000).unref();
  const pollPreparation = () => { void preparationWorker.tick().catch(() => logger.warn({ event: 'preparation_worker_failed' }, 'Preparation worker failed')); };
  pollPreparation();
  setInterval(pollPreparation, 5000).unref();
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(JSON.stringify({event:'fatal_startup_error'}));
  process.exit(1);
});
