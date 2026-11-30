import {contentHash} from '../../src/domain/diagnosisReport';
import {DESIGN_V2_REPORT_FORMAT_VERSION,type DesignV2ReportContent} from '../../src/domain/freeDiagnosisDesignV2Report';
import {preparePaidAssessmentFromDesignV2,type DesignV2PreparationSelection} from '../../src/services/paidAssessmentPreparationBridge';
import type {PaidAssessmentSourceHandoff} from '../../src/services/paidAssessmentSourceHandoffRepo';
import type {PreparationSourceRef,AssessmentArea} from '../../src/domain/paidAssessmentPreparation';
import {buildWorkspaceSnapshot,type WorkspaceDraft} from '../../src/domain/paidAssessmentWorkspaceDraft';
import {connectWorkspaceReview,type WorkspaceReviewInput,type ScenarioReviewInput} from '../../src/domain/paidAssessmentWorkspaceReviewBridge';
import type {DeliverableStatement,DeliverableSectionDraft} from '../../src/domain/paidAssessmentDeliverableProjection';
import type {FutureFitRating} from '../../src/domain/paidAssessmentFutureFitComparison';
import type {ExecutiveSlideSelection} from '../../src/services/paidAssessmentExecutiveSlidesDraft';

type Option=WorkspaceDraft['options'][number];
type Item={id:string;target:Option['targetKey'];area:AssessmentArea;lens:NonNullable<Option['lens']>;timing:NonNullable<Option['timing']>;
  topic:string;fact:string;gap:string;cause:string;title:string;action:string;effect:string;measure:string;condition:string;risk:string;summary:string;initial:number;monthly:number;months:[number,number,number]};
