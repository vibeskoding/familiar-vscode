# Spike: every CLI confirmation, and whether the Familiar chat can answer it

Run 2026-12-22 15:00 +07:00 (08:00Z), Claude Code CLI 2.1.348, `--model haiku`, Linux, tmux 3.x, Python 3 pty. Reads the latest
`origin/feat/panel-int` (`9889d05`) through a read-only worktree. Owner requirement (2026-12-22): **all approvals and all of the CLI's
confirmations must be answerable in the Familiar chat.** Plan that uses this report: [`../plan-e5b.md`](../plan-e5b.md).

## 1. Verdict

| Question | Answer |
|---|---|
| Can every confirmation be answered in the chat today? | **No.** Only permission, question and plan requests of sessions that Familiar started (own `--settings`) and whose tab is open have a card (`src/vscode/panel-cards.js:176`, `noticeOf`). Everything else says "Approvals for this session appear in the terminal" (`src/core/card-copy.js:57`) or "Answer it in the terminal first" (`src/core/composer-copy.js:84`). |
| Does a user-scope hook reach sessions Familiar did not start? | **Yes, observed.** A `PermissionRequest` hook written to the user settings **after** a bg session had started fired in that running session (1 hit), and in a new interactive `claude` started from a terminal (2nd hit). See E11. |
| Does the waiting state say enough to build a card? | **Partly.** `agents --json` gives the kind only (`waitingFor`). The job file gives one line (`needs`). The full tool input is in the transcript (pending `tool_use`). Dialog text of a non-tool dialog exists only on the terminal. See E1, E12. |
| Can the panel read the dialog text? | **Not through a stable VS Code API.** `claude logs <id>` (documented) prints the recent raw terminal stream without attaching; two quick renderers (pyte, a 60-line one) gave garbled screens at guessed sizes, so a reliable reader is **unproven** (E13). Proposed API `onDidWriteTerminalData` cannot be published (E14). |
| Are key frames safe to send blind? | **No.** Option numbers move between dialogs: plan dialog option 1 is "Yes, and use auto mode" (E4); tool-permission option 2 and 3 change with context (E1, E9). Only **Esc** (never grants) and, for tool-permission dialogs, **`1`** (Yes, 3 of 3 observed) were stable. |
| A stale key is not inert | `1` sent to an idle session lands in the composer as a draft (E10). |

## 2. Method and safety record

| Item | State |
|---|---|
| Isolation | Temporary `HOME` and `XDG_*` under `.cache/20261222_confirm/home`; `CLAUDE_*` session markers stripped; auth through the env token already in the environment (never printed). `claude agents --json --all` in that HOME listed `[]` at the start, so the owner's sessions were not visible and not touched. One private tmux server `-L famspike-confirm`. |
| Sessions | 10 haiku bg sessions `famspike-confirm-1..11` (ids in `.cache/20261222_confirm/logs/sessions.log`; id `606f3e25` was started without a log line). All 10 stopped and removed with `claude stop` / `claude rm`; `claude agents --json --all` in the temp HOME returns `[]`; tmux server gone. |
| Side effect found and cleaned | Session 4 (a `Write` test): the model called EnterWorktree and created a git worktree `.claude/worktrees/w1-scratch-file` and branch `worktree-w1-scratch-file` **in the owner's repo**. `claude rm 8d7666e5` removed both; checked with `git worktree list` (0 entries) and `git branch --list 'worktree-w1*'` (none). From then on the temp HOME carried `{"worktree":{"bgIsolation":"none"}}`. Lesson for tests: always set `worktree.bgIsolation: none` (SPK-P3 did; this run did not at first). |
| Not run | `claude` was not run against the owner's HOME. The official extension's code, bundle and paths were not opened. |
| Daemon note | The owner's supervisor processes under `/tmp/cc-daemon-1000/f9dac3bd` (pid 3241980 and its spares) are the owner's; the temp HOME had its own transient daemon that is gone (`/tmp/cc-daemon-1000` holds only the owner's hash dir). That none of the spares was spawned for my runs is **unverified**. |
| Scratch | `.cache/20261222_confirm/` (git-ignored): `lib.sh`, `keyflow.py`, `minivt.py`, `render_last.py`, `logs/*` (pane captures named below). |

## 3. Evidence

All pane captures are `tmux capture-pane -p` of a real `claude attach <id>` or `claude` terminal; files are in
`.cache/20261222_confirm/logs/`.

### E1. Tool permission (Bash), no hook, `--bg --permission-mode default`

`claude --bg --name famspike-confirm-1 --model haiku --permission-mode default "Use the Bash tool to run exactly: echo famspike-hello > out1.txt ..."`

```
$ claude agents --json --all
{ "pid": 759394, "id": "00f7c516", "kind": "background", "sessionId": "00f7c516-2148-...", "name": "famspike-confirm-1",
  "status": "waiting", "waitingFor": "permission prompt", "state": "blocked" }
```

The row has **no** detail field. The CLI's own job file `jobs/00f7c516/state.json` (undocumented; `src/core/model.js:178` already reads
`needs`) holds one line: `"needs": "approve Bash: echo famspike-hello > out1.txt"`, `"detail": "Writing famspike-hello into out1.txt ..."`,
`"tempo": "blocked"`. Pane (`e1-bash-perm-pane.txt`):

