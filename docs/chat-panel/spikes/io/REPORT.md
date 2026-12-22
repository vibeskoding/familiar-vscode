## SPK-P1, SPK-P2, SPK-P4: input channel for the Familiar chat panel

Date 2026-12-22 (device time +07:00). Author `panel-spike-io`. Plan: `../../plan.md` §3, §4.

Environment: Linux, Visual Studio Code 1.151.1 (the pinned build in `.vscode-test/`, headless Ozone, `env -u DISPLAY ...`), Claude Code CLI 2.1.348, model `haiku`, Node 24.23.
Spike code (throwaway): `ext/` (spike extension: control socket, webview, hidden terminals), `launch.js`, `lib.js`, `p1.js`, `p1b.js`, `p1c.js`, `p1d.js`, `trials.js`, `p2.js`, `p2b.js`, `p4.js`, `p4b.js`, `p4c.js`, `p4_classify.py`, `ci-check/`. Raw logs: `logs/`.

## 1. Verdicts

| Spike | Verdict | Key numbers |
|---|---|---|
| SPK-P1 input channel | **PASS on Linux; macOS and Windows NOT VERIFIED** (CI check written and green on Linux) | Webview to transcript: text **175 ms**, `/context` **142 ms**, Esc **147 ms**, Ctrl+C **139 ms** (all under the 1 s bar). Dispose leaves the session running (idle, pid alive; also when disposed or the whole window is killed mid-turn: the turn completes) |
| SPK-P2 two clients | **PASS, with one design-relevant caveat** (the composer draft is shared between clients) | 3 clients (2 hidden terminals in 2 windows + `claude attach` in tmux): input from each reached the session, **8 of 8** submissions (183 to 225 ms to transcript); same session id, **0** new transcript files, **0** `forkedFrom` |
| SPK-P4 slash coverage | **PASS** | List without a model turn: `claude -p "/context" --output-format stream-json --verbose --no-session-persistence`, init event lists **285** commands (246 skills), `num_turns 0`, `total_cost_usd 0`, 8.5 s wall. About 40 commands executed in an attached session and classified; the remaining docs rows classified from the docs (table in `p4-classification.md`) |

Recommended input mechanism: the plan's design holds (hidden terminal `claude attach`, one bracketed paste + CR, Esc as the Stop key), **with the 7 rules in §5**. Five of them are findings that the plan does not have yet.

## 2. SPK-P1 evidence

Setup: a spike extension in an Extension Development Host exposes a loopback control socket. Each input goes driver, then webview `postMessage`, then extension host, then `terminal.sendText` into a terminal created with `createTerminal({ shellPath: claude, shellArgs: ['attach', id], hideFromUser: true })`. Latency is driver clock at send to driver clock at the first matching transcript record (polled every 10 ms).

| Step (`p1.js`, `logs/p1-run2.txt`) | Result |
|---|---|
| Plain text (bracketed paste + CR) | user record in transcript after **175 ms**; assistant reply after 2,120 ms (model time) |
| `/context` | `system/local_command` records after **142 ms** |
| Esc during a turn | `[Request interrupted by user]` user record after **147 ms** |
| Ctrl+C during a turn | same record after **139 ms** |
| Dispose terminal | `claude agents --json` still lists the job (`state done`, `status idle`), same pid, alive |
| Dispose while the turn is `busy` (`p1c.js dispose`) | still `busy/working` 800 ms later; the 8,142-character answer was written afterwards |
| SIGTERM to the whole VS Code process group mid-turn (`p1d.js`) | `claude attach` child gone; session finished the turn and is idle |

Repeated trials (`trials.js`): Esc interrupt **6 of 6** at 2 to 10 s into a turn (122 to 182 ms); Ctrl+C **3 of 3** at 3 to 7 s (121 to 125 ms). One earlier Esc did not interrupt (7 s into an essay, right after a `/context`); I could not reproduce it in 2 repeats. Treat Stop as "send, then confirm" (§5 rule 3).

