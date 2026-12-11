# WSC Staff 残存リスク評価・個別承認候補 — 2026-12-11 JST

Status: **SECURITY NO-GO / Owner未承認**

対象は `sales-tools@sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b` と、その正しいOn-Demand Scan `c053add6-2cac-43ab-becd-55889e5b7fe2` である。既存JSON（SHA-256 `9b1732667b918fe7d8a29406180d0e787b251ea21df4436ce0f790516267754c`）を再利用し、再Scan・再Build・脆弱性除外・重大度変更は行っていない。

## 結論

現digestをそのままリリースする承認は推奨しない。15件の公式修正版がDebian trixieに未提供であること自体は条件付き受容の理由になり得るが、共有Staff runtimeの静的経路確認で、WSCのChromium PDF生成にサーバー側同時実行上限がないことを確認した。既知の512 MiB OOMと、Expat/Pango等のresource-exhaustion・memory-corruption系条件を考慮すると、認証とIP制限だけでは十分な代替防御にならない。

既存Design v2 PDFの受入済み方式を流用し、WSC PDF生成を1プロセス1件に制限して超過要求をfail-closedで拒否する限定修正を実施した。したがって最終候補は新digestとなり、次の全条件を満たした場合に限り「条件付きリリース可能」と判断する。

1. 限定修正を含む新しい不変digestを1回だけBuildする。
2. identity gateで期待image URI、runtime image、Scan ID、全occurrence `resourceUri`、全ページ取得を一致確認する。
3. 新digestを1回だけScanし、15件以外のCritical/High/Unknown増加がないこと、および本票のpackage/version前提が維持されることを確認する。
4. 1 GiB、concurrency 80、WSC内部PDF concurrency 1、0% tagged revisionで、認証済みWSC診断と容量超過拒否を確認する。
5. Ownerが本票をdigest指定で承認し、別途traffic変更を承認する。

上記完了まではSecurity GateをNO-GOとする。

## 実経路と代替防御策

| 領域 | 実経路 | 攻撃成立性 | 評価 |
|---|---|---|---|
| acl / attr | runtimeに共有libraryは存在するが、アプリケーションsourceに`setfacl`、`getfacl`、`setfattr`、`getfattr`や再帰ACL/xattr操作はない。runtimeはnonroot。 | 特権callerと攻撃者制御pathnameが必要。通常requestから到達しない。 | 条件付き受容可。CLI追加、root化、user-controlled filesystem操作時は即時再評価。 |
| Perl Archive::Tar / CPAN::Meta::YAML | request処理からPerl、Archive::Tar、CPAN YAMLを起動しない。archive処理はrelease build時だけでruntime route外。 | untrusted archive/YAMLをaffected Perl moduleへ渡す経路なし。 | 条件付き受容可。 |
| CUPS | Chromium支援libraryとして収容。`cupsd` listener、印刷queue、`lp`/`lpr`呼出しはsource経路にない。 | network-exposed cupsdまたはuser print operationが必要。 | 条件付き受容可。listener/process不在を新digest runtime acceptanceで再確認。 |
| Xorg / libfontenc | headless ChromiumはXvfbを起動せず、sourceにもXvfb起動がない。font/encodingはimage固定、runtime userはnonroot。 | affected multi-screen Xvfb、または攻撃者が書けるencoding/font fileが必要。 | 条件付き受容可。Xvfb、writable font mount、root runtime導入時は即時再評価。 |
| Expat 5件 | NodeアプリにExpat bindingやXML parser importはない。WSCはJSON/CSV入力からescaped HTMLを生成し、remote HTTP(S)をrender contextでabortする。共有routeに任意XML upload/extractionはない。 | native consumerにcrafted XML/DTDを渡す直接routeは未確認。ただしChromium/support libraryの間接到達を「不使用」と断定しない。 | concurrency 1、2 MiB WSC body、field length、30秒setContent、60秒PDF timeout、finally-close、1 GiBを必須代替防御として条件付き受容候補。 |
| Pango 2件 | Chromiumの日本語text layoutで利用され得る。入力文字列はHTML escapeされ、Pango markup属性や任意font fileとして渡さない。fontはimage固定。 | user textは描画されるためlibrary自体は到達可能。ただし脆弱なPango markup attributeを制御する経路は未確認。 | UNKNOWNを維持。concurrency 1、入力長、timeout、固定font、nonrootを条件にOwnerの明示受容が必要。 |
| libxml2 CVE-2026-6653 | Node側にlibxml2 binding/import、任意XML/DTD upload routeはない。PDF renderはescaped HTMLと固定PNG/CSS。 | Chromium内部利用の可能性は残るが、任意XML/DTDを直接渡すrouteは未確認。 | LOW effectiveへ読み替えて消さない。Expatと同じ代替防御・再評価条件で明示受容対象。 |
| Shared Staff routes | Public診断form、admin API、PIRA XLSX、AI支援、PDFが同一image。PIRAはExcelJSでXLSXを生成するだけでupload/readしない。adminはWorkspace認証+IP 300/15分。public routesには個別rate limitとschema/size制限がある。 | 認証だけではresource abuseを消せない。WSCのrender concurrencyだけが具体的gapだった。 | 限定修正済み。共有SA/DB/Secretの権限は脆弱性の不存在ではなく、侵害時影響を限定する別Gateとして維持。 |