```
 Bash command
 Write famspike-hello into out1.txt in the current directory
 echo famspike-hello > out1.txt
 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and always allow access to <cwd> from this project
   3. Yes, and switch to auto mode · auto mode handles these prompts for you
   4. No
 tab to amend · esc to cancel
```

Key `1` (one byte, no Enter) answered it: pane returned to the working line, `out1.txt` was written, row went `working/busy`.
Esc (session 8, `e-sandbox-pane.txt` context) gave "Did not run 1 call" and "Interrupted · What should Claude do instead?", row `working/idle`.

### E2. Question (AskUserQuestion), no hook (session 2)

Row `blocked / waiting / "input needed"`. Pane: `1. Alpha`, `2. Beta`, `3. Type something else`, footer "↑/↓ to navigate · enter to select · esc to cancel".
Key `2` selected Beta at once; transcript line "Answered Claude's questions ... → Beta". Multi-select and the free-text option: **not tested**.

### E3. Plan approval (ExitPlanMode), `--permission-mode plan` (session 3)

Row `blocked / waiting / "permission prompt"` (**not** `input needed`). Pane (`e-plan-pane.txt`): the plan text, then
`1. Yes, and use auto mode`, `2. Yes, manually approve edits`, `3. Tell Claude what to change`. **Option 1 grants auto mode.** Esc rejected the
plan: the session returned to plan mode, row `working/idle`. Digit keys on this dialog: not tested.

### E4. Edit approval (Write) (session 4, `e-w-pane.txt`)

Same row kind (`permission prompt`). Pane: `Do you want to create w1.txt?` with `1. Yes`, `2. Yes, and switch to accept edits ...`, `3. No`. Here option 3 is No, not 4.

### E5. MCP project server approval (session 5, `.mcp.json` in the cwd)

Row (`e7-mcp-row.json`): `{"state":"blocked", ...}` with **no `status`, no `waitingFor`, no `pid`**. Pane (`e-mcp-pane.txt`):
"New MCP server found in this project: famspike-dummy", then three **unnumbered** options (`Use this MCP server`, `Use this and all future MCP servers in
this project`, `Continue without using this MCP server` as default), footer "enter to confirm · esc to reject". Key `1` did nothing; Enter took the default
(continue without), session answered "ready". Whether the dialog also exists with no client attached: **unverified**. Docs:
https://code.claude.com/docs/en/mcp.md (read 2026-12-22), "Project scope".

### E6. Workspace trust