Input fidelity (`p1b.js`, 6 cases): unicode (CJK, emoji, RTL, combining) exact; embedded ESC, Ctrl+C, CR, NUL, C1 removed by the sanitiser and nothing was interrupted; an embedded end-of-paste marker (`ESC[201~`) is neutralised because ESC is stripped; one write versus two writes (paste, 50 ms, Enter) both work; LF arrives as a newline; TAB arrives as 4 spaces; a 20 KB paste arrives wrapped as `<pasted_content id="...">...` (the TUI's own large-paste envelope; threshold not measured).

Surprises:

| # | Finding | Evidence | Effect |
|---|---|---|---|
| S1 | Input sent within **150 ms** of `createTerminal` is lost silently; **400 ms** was accepted | `p1c.js attach`: waits 0 and 150 ms lost, 400/1000/2000 ms accepted (1 run each) | Panel needs a settle time (≥ 1 s) plus confirm-by-transcript and one retry |
| S2 | Esc or Ctrl+C **before the first output token** writes no `Request interrupted` record; the prompt text is restored into the composer, so the next paste is **concatenated** to it ("...rivers. No preamble.Write a 2500 word essay...") | `trials.js` at 800 to 1000 ms; transcript line 189 of session famspike-io-1 | Send Ctrl+U before a paste when the last user record has no reply and no interrupt marker; verified: Ctrl+U then paste gives the exact text |
| S3 | Idle Ctrl+C clears the draft, a second one **detaches**; `/exit`, Left arrow, Ctrl+Z, Ctrl+D detach too | Docs (interactive-mode) + observed `/exit` | See S4 |
| S4 | After a detach the client in the hidden terminal **turns into agent view** (`claude agents`, prompt "describe a task for a new session"). A later paste plus Enter would **start a new background session**. `onDidCloseTerminal` does not fire; `exitStatus` stays unset | `/exit` through the panel path: `ps` showed `claude agents` under the pty host; screen stream showed the agent view; I disposed that terminal at once and sent it nothing | Panel must never send detach keys or `/exit` or `/quit`; Stop is Esc; and must detect a stale client (open risk R1) |
| S5 | VS Code's `Terminal.sendText` converts every LF to CR (observed in the CI check, `0a` became `0d`); the TUI treats CR inside a paste as a newline, so the transcript keeps the newline | `ci-check` first run; `p1b.js` case 1 | None for the design; keep the CI byte check aware of it |
| S6 | Hidden terminals get an **80x30** pty (no size API on `TerminalOptions`) | `ci-check` result `ptySize [80,30]` | Dialogs render narrow; a `Pseudoterminal` could set dimensions but is not needed (open risk R4) |
| S7 | `/cost` is an alias of `/usage` and opens a **dialog**; the text typed after it went into the dialog | `p1-run1` (my own session) | Covered by P4 |
| S8 | A command name that is not exact can be **completed to another command** on Enter: pasting `/access` ran the skill `/access-review` | `p4.js` probe 3 | Panel sends only names that exist in the session list and checks the `command-name` record |

macOS and Windows: **not verified**. `ci-check/` is a runnable check for all three OS: a stand-in `claude attach` (`fake-attach.js`, raw-mode TTY, bracketed paste on, logs bytes) behind a hidden terminal; it asserts a TTY, byte-exact paste + CR, Esc = `1b`, Ctrl+C = `03`, each within 1 s, and that disposing the terminal ends the attach process while an independent process survives. Linux local result (`logs/p1-ci-linux.txt`): paste 25 ms, Esc 26 ms, Ctrl+C 25 ms, all exact, pty 80x30. Things only the real run on Windows and macOS can answer: whether ConPTY passes `ESC[200~` and a lone `ESC` unchanged, whether `claude.exe` (not a `.cmd`) is spawnable as `shellPath`, and the macOS keychain-free launch. Run it from the repository with the project's existing `@vscode/test-electron`:

```yaml
  panel-input-check:
    strategy: { fail-fast: false, matrix: { os: [ubuntu-latest, macos-latest, windows-latest] } }
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@<pinned sha>
      - uses: actions/setup-node@<pinned sha>
        with: { node-version: 22 }
      - run: npm ci
      - run: xvfb-run -a node spikes/io/ci-check/run.js   # Linux; macOS and Windows: node spikes/io/ci-check/run.js
        env: { CI_CHECK_HEADED: '1' }
```

(the path assumes the folder is copied to `tools/`; it was run here from `.cache/` with `NODE_PATH` pointing at the worktree's `node_modules`.)

## 3. SPK-P2 evidence

`p2.js`, `p2b.js`, `logs/p2-run1.txt`, `logs/p2b.txt`. Session `famspike-io-3`; windows `winA` and `winB` (two separate Extension Development Hosts with their own user-data dirs) each held a hidden terminal; a third client ran `claude attach` in tmux on a private socket (a real terminal emulator).

| Check | Result |
|---|---|
| Three clients attached | yes (3 `claude attach` processes) |
| Input from A, B, tmux, A, tmux, B | each user record in the transcript after 183 to 225 ms; each answered |
| A and B submit at the same instant | both records present, two separate turns |
| Same turns visible everywhere | both hidden terminals' output streams contained all 6 markers; tmux showed the turns started from A and from B (`p2b`: true, true) |
| Fork | same `sessionId`, **0** new `.jsonl` files in the project folder, scratch session rows 3 before and after, no `forkedFrom` anywhere in the transcript, one distinct session id inside it |

Caveats:

| # | Finding | Evidence | Effect |
|---|---|---|---|
| C1 | **The composer draft is shared.** A pasted `DRAFTFROMA` without Enter; B then submitted its own message and the transcript shows one prompt: `DRAFTFROMAReply with exactly the word p2draftB` | `p2.js` step "draft typed in A" | A half-typed draft in a normal terminal is sent together with the panel's message |
| C2 | `/clear` keeps the job id but gives the session a **new session id** and a new transcript file (old file kept) | `p4b.js`: `1c5ac099-ab2f...` to `6e7f5fef-016c...` | The panel resolves the transcript through `agents --json` `sessionId`, never caches it per job |
| C3 | Terminal size per client is independent (hidden 80x30, tmux 160x45 rendered fine); how the session arbitrates sizes is not measured | | Open risk R4 |

## 4. SPK-P4 evidence

### 4.1 Listing the session's commands without a model turn

| Route | Result |
|---|---|
| **`claude -p "/context" --output-format stream-json --verbose --no-session-persistence`**, run in the session's cwd | The `system/init` event carries `slash_commands` (285 = 246 skills + 39 other), `skills`, `plugins`, `mcp_servers`, `model`. The built-in `/context` runs locally: result `num_turns 0`, `duration_api_ms 0`, `total_cost_usd 0`, all usage 0. No transcript is written. 8.5 s wall (it starts the owner's hooks and MCP servers). Documented: the init message and its `slash_commands` field (https://code.claude.com/docs/en/agent-sdk/slash-commands.md, read 2026-12-22); that built-in commands run without a model turn in headless mode (same page). |
| Docs command table (https://code.claude.com/docs/en/commands.md, 2026-12-22) | 131 rows, static; use as the offline fallback and for classification |
| Transcript `skill_listing` attachment | Not usable: a budget-trimmed subset (88 of 246 names) |
| `/` menu | TUI only |

Limits of the headless list (all measured): it omits commands that only work in a terminal, so `/cost`, `/status`, `/help`, `/diff`, `/memory`, `/permissions`, `/hooks`, `/skills`, `/tasks`, `/theme`, `/rewind` are **not** in it although they run in an attached session; it also contains `doctor`, `color`, `focus`, `reload-plugins` which the same event marks in a separate field `terminal_slash_commands` (observed on the stdout of the CLI, **not found in the docs**). It describes a fresh process in the cwd, not the live session: flags such as `--plugin-dir`, `--agent` or MCP prompts of a running session are **not** reproduced [UNVERIFIED]. Menu = union(headless list, docs table), each name tagged with the class below.

### 4.2 Classification (full table: `p4-classification.md` and `.json`)

Classes: **R-text** runs by paste, output in the transcript, no model turn. **R-model** runs by paste and starts a model turn. **T** opens a TUI dialog. **N** not available in this session. **X** must not be sent from the panel. `T?` and `?` were not executed and come from the docs.

| Class | Count | Examples (observed unless marked) |
|---|---|---|
| R-text | 11 | `/context`, `/agents`, `/diff` (TUI panel, transcript "Diff panel shown"), `/list-agents`, `/stickers`, `/copy`, `/export <file>`, `/cd <abs path>`, `/output-style`, `/reload-skills`, `/reload-plugins` |
| T | 23 + `/add-dir` outside the cwd | `/usage`, `/cost`, `/stats`, `/status`, `/help`, `/config`, `/mcp`, `/model`, `/effort`, `/memory`, `/permissions`, `/hooks`, `/skills`, `/tasks`, `/theme`, `/rewind`, `/changelog`, `/goal`, `/powerup`, `/ide`, `/mobile`, `/passes`, `/autocompact` |
| N | 3 | `/notifications` (unknown in this version), `/privacy-settings` (needs a subscription; this session uses a token), `/skill-doctor` (unavailable with DISABLE_TELEMETRY) |
| R-model | 28 rows + 246 skills | bundled skills and workflows (docs), every skill (a prompt for the model) |
| X | 11 | `/exit` (observed: detaches, agent view), `/clear` (observed: new session id), `/background`, `/stop`, `/fork`, `/branch`, `/resume`, `/teleport`, `/restart`, `/remote-control`, `/desktop` |
| not executed | 26 `T?` + 41 `?` | docs only (account, browser, settings writes, cost) |

How the panel detects class T without reading the screen: `claude agents --json` shows `status: "waiting"`, `waitingFor: "dialog open"` **183 ms** after `/status` was pasted, and `idle` **79 ms** after Esc from the panel (`p4b.js`). The dialog text does reach the hidden terminal's output (checked with the proposed `onDidWriteTerminalData` API, spike only). N leaves no transcript record and no dialog: the only trace is the TUI notice line.

### 4.3 `/add-dir` and `/cd` (coordinator request)

Session `famspike-io-4`, sent through the hidden-terminal path, folders created under the scratch folder (`logs/` and `p4c.js`).

| Question | `/add-dir <absolute path>` | `/cd <absolute path>` |
|---|---|---|
| Runs by paste alone? | **Depends on the path.** A folder inside the session cwd: yes, no prompt ("is inside the current working directory; loading its skills, commands, and agents for this session"). A folder **outside** the cwd: opens the dialog **"Add directory to workspace"** (`waiting` / `dialog open`) with 1 "Yes, for this session", 2 "Yes, and remember this directory", 3 "No". | **Yes**, no dialog, even for a path with spaces (unquoted works). A missing folder prints "Couldn't find a directory at ..." and changes nothing |
| Keys that finish the prompt | **Enter** selects option 1 (the default; the record shows "for this session"). Never send 2 (it persists the folder) | none needed |
| When is the transcript written? | After the dialog resolves (timestamp = Enter), not at paste time | at once |
| Transcript records | Three `user` records per command: (1) `isMeta: true`, `rowSource: "harness"`, text `<local-command-caveat>...`; (2) `rowSource: "local"`, text `<command-name>/add-dir</command-name> <command-message>add-dir</command-message> <command-args>PATH</command-args>`; (3) `rowSource: "local"`, text `<local-command-stdout>Added PATH as a working directory for this session ...</local-command-stdout>` (ANSI bold codes inside). Failure or a no-op has a different stdout text; **no** structured field lists the folders at that moment | Success: a `{"type":"relocated","sessionId":...,"relocatedCwd":PATH}` record, then two `system` records with `subtype: "local_command"` (`<command-name>/cd</command-name>...` and `<local-command-stdout>Moved to PATH</local-command-stdout>`), and later a model-visible `user` record "The session's working directory has changed to PATH (via /cd)". Failure: three `user` records like `/add-dir` with "Couldn't find a directory at ..." and **no** `relocated` record |
| Authoritative folder state | On the **next model turn** the transcript gets an `attachment` of type `environment` whose `snapshot.additionalWorkingDirectories` lists the added folders (the inside-cwd one is not in it) and `snapshot.workingDirectory`. Until then the panel derives them from the command records or from a stored list | `claude agents --json` `cwd` |
| `agents --json` shows the new cwd? | not applicable (cwd unchanged) | **Yes**, `cwd` was the new folder when first sampled (3 s after the paste; finer timing not measured) |
| Does the transcript file move? | no | **Yes.** The whole file moves to the new project folder (`...scratch-cd-target/<sessionId>.jsonl`, 85 records at the time); the old path no longer exists. A tail keyed on the old path breaks. After the move the session id is unchanged |

Panel consequences: a header button should (1) use `showOpenDialog` for the path and validate it (existing absolute directory, no control characters; same sanitiser as the composer); (2) after `/add-dir`, watch `agents --json` and if `dialog open` appears show a panel confirm "Add this folder for this session?" and send Enter on yes, Esc on no (this is the one T step that needs no terminal reveal); (3) after `/cd`, re-resolve the transcript by session id (new project folder) before the next read; the existing Projects scan (`projects.js`) already finds a transcript by id.

## 5. Rules for the input channel (recommendation)

| # | Rule | Reason |
|---|---|---|
| 1 | Create the hidden terminal lazily on first send; wait **≥ 1 s**, then send; confirm the user record appears within 1.5 s, else send Ctrl+U and resend once | S1: early input is lost silently |
| 2 | One write: `ESC[200~` + sanitised text + `ESC[201~` + CR. Sanitiser: remove C0 and C1 and DEL except LF and TAB (also removes ESC, so the paste cannot be closed early) | P1b: exact for text, unicode and an injection attempt |
| 3 | Stop = **Esc**, never Ctrl+C. Confirm by the interrupt record or `agents --json` leaving `busy`; resend Esc once after 1 s | S3, and 1 unexplained miss in 8 Esc |
| 4 | Before a paste, if the last user record has no reply and no interrupt record, send Ctrl+U first | S2 |
| 5 | Never send `/exit`, `/quit`, Left arrow, Ctrl+Z, Ctrl+D, or Ctrl+C when idle. Send only slash names found in the session list, and check the `command-name` of the resulting record | S3, S4, S8 |
| 6 | Resolve the transcript by `sessionId` from `agents --json` on every read after `/clear` or `/cd`; tail by path with offset commit at the last newline | C2, `/cd` move |
| 7 | Class T: poll `agents --json` for `waitingFor: "dialog open"`; close with Esc, or reveal the terminal for the step (DV-3) | P4 |

## 6. Open risks

| # | Risk | Options | Recommendation |
|---|---|---|---|
| R1 | A hidden terminal that was detached by the user (or by a bug) shows agent view; the next paste starts a **new session** | (a) Never keep a terminal across idle: attach for a send burst, dispose when idle (cost: about 1 s settle per burst, no TUI continuity); (b) keep it and detect a stale client through the proposed data event (not stable API) or through process-tree polling; (c) keep it and accept the risk | **(a)** for the first release: stateless, matches "the panel never owns the session", removes S1, S2 and S4 together; revisit if the 1 s settle hurts |
| R2 | Shared composer draft (C1): the panel's message carries another client's half-typed draft | (a) Ctrl+U before every paste (also erases the human's draft); (b) accept; (c) read-only panel when another client is attached | **(b)** with a visible "typed elsewhere" notice later; Ctrl+U only in rule 4, because wiping a human's draft is worse |
| R3 | macOS and Windows unverified | (a) run `ci-check/` on the 3 OS before E4; (b) rely on the plan's fallback | **(a)**, about 0.25 day to wire into CI |
| R4 | pty size arbitration with several clients, and `terminal.show()` on a `hideFromUser` terminal (DV-3 reveal) not tested; no visual check was possible headless | (a) a CDP screenshot test in the e2e harness; (b) use a normal (not hidden) terminal for the T step | **(a)**, 0.25 day |
| R5 | The list route spawns the owner's hooks and MCP servers (8.5 s) and does not reproduce flags of a running session | cache per cwd and refresh on demand; add `--bare` (skips hooks, but also skills) | cache per cwd; no `--bare` |
| R6 | `terminal_slash_commands` and the `waitingFor` values come from observed output; the `waitingFor` values are documented, the field is not | treat the field as optional | optional |

## 7. Safety record

| Item | State |
|---|---|
| Sessions I created (all `--bg --model haiku`) | `famspike-io-1` `2a13c6a0`, `famspike-io-2` `decc3281`, `famspike-io-3` `1c5ac099`, `famspike-io-4` `4624d2c4`. All four stopped and removed (`claude stop`, `claude rm`, names verified first); `claude agents --json --all` lists none |
| Other sessions | Never attached, forked, resumed, renamed, stopped or removed. Of the 8 baseline background sessions (`logs/baseline-agents.json`), ids and names are unchanged; **`f77d63fa` went from blocked to stopped during the run, not by me** |
| Not a background session | P4 list used 2 ephemeral `claude -p` runs with `--no-session-persistence` (no transcript, no row) |
| Global config | Not touched. The only config-writing commands I avoided were `/config` values, `/model` choices, `/autocompact`, `/auto-mode-setup`, `/theme` (only opened and closed with Esc; Esc closed them; I did not diff the settings files, which is unverified) |
| Side files | `scratch/spike-export.txt` (from `/export`); the CLI's own `/tmp/claude-1000/response.md` (from `/copy`); a python venv with `pyte` in `venv/` (screen rendering of the spike, not a project dependency); 59 MB of VS Code user-data under `run/` |
| Processes | Both VS Code windows (process groups killed with TERM, checked with `kill -0`), tmux server (none), all driver scripts: none running. Another agent's VS Code instance and its `spike/render` folder in the worktree are not mine and were left alone |
| Repository | No tracked file changed; nothing committed or pushed. `git status` of the worktree shows only `node_modules` and the other agent's `spike/` |
| Tooling note | The PostToolUse security hook warned about `child_process.exec` in `p2.js` (a fixed argument in a throwaway script); not changed |

## 8. Sources

- https://code.claude.com/docs/en/cli-reference (2026-12-22): `--bg`, `attach`, `logs`, `stop`, `rm`, `agents --json`.
- https://code.claude.com/docs/en/agent-view.md (2026-12-22): attach, detach keys, `agents --json` fields and `waitingFor`; **it does not say whether several clients may attach**: measured in P2.
- https://code.claude.com/docs/en/interactive-mode.md (2026-12-22): Ctrl+C, Esc, Ctrl+U behaviour.
- https://code.claude.com/docs/en/commands.md (2026-12-22): the 131-row command table.
- https://code.claude.com/docs/en/agent-sdk/slash-commands.md (2026-12-22): `system/init` `slash_commands`, commands without a model turn.
- Claude Code's own code, bundle and the Anthropic VS Code extension were not opened. The CLI was observed only through its documented commands, its stdout, the transcript files of my own sessions and the terminal screen.
