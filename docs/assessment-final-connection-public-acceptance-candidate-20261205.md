# 設計Assessment 最終接続・公開受入候補 2026-12-05

## 判定要旨

基準は atlib-sales-tools PR #165 `f402d05a3d6365f859b1bd0bf43f784636316b02`。本候補は、再接続履歴と正式審査のハッシュ整合、成果物審査の状態遷移、サーバー由来の対象・時刻・実byte検証を修正する。FACTACT正式接続、案件別RLS、GCS保管、顧客提出、Migration番号、Security Gateは承認・実環境受入前であり、引き続きfail-closedとする。

## Phase L 機能間接続

- WorkspaceSnapshotの正規化時に、Repositoryが検証・保存した`rebindHistory`を保持する。履歴はcontentHashと正式審査の対象であり、除外しない。
- 準備情報更新、再接続、再保存、正式審査、DOCX/PPTX生成の経路で同一snapshotを使用する。切離した調査メモ、内部参照、履歴本文は顧客向けstatementへ投影しない。
- 再接続UIの初期値は`KEEP_UNLINKED`とし、同一IDや先頭候補を暗黙に確定しない。全履歴、対応内容、切離し情報を参照できる。
- 成果物は`INTERNAL_REVIEW`からのみRETURNまたは内部承認できる。RETURNEDまたはINTERNALLY_APPROVED後の修正はSUPERSEDEDと新版artifactで扱う。
- 審査時に実byte SHA256、case、artifact ID/version/hash、全生成元、サーバー時刻の単調性を再検証する。内部承認は顧客提出承認ではない。

## Phase M FACTACT正式接続の承認対象

### Fit

FACTACTをFACT、UNKNOWN、Evidence、Observationの正本とし、Assessmentは専門分析と成果物投影だけを担う。FACTACTにはOIDC主体、tenant/operator/organization、制限runtime role、RLS/FORCE RLS、transaction-local tenant contextを使う既存方針がある。型を混同せず、未確認情報をFACTへ昇格しないAssessment実装とも整合する。

### Gapと具体的差分案

承認済みのAssessment向けserver-to-server Evidence Resolution、Assessment caseとorganization/support targetの対応正本、失効・version再確認契約は未確認である。

推奨差分は、FACTACT側に既存objectを解決する認可serviceを置き、新しいCore ObjectやEvidence複製を作らない方式である。入力は短寿命service principal、case ID、organization ID、support target ID、`kind/id/version/hash`の型付き参照、用途と相関ID。出力は現在のkind/version/hash、状態、失効、authority decision ID、決定時刻、有効期限、監査相関IDとする。権限不足、mappingなし、失効、版不一致、timeout、接続不能は固定errorで拒否する。

Assessment側は承認済みmappingをtransaction内で解決し、正式審査時と内部承認時に再解決する。ブラウザのverified flag、過去のresolution、hash一致だけを信用しない。受入条件は同一案件許可、他案件・他組織拒否、担当者失効、版更新、timeout、監査相関、最小情報返却の双方Repository結合テストである。承認前は手動審査のみとし、顧客提出不可を維持する。

## Phase N 成果物保管・承認契約案

推奨保管先はprivate GCS bucket、Uniform bucket-level accessとPublic Access Preventionを必須とする。object keyに顧客名を含めず、case/artifact/version/formatの非可逆IDで構成する。`ifGenerationMatch=0`で不変保存し、object generation、size、実byte SHA256、Preparation/Workspace/evidence/option review hashをartifactに結合する。保存直後と審査時に再読込し、generationとSHA256を照合する。

権限は生成、内部審査、内部承認、download、顧客提出を分離する。署名URLは認可済みdownload endpointだけが短時間発行し、顧客提出permissionは付与しない。Wordを社内正本原稿、PDFを顧客納品正本候補、Executive Summaryを判断資料、Evidence Bookを参照権限付き別成果物とする。編集可能原本は契約で明示した場合だけ提供する。

推奨保持値は、内部承認済みartifactと監査eventを案件終了後7年、未承認draftを案件終了後1年とし、legal holdを優先する。削除は二者承認と監査eventを必要とする。この値、内部承認者、release officer、顧客提出権限、Evidence Bookの開示範囲、暗号鍵方針は業務・法務・Securityの承認対象である。承認までGCS adapter、bucket、IAMを本番で有効化しない。

## Phase O R6・Migration・rollback案

Migration OwnerだけがDDL、trigger、policyを作成し、関数ownerを固定する。`SECURITY DEFINER`は`search_path=pg_catalog`、完全修飾object名、PUBLIC EXECUTE取消、必要なtrigger実行だけを許可する。Runtime roleはNOBYPASSRLS、必要なSELECT/INSERTだけとし、UPDATE、DELETE、TRUNCATE、REFERENCES、TRIGGERを拒否する。全対象tableでRLSとFORCE RLSを有効にし、認証済みactor、case、organizationと承認済みassignmentの一致を要求する。

正式受入は実Migration Ownerで適用後に実Runtime roleへ切替え、同一案件、他案件、他組織、担当者失効、旧版参照、生成・審査・download、append-only、同時event、trigger迂回を確認する。スタブassignmentやOwner接続だけでは合格にしない。最新FACTACT migration台帳は`20261102001100`まで確認したが、番号は並行レーンと統括が予約するため本候補では採番しない。