| Case | Observation |
|---|---|
| Interactive `claude` in an untrusted folder inside a repo (fresh HOME) | Dialog "Accessing workspace ... This repository holds your home folder. Saying yes trusts every folder in it" with `❯ No, exit` (default) and `Yes, I trust this folder and its repository`. Down then Enter trusted it (`01-first-run-trust.txt`). Default Enter **exits**. |
| `claude --bg` in an untrusted git folder | **Refused at start**, no row: `Workspace not trusted. Run `claude` in <dir> once and accept the trust prompt, then retry.` |
| Fresh HOME first start | Theme picker, then "Security notes ... Press Enter to continue", then the trust dialog, then a notice "Auto mode is now Claude Code's default permission mode". |

### E7. Other session-start dialogs (interactive, `byp`, `key`)

`--dangerously-skip-permissions`: "WARNING: Claude Code running in Bypass Permissions mode ...", `❯ No, exit` / `Yes, I accept` (`e-byp-pane.txt`).
`ANTHROPIC_API_KEY` set: "Detected a custom API key in your environment ... Do you want to use this API key?" `Yes` / `❯ No (recommended)` (`e-key-pane.txt`).
In both, the default is the safe option and Down selects the risky one.

### E8. Rewind dialog

`/rewind` typed in an attached idle session: "Rewind / Restore the code and/or conversation to the point before…", a list, footer "↑/↓ to navigate · enter to continue · esc to cancel"
(`e-rewind-pane.txt`). Esc closed it. Row `dialog open`: classified in SPK-P4 (`spikes/io/p4-classification.md`, `/rewind` T); not re-read here.

### E9. A permission prompt with a warning line (session 8, `sandbox.enabled: true`)

The sandbox request kind did **not** appear: the Bash `curl` produced an ordinary `permission prompt` with an extra line "A variable in this command
can't be checked before it runs" and options `1. Yes`, `2. Yes, and switch to auto mode`, `3. No`. So option 2 is **auto mode** here, a context-dependent grant.
`sandbox request` and `worker request` (docs) are **unverified**.

### E10. Stale or double key

| Trial | Result |
|---|---|
| Session 9, two Bash calls in one message. `1` answered prompt 1; a second `1` 120 ms later did **not** answer prompt 2 (`a2.txt` absent, `e-double-mid.txt`); a third `1` did | One trial: consistent with an input guard after a dialog change; **not** a safe assumption. Prompt 2 was a different command the user had not seen. |
| `1` sent to an idle session (606f3e25, `e-stale-digit-idle.txt`) | The composer shows `❯ 1`: a stale key becomes a **draft** (and the next send would be prefixed by it: SPK-P2 C1). |
| Key frame through a pty, the panel's way (`keyflow.py`): attach, wait 400 ms, write `1` | Effect (file written) 25 ms after the write: `first_output_ms 45 wrote_ms 404 effect_ms 429` (`keyflow-1.txt`). |

### E11. Hook coverage of sessions Familiar did not start

Hook written to the temp HOME's **user** settings (`{"hooks":{"PermissionRequest":[...exec form, appends a timestamp...]}}`) **after** bg session 11 had started:

| Session | Result |
|---|---|
| Session 11 (bg, started before the edit), prompted to run Bash | Hook fired: `hook-fired.log` 1 line. |
| New interactive `claude` in tmux (a session "opened from a terminal") | Hook fired: 2 lines. |
| The vendor's panel | **Unverified** (the extension was not opened and not run); it runs the same CLI, so user settings should apply. |

So SPK-P3's open question Q-SCOPE (user-scope pickup) is answered for CLI 2.1.348: a consented user-scope hook reaches running and terminal sessions.
It does **not** help a prompt that is already open when the hook is written (hooks run when the prompt starts).

### E12. What the waiting state carries

