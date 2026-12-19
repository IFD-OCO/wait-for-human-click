# wait-for-human-click

Point out one button in Chrome, wait for a person to press it, then give the calling script an exit code. No npm packages.

![A red frame marks the Approve button the agent is waiting on](docs/screenshot.png)

Your AI agent (Claude Code, Codex, a browser-use script…) reaches a step only you should do. It runs this helper in the background, the button gets a red frame, and the agent wakes up **the moment you click** — no "tell me when you're done", no polling the screen.

Use it where an agent should **stop and hand control to you**: signing in, reviewing an OAuth consent request, or confirming a payment. The red frame shows where the agent is waiting. Read the actual page and decide for yourself; you can decline by stopping the command. wait-for-human-click doesn't launch Chrome, switch tabs, navigate, or press the button.

## Try it in a minute

You need **Node.js 22 or later** (built-in WebSocket) and Google Chrome. Download and extract this repository, or clone it. Open a terminal **in the repository folder**. Run the block for your OS; it opens the included demo in a separate Chrome profile. Leave only one copy of the demo tab open.

**Windows (PowerShell)**

```powershell
$chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $chrome) { throw "Chrome not found. Set the path to your chrome.exe." }
$demo = [System.Uri]::new((Resolve-Path 'examples/demo.html').Path).AbsoluteUri
& $chrome '--remote-debugging-port=9222' "--user-data-dir=$env:LOCALAPPDATA\wait-for-human-click-demo" $demo
```

**macOS (Terminal)**

```sh
demo=$(node -p "require('node:url').pathToFileURL(require('node:path').resolve('examples/demo.html')).href")
open -na "Google Chrome" --args --remote-debugging-port=9222 --user-data-dir="$HOME/.wait-for-human-click-demo" "$demo"
```

**Linux (terminal)**

```sh
demo=$(node -p "require('node:url').pathToFileURL(require('node:path').resolve('examples/demo.html')).href")
google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/.wait-for-human-click-demo" "$demo" >/dev/null 2>&1 &
```

**Then, on any OS:**

```sh
node wait-for-human-click.mjs --tab demo --text "Approve"
```

Look at the demo tab yourself. When the red frame appears, click **Approve**. The page says **Done** and the process exits with **0**. In PowerShell check `$LASTEXITCODE`; on macOS or Linux use `echo $?` immediately after the command. Close the demo browser when finished.

