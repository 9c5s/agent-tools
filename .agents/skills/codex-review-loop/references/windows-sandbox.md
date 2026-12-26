# Windows サンドボックスの起動確認と復旧

レビュー用の companion は `read-only` を明示して Codex を起動します。
通常の Codex セッションが `danger-full-access` で動いていても、レビュー時には Windows サンドボックスの初期化が必要です。
`--write` やサンドボックスの無効化を、起動エラーの回避に使わないでください。

## 起動失敗の切り分け

レビューと同じ作業ディレクトリで、同じ Codex CLI と `CODEX_HOME` を使って確認します。
次の起動確認コマンドは Codex CLI 0.170.0 で検証しています。
別のバージョンでは `codex sandbox --help` で構文を確認してください。

```powershell
Get-Command codex, pwsh -ErrorAction SilentlyContinue | Select-Object Source
codex --version
$env:PATH = ($env:PATH -split ';' | Where-Object { $_ -notmatch 'WindowsApps' }) -join ';'
codex sandbox -c 'sandbox_mode="read-only"' -- powershell.exe -NoLogo -NoProfile -Command 'Write-Output "sandbox-readonly-ok"'
```

終了コードが 0 で、`sandbox-readonly-ok` が出ればコマンドを起動できています。
`pwsh` の配置が `WindowsApps` 配下なら、起動確認に成功しても、後述の「Store 版の `pwsh` を選んで起動できない場合」の対処が必要です。
失敗した場合は、エラーに記載された Codex の状態ディレクトリとログを確認します。

```powershell
$codexStateRoot = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
$sandboxBinPath = Join-Path $codexStateRoot '.sandbox-bin'
Get-Content -LiteralPath (Join-Path $codexStateRoot '.sandbox/setup_error.json')
Get-Acl -LiteralPath $sandboxBinPath | Format-List Owner,AreAccessRulesProtected,AccessToString
Get-ChildItem -LiteralPath (Join-Path $codexStateRoot '.sandbox') -Filter 'sandbox*.log' |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1 |
    Get-Content -Tail 40
```

`setup_error.json` は過去の失敗が残る場合があるため、直前のコマンドのエラーとログの時刻を照合してください。

## Store 版の `pwsh` を選んで起動できない場合

次の条件がそろう場合に、この手順を使います。

- エラーが `CreateProcessAsUserW failed` です。末尾のコードは 5 や 2 の場合があります。
- サンドボックスのログ（`sandbox*.log`）の `START:` の行が、`WindowsApps` 配下の `pwsh.exe` を起動しています。
- `Get-Command pwsh` の結果が `WindowsApps` 配下を指します。

Microsoft Store 版の PowerShell 7 は、`WindowsApps` 配下の実行エイリアスとして PATH に入ります。
サンドボックスのユーザーは、この実行エイリアスを起動できません。
Codex は PATH 上の `pwsh` を優先してシェルに選ぶため、起動確認だけでなく、companion の `task` で動くレビュー中のコマンドもすべて失敗します。

PATH から `WindowsApps` を除くと、Codex は `powershell.exe` を選びます。
起動確認は前節のコマンドで確かめます。
companion の `task` は、投入する Bash の呼び出しの冒頭で PATH から除きます。

```sh
export PATH=$(printf '%s' "$PATH" | tr ':' '\n' | grep -vi 'WindowsApps' | paste -sd: -)
```

companion はワークスペースごとのブローカーを再利用し、ブローカーは最初に起動したときの PATH を引き継ぎます。
除く前の PATH で起動済みのブローカーは、実行中のジョブがないことを確かめてから停止します。
停止すると、次の `task` の投入で、その時点の PATH を引き継いだ新しいブローカーが起動します。