const company='【架空ケース】青葉産業機器株式会社';
const future='少人数でも受注増に対応し、安定した事業運営と迅速な経営判断を実現する。';
const profile='産業機器商社、従業員50名、2拠点。営業・受注事務・物流を中心に、専任IT担当者は不在。3年で受注量30%増を目指す想定。';
const sharedCondition='責任者を定め、業務停止を避ける移行・受入手順を確認する。';
const items:Item[]=[
{id:'identity',target:'IDENTITY',area:'TECHNOLOGY',lens:'STANDARDIZE',timing:'EARLY',topic:'入退社・アカウント管理',
 fact:'架空の台帳照合では、50名中8名の権限棚卸し記録がなく、退職処理はメール依頼に分散。',
 gap:'入退社に伴う権限変更の完了を追跡できず、アクセス残存リスクがある。',cause:'人事情報とIT作業の責任・完了確認が分離している可能性。',
 title:'ID・入退社管理の標準化',action:'人事起点の申請と承認、MFA、権限台帳、退職時の停止チェックリストを統一する。',
 effect:'権限の残存を防ぎ、入退社対応を再現可能にする。',measure:'全対象アカウントの棚卸し率100%、退職当日の停止確認を目標に記録。',
 condition:sharedCondition,risk:'例外アカウントと既存業務サービスの認証依存関係。',
 summary:'人事起点の申請・停止とMFAで権限管理を統一する。',initial:180000,monthly:15000,months:[9,12,12]},
{id:'backup',target:'CONTINUITY',area:'TECHNOLOGY',lens:'STANDARDIZE',timing:'EARLY',topic:'バックアップ・復旧',
 fact:'架空のバックアップ記録では日次取得はあるが、直近12か月の復元試験記録がない。',
 gap:'障害発生時に必要なデータが目標時間内に復旧するか確認できない。',cause:'取得成功を運用目標とし、復旧の責任・試験手順が未整備の可能性。',
 title:'復旧設計・復元試験',action:'重要データの復旧優先順位、RPO/RTO、分離バックアップ、四半期復元試験を定める。',
 effect:'復旧可能性を検証し、停止時の判断を早める。',measure:'重要データの復元試験成功、復旧時間4時間以内を目標に計測。',
 condition:sharedCondition,risk:'基幹システムの契約上の復旧範囲と回線容量。',
 summary:'重要データの復元試験で、障害時の復旧可能性を検証する。',initial:240000,monthly:20000,months:[9,12,12]},
{id:'support',target:'SUPPORT',area:'OPERATION',lens:'DELEGATE',timing:'YEAR_1',topic:'IT問い合わせと障害受付',
 fact:'架空の1か月調査では問い合わせ40件、総務2名が合計32時間対応。記録・担当引継ぎは不統一。',
 gap:'IT対応が属人化し、総務の本来業務と事業継続性を圧迫する。',cause:'受付、優先順位、外部委託範囲が決まっていない可能性。',
 title:'問い合わせ窓口・一次対応の委託',action:'共通窓口と対応履歴、優先度、エスカレーションを整え、定型対応を外部委託する。',
 effect:'総務が判断と改善に集中できる時間を確保する。',measure:'総務のIT対応時間を月32時間から16時間以下へ削減する目標を測定。',
 condition:sharedCondition,risk:'既存保守契約との重複や責任分界。',
 summary:'共通ヘルプデスクで総務のIT対応負担を減らす。',initial:100000,monthly:40000,months:[6,12,12]},
{id:'asset',target:'ASSET',area:'MANAGEMENT',lens:'ORGANIZE',timing:'YEAR_1',topic:'端末・契約・ライセンス',
 fact:'架空の棚卸しでは端末58台とソフトウェア契約11件が複数の表に分散し、更新日を一元把握できない。',
 gap:'更新・契約・利用実態を同時に確認できず、投資判断が後手に回る。',cause:'資産情報の管理担当と更新ルールが統一されていない可能性。',
 title:'IT資産・契約台帳の整備',action:'既存の端末・契約・ライセンスの情報を整理し、責任者、更新日、利用状況を一元化する。',
 effect:'更新計画と契約見直しの材料を整える。',measure:'対象資産・契約の登録率100%、更新90日前の確認実施を目標とする。',
 condition:sharedCondition,risk:'所有・リース・利用者の突合不足。',
 summary:'資産・契約台帳を統合し、更新と投資判断を前倒しする。',initial:160000,monthly:0,months:[0,0,0]},
{id:'workflow',target:'IMPROVEMENT',area:'OPERATION',lens:'STANDARDIZE',timing:'YEAR_2',topic:'受発注・承認業務',
 fact:'架空の100件調査で、受注情報を平均3回転記し、1件当たりの事務処理は平均18分。',
 gap:'受注増が事務負荷に直結し、追加採用に頼らない成長を妨げる。',cause:'営業・事務・物流間で入力項目と承認ルールが不統一の可能性。',
 title:'受注事務・承認の標準化',action:'受注受付項目、承認基準、例外処理、責任分担を標準化し、定型入力と承認を簡素化する。',
 effect:'二重入力・確認待ちを減らし、増加する受注に対応する。',measure:'受注事務処理時間を平均18分から12分以下へ短縮する目標を100件で検証。',
 condition:'営業・事務・物流で例外処理を合意し、限定案件から導入する。',risk:'繁忙期の変更負荷、例外案件の漏れ。',
 summary:'受注入力と承認手順を統一し、処理時間18分→12分以下を目指す。',initial:450000,monthly:20000,months:[0,6,12]},
{id:'dashboard',target:'INFO',area:'MANAGEMENT',lens:'ORGANIZE',timing:'YEAR_2',topic:'売上・受注・粗利の経営情報',
 fact:'架空の月次会議記録では売上・粗利資料が翌月15営業日に揃い、受注残との突合は手作業。',
 gap:'需要変化や採算悪化への対応が遅く、経営判断に情報が間に合わない。',cause:'指標定義、データ元、締め処理と責任が揃っていない可能性。',
 title:'経営指標・月次レポート整備',action:'受注残、売上、粗利、未納品の指標とデータ元を合意し、月次集計・差異確認を仕組み化する。',
 effect:'経営者が早期に採算と受注状況を把握できる。',measure:'月次資料を15営業日から5営業日以内に短縮する目標を確認。',
 condition:'経理と営業が指標定義を合意し、基幹データの正当性を確認する。',risk:'指標定義の相違、集計範囲と締め日の不一致。',
 summary:'受注残・粗利の指標を統一し、月次資料5営業日以内を目指す。',initial:650000,monthly:30000,months:[0,6,12]},
{id:'knowledge',target:'KNOWLEDGE',area:'OPERATION',lens:'ORGANIZE',timing:'YEAR_2',topic:'業務手順と引継ぎ',
 fact:'架空の12手順確認で、7手順は担当者個人の資料または口頭説明のみ。',
 gap:'担当者不在時に業務が止まり、教育・引継ぎに時間がかかる。',cause:'手順の所有者、版管理、更新時期が未設定の可能性。',
 title:'業務手順・ナレッジの共通化',action:'重要手順からテンプレートと更新責任者を決め、検索可能な共有ページに集約する。',
 effect:'担当者の交代・拠点間の引継ぎを安定させる。',measure:'重要12手順の整備率100%、代替担当者による実施確認を目標とする。',
 condition:'既存の共有環境を活用し、更新担当を部門ごとに設定する。',risk:'作成後に手順が更新されないこと。',
 summary:'重要手順を共有し、担当者不在でも運用できる状態を目指す。',initial:240000,monthly:10000,months:[0,6,12]},
{id:'integration',target:'INTEGRATION',area:'TECHNOLOGY',lens:'AUTOMATE',timing:'YEAR_3',topic:'受注・在庫・請求データ連携',
 fact:'架空の業務フローでは受注表と基幹・在庫システムが独立し、再入力時に差異確認が必要。',
 gap:'受注標準化後も転記が残り、受注量増に応じて作業時間が増える。',cause:'共通IDと連携仕様が未整備で、人による転記に依存する可能性。',
 title:'受注・在庫・請求の段階連携',action:'標準化済みの入力項目と基幹の連携可否を確認し、限定商品からデータ連携・照合を自動化する。',
 effect:'重複入力を減らし、受注増への対応力を高める。',measure:'対象取引の転記回数を3回から1回へ、差異率と復旧手順も検証。',
 condition:'2年目の運用標準化、データ品質、基幹API・契約条件を再確認する。',risk:'ベンダー仕様、改修費、連携障害時の復旧と手動代替。',
 summary:'標準化後の受注・在庫・請求を限定範囲から連携する。',initial:1200000,monthly:60000,months:[0,0,6]},
{id:'governance',target:'ORG',area:'MANAGEMENT',lens:'ORGANIZE',timing:'YEAR_1',topic:'IT責任と改善投資の判断',
 fact:'架空の経営会議記録では、IT課題・契約・改善投資の責任者と月次レビューが定義されていない。',
 gap:'改善が個別対応で終わり、施策の進捗・効果・次の投資を判断できない。',cause:'IT改善を管理する役割と会議の意思決定ルールが未整備の可能性。',
 title:'IT運営・投資レビュー体制',action:'経営責任者、部門窓口、外部支援の役割と月次レビューを定め、課題・投資・効果を追跡する。',
 effect:'改善を継続的な経営判断として運用する。',measure:'月次会議で進捗・費用・効果・残課題を確認し、次の投資を年度ごとに判断。',
 condition:sharedCondition,risk:'経営者・部門担当者の時間確保。',
 summary:'IT改善の責任者と月次レビューで、継続的な投資判断を行う。',initial:180000,monthly:0,months:[0,0,0]},
];
const commonIds=['identity','backup','support','asset','governance'];
const midIds=[...commonIds,'workflow','dashboard','knowledge'];
type Plan=ScenarioReviewInput['years'][number];
const year=(title:string,purpose:string,activities:string[],expectedChange:string,verificationApproach:string,reassessmentTrigger:string):Plan=>({
  title,purpose,activities,expectedChange,verificationApproach,prerequisites:['経営責任者・担当部門の合意'],risks:['繁忙期の変更負荷'],reassessmentTrigger,openQuestions:[]
});
const baseYear=year('運営基盤を整える','安全性と継続性を確保する',['ID管理・復旧試験','窓口・資産台帳・レビュー体制'],'入退社・復旧・IT問い合わせの運用を安定させる','棚卸し率・復元時間・対応時間を確認','年度末に業務負担と残課題を再評価');
const retain2=year('運用を定着させる','基盤を継続利用する',['運用記録・復旧試験・委託範囲を点検'],'安定したIT運用が継続する','月次運用指標と復元試験','受注増と事務負荷を再計測');
const retain3=year('次の投資を判断する','既存改善の効果を維持する',['運用結果・契約更新・効果を確認'],'改善の効果と残課題が判断できる','年度末の指標レビュー','必要に応じ追加施策を検討');
const improve2=year('業務と情報の標準化','受注増に対応し判断を早める',['受注・承認標準化','経営レポート・手順共有'],'事務処理と経営情報の集計を効率化する','処理時間・月次資料日数・手順整備率','限定導入結果とデータ品質を確認');
const improve3=year('改善効果を定着させる','標準化の成果を維持する',['標準手順の更新・指標の見直し'],'事務負担の増加を抑え、早期判断を継続できる','事務時間・月次資料日数を再計測','連携投資の必要性を再判断');
const integrate3=year('連携を限定導入する','受注増への対応力を高める',['受注・在庫・請求連携の限定導入','照合・障害時代替の試験'],'重複入力の削減を検証できる','転記回数・差異率・復旧手順を確認','効果とベンダー条件から拡大可否を判断');
const strategies=[
 {id:'A',title:'安定運営優先',ids:commonIds,priority:'事業継続・管理負担の軽減',rationale:'既存環境を活かし、IT運営基盤を優先する。',direction:'障害・権限・資産管理の不安を減らす。',tradeoffs:'受注転記と月次集計の課題は残る。',years:[baseYear,retain2,retain3] as const},
 {id:'B',title:'段階的な業務改善',ids:midIds,priority:'安定運営と事務効率・経営判断の両立',rationale:'基盤整備後、標準化と経営情報の改善を進める。',direction:'受注処理時間と月次資料作成日数の短縮を目指す。',tradeoffs:'基幹連携による転記削減は次の判断に残す。',years:[baseYear,improve2,improve3] as const},
 {id:'C',title:'成長対応・連携拡張',ids:[...midIds,'integration'],priority:'受注増に対する業務処理能力の強化',rationale:'段階改善後、基幹連携を追加する。',direction:'標準化と連携で重複入力を減らす。',tradeoffs:'連携の実現性・移行負荷・追加投資の確認が必要。',years:[baseYear,improve2,integrate3] as const},
];
const caseId='11111111-1111-4111-8111-111111111111',reportId='22222222-2222-4222-8222-222222222222',decisionId='33333333-3333-4333-8333-333333333333';
const source=(id:string,kind:PreparationSourceRef['kind']='CORE_VERIFIED_REFERENCE'):PreparationSourceRef=>({kind,id:'synthetic-model-'+id,version:1});
export function createAssessmentModelCase(){
  const candidates:DesignV2ReportContent['factCandidates']=items.map(i=>({id:i.id,whatToVerify:i.topic,whyItMattersToFuture:i.gap,whatMayBecomeKnowable:i.topic+'の実態',lenses:[i.area],sourceRuleIds:['synthetic-'+i.id]}));
  const sections:DesignV2ReportContent['sections']=[
    {key:'FUTURE',title:'目指す未来',entries:[future]},
    {key:'CURRENT_UNDERSTANDING',title:'現状理解',entries:[profile,'受注量の増加に伴い事務負荷が増える懸念がある。']},
    {key:'LENSES',title:'確認の視点',entries:['IT運営・業務効率・経営判断']},
    {key:'UNKNOWNS',title:'未確認事項',entries:['台帳、業務記録、契約、復旧可能性の実態は追加調査で確認する。']},
    {key:'NEXT_FACTS',title:'確認対象',entries:items.map(i=>i.topic)}
  ];
  const content:DesignV2ReportContent={formatVersion:DESIGN_V2_REPORT_FORMAT_VERSION,recipient:{organizationDisplayName:company},diagnosisDate:'2026-11-25',issuer:{displayName:'atLIB株式会社'},sections,
    diagnosisMap:sections.map(s=>({...s,overflowCount:0})),factCandidates:candidates,
    assessmentProposal:{status:'NOT_SELECTED',source:'ANALYSIS_FACT_CANDIDATES',candidates,selectedCandidateIds:items.map(i=>i.id)}};
  const report={id:reportId,version:1,status:'DELIVERED',content};
  const handoffSnapshot:PaidAssessmentSourceHandoff['snapshot']={schemaVersion:1,sourceKind:'FREE_DIAGNOSIS_DESIGN_V2',eligibility:{caseId,
    feedbackDecision:{id:decisionId,version:1,contextHash:contentHash({synthetic:true,future}),decidedByUserId:'synthetic@example.test',decidedAt:'2026-11-25T01:00:00.000Z'},
    report:{id:reportId,version:1,contentHash:contentHash(content),approvalSnapshotHash:contentHash({synthetic:true,reportId})}}};
  const handoff:PaidAssessmentSourceHandoff={id:'44444444-4444-4444-8444-444444444444',sourceCaseId:caseId,version:1,feedbackDecisionId:decisionId,reportId,snapshot:handoffSnapshot,snapshotHash:contentHash(handoffSnapshot),createdByUserId:'synthetic@example.test',createdAt:'2026-11-25T02:00:00.000Z'};
  const selection:DesignV2PreparationSelection={futureEntryIndex:0,candidates:items.map(i=>({candidateId:i.id,area:i.area,confirmationQuestion:i.topic+'の記録を確認できますか？',requestedFrom:'担当部門'}))};
  const {preparation,agenda}=preparePaidAssessmentFromDesignV2(handoff,report,selection);
  const draft:WorkspaceDraft={links:items.map(i=>({preparationItemId:i.id,targetKey:i.target})),options:items.map(i=>({
    id:i.id,targetKey:i.target,area:i.area,lens:i.lens,timing:i.timing,patternRef:null,
    text:{title:i.title,description:i.action,expectedChange:i.effect,verificationApproach:i.measure,conditions:i.condition,risks:i.risk},
    why:i.gap,initialYen:i.initial,monthlyYen:i.monthly,taxBasis:'EXCLUDING_TAX',basis:'架空の概算条件。相場・正式見積ではない。',budgetLines:[]})),
    researchNotes:items.map(i=>({preparationItemId:i.id,progress:'ORGANIZED',summary:i.fact,referenceNote:'架空の検証資料 '+i.id,gapMemo:i.gap,nextCheck:'実案件では原資料と責任者を確認'})),
    scenarios:strategies.map(s=>({id:s.id,title:s.title,sharedCostsReviewed:true,allocations:s.ids.map(id=>({optionId:id,runningMonths:[...items.find(i=>i.id===id)!.months]}))})),
    analysis:{options:items.map(i=>({optionId:i.id,preparationItemIds:[i.id],causeHypothesis:i.cause,remainingAssumptions:''})),
      scenarios:strategies.map(s=>({scenarioId:s.id,priority:s.priority,rationale:s.rationale,expectedDirection:s.direction,tradeoffs:s.tradeoffs,
        years:[...s.years.map(y=>({theme:y.title,expectedState:y.expectedChange,reassessment:y.reassessmentTrigger}))] as [ {theme:string;expectedState:string;reassessment:string},{theme:string;expectedState:string;reassessment:string},{theme:string;expectedState:string;reassessment:string} ]}))}};
  const snapshot=buildWorkspaceSnapshot(draft,preparation,[]);
  const statements:DeliverableStatement[]=[],reportSections:DeliverableSectionDraft[]=[],slides:ExecutiveSlideSelection[]=[];
  function addSection(id:string,title:string,narrative:string,values:DeliverableStatement[],slideIds?:string[]){
    statements.push(...values);reportSections.push({id,title,narrative,statementIds:values.map(v=>v.id)});
    if(slideIds?.length)slides.push({sectionId:id,statementIds:slideIds});
  }
  const futureStatement:DeliverableStatement={id:'future',kind:'FUTURE',text:future,sourceRefs:[preparation.future.source],relatedRefs:[]};
  addSection('context','経営方針と事業背景','すべて架空の検証ケース。数値・調査記録・参考費用・審査状態は実在企業の事実や承認を示さない。',[
    futureStatement,{id:'profile',kind:'CUSTOMER_STATEMENT',text:profile,sourceRefs:[source('profile','CUSTOMER_STATEMENT')],relatedRefs:[]}
  ],['future','profile']);
  const groups=[{id:'foundation',title:'事業継続とIT運営',ids:['identity','backup','support','asset','governance']},
    {id:'productivity',title:'受注増への業務対応',ids:['workflow','knowledge','integration']},
    {id:'management',title:'経営情報と判断の迅速化',ids:['dashboard']}];
  for(const g of groups){
    const evidence=g.ids.map(id=>items.find(i=>i.id===id)!);
    const facts:DeliverableStatement[]=evidence.map(i=>({id:'fact-'+i.id,kind:'VERIFIED_FACT_REFERENCE',text:i.fact,sourceRefs:[source(i.id)],relatedRefs:[{kind:'GAP',id:'gap-'+i.id}]}));
    const gaps:DeliverableStatement[]=evidence.map(i=>({id:'difference-'+i.id,kind:'RISK_IMPACT',text:i.gap,sourceRefs:[source(i.id)],relatedRefs:[{kind:'GAP',id:'gap-'+i.id}]}));
    const causes:DeliverableStatement[]=evidence.map(i=>({id:'cause-text-'+i.id,kind:'HYPOTHESIS',text:i.cause,sourceRefs:[source(i.id)],relatedRefs:[{kind:'ROOT_CAUSE',id:'cause-'+i.id}]}));
    addSection(g.id+'-analysis',g.title+'｜現状と経営課題','架空の調査記録に基づくGAPと原因仮説。実際の確認を代替しない。',[...facts,...gaps,...causes],[...facts.slice(0,2),gaps[0]!].map(x=>x.id));
    const proposals:DeliverableStatement[]=evidence.map(i=>({id:'proposal-'+i.id,kind:'PROPOSAL',text:i.title+'：'+i.summary,sourceRefs:[source(i.id)],relatedRefs:[{kind:'ACT_OPTION',id:i.id}]}));
    const details:DeliverableStatement[]=evidence.map(i=>({id:'detail-'+i.id,kind:'PROPOSAL',text:[i.action,'期待する変化（未検証）：'+i.effect,'確認指標：'+i.measure,'実現条件：'+i.condition,'リスク：'+i.risk].join('\n'),sourceRefs:[source(i.id)],relatedRefs:[{kind:'ACT_OPTION',id:i.id}]}));
    addSection(g.id+'-proposal',g.title+'｜改善方針','現状と目指す未来の差分に対応する具体的施策。',[...proposals,...details]);
    for(let i=0;i<proposals.length;i+=2)slides.push({sectionId:g.id+'-proposal',statementIds:proposals.slice(i,i+2).map(p=>p.id)});
  }
  const criteria=[
    {id:'stability',title:'安定した事業運営',rationale:'権限管理、復旧、受付を安定させる',ratings:['HIGH','HIGH','HIGH'],reasons:['基盤整備を優先','基盤整備を継承','基盤整備を継承'],sourceIds:['identity','backup']},
    {id:'capacity',title:'受注増への対応力',rationale:'追加採用依存を抑える',ratings:['PARTIAL','SUFFICIENT','HIGH'],reasons:['転記は残る','業務標準化を実施','標準化後に連携'],sourceIds:['workflow','integration']},
    {id:'management',title:'経営判断の迅速化',rationale:'月次情報の早期化',ratings:['PARTIAL','HIGH','HIGH'],reasons:['台帳・会議を整備','経営指標を整備','経営指標を整備'],sourceIds:['dashboard','governance']},
    {id:'transfer',title:'属人化の解消',rationale:'手順・引継ぎを標準化',ratings:['SUFFICIENT','HIGH','HIGH'],reasons:['受付を共通化','重要手順を整備','重要手順を整備'],sourceIds:['knowledge','support']},
  ];
  const review:WorkspaceReviewInput={caseId,workspaceHash:contentHash(snapshot),
    gaps:items.map(i=>({id:'gap-'+i.id,area:i.area,futureCriterion:preparation.future,current:{statement:i.fact,source:source(i.id),verification:'VERIFIED_REFERENCE'},comparison:{statement:i.gap,rationale:'架空の記録と経営目標を照合した検証用想定。',sourceIds:[preparation.future.source.id,source(i.id).id],assessment:'DIFFERENCE'}})),
    causes:items.map(i=>({id:'cause-'+i.id,gapId:'gap-'+i.id,statement:i.cause,rationale:'架空の調査で当該の運用記録を確認した想定。',evidence:[{source:source(i.id),relation:'SUPPORTS',verification:'VERIFIED_REFERENCE',note:'検証用の架空記録'}],openQuestions:[]})),
    options:items.map(i=>({optionId:i.id,gapIds:['gap-'+i.id],rootCauseHypothesisIds:['cause-'+i.id],assumptions:[],dependencies:[],actorCandidates:['COMBINATION']})),
    scenarios:strategies.map(s=>({scenarioId:s.id,managementPriority:{statement:s.priority,source:preparation.future.source},rationale:s.rationale,expectedDirection:s.direction,tradeoffs:[s.tradeoffs],risks:['移行負荷・担当者確保'],assumptions:[],years:s.years,budgetReview:{source:source('estimate-'+s.id,'CUSTOMER_STATEMENT'),note:'架空見積の条件。既存IT費除外、税別、着手年度に初期計上。正式見積ではない。'}})),
    scope:'架空の追加IT投資（既存維持費・Assessment費用を除く）',taxBasis:'EXCLUDING_TAX',
    report:{reportId:'synthetic-aoba-model',customerLabel:company,purpose:'架空ケースによる改善計画・経営判断資料の品質検証（顧客提出不可）',statements,sections:reportSections,
      futureComparison:{criteria:criteria.map(c=>({id:c.id,futureStatementId:'future',title:c.title,rationale:c.rationale})),scenarioIds:strategies.map(s=>s.id),
        evaluations:criteria.flatMap(c=>strategies.map((s,index)=>({criterionId:c.id,scenarioId:s.id,rating:c.ratings[index]! as FutureFitRating,rationale:c.reasons[index]!,sourceRefs:c.sourceIds.map(id=>source(id))}))),
        recommendation:{scenarioId:'B',rationale:'運営基盤を整えたうえで受注標準化と経営情報を改善する段階案を推奨する想定。連携投資は2年目の効果と実現性を踏まえて再判断する。',
          conditions:['初年度の運用責任者を確保する','2年目の業務標準化・指標定義に部門合意する'],
          alternativeConditions:['投資制約が強い場合はA','受注増が想定を上回り連携条件を確認できた場合はC']}}}};
  const reviewed=connectWorkspaceReview(snapshot,preparation,review);
  return {company,profile,report,handoff,selection,preparation,agenda,snapshot,review,reviewed,slides};
}