Why a separate profile? From Chrome 136, ordinary Chrome ignores the remote debugging switches when used with its default data directory. Use a separate `--user-data-dir`, not your everyday profile. [Chrome's explanation](https://developer.chrome.com/blog/remote-debugging-port).

## Connect to a browser you already run

wait-for-human-click attaches to one existing tab over the **Chrome DevTools Protocol (CDP)**. With `--port`, it discovers the browser endpoint on `127.0.0.1`. With `--ws`, supply the existing **browser** WebSocket URL: it skips HTTP discovery and finds tabs using `Target.getTargets`. Use the literal host `127.0.0.1` (not `localhost`); credentials, query strings and fragments are not accepted in this endpoint. A page WebSocket or a Playwright server-protocol URL is not a browser CDP URL.

```sh
node wait-for-human-click.mjs --port 9222 --tab demo --sel "#approve"
# Replace BROWSER-ID with the actual ID supplied by your local Chrome launcher:
node wait-for-human-click.mjs --ws "ws://127.0.0.1:9222/devtools/browser/BROWSER-ID" --tab demo --text "Approve"
```

The same approach works for a Chrome instance started by Playwright, Puppeteer, or browser-use **if** it exposes a local browser CDP port or WebSocket. A pipe-only connection is not enough. Don't publish or forward your endpoint.

## Options

| Option | Meaning |
| --- | --- |
| `--port N` | Local Chrome debugging port; default `9222`. |
| `--ws URL` | Connect directly to a local browser CDP WebSocket instead of using `--port`. |
| `--tab PART` | Pick the one page whose title or URL contains this case-sensitive text. |
| `--target ID` | Pick the page by its exact CDP target ID instead of `--tab`. |
| `--text TEXT` | Find a visible control by its label. Within each frame an exact match takes priority over a substring. |
| `--sel CSS` | Find one visible element using a CSS selector instead of `--text`. |
| `--done SIGNAL` | End the step on `click` (default), `url:…`, or `text:…`. |
| `--find SECONDS` | Time to find one unique visible match; default `20`. |
| `--timeout SECONDS` | Overall waiting limit for the run; default `600`. |
| `--steps FILE` | Read an ordered JSON array of steps instead of the single command-line step. |
| `--log PATH` | Append the event stream to a file as well as stdout. No file by default; a write failure warns once on stderr without changing the run result. |
| `--selftest` | Check endpoint validation, URL matching and log masking offline; no Chrome connection or click. |
| `--help` | Print usage and exit. |

### What counts as done?

- `click`: wait for a trusted click on the marked control or a child of that control.
- `url:/complete`: wait for a matching URL in the same tab. Without `*` the pattern is a substring; with `*` it matches the entire URL as a glob. Quote patterns in a shell.
- `text:Done`: wait for visible page text containing the substring. To try it, reload the demo and run `node wait-for-human-click.mjs --tab demo --text "Approve" --done "text:Done"`.

Use a URL or message that appears **after** the action, not text already present on the page. In URL/text mode a trusted press alone is not enough; the completion signal must match. The signal can also appear without an observed click. None of these modes certifies a person's identity, a bank transaction, or a grant of permission.

### Several steps in the same tab

For a page with a **Review** button, then a **Confirm** button and a **Saved** message, save this as `steps.json`:

```json
[
  {"text":"Review","done":"click"},
  {"sel":"#confirm","done":"text:Saved"}
]
```

Run `node wait-for-human-click.mjs --tab "My form" --steps steps.json`. Only one control is marked at a time. This example needs your own matching page; the included demo has only one button.

## Agent integration

Example for Bash (including a terminal used by Claude Code). Start the helper as a background process; do only unrelated work while it waits. Continue only on the result you actually requested. Never have the agent press the marked control.

```sh
node wait-for-human-click.mjs --tab demo --text "Approve" --done "text:Done" &
waiter=$!
if wait "$waiter"; then code=0; else code=$?; fi
case "$code" in
  0) printf '%s\n' "Demo shows Done; continue." ;;
  1|5) printf '%s\n' "Check the selector or tab; do not continue." >&2 ;;
  *) printf 'Stopped (code %s); do not continue.\n' "$code" >&2 ;;
esac
```

For a payment, check the merchant's own receipt or transaction status afterwards. A timeout or disconnect is not permission to retry the payment.

### Output and exit codes

The normal event stream is newline-delimited JSON on stdout. Example lines from a single-step click run (illustrative values; intermediate events omitted):

```jsonl
{"at":"2026-01-01T12:00:00.200Z","ms":200,"run":"demo1234","ev":"marked","step":0,"of":1,"spec":{"text":"Approve","done":"click"}}
{"at":"2026-01-01T12:00:03.021Z","ms":3021,"run":"demo1234","ev":"step-done","step":0,"via":"press"}
{"at":"2026-01-01T12:00:03.025Z","ms":3025,"run":"demo1234","ev":"end","code":0,"step":1,"why":"done"}
```

| Code | What to do |
| ---: | --- |
| 0 | All requested steps completed. Check the actual outcome, if needed. |
| 1 | No unique visible control by the find deadline, or invalid control/steps. Check the page and supply exactly one selector or label per step. |
| 2 | The selected tab closed or was discarded. Inspect the browser before restarting. |
| 3 | Timed out, stopped, or invalid timeout value. Treat the outcome as unconfirmed. |
| 5 | No unique matching tab, or the selected tab could not be attached. Use a more specific title/URL or a target ID. |
| 9 | CDP setup/connection failed or the offline self-check failed. Check the reported reason, local profile, port and endpoint. |

## Safety and limits

- One existing tab (including its supported frames). Logins that switch to a different tab or popup are not followed. The tool does not focus, reorder, or open tabs. It may scroll within the selected tab to bring the control into view.
- A temporary, click-through red frame follows the selected control. wait-for-human-click removes its frames, observers and listeners on normal shutdown while connected. If forcibly killed or disconnected, reload the page to remove any remaining marks.
- Only browser-trusted events (`isTrusted`) count in click mode; a page script's ordinary synthetic click does not. This is **not proof of a human**. Use a local browser you control and keep other automation from interacting during the handoff.
- Keep debugging on **127.0.0.1** and use a dedicated profile. CDP grants powerful access to the browser; do not expose it to a network or share its WebSocket URL.
- The event stream strips credentials, query strings and fragments from recognized URLs. It masks token-like strings in click text and nested fields, including step specifications, tab titles and error reasons; matching still uses the original values. Masking cannot recognize every secret or personal detail. Avoid secrets in arguments and review both stdout and any optional log before sharing them.

## Updates

Updates on X: [@IFD_OCO](https://x.com/IFD_OCO) · Report a bug: [Issues](https://github.com/IFD-OCO/wait-for-human-click/issues) · More tools: [github.com/IFD-OCO](https://github.com/IFD-OCO)

## License

[MIT](LICENSE) · Copyright (c) 2026 IFD-OCO

## 日本語

Chrome で、人が確認して押すボタンを赤枠で示し、押されるか指定の完了表示が出るまで待つ道具です。ログインや支払いの最終確認など、操作を人に返したい場面で使えます。ボタンは押さず、タブも前面に出しません。

1. Node.js 22 以降と Chrome を用意し、上の手順のうち自分の OS の欄を実行します。いつもの Chrome とは別のプロフィールで `examples/demo.html` が開きます。
2. リポジトリのフォルダで `node wait-for-human-click.mjs --tab demo --text "Approve"` を実行。タブを自分で見て、赤枠の **Approve** を押すと **Done** が表示され、終了コードは 0 です。
3. 枠が出なければ、同じデモのタブが二つないか、専用プロフィールで起動したかを確認してください。コード 1 はボタン、5 はタブの指定、9 は接続を見直す目安です。

通信先は自分の PC 内に限定し、デバッグ用の URL や記録は公開しないでください。終了コード 0 は指定の条件に一致したという意味で、決済や同意の成立を保証するものではありません。
