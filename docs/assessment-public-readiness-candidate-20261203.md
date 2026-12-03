# 設計Assessment 公開準備統合候補 — 2026-12-03

基準: atlib-sales-tools PR #163 `a9de9521fbe93848ad86375bf56314b664f62c62` / tree `146f8c34246fe9c9876cb6c8d896c9e685e9bbd9`。設計参照: git_KAIZEN PR #174 `227e1d1b416eb01b29028679b4eb33c4522e7a78`。

## 実装した範囲

- 成果物: 現状/GAPの表示名を改善対象名に変更し、内部IDはノート・根拠追跡に保持。目指す未来スライドの改善案長文列挙を廃止し、シナリオ比較の役割を短文表示。適合度記号の凡例をWord/PPTXへ追加。
- 準備情報更新: 旧Workspace版を変更せず、明示的な人の対応確認で調査メモ、改善案、見積入力、シナリオ、年度計画を新Preparation版へ再接続する。対応不能項目を削除せず再確認事項として返し、審査・承認は継承しない。
- 成果物審査: 生成元Preparation/Workspace、正式審査hash、実ファイルSHA-256へ内部承認を結合するpure contractとappend-only SQL候補を追加。差戻し・失効履歴を保持し、内部承認を顧客提出承認へ昇格させない。
- 検証: Node.js 24、対象Commit/tree、build、Assessment回帰、差分、公開route/Bearer bypass、SQL SHA-256、失敗時ログ回収を一括確認するスクリプトを追加。

## Phase C / 正式FACTACT接続のSTOP

既存のreview bridgeは入力された参照・hashを構造検証するが、FACTACTの案件単位authorizationを解決する正式なserver-side resolverではない。承認済みAPI契約、tenant/case mapping、実行ロール、参照権限がこの実装リポジトリに存在しないため、顧客提出可能な正式接続はfail-closedのままとする。クライアントのverified flagやcontentHashだけを信用するendpointは追加しない。

## Security Gate

- Workspace APIは既存staff cookie `adminAuthGate`、same-site write header、strict schema、2MB body limit、owner/case lock、append-only版、楽観的排他を維持する。
- 再接続は全旧参照について明示mappingを必須とし、同一IDでも自動再認証しない。審査状態は常にリセットする。
- 成果物承認候補にruntime grantは付与しない。R6 ACL、migration番号、RLS/FORCE RLS、顧客release権限は未承認Gate。
- 公開route、Feature Flag、IAM、Secret、本番接続、共有DB、Productionは変更しない。

## 検証結果

- Node.js `v24.18.0`
- TypeScript build: PASS
- PR #163の受入対象168件 + 新規6件: `174/174 PASS`
- Assessment広域回帰: `283/283 PASS`
- Production readiness security: `4/4 PASS`
- npm audit: `0 vulnerabilities`
- `node --check public/admin/assessment-workspace.js`: PASS
- `git diff --check`: PASS
- モデルケース: 9改善案、3シナリオ、Office成果物4件の生成とOOXML構造検証: PASS
- 隔離VMの固定イメージによる同一Commitのbuild・既存168回帰: PASS
- PostgreSQL 16.16、40 migrations、desktop/mobile Chromium `2/2 PASS`
- 案件単位ACL、保存・再開・複数案・複数シナリオ・成果物生成: PASS
- desktop/mobileの各一時DBは削除し、残存一時DB `0`
- 検証証跡 archive SHA256: `f2c4851dba7d0bba82170e1f41a03ed40f32d3d33a4b3a9dfab6d717fe940219`
- PC/mobileスクリーンショット目視: 文字欠落・重なり・横オーバーフローなし
- Microsoft Officeでの最終表示と、今回更新したモデル成果物のLibreOffice再描画目視は未実施。構造・日本語フォント・可視文言の自動検証はPASS。

全73テストファイルの追加参考実行は633 PASS / 4 FAIL / 4 SKIP。少なくとも`currentDesignV1.golden.test.ts`の2件は基準Commitでも同一失敗であり、今回の差分ではない。受入対象の174件とAssessment広域283件は全件PASSしている。

## Migration / rollback計画

`prototypes/paid-assessment-work-tool/deliverable-review.sql` は隔離検証専用候補でありmigrationではない。正式化前にR6でmigration番号、migration/runtime role、SELECT/INSERT権限、RLS/FORCE RLS、バックアップ・実行時間を承認する。append-onlyのため通常rollbackは旧版を復元せず、機能を無効化して新規書込を停止し、承認済みrollback migrationで新規objectを撤去する。共有DB適用は禁止。

## 本番公開に残る承認事項

1. FACTACT authority resolver/API契約と案件mapping。
2. R6のDB ACL/RLS及びmigration/rollback承認。
3. 顧客提出形式（PDF/Evidence Bookを含む）、保管先、download権限、正式承認者。
4. Microsoft Officeでの最終表示確認。
5. Security Gate、Feature Flag、デプロイ、トラフィック切替のHuman approval。
