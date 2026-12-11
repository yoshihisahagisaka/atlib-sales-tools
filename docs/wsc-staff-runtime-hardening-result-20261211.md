# PR #169 Staff Runtime最適化・PDFセキュリティ強化 実測結果

日付: 2026-12-11 JST

## 判定

- Staff Security Gate: **NO-GOを維持**
- Staff Production: **NO-GOを維持**
- Registry Build / Push / Scan: **未実施・承認依頼段階に未到達**
- 理由: 必須条件の `chromiumSandbox: true` が既存隔離実行境界で起動せず、fail-closedの共通Helperを有効にした完成ImageではPDF回帰を完了できないため。

権限緩和、privileged実行、setuid sandboxの追加、`chromiumSandbox: false`へのfallbackは実施していない。

## 固定Imageの読み取り

対象:

`asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b`

- 既存認証済み端末から短時間トークンで既存検証VMへ取得した。
- 取得直後にVM上のRegistry認証をlogoutした。サービスアカウント鍵・アクセストークンは恒久配置していない。
- linux/amd64、Image User `node`、RepoDigest一致を確認した。
- 新規IAMは追加していない。

## Runtime依存実測

固定Imageおよび隔離ローカルBuildを `--network none --read-only`、非root `uid=1000(node)` で測定した。

| 対象 | 導入版 | 実測 |
| --- | --- | --- |
| Expat | `libexpat1 2.9.0-1~deb13u1` | Chromium/Headless Shellの直接依存。正常PDF生成中の `/proc/*/maps` に `libexpat.so.1.13.0` を確認 |
| Pango | `libpango-1.0-0 1.56.3-1` | 固定Imageのfull Chromiumでは直接依存。Headless Shellでは直接依存および単純帳票1件のロードを観測せず。ただし入力・フォント経路を含む到達不能の根拠にはしない |
| libfontenc | `1:1.1.8-1+b2` | Xvfb削減後も導入状態を確認 |
| Perl | `perl-base 5.40.1-6+deb13u1` | 導入状態を確認 |

## Headless-onlyと削減結果

DockerfileはPlaywrightの既存導入を `install --with-deps --only-shell chromium` に限定した。apt simulationを先に保存・検査し、保護対象が含まれない場合だけ削除する。

直接purge:

- `xvfb`
- `xserver-common`

`apt autoremove --purge`で削減されたXvfb/X11/OpenGL補助依存:

- `libgl1`, `libgl1-mesa-dri`, `libglvnd0`, `libglx-mesa0`, `libglx0`
- `libice6`, `libsm6`, `libunwind8`, `libvulkan1`
- `libxaw7`, `libxcb-glx0`, `libxfont2`, `libxkbfile1`, `libxmu6`, `libxpm4`, `libxt6t64`, `libxxf86vm1`
- `x11-xkb-utils`

保護対象のNode.js、日本語フォント、fontconfig、Expat、Pangoは削除計画に含まれないことをBuild時に強制確認した。隔離ローカルBuildはPASS。RegistryへのPushは行っていない。

## PDF共通Helper

WSCとDesign-v2の起動・Context・回収処理を `src/services/hardenedPdfRenderer.ts` に集約した。

- JavaScript無効
- Service Worker block
- Context全リクエストabort（HTTP/HTTPS、file等の外部取得を許可しない）
- Chromium子プロセス環境変数allowlist
- DB、OAuth、SMTP、Slack、API、`NODE_OPTIONS`を継承しない
- 専用一時profile
- Context/Browser/profileを例外時も回収
- `chromiumSandbox: true`、起動不能時は処理を継続しない
- 既存30秒timeoutと各レンダラの同時実行制御は変更しない

帳票HTML、診断ロジック、CSV、XLSX、ロゴ、業務ロジックは変更していない。

## Sandbox・境界実測

- `kernel.unprivileged_userns_clone=1`
- `user.max_user_namespaces=58127`
- それでもDocker隔離環境のHeadless Shellは `No usable sandbox` / `SIGTRAP` で起動失敗した。
- sandbox無効への自動fallbackはない。
- `--network none`で既存正常系HTMLのPDF生成自体は成功し、Expatロードを確認した。この測定は現行挙動の依存観測であり、完成Helperの受入PASSではない。
- メタデータ、DB、内部サービス、外部HTTP(S)はprobeのnetwork namespaceから到達不能。
- 子プロセスのアプリケーションファイル参照は、同一コンテナのUNIX権限境界では完全分離されない。環境変数allowlistだけを完全隔離とは扱わない。

## 差分検証

PASS:

- TypeScript build
- WSC/Design-v2既存サービス単体試験
- WSC 3列/4列CSV parser試験
- 入力画面・安全な日本語エラー表示試験
- PIRA XLSX生成単体確認
- 子プロセス環境変数allowlist負系試験
- 隔離Docker Build
- 非root、Xvfb不在、Node.js起動
- sandbox無効時の既存正常PDF依存測定

未完了（PASSとは記録しない）:

- hardened HelperによるWSC 29帳票、MBE、Design-v2代表帳票
- JavaScript/外部通信遮断のLinux実ブラウザ試験
- 異常時Browser回収のLinux実ブラウザ試験
- 単票、3列/4列CSV、PIRA XLSXの完成Image統合回帰
- 両レンダラ同時起動時の総メモリ

上記はSandbox起動失敗により実行不能。Windowsの実ブラウザ試験は同じ理由でskipし、単体試験をPASS扱いしたものではない。

## 最小の次工程と判断依頼

Registry Build承認前に、既存Cloud Run実行境界で `chromiumSandbox: true` を成立させる安全な方式が必要である。現在のHeadless Shell配布物には利用可能なsandbox helperがなく、既存コンテナ境界でもuser namespace sandboxが成立しなかった。

次のいずれも今回の承認範囲外であり、自動採用しない。

1. 既存Cloud Run/組織標準で実績のあるsandbox対応Runtime構成を特定して限定適用する。
2. 同一コンテナ内sandboxを成立させられない場合、既存共通方針に基づき、network/Secret/入力境界を含む代替防御と残存CVEをCVE単位で再評価し、統括・所有者による明示的リスク判断を得る。
3. 上記でも成立しない場合のみ、既存サービスを増設しない分離案の費用・安全性・変更範囲を提示する。

Sandbox成立方式が確定するまで、Registry Build / Push / Scan、Staging配備、本番配備へ進まない。

後続の原因切り分け、Cloud Run Fit/Gap、限定補正結果は `docs/wsc-staff-chromium-sandbox-fit-gap-20261211.md` をCanonicalとする。