```sh
script=$(printf '%s\n' "$HOME/.claude/plugins/cache/openai-codex/codex/"*/scripts/codex-companion.mjs | sort -V | tail -1)
node "$script" status --json > "$TMP/codex-status.json" &&
endpoint=$(node -e 'const j = require(process.argv[1]); if (j.running.length > 0) { console.error("実行中のジョブがあるため停止しません"); process.exit(1) } console.log(j.sessionRuntime?.endpoint ?? "")' "$TMP/codex-status.json") &&
node -e 'const [lib, endpoint] = process.argv.slice(1); import(require("node:url").pathToFileURL(lib)).then((m) => m.sendBrokerShutdown(endpoint))' "$(dirname "$script")/lib/broker-lifecycle.mjs" "$endpoint"
```

エンドポイントには `pipe:` の接頭辞が必要です。
接頭辞を除いた値を渡すと、`Unsupported broker endpoint` で失敗します。
この停止の手順は codex プラグイン 1.0.6 の `broker-lifecycle.mjs` の `sendBrokerShutdown` に依存するため、別のバージョンでは同じ関数があるかを確認してください。

## `.sandbox-bin` のアクセス権を更新できない場合

次の条件がそろう場合に、この復旧手順を使います。

- エラーが `helper_sandbox_lock_failed` で、対象が `.sandbox-bin` です。
- 詳細に `SetNamedSecurityInfoW sandbox dir failed: 5` が含まれます。
- ディレクトリの所有者が `BUILTIN\Administrators` で、通常ユーザーに `Modify` はあるものの、`ChangePermissions` がありません。

