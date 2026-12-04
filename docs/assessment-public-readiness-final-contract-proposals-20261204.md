# 設計Assessment 公開前契約承認案 2026-12-04

基準は atlib-sales-tools PR #164 `a41aa9214cb4704d56f54bfe298b25ab9bccb604` と git_KAIZEN PR #174 `227e1d1b416eb01b29028679b4eb33c4522e7a78`。本書は承認案であり、FACTACT契約、顧客提出、共有DB Migration、Security Gate解除を承認済みとして扱わない。

## Phase F 全体回帰の分類

全73テストファイルを逐次実行した結果は633 PASS、4 FAIL、4 SKIP。4 FAILは基準Commitを基準lockfileで復元した隔離Worktreeでも全件同一再現したため、PR #164の依存変更による回帰ではない。

|結果|分類|判断|
|---|---|---|
|Lean Scaling Golden 5|基準Commitから存在|期待値とM05 Opportunity生成規則のどちらを正とするか業務判断が必要。今回変更しない|
|Case 3 Q7 guard|基準Commitから存在|同じM05追加差分。Canonical判断なしに規則・期待値を変更しない|
|Sales Activity attribution|基準Commitから存在|Assessment公開準備の範囲外。既存Sales Activity chainの別Issueで修正する|
|Production server wiring文字列検査|基準Commitから存在|実配線とテスト期待の引数形が不一致。別Issueで実装契約を確認する|
|AI live adapter|正式スキップ|`RUN_DIAGNOSIS_AI_LIVE`とAPI keyの明示opt-inがない|
|AI-03 live|正式スキップ|外部AIを使用する明示opt-inがない|
|AI-02 live|正式スキップ|外部AIを使用する明示opt-inがない|
|AI End-to-End代表5社|正式スキップ|`ANTHROPIC_API_KEY`なし。静的検査は実行済み|

Zod 4は`zod/v3`互換surfaceだけを既存コードで使用し、TypeScript buildとAssessment回帰で互換性を確認する。Nodemailer 10は既存Mailer契約を変更しない。`image-size`、`qs`、`uuid` overrideはtransitive vulnerability解消だけに限定し、lockfileと固定実行イメージの双方を検査する。`npm audit 0`単独では公開承認にしない。

## Phase H FACTACT正式接続契約の推奨案

### 推奨案

FACTACTが発行する短寿命のサーバー間Evidence Resolutionを唯一の正式入力とする。Assessmentのブラウザや作業メモは真正性を主張できない。

入力は、認証済みAssessment service principal、Assessment case ID、organization ID、support target ID、要求する型付き参照、審査目的、要求時刻。参照は`FACT`、`UNKNOWN`、`EVIDENCE`、`OBSERVATION`を混在させず、object kind、object ID、version、content hashを必須とする。

出力は、許可された型付き参照、現在version/hash、状態、失効有無、authority decision ID、決定主体、決定時刻、有効期限、監査相関ID。原文や添付は参照権限がある場合だけ返す。

### 権限と再確認

- organizationとsupport targetをFACTACT正本で解決し、Assessment caseとの対応は承認済みmappingだけを使用する。
- 審査時と成果物内部承認時に再解決する。古いresolution、hash一致だけ、クライアントのverified flagは拒否する。
- 別案件、別組織、失効、版不一致、権限不足、接続不能はfail-closedとし、成果物を内部承認可能にしない。
- Assessmentはresolution IDと型付き参照を監査用に保持できるが、FACT/Evidenceの別正本を作らない。

### 禁止事項

新Core Objectの追加、Assessment側のEvidence複製、作業メモのFACT昇格、contentHashだけの認証、顧客判断の自動生成、接続不能時のallowは行わない。

### 受入条件

同一案件許可、他案件・他組織拒否、失効・版変更拒否、再確認、監査相関、timeout fail-closed、最小フィールド返却をFACTACT側の実装・Canonical・結合テストで確認する。

### 代替案

承認済みAPIが用意できるまで手動Evidence Reviewを使用する。この場合も顧客提出不可で、Assessment内部のhashは真正性を証明しない。

### 承認対象

service principal、case/organization/support-target mapping正本、入出力schema、authority decisionの有効期間、エラーコード、監査保持期間、再確認タイミング。

## Phase I 成果物保管・承認契約の推奨案

成果物artifactを不変レコード、review eventをappend-only正本とし、現在状態は連続したevent列から導出する。artifactの可変status列は正本にしない。

生成時は実byte列のSHA256、Preparation selection ID/version/hash、Workspace version/hash、正式Evidence review hash、改善案・シナリオreview hashを同一transactionで固定し、`GENERATED`をsequence 1として記録する。承認時はサーバーが認証主体と権限、現在の全生成元、正式Evidence resolution、保管byte列を再読込して検証する。actorと時刻はサーバーが記録し、HTTP bodyから受け付けない。

状態遷移は`GENERATED → RETURNED`、`GENERATED → APPROVED_INTERNAL`、任意の未失効状態から`SUPERSEDED`。差戻し後の再生成は新artifact versionとし、旧承認を再利用しない。同一artifactのevent追加はrow lockと連続sequence unique constraintで直列化する。

内部承認は顧客提出承認、顧客の経営判断、ACT実行承認ではない。顧客提出用storage、retention、download authorityが未承認の間、`customerReleaseAllowed`は常にfalseとする。

推奨保管案はprivate object storage、versioning有効、public access禁止、短寿命署名URLは認可済みdownload endpointだけが発行。代替は暗号化済み社内文書管理。承認対象は保存期間、編集可能原本の提供有無、PDF正本、download権限、削除legal hold、顧客提出承認者。