| Source | Carries | Missing |
|---|---|---|
| `claude agents --json` (documented: https://code.claude.com/docs/en/agent-view.md, read 2026-12-22) | `state`, `status`, `waitingFor` in {`permission prompt`, `input needed`, `sandbox request`, `worker request`, `dialog open`}; 60 to 190 ms per call (3 runs, `agents-latency.txt`) | Any detail of the request. MCP approval (E5) has no `waitingFor` at all. |
| Job file `jobs/<id>/state.json` (undocumented) | `needs` one line "approve Bash: <first line of the command>", `tempo: blocked` | Full input; multi-line input is cut to one line; not a contract. |
| Transcript tail (our reader) | The pending `tool_use` (name, id, full input) before its `tool_result` | Which dialog options exist; whether the CLI actually shows a prompt (auto-approved calls look the same). `src/core/transcript-items.js:221` already treats "no result yet" as waiting for plans. |
| Hook `PermissionRequest` | Full `tool_input`, `permission_suggestions`, mode, **and a layout-independent answer** (`allow`/`deny` JSON) | Only exists if the hook was installed for that session and a lease was held (SPK-P3). |

The agents doc says replying from agent view "doesn't answer" a permission prompt, a sandbox prompt or an MCP dialog: "attach ... answer the dialog in the full session"
(same page). So the CLI itself offers no non-terminal answer route except hooks.

### E13. Reading the dialog from `claude logs`

`claude logs <id|name>` is documented ("Print the background session's recent terminal output"). It printed 11.7 KB for the question session without attaching, as a raw VT stream
(a diff-rendered sequence of frames at several widths: the bg pty is 200x50, attached clients resize it). The dialog text is in it ("1. Alpha", "esc to cancel"). Rendering:

| Renderer | Result |
|---|---|
| pyte (Python), last frame, 140, 94, 190 columns | Option lines and footer words interleaved and wrapped wrongly (`e2-question-logs-render.txt`). |
| `minivt.py` (60 lines: CUP, CHA, CUU/CUD/CUF/CUB, EL, ED), 140 and 200 columns (`e2-question-logs-minivt.txt`) | Header and the first option correct, the rest garbled (`toynavigateh·nentereto...`). |

Conclusion: the text is present, but a correct screen needs a real terminal emulator and the right size. **Unproven**; a spike (S-VT in the plan) decides.
A browser or `@xterm/headless` emulator was not tried.

### E14. Other reading routes

| Route | Verdict |
|---|---|
| `onDidWriteTerminalData` on a hidden terminal | Proposed API; VS Code: "you should not publish extensions using the proposed API on the Marketplace" (https://code.visualstudio.com/api/advanced-topics/using-proposed-api, read 2026-12-22). Not usable. |
| `claude attach` with pipes, no pty | Prints "Attaching…" and exits (observed): needs a tty. |
| Own pty (`script`, python `pty`, `node-pty`) | `script` flags differ on macOS and there is none on Windows; `node-pty` is a native module (the plan forbids it). Not recommended. |
| Transcript only | Gives the request, not the dialog options. |

### E15. Auth, update and other prompts

| Case | Observation |
|---|---|
| Invalid token, interactive | No dialog: `401 invalid or expired access token · retrying in 1s · attempt 4/10` on the working line (`e-badtoken-pane.txt`). |
| Invalid token, `--bg` | Not reproduced: the bg daemon used its own valid credential (`famspike-confirm-7` finished `done`). |
| Expired login (docs) | State `blocked`: "an error only you can clear such as an expired login" (agent-view.md, 2026-12-22); the fix is `/login`, a browser flow (**unverified** on the real CLI). |
| Updates (docs) | Background auto-update, no prompt; with `CLAUDE_CODE_PACKAGE_MANAGER_AUTO_UPDATE=1` a "restart prompt on success" (https://code.claude.com/docs/en/setup.md, read 2026-12-22). Not observed. |
| MCP elicitation / OAuth (docs) | `elicitation/create` "reaches a person in interactive terminal sessions"; OAuth through `/mcp` and a browser (mcp.md, 2026-12-22). Not observed. |

## 4. Inventory

Panel today = the code on `origin/feat/panel-int` (`9889d05`). "Chat" = answerable in a Familiar card. "Hook" = needs the hook to be present for the session. Status: **O** observed here, **P** from SPK-P3/P4, **D** docs only, **U** unverified.

| # | Case | Waiting signal | Dialog and keys that answer it | Panel today | Chat today | Proposed route (see plan §3) |
|---|---|---|---|---|---|---|
| 1 | Tool permission (Bash, Write, Edit, MCP tool, any) | `permission prompt` (O) | 1 Yes, 2 and 3 vary (E1, E9), last No; Esc = deny and interrupt (O) | Card via hook, panel-started session with an open tab (`panel-cards.js:176`); else terminal line | Partly | **H** hook everywhere; **K** key answer when no hook request exists |
| 2 | Question (AskUserQuestion) | `input needed` (O) | digit n selects option n; last = free text; Esc cancels (O); multi-select U | Card via hook, same limits | Partly | H; K with label-verified digit |
| 3 | Plan approval (ExitPlanMode) | `permission prompt` (O) | 1 auto mode, 2 manual edits, 3 feedback; Esc rejects (O) | Card via hook, same limits | Partly | H; K only Esc ("Keep planning") unless label-verified |
| 4 | Sandbox request | `sandbox request` (D) | not reproduced (U) | None | No | H if `PermissionRequest` fires for it (U, spike S-SBX); else D |
| 5 | Worker request | `worker request` (D) | U | None | No | Same as 4 |
| 6 | MCP server input request (elicitation) | `input needed` (D) | U | None | No | D after S-VT; else documented limit |
| 7 | Dialog of an interactive command (23 T commands) | `dialog open` (P) | Esc closes (P); content varies | Terminal step (DV-3); `/add-dir` outside cwd answered by Enter (`input-channel.js:11`) | `/add-dir` only | **D** read-only mirror + Close (Esc); the commands the panel already has natively stay native |
| 8 | Workspace trust (interactive) | none: dialog before the session exists (O) | default `No, exit`; Down + Enter = yes (O) | Not handled | No | **P** setup card (owner decision O-3) |
| 9 | `--bg` in an untrusted folder | none: start refused with a message (O) | n/a | Start fails | No | P: detect the message, show the setup card |
| 10 | MCP project server approval | `state: blocked`, no `waitingFor`, no pid (O) | 3 unnumbered options, default = continue without; Enter = default; digit ignored (O) | Not handled | No | D (arrow keys need a reader); Esc = reject always available |
| 11 | Session without the hook (terminal, vendor panel, `--bg` from elsewhere) | as 1 to 3 | as 1 to 3 | Terminal line | No | **H2** consented user-scope hook (live pickup, E11); K for sessions that predate it |
| 12 | After a reload or a closed tab | hook falls open at lease end (SPK-P3 §4); prompt stays in the terminal; row still `waiting` | as 1 to 3 | Page rebuilt: card gone, line "appear in the terminal" | No | H3 window-level lease and patient hook; K for the leftover |
| 13 | `--bg` session | as 1 to 3 (E1 to E4 were bg) | as 1 to 3 | As 11 unless Familiar started it | Partly | as 11 |
| 14 | Rewind dialog | `dialog open` (P) | list, ↑/↓, Enter continue, Esc cancel (O) | Terminal step with Esc Esc frame (`input-frames.js` REWIND) | No | D mirror; Enter/↑↓ frames after S-VT; Esc always |
| 15 | Login or auth expiry | `blocked` (D); 401 retry line (O, interactive) | `/login` browser wizard (D) | None | No | P setup card: show the state and run `/login` in a setup terminal (owner decision O-3) |
| 16 | Update prompts | none (D) | restart prompt only with package-manager auto-update (D) | None | n/a | None needed: no CLI blocking prompt exists |
| 17 | Bypass-permissions warning | before the session (O) | default `No, exit` (O) | Not started by the panel | n/a | P if the panel ever starts with that flag; today it does not |
| 18 | Custom API key prompt | before the session (O) | default `No (recommended)` (O) | Not handled | No | P (setup card) |
| 19 | First-run onboarding (theme, notes) | before the session (O) | Enter | Not handled | No | P (only on a machine that never ran the CLI) |
| 20 | "What should Claude do instead?" after a refusal | none: it is the composer (O) | text | Composer | Yes | none |
| 21 | Hook or request too large, malformed question | n/a (our limit) | n/a | `terminalOnly` card, "answer in the terminal" (`card-model.js:162`) | No | **L** answerable large card (plan B6) |
| 22 | Hung prompt (the CLI ignores the answer) | row stays `waiting` | n/a | Card "Not sent" after 10 s (`panel-cards.js:SEND_TIMEOUT_MS`) | Hook route yes | keep; K route gets verify and re-preflight |
| 23 | Resume or compaction confirmations, `/login` variants, `/install-github-app` and the other 26 `T?` and 41 `?` commands of SPK-P4 | U | U | Terminal step | No | Classify in the plan's spike S-DLG (docs plus a sample run) |

Count: the docs list **5** `waitingFor` values (agent-view.md); the listing adds `blocked` with no `waitingFor` (MCP approval, E5) and the normal `blocked`+`idle` rest state, which is not waiting for an answer (`input-channel.js:58`). That is the "7" kinds the panel must tell apart.

## 5. Unverified, with the cheapest way to resolve

| Item | How to resolve |
|---|---|
| `sandbox request`, `worker request`, MCP elicitation rows and dialogs | Sample run with `sandbox.enabled` and a network-denied command; an MCP server that calls `elicitation/create` (0.5 d, S-SBX) |
| Does `PermissionRequest` fire for sandbox and worker requests | Same run with the hook (0.25 d) |
| Multi-select, several questions, "Type something else" key path | Driver in the E5b tests, real CLI leg |
| Digits on the plan dialog; plan dialog layout in `default` mode | Real CLI leg; golden captures per CLI version |
| MCP dialog with no attached client | Bg session with `.mcp.json`, watch the row without attaching |
| Vendor panel session and the user-scope hook | Owner's VS Code with Familiar in the dev host; no code of the extension is read |
| macOS and Windows | CI check of SPK-P1 (`ci-check`), extended with the key frames |
| A correct screen from `claude logs` | Spike S-VT (plan §6) |

## 6. Commands (to reproduce)

```
. .cache/20261222_confirm/lib.sh               # fenv, fcc, tstart, show, snap, bgstart
bgstart 1 $C/scratch/a "Use the Bash tool to run exactly: echo famspike-hello > out1.txt . Then say done." --permission-mode default
fcc agents --json --all
tstart at1 $C/scratch/a claude attach 00f7c516 ; show at1 20 ; T send-keys -t at1 1
fcc logs 73d8cfcf > logs/logs-73d8cfcf.raw ; python3 minivt.py logs/logs-73d8cfcf.raw 50 140
cd scratch/a && fenv /usr/bin/python3 ../../keyflow.py <jobId> 1 0.4 <file>
```

## 7. Sources (read 2026-12-22)

- https://code.claude.com/docs/en/agent-view.md: `waitingFor` values, `state`, replying versus answering a dialog, `claude logs` and `attach`.
- https://code.claude.com/docs/en/mcp.md: project server approval, elicitation, OAuth.
- https://code.claude.com/docs/en/setup.md: updates.
- https://code.claude.com/docs/en/interactive-mode.md: keys (fetched, long; only used for the key list already in SPK-P1).
- https://code.visualstudio.com/api/advanced-topics/using-proposed-api: proposed APIs and the Marketplace.
- Earlier spikes: `spikes/cards/REPORT.md` (SPK-P3), `spikes/io/REPORT.md` and `p4-classification.md` (SPK-P1, P2, P4).
- Not opened: Claude Code's code, the official VS Code extension, `~/Downloads/my-prev-ext`, `~/Downloads/anthropic.claude-code-*.vsix`.