この状態では、通常ユーザーで動く初期化処理がディレクトリのアクセス制御リスト (ACL) を更新できません。
Codex CLI 0.155.0 の [初期化実装](https://github.com/openai/codex/blob/rust-v0.155.0/codex-rs/windows-sandbox-rs/src/bin/setup_main/win.rs) では、通常ユーザーへこのディレクトリだけの `WRITE_DAC` を付与します。
ただし、古い ACL に更新権限がなければ、その付与自体が失敗します。

既存の `.sandbox-bin` を同じ親ディレクトリ内に退避し、通常ユーザーで再生成すると、この状態から復旧できます。
まず、このディレクトリ内の実行ファイルを使用している処理がないことを確認します。
稼働中のレビューや他のセッションを停止させる必要がある場合は、影響を確認してから実施してください。

```powershell
$ErrorActionPreference = 'Stop'
$codexStateRoot = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
$codexStateRoot = (Resolve-Path -LiteralPath $codexStateRoot).Path
$sandboxBinPath = Join-Path $codexStateRoot '.sandbox-bin'
$sandboxBin = Get-Item -LiteralPath $sandboxBinPath -Force
if (-not $sandboxBin.PSIsContainer -or $sandboxBin.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
    throw '通常の .sandbox-bin ディレクトリではないため、退避を中止します。'
}
$backupName = '.sandbox-bin.backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
$backupPath = Join-Path $codexStateRoot $backupName
if ((Split-Path -Parent $sandboxBin.FullName) -ne $codexStateRoot -or
    (Split-Path -Parent $backupPath) -ne $codexStateRoot -or
    (Test-Path -LiteralPath $backupPath)) {
    throw '退避元と退避先を確認できないため、中止します。'
}
Rename-Item -LiteralPath $sandboxBinPath -NewName $backupName
Write-Output "退避先: $backupPath"
$env:PATH = ($env:PATH -split ';' | Where-Object { $_ -notmatch 'WindowsApps' }) -join ';'
codex sandbox -c 'sandbox_mode="read-only"' -- powershell.exe -NoLogo -NoProfile -Command 'Write-Output "sandbox-readonly-ok"'
if ($LASTEXITCODE -ne 0) { throw '再生成後の起動確認に失敗しました。退避先を保持してログを確認してください。' }
```

退避や再生成が拒否された場合は、そこで中止して最新のエラーを調べます。
この手順は実行ファイルのキャッシュだけを対象とし、認証情報、設定、サンドボックスの資格情報は移動しません。
退避先は復旧確認が終わるまで保持してください。

## 復旧後の確認

- 同じ起動確認をもう一度実行し、再起動時の ACL 更新にも成功することを確かめます。
- 再生成された `.sandbox-bin` の ACL を確認します。通常ユーザーにはディレクトリだけの `ChangePermissions`、`CodexSandboxUsers` には `ReadAndExecute` が付与されていることを確認します。
- 読み取り専用サンドボックスでレビュー対象を読めることを確かめます。書き込み拒否を確認する場合は専用の一時ファイルを使い、既存の成果物への書き込みを試さないでください。
- companion の `result <task-id> --json` の応答本文を確認します。job が `completed` でも、対象を読めなかったという回答ならレビューは未了です。
- Store 版の `pwsh` の対処の後は、投入したレビューの間のサンドボックスのログで、`START:` の行が `powershell.exe` を起動していることを確かめます。
- `task-resume-candidate --json` で対象のスレッドを確認してから、同じ対象と観点でレビューを再実行します。候補がなければ経緯を添えて `--fresh` で始めます。

## PATH 上のツールを起動できない場合

`powershell.exe` は起動できるのに、`bun` などのツールだけが `Access is denied` や `is not recognized` で起動できない場合に、この手順を使います。
サンドボックスのユーザーは `CodexSandboxUsers` グループに属し、このグループに読み取りと実行の権限がないファイルは起動できません。
ユーザーのプロファイルの下に展開されたツールは、展開した後に別の場所から移されると、移したフォルダが親フォルダの権限を継承しないことがあります。

起動確認のコマンドで、ツールの実体のパスとリンクの両方を試し、どちらが拒否されるかを確かめます。

```powershell
$exe = (Get-Item (Get-Command bun).Source).Target  # リンクでなければ Get-Command の Source をそのまま使う
icacls (Split-Path $exe)
icacls $exe
codex sandbox -c 'sandbox_mode="read-only"' -- powershell.exe -NoLogo -NoProfile -Command 'bun --version'
```

ツールのフォルダに `CodexSandboxUsers` が無く、その親フォルダにはある場合は、ツールのフォルダを継承に戻します。

```powershell
icacls (Split-Path $exe) /reset /T
```

親フォルダにも無い場合は、ツールのフォルダだけに `CodexSandboxUsers` の読み取りと実行を付与します。
WinGet などでツールを更新すると展開し直されるため、更新の後に同じ確認が要ります。

## サンドボックスの中でテストを実行させたい場合

読み取り専用のサンドボックスは TEMP への書き込みも拒否するため、一時ディレクトリを作るテストは失敗します。
companion は、作業ディレクトリが git リポジトリの中ならそのリポジトリの最上位を、外ならそのディレクトリを、Codex の作業ディレクトリにします。
そこで、レビュー対象の外にある git 管理外の空のディレクトリから、`--write` を付けて投入します。
`workspace-write` で書き込めるのはその作業ディレクトリと TEMP だけになり、レビュー対象のリポジトリへの書き込みは拒否されます。
この形で、読み取り専用と同じく、レビュアーが対象を書き換えないことを保てます。

投入の前に、同じ作業ディレクトリで、テストが通ることと対象へ書き込めないことを確かめます。

```powershell
Set-Location <git 管理外の空のディレクトリ>
codex sandbox -c 'sandbox_mode="workspace-write"' -- powershell.exe -NoLogo -NoProfile -Command "Set-Location '<対象>'; bun test; try { Set-Content -LiteralPath '<対象>\codex-write-probe.txt' -Value x -ErrorAction Stop; 'WRITE-ALLOWED' } catch { 'write-denied' }"
```

`write-denied` が出ない場合は、`--write` を使わずに読み取り専用で投入します。
companion の `--resume` の候補は作業ディレクトリごとに決まるため、ループの途中で作業ディレクトリを変えるときは、経緯を添えて `--fresh` で始めます。
round のプロンプトには、レビュー対象のファイルを変更しないよう明記します。

ほかのエラーや初回セットアップの失敗は、[OpenAI の Windows サンドボックス公式資料](https://developers.openai.com/codex/windows/) に従って原因を切り分けてください。
