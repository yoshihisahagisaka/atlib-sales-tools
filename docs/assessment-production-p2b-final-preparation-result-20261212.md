# Assessment P2b 最終限定差分・本番実行準備結果

## 結論

統括追加ガードは、PG16の版照合正規表現1件を除き仕様どおりであった。`/^16\\./` が実値 `16.16` を拒否したため、制約を緩和せず `/^16\./` に限定修正した。固定PG16でexact Ledger 40、途中失敗1回の全体rollback、正常commit 1回、Ledger 53、19テーブルOwner/ACL、15 FORCE RLS、既存7テーブルSELECT-only、resolver ACL、legacy effective no-accessを確認した。

本番実行はまだ不可である。039～041に並行Migrationが存在し、対象Instanceの承認済みPostgreSQL管理者認証経路も確認できない。Security Gate全体はNO-GOを維持する。

## 採番競合

取得済みの全origin refを走査した結果、複数の並行ブランチに以下が存在する。

- `039_pira_admin_export.sql`
- `040_pira_export_audit_retention.sql`
- `041_secumie_db_operations.sql`

Open PR #170のbranchにも3件が含まれる。したがって現候補039～051は予約してはならない。現時点で042～054の競合は検出されていないが、正式予約直前に最新台帳と全並行laneを再確認し、統括承認後にManifest、候補採番、Runner pinを同一変更で更新する。現在のRunnerは改変を拒否するため、承認前のすり替えはできない。

## 管理者Role作成経路

Secure Guardの受入済み方式は、PostgreSQL 16の`postgres` executor、Private Cloud SQL Auth Proxy、一回限りJob、retry 0、SCRAM-SHA-256 verifierのprocess内生成、plaintextをSQL・引数・ログへ出さない方式である。ただし対象は別Instance `secumie-sg-shared-prod-db` であり、Credential、Secret、SA、権限を流用しない。

対象 `msp-customer-portal-db` はPG16/RUNNABLEで、BUILT_IN `postgres` userは存在する。P2aは既存`sales-tools-sa`、Cloud SQL socket、migration Secret Version 1を使用して成功している。一方、対象postgres executorの承認済みSecret/Jobは確認できない。`sales-tools-admin-user/password`は`sales-tools-sa`が参照する既存アプリ管理Secretであり、PostgreSQL管理者Credentialである証拠はないため利用しない。

最小解決案は次の順である。

1. Ownerが既存postgres Credentialの正規Secret参照と管理責任者を提示し、値を開示せず有効Version・Accessor・対象Instanceを確認する。
2. 存在しない場合のみ、postgres Credential rotation、新規専用Secret、Accessorを別途承認する。既存Secretや他Instance Credentialは転用しない。
3. P2aと同じPrivate socket・`sales-tools-sa`を利用可能か権限をread-backし、一回限りRole Bootstrap Jobを作る。新規SA/IAMは必要性が立証された場合だけ別承認とする。
4. Jobは`CREATE ROLE sales_tools_assessment_runtime LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD <SCRAM verifier>`だけを実行し、outbound/inbound membership、CONNECT/TEMP、全DB/schema/object privilegeを独立read-backする。包括Grantやglobal setting変更は禁止する。

## 本番Wrapper・Artifact・Verifier候補

- `runAssessmentProductionFormalBoundary.cjs`: exact project/region/instance/database、approval ID、実行許可、migration actorを要求する専用Wrapper。隔離identity regexは変更しない。
- `verifyAssessmentProductionFormalBoundary.cjs`: Migration関数を呼ばない独立READ ONLY verifier。
- `Dockerfile.assessment-production-formal-boundary.candidate`: nonroot Distroless候補。既定`P2B_EXECUTION_AUTHORIZED=false`。未承認採番では起動不能。
- Offline packageは13 Git blob、固定Manifest、P2a foundation Manifest、候補採番、Runner、Wrapper、Verifierを結合する。

ArtifactのBuild、Registry登録、Scan、SBOM、Provenanceは未実施であり、別Security Gateである。P2a imageをP2bへ流用しない。

## 接続容量

実測はCloud SQL `max_connections=25`、reserved 3、非reserved上限22。Sales Tools serviceはmaxScale 20、既存pool max 5で、理論上100接続となる。Assessment専用pool max 1を同じserviceの全instanceへ追加すると理論上さらに20接続となり、安全な上限を証明できない。

既存Sales ToolsのmaxScale 20やpool 5は変更しない。推奨候補はAssessment正式導線を別service/revisionへ分離し、専用pool max 1、maxScale 1、legacy DB credential fallbackなしとする。既存serviceへ同居させる場合は、実connection lifecycleとinstance上限を別途設計・負荷実測し、22未満のheadroomを証明するまでSTOPとする。

## 案件担当者・正式編集経路

既存Repository、`createAssessmentPool`、local case resolverを再利用する。Runtimeへbinding/assignment DMLを付与しない。付与・取消は特権Commandとしてrequest ID冪等、actor、case、principal、理由、時刻、前後状態をappend-only監査へ記録し、取消直後のresolver fail-closedを受入条件とする。Command主体、Router mount、監査保管は個別承認まで未実装・未接続とする。

## 一括承認候補

1. 競合解消後の正式採番（推奨再確認候補042～054）と13 SQL/Manifest/Runner pinの同一変更
2. postgres管理Credentialの正規経路、または限定rotation＋専用Secret
3. 一回限りRole Bootstrap Job、SCRAM非露出、Private socket、retry 0、独立Role/cluster privilege verifier
4. P2b migration artifactのBuild、digest、C/H/U scan、SBOM、Provenance
5. 事前Backup/PITR、read-only preflight、単発atomic migration、独立postflightの3 Execution
6. 専用Assessment service/revision maxScale 1、pool max 1、Secret binding
7. 監査付きassignment grant/revoke Commandと正式Router mount

承認前はRole、Secret、Grant、Migration、Backup、Job、Registry、Deploy、Traffic、顧客提出を行わない。