## Phase J 正式成果物運用

doc78どおりWord型詳細レポートを正本原稿、PDFを顧客納品正本、Executive Summaryを判断支援、調査・分析編をEvidence layerとする。複数プランを提示する場合、PowerPointにも全プランの複数年計画を表示し、推奨候補だけに省略しない。推奨は未決定の印であり、顧客承認ではない。

未決定の運用契約は、編集可能Word/PPTXの提供範囲、private storage、保持期間、download方法、内部承認者、顧客提出承認者。推奨はPDFを納品正本、編集可能原本は契約で明示した場合だけ提供、Evidence Bookは参照権限に応じて別配布とする。

## Phase K R6承認案

Migration ownerだけがDDL、trigger、policyを作成する。Runtime roleは必要なtableの`SELECT, INSERT`だけとし、`UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER`を明示REVOKEする。sequenceを使わないUUID方式を維持する。

Workspace draft、rebind履歴、artifact、review eventはappend-only triggerを有効にする。RLSとFORCE RLSを有効にし、server transactionが設定する認証済みcase/organization/actor contextと、承認済みcase assignment tableの両方が一致する行だけSELECT/INSERT可能にする。HTTP headerやbodyを直接session contextへ設定しない。

旧版参照は同じcase assignmentを持つ担当者と承認者に限定する。Evidence参照はFACTACT authorityが別途許可したtyped referenceだけ。成果物生成、内部承認、downloadは別permissionにする。顧客提出permissionは今回付与しない。

隔離PG16受入ではMigration ownerでschema適用後、実Runtime roleへ切替え、許可されたSELECT/INSERT、他案件拒否、UPDATE/DELETE/TRUNCATE拒否、trigger迂回拒否、同時event競合、rebind旧版参照を検証する。

Migrationは既存40件の次番号を統括が予約し、prototype SQLを一つのtransactionで適用する。適用前backup、object/owner/ACL/policy hashを証跡化する。ロールバックはまずFeatureを無効化して新規書込を停止し、履歴を保持する。履歴tableをDROPするrollbackは法務・監査保持期間終了後の別承認とし、通常rollbackに含めない。

コンテナGateは固定digest、OS package scan、production dependency scan、SBOM、署名、Critical/High例外の期限付きrisk acceptanceを要求する。npm auditだけで解除しない。

## 公開前に残る承認Gate

1. FACTACT接続契約とservice principal
2. case/organization/support-target mapping正本
3. R6 migration番号、ACL、RLS policy、rollback
4. private storage、保持期間、download権限
5. 内部承認者と顧客提出承認者
6. Microsoft Office最終表示
7. 固定コンテナimageの脆弱性Gate
8. Feature Flag、deploy、traffic切替

## 最終検証記録（2026-12-04）

検証対象の実装Commitは `16a696d67ab55acac4b8385baf3fcb44d8c3a2c2`、固定ソースアーカイブSHA256は `91f8fd0fbe36186c7716fc5e8a1b58b0e10df769174b0eb84fcd5d89ae711048` である。

- Node.js 24.18.0、TypeScript build: PASS
- 統合スコープ回帰: 168/168 PASS
- Assessment広域回帰: 317件、316 PASS、0 FAIL、1 SKIP。SKIPは外部AI資格情報を必要とする明示的opt-inである。
- 非browser/PostgreSQL全体回帰: 644件、636 PASS、4 FAIL、4 SKIP。4 FAILは基準Commitでも同一再現した既存問題、4 SKIPは上記Phase Fに記載した正式なopt-inであり、今回変更による新規回帰は0件である。
- 実PostgreSQL 16.16＋実Chromium: 従来PC/モバイル2/2 PASS、新規rebind PC/モバイル1/1 PASS
- R6 Runtime role: SELECT/INSERT PASS、UPDATE/DELETE/TRUNCATE拒否PASS、不正な成果物イベント遷移拒否PASS、環境回収PASS
- モデルケース: 9 ACT Options、3 scenarios、DOCX/PPTX 4ファイル生成・OOXML整合性・日本語フォント検査PASS。PowerPointには全3シナリオの複数年ロードマップを保持する。
- Microsoft Office目視: Word/PowerPointは端末に存在するが、自動検証セッションでWordの画面取得・アクティブ化が成立しなかったため未実施。公開前Gateとして残す。
- npm audit: 0 vulnerabilities。ただし固定コンテナイメージのOS package scannerが検証環境に存在しないため、Security Gateは解除しない。
- `git diff --check`: PASS

証跡SHA256:

- 統合受入アーカイブ: `49ac9722393f91e636a229686b68ddf843910390bfb84cb72451f1adca11360c`
- 新規rebind実環境ログ: `bfa5d0447dd4dafb18fb8d5bd1cf7c0721ddab64fe9b019429852727dfcc0d3e`
- R6 Runtime roleログ: `56a8ef81cf438753ed1da223eda6811671867dc77d1a895ed8108c7e92fe1a7d`

実装で確定したのは、再接続のappend-only履歴、成果物の不変レコードとappend-only審査イベント、サーバー由来actor/time、実byte列と生成元hashの再検証、全シナリオのロードマップ表示、Runtime roleの最小ACL候補である。FACTACT正式接続、RLS案件割当方式、Migration番号、保管・顧客提出契約、Microsoft Office目視、コンテナOS脆弱性Gateは未承認または未検証のためfail-closedのままとする。