## 15件の処置

- 条件付き受容候補8件: CVE-2026-54369、CVE-2026-54370、CVE-2026-54371、CVE-2026-9538、CVE-2026-148636、CVE-2026-34980、CVE-2023-5574、CVE-2026-109908。
- 明示受容が必要な優先7件: CVE-2026-117610、CVE-2026-118370、CVE-2026-137992、CVE-2026-141595、CVE-2026-141596、CVE-2026-147322、CVE-2026-147323。
- 追加のcross-scanner明示対象: libxml2 CVE-2026-6653。source CRITICAL / effective LOWの双方を記録し、重大度を変更しない。
- scannerのCritical 0 / High 12 / Unknown 3、raw source severity C4 / H51は別々に保持する。残り39件のlower-effective source HIGHも元JSONから除外しない。

## 個別リスク受容承認票（単一票）

| 項目 | 承認候補 |
|---|---|
| 対象 | 上記限定修正後に発行する新しいStaff image digest。digest未確定のため現時点では承認不可。 |
| 対象機能 | 認証済みWSC個別/CSV/PDF、既存Sales Tools、PIRA XLSX。Public imageおよびAssessment #168は対象外。 |
| 受容対象 | 新digestの正しい完全Scanで再確認した上記15件、libxml2 1件、および元JSONに保持されるlower-effective findings。 |
| 受容理由 | Debian trixieに互換修正版がなく、実経路・権限・到達性を限定評価し、具体的gapにのみ既存方式のconcurrency制限を追加したため。 |
| 必須防御 | nonroot、Workspace認証、admin IP rate limit、schema/body/field上限、WSC outbound制限、escaped HTML、固定font/assets、setContent/PDF timeout、browser finally-close、PDF concurrency 1、1 GiB、0%受入、最小権限。 |
| Risk owner | Service Owner（digest、Scan ID、対象CVE、traffic対象を明記して承認）。実装者の評価だけでは承認成立しない。 |
| 定期評価 | 毎月。初回提案日 `2027-01-11`。これは自動失効日ではなくreview date。 |
| 即時再評価 | Debian/公式providerの互換修正版、known exploitation/KEV、攻撃成立条件の変更、外部到達性・route・upload・font/XML/Pango/Xvfb/CUPS/Perl利用、runtime user/権限、resource/concurrency、digestの変更。 |
| 失効条件 | 必須防御の無効化、対象外finding増加、identity/provenance不一致、0%受入FAIL、Owner承認撤回。 |
| 禁止 | severity変更、finding除外、失効例外流用、別digestへの承認転用、承認前Deploy/traffic。 |

## 月次再評価と修正版提供時の対応

月次にDebian tracker、scanner provider、KEV/known exploitation、対象route・runtime設定・digestを照合する。互換修正版が提供された場合は、同一distribution内の限定更新と検証済みXvfb関連削減を一つのcontrolled changeとして扱い、新digestをBuildしidentity gate付きで1回Scanする。修正不能の場合も、到達性や代替防御の変更を根拠なく「継続可」とせずOwnerへ再提示する。

## 未解決・STOP

- 限定修正後のdigest、Scan ID、完全finding setが未発行。
- 0% tagged Staff revisionで1 GiBとPDF concurrency拒否を組み合わせた受入が未実施。
- 本票のOwner承認とtraffic変更承認が未実施。
- よって現時点のリリース可否は **NO-GO**。条件充足後のみ条件付きGO候補となる。
