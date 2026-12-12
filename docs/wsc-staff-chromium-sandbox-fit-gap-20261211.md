# PR #169 Staff Chromium Sandbox成立条件・Fit/Gap

日付: 2026-12-11 JST

## 結論

- Staff Security Gate / Production: **NO-GOを維持**
- Registry Build / Push / Scan: **未承認・未実施**
- 現在の隔離Docker実行境界ではChromium user namespace sandboxは成立しない。
- Cloud Run第2世代は成立候補だが、組織内に `chromiumSandbox: true` の成功証跡はなく、構成上の互換性だけで採用確定しない。
- Cloud Run上の合成HTML・Secretなし実測が不可欠。新Revision/Serviceまたは実行環境変更は今回未承認のため実行しない。

## 具体的原因

既存検証VMの隔離ローカルImageを非root、network none、read-onlyで測定した。

- uid/gid: `1000(node)`
- `kernel.unprivileged_userns_clone=1`
- `user.max_user_namespaces=58127`
- `NoNewPrivs: 0`
- `Seccomp: 2`、`Seccomp_filters: 1`
- `unshare --user --map-root-user --pid --fork true`: `Operation not permitted`
- Chromium: `No usable sandbox`、SIGTRAP

sysctl上はuser namespaceが有効でも、コンテナの実効seccompによりnamespace作成が拒否される。したがって、原因は非root不足やsysctl値ではなく、現在のDocker実行境界でChromiumが必要とするuser namespace syscallを利用できないことである。

## 公式仕様との照合

- Cloud Runはコンテナの権限昇格、setuid、privileged modeをサポートしない。コンテナ自体はLinux namespaceで隔離されるが、これはChromium内部Sandboxの成立証明ではない。
  https://docs.cloud.google.com/run/docs/container-contract
- Cloud Run第1世代はgVisorによるsyscallエミュレーション、第2世代はmicroVMで、namespace・cgroupを含むLinux互換性を提供する。未指定の場合はCloud Runが実行環境を選択する。
  https://docs.cloud.google.com/run/docs/configuring/execution-environments
- Playwright公式は非rootユーザーに加え、`clone`、`setns`、`unshare`を許可するseccomp profileをChromium Sandbox条件としている。`SYS_ADMIN`はローカル開発時の診断案であり、本件では禁止・不採用。
  https://playwright.dev/docs/docker

## 既存実績

### Staff Cloud Run

| Service | Revision | 実行環境 | Chromium Sandbox証跡 |
| --- | --- | --- | --- |
| `sales-tools` | `sales-tools-secumie-staff-a700eab` | annotation未指定（Cloud Run自動選択） | なし |
| `sales-tools-staging` | `sales-tools-staging-wsc169-stg2` | annotation未指定（Cloud Run自動選択） | なし |

正常PDF生成の既存実績はあるが、既存Runtime/検証Dockerfileには明示的な `--no-sandbox` が含まれるものがあり、Sandbox有効実績として扱わない。

### 組織内gen2

`secure-guard-staging-00005-hcq` は `run.googleapis.com/execution-environment: gen2` で正常稼働している。ただしChromium/Playwrightを実行していないため、namespace互換性の一般実績に限定し、Chromium Sandboxの成功証跡とはしない。

リポジトリ全履歴の検索でも、今回追加分以前に `chromiumSandbox: true` の成功実装は確認できなかった。

## Fit/Gap

| 条件 | 現Docker隔離 | Cloud Run Staff現行 | Cloud Run gen2候補 |
| --- | --- | --- | --- |
| 非root | PASS | Image契約上PASS | 維持可能 |
| user namespace syscalls | seccompで拒否 | 実測なし | 公式上Linux namespace互換、実測要 |
| setuid/privileged不要 | PASS | Cloud Run要件 | Cloud Run要件 |
| Chromium内部Sandbox | FAIL | 証跡なし | 未確定 |
| Secretなし合成試験 | PASS | 既存ServiceではSecretを持つ | 専用の限定実測計画が必要 |

第2世代は採用可能性が最も高いが、実行環境変更は新Revisionを作成し、Cloud Run上でのみ確定できる。現在のStaff Serviceを無検証でgen2へ変更することは採用しない。

## 限定補正

### PDF Helper

Context、Browser、一時profileを独立した回収stepに分離した。

- Context終了失敗後もBrowser終了とprofile削除を必ず試行する。
- Browser終了失敗後もprofile削除を必ず試行する。
- 失敗stage名だけを安全にserver logへ記録し、raw例外やSecretを出力しない。
- 通常処理成功時に回収失敗があればfail-closedでエラーとする。
- 本来のレンダリング例外がある場合も回収失敗をログ記録し、元例外を保持する。

単体負系試験でContext/Browserの両closeを失敗させてもprofile削除まで実行されることを確認した。

### Runtime Probe

- Sandbox試験とパッケージ/直接依存inventoryを分離した。
- 過去のSandbox無効PDF依存測定は再実行しない。
- Sandbox FAIL時は `SANDBOX_GATE=FAIL` を出力して非ゼロ終了する。
- 既存隔離Imageで上記fail-closed終了を実測した。

### CI

既存source/image/browser jobを維持し、Staff hardened Helperを独立した `staff-pdf-sandbox` jobへ追加した。Linuxではskip条件が成立しないため、Sandbox起動、JavaScript、HTTP(S) resource、WebSocket/Service Worker script経路、cleanupを実ブラウザで検証する。これはHelperのLinux成立証跡でありCloud Run成立証跡とは分離する。

初回Run `48713738664` ではsource/imageがPASSし、Staff Helper試験はGitHub Ubuntu runnerのAppArmor/user namespace制限により `No usable sandbox` でFAILした。これはSkipではなく実行結果であり、Sandbox有効環境の成功証跡にはならない。後続Runでは既存Public browser受入とStaff Gateを独立jobとして記録する。

## Cloud Run限定実測計画（別承認Gate）

Cloud Run gen2上で次の条件を満たす1回の最小試験が必要である。

1. 合成静的HTMLと埋込みdata画像だけを収容する固定Imageを使用する。
2. DB、OAuth、SMTP、Slack、API Secretを一切参照しない。
3. 外部/内部/VPC通信を必要としない。認証済み管理者だけが結果を取得する。
4. 非root、1 GiB、`chromiumSandbox: true`、自動fallbackなし。
5. `/proc`からuid、NoNewPrivs、namespace、Chromium引数、残存子プロセスを記録する。
6. JavaScript、Service Worker、WebSocket、HTTP(S)、metadata到達をbenign negative fixtureで拒否確認する。
7. 試験後はRevision/Serviceを既存承認済み手順で後処理する。

新規Cloud Run Service/Revision、実行環境変更、IAM変更は本指示の承認外であるため、計画提示に留める。既存Staff ServiceはSecretとDB接続を持つため、合成HTMLだけの無資格情報試験へ流用しない。

## 未実施・残存STOP

Sandbox成立方式がCloud Runで確定していないため、以下はPASSとして記録しない。

- hardened HelperのCloud Run実測
- WSC 29帳票、MBE、Design-v2代表帳票
- 3列/4列CSV、PIRA XLSXの完成Image統合回帰
- 1 GiBでの単独/同時PDFメモリ
- OOM、再起動、残存子プロセス確認

これらはSandbox成立後に既存資産を使って差分範囲だけ実施する。
