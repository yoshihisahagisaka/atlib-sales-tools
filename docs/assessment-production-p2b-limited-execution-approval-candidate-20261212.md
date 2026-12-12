# Assessment P2b 正式DB基盤・限定実行 承認候補

## 結論

P2aの本番Migration 037・038とLedger 40件を新基準として維持し、既存13 SQLは専用Runnerでのみ扱う。13 SQL、ACL overlay、13 Ledger行を、同一PG client、既存Advisory Lock `(17492026, 1)`、単一Transactionで処理する。汎用Migration Runnerへの配置・個別実行は禁止する。

本候補は実行未承認であり、正式採番、Role作成、Grant、Secret、Migration、Job、Router接続を行わない。Security Gate全体はNO-GOを維持する。

## 固定入力と候補採番

- SQL Manifest SHA256: `d477fd8d99531b5cd50a6791b98732b258f07f512639558c318949aa6779bb3f`
- 基準Ledger: 40件（037・038を含む）
- 成功後Ledger候補: 53件
- 採番候補: 039～051（`production-assessment-formal-boundary-numbering.candidate.json`）
- 採番状態: 未予約・未承認。並行Migration台帳確認後に一括承認する。

## 原子的適用契約

1. PG16かつ `assessment_test_*` / `assessment_acceptance_*` / `assessment_isolated_*` の隔離DBで受入する。本番実行版では承認正本が本番DB identityを別途固定する。
2. Ledgerが正確に40件で037・038が存在し、候補13件が未適用であることを確認する。
3. 専用Runtime Roleが既に存在し、`NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE LOGIN INHERIT`、禁止Membershipなし、public schema CREATEなしを確認する。
4. 同一接続でAdvisory Lockを取得し、`BEGIN`後に前提を再確認する。
5. Manifest順の13 SQLを実行し、各候補Ledgerを同一TransactionへINSERTする。ACL overlayは必ず最後とする。
6. Ledger 53件、専用Runtime ACL、FORCE RLSをcommit前に検証する。1件でも失敗した場合は全体をROLLBACKする。
7. commit後に独立SELECT-only verifierを実行する。自動retryは行わない。

## 専用Runtime Role作成経路のFit/Gap

現行Repositoryで確認できた本番Migration主体には `CREATEROLE` がない。既存 `sales_tools_app` は広い権限を持つが、専用Role作成の承認済み主体ではなく流用しない。したがってRole作成は13 SQL Transactionから分離する。

推奨する個別承認対象は、既存Cloud SQL管理経路を使用する一回限りの管理操作である。作成SQLは `CREATE ROLE sales_tools_assessment_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS INHERIT` に固定し、禁止Membership、schema CREATE、所有権を付与しない。資格情報は既存承認済みSecret運用で別途作成し、作成直後にRole属性・Membership・schema privilegeをread-backする。承認済み管理主体が特定されるまでP2b実行はSTOPとする。

## 接続容量とPool

専用接続は `ASSESSMENT_DB_*` のみを参照し、legacy fallbackなし、`application_name=sales-tools-assessment`、1 instanceあたりpool max 1とする。本番実測は `max_connections=25`、reserved 3、観測中接続最大2である。正式Router接続前にAssessment revisionのmax instanceを1に固定し、非reserved上限22に対して既存接続と合算した余裕を再確認する。既存Sales Tools pool・Default ACL・Roleは変更しない。

## 案件担当者の付与・取消・監査

Runtimeから `paid_assessment_case_binding_v1` / `paid_assessment_case_assignment_v1` への直接DMLを許可しない。既存Repositoryの正式編集処理は専用Poolを利用する。担当者付与・取消は、別途承認された特権Command経路でappend/revokeし、actor、case、対象principal、理由、時刻、request idを監査記録へ結合する。同一request idは冪等とし、取消後は既存認可関数で即時fail-closedとなることを受入条件とする。この特権Command経路とRouter mountは個別承認までSTOPとする。

## 個別実行承認対象

1. 039～051の一括採番予約とManifest同一性
2. 専用Runtime Roleを作成する既存管理主体・実行者・時刻
3. 専用Secret作成と接続先、pool max 1、revision max instance 1
4. 13 SQL原子的Runnerの固定artifact、実行主体、DB identity、backup/PITR条件
5. 案件担当者付与・取消Commandの特権主体と監査保管
6. 独立post-verifier成功後の正式Router mount

承認前は、本番Role作成、Grant、Secret、Migration、Backup、Job、Deploy、Traffic変更、顧客提出を行わない。
