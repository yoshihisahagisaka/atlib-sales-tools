# Assessment P2b 専用Role・Secret構築結果 — STOP

## 結論

Owner承認済み手順を実行したが、必須条件「他業務DBへの意図しないアクセスなし」を満たせず、統括SQLが `P2B_OTHER_DATABASE_EFFECTIVE_ACL` でTransaction全体をRollbackした。専用Role、専用Secret、Secret Version、LOGIN、password設定はいずれも作成・変更されていない。

Security Gate全体はNO-GOを維持する。

## 固定対象

- Source HEAD / Tree: `75bd26aa566850674c307564196c339f8dcaa271` / `18a1b7ff50efc322a9935b08662df1beb59382a7`
- Project / Instance / DB: `msp-zabbix` / `msp-customer-portal-db` / `sales_tools`
- Target Role: `sales_tools_assessment_runtime`
- Target Secret: `sales-tools-assessment-production-db-password`
- SQL source SHA256 after the minimum ledger-privilege correction: `58142597661b18e5a04e4381481a7dbf880c717377e82f4c3769f9a5b020c3ce`

## 実測経過

1. 最初の開始はUnix socket pathがOS上限を超え、Proxy起動前にSTOPした。Role・Secret mutationなし。socket rootだけを短縮した。
2. 次の開始は、Cloud SQLの`postgres`が非SUPERUSERでapplication-owned `schema_migrations`へのSELECTを持たず、統括SQLのfoundation確認でSTOPした。Role作成前、Secret mutationなし。
3. P2a exact Ledger 40の確認を既存`sales_tools_migration` credentialへ分離した。統括SQLから、postgresへ新規SELECTを付与しなければ成立しないledger参照だけを除いた。既存Role/DB権限は変更していない。
4. 修正版SQLはRole作成をTransaction内で実行した後、他DBへの実効CONNECT/TEMP/CREATE検査で `P2B_OTHER_DATABASE_EFFECTIVE_ACL` をraiseし、Transaction全体をRollbackした。Secret作成、password設定、LOGIN有効化へは進んでいない。

## 検出したDB ACL

対象Instanceには以下のDBが存在した。

- `msp_customer_portal`: explicit ACLにPUBLIC TEMP/CONNECTが含まれる。
- `ppap_sso_verify`: default database ACL。
- `ppap_transfer`: default database ACL。
- `sales_tools`: default database ACL。
- `postgres`: default database ACL。
- `template1`: PUBLIC CONNECT。

PostgreSQLの全RoleはPUBLICに属するため、新RoleだけをPUBLICから除外できない。現在の必須条件を満たすには、他DBのPUBLIC CONNECT/TEMPを変更する必要があるが、これは今回の承認範囲外であり、既存DB設定変更禁止にも抵触する。そのため独自判断で変更しなかった。

## 資格情報非露出

- 既存admin Secret Version 1とmigration Secret Version 1はCloud Shell内の0600一時ファイルへ直接読み込み、値をstdout、argv、env、Git、PRへ出していない。
- runtime passwordは生成前であり、専用Secretも作成されていない。
- Cloud SQL `users.update` は実行されていない。
- 一時credential/PGPASSFILEはtrapで削除した。
- Cloud SQL Data Access Auditは`cloudsql.googleapis.com`/`allServices`とも未設定で、既存`cloudsql.users.update` payload logも存在しなかった。ただし今回はpassword APIへ到達していない。

## 最終不変確認

- Target Role: absent
- Target Secret: 404 / absent
- Existing Cloud SQL instance configuration: before/after一致
- Sales Tools revision/service account/traffic: before/after一致
- Migration、Backup、Job、IAM、Deploy、Merge、Traffic変更、顧客提出: 0件
- 非機密Cloud Shell evidence directory: `p2b-role-secret-20261212T065242Z-1302`
- evidence `SHA256SUMS` SHA256: `426db600ce04b1373b9cb733fb607fff8d50ab13c727669f554410ecc848bb09`

## STOP解除に必要な判断

次のいずれかをOwner/設計統括が明示する必要がある。

1. 他業務DBのPUBLIC CONNECT/TEMPを個別に撤回する変更を、影響調査・rollback付きで別承認する。
2. 「他業務DBへの意図しないアクセスなし」を、database CONNECTではなく非system schema/object privilegeなしとして再定義する。ただしこれはSecurity/Business Decisionであり、Codexは変更しない。
3. 別Cloud SQL InstanceへAssessmentを分離する。

判断まではRole/Secret構築を再実行しない。自動削除、reset、既存ACL変更も行わない。