rollbackは書込機能を停止し、runtime grantを取消し、既存artifactとeventを読取専用で保持する。履歴tableのDROPや監査証跡消去は通常rollbackに含めない。適用前backup、schema/owner/ACL/policy hash、適用後件数を証跡化する。

## Phase P Security Gate

GateはNode.js 24 build、`npm audit`、production dependency、固定digestのOS package scan、SBOM、署名・provenanceを別々に評価する。Critical/Highが残る場合はCVE、到達性、修正版、期限付き例外ownerを記録する。署名またはprovenanceがないローカルbuildは公開不可である。scanner未導入、scan未実施、npm audit 0だけを解除理由にしない。

隔離VMで旧Node 20候補を実測したところ依存のengine不適合とCritical 4 / High 133を検出した。このためbuild、production-deps、migration、runtimeを固定Node 24 bookworm-slim digestへ統一し、OS security updateを適用した。再buildした候補image IDは`sha256:ef8d0275d6cbd467db59f57c3adc5d7c38731999e1c6a38f6bed5c8bb7072dc2`、Trivy 0.76.2結果はCritical 4 / High 125 / Medium 237 / Low 192 / Unknown 24である。Criticalはglib、SQLite、libxml2、zlibを含み、現行Debian 12 repositoryで修正版が提示されない項目が残る。CycloneDX SBOMは生成済みだが、imageはローカル候補で署名・配布provenanceなし。したがってSecurity Gateは不合格のままであり、公開・例外承認を行わない。推奨は、Playwrightをruntimeから分離した生成workerまたは更新済み基盤imageを別候補としてSecurityレビューし、到達性と修正版を再評価することである。これは本PRの接続修正を越えるimage構成変更のため独断で実装しない。

## Phase Q 成果物受入

架空モデルケースは改善案9件、シナリオ3案、3年間3,215,000円・5,635,000円・7,195,000円を維持する。DOCX/PPTXは全3案の年度別計画、根拠参照、未確認・提案・期待変化の区別を確認する。切離しメモや内部追跡IDは顧客向け可視本文へ出さない。PDFとEvidence Bookは正式生成契約が未承認のため、存在を偽装せず候補Gateに残す。

Microsoft Officeで確認できない環境では合格とせず、利用者が次を確認する: 全ページ/全slide、日本語glyph、文字重なり・欠落、表分断、改ページ、3案の金額と年度計画、根拠表示、内部情報非表示。Word/PPTXの編集可能原本は内部確認用で顧客提出不可とする。

## 公開手順と判断表

1. FACTACT接続、case mapping、保管・保持・提供、R6/Migration番号を承認する。
2. 隔離PG16でMigration Owner適用とRuntime/RLS受入を行う。
3. private storageで不変保存、再読込、審査、失効、download認可を検証する。
4. 固定imageをbuild・署名し、OS/production dependency scan、SBOM、provenanceをGateへ登録する。
5. Microsoft OfficeとPDF viewerでモデルケースを目視し、承認者が証跡へ署名する。
6. 別承認でFeature Flag、deploy、traffic切替を行う。顧客提出はrelease officer承認後に限定する。

|Gate|現時点|公開判断|
|---|---|---|
|Phase L 接続不整合|実装・回帰対象|全検証PASS後に候補可|
|FACTACT正式接続|未承認|不可、fail-closed|
|案件別RLS・Migration|契約候補|不可、隔離実受入が必要|
|private storage・保持・download|未承認|不可|
|固定image Security Gate|実測結果待ち|不可|
|Office/PDF/Evidence Book|一部候補のみ|顧客提出不可|
|Merge・共有DB・GCP・deploy|未承認|実施しない|

## 検証記録

- Node.js 24.18.0 TypeScript build: PASS。
- Phase L局所回帰: 16 PASS。Assessment広域＋TimeRex: 288 PASS、0 FAIL、1 SKIP。SKIPは実PG/Chromiumの明示opt-inで、隔離VMでは別途1 PASSした。
- 非browser/PostgreSQL全体回帰: 75 files、638 PASS、4 FAIL、4 SKIP。FAILは`currentDesignV1.golden.test.ts`と`freeDiagnosisRuleBasedV1VerticalSlice.integration.test.ts`内の既知4件で、PR #165までの基準比較で既存問題に分類済み。今回の新規回帰は0件。SKIPは外部AI資格情報等の明示opt-inである。
- 隔離実環境: PostgreSQL 16固定digestとChromium固定digestでdesktop/mobileの再接続、旧版保持、切離しメモ、append-only履歴を1 PASS。試験container/networkは終了時に回収した。
- 成果物審査SQL: PG16でMigration Ownerを関数ownerとし、制限Runtime roleのSELECT/INSERT、GENERATED→APPROVED_INTERNAL→SUPERSEDED、内部承認後RETURN拒否、UPDATE/TRUNCATE拒否、固定`search_path`、PUBLIC EXECUTE取消をPASS。案件別RLSはmapping正本未承認のため正式R6合格ではない。
- 架空モデルケース: 3 PASS、改善案9件、3シナリオ、DOCX/PPTX 4ファイルを再生成。OOXML、日本語font指定、3案の金額・年度計画、内部情報非表示を自動検証した。Microsoft Office目視、正式PDF、Evidence Bookは未実施でGateに残す。
- Production依存関係: 232 packages、`npm audit` 0 vulnerabilities。固定Node 24候補imageのTrivy結果は前節のとおりSecurity Gate不合格。
- `git diff --check`: PASS。

