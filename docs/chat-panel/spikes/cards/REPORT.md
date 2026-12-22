# SPK-P3 report: approvals, questions and plan review as panel cards through Claude Code hooks

Run 2026-12-22 (+07:00), Claude Code CLI 2.1.348, `--model haiku`, VS Code 1.151.1 (headless), Node 24. Throwaway code in `tools/`; the verdict is the product.
Owner of the spike: build side (`panel-spike-cards`).

## 1. Verdict

| Card type | Verdict | Evidence (hook request to session proceeding, panel answers with 0 ms think time) |
|---|---|---|
| Permission request (Bash, Write) | **PASS** | 10/10 headless-driver trials p50 71 ms, p95 110 ms, max 174 ms; 10/10 in the headless VS Code webview leg (3 Bash + 2 Write) max 181 ms |
| Question (AskUserQuestion) | **PASS** | 10/10 p50 48 ms, max 60 ms; answer "Beta" (the second option, not the default) reached the model 10/10 (transcript result `"...="Beta"`, final reply `Beta`); webview leg 3/3 max 76 ms |
| Plan review (ExitPlanMode) | **PASS** | 5/5 p50 42 ms, max 44 ms; approve and a follow-up Write card both work; "Keep planning" with feedback works 2/2 (the model replanned, second ExitPlanMode card appeared); webview leg 2/2 max 163 ms |
| Terminal prompt clears | **PASS** | With `claude attach` in a tmux pane showing the dialog (dialog visible 116 ms p50 after attach), the panel decision removed the dialog in p50 64 ms, max 78 ms (4/4: perm, 2 question, plan) and the session continued |
| Pass criterion "answered from outside the terminal within 2 s and the session proceeds" | **PASS with 10x to 40x margin** | Worst case 181 ms in every leg, including human-free webview click; a real user adds only their own think time |

Every number is the time with a simulated user answering instantly. The 2 s budget is therefore consumed only by the human.

## 2. What was built (throwaway, reusable ideas)

| File (all under `spikes/cards/tools/`) | Role |
|---|---|
| `hook.sh` | POSIX sh hook, derived from familiar-mobile architecture section 5: lease check first, payload to `req/<id>.json` (tee into sha256), poll `dec/<id>` and `cancel/<id>` every 50 ms, lease re-check once a second, TERM trap, every error path exit 0 with no output. State events only append a metadata line. |
| `cards.js` | Extension-side logic with no `vscode` import: `classify`, `buildDecision`, `Spool` (fs.watch plus a 250 ms safety scan, lease writer, `events.jsonl` tail, atomic answer, cancel). Could move to `src/core` as is. |
| `mksettings.js`, `lib.js` | Per-session `--settings` file; start, list, stop, remove only our own `famspike-cards-*` sessions (guarded by `sessions.log`), tmux helper. |
| `run.js`, `term.js`, `lease.js`, `http.js` | Trial drivers (see section 4). |
| `vscode-leg/` | Headless VS Code 1.151.1 extension host: Spool in the host, real `WebviewPanel` with a CSP and nonce, card rendered in the DOM, a real DOM `click()` on the button, `postMessage` back, decision written. |

### Formats used

| Item | Value |
|---|---|
| Hook entry (exec form) | `{"type":"command","command":"/bin/sh","args":["<abs>/hook.sh","<Event>"],"timeout":W+15}`; events registered: `PermissionRequest` (blocking), `PostToolUse`, `SessionStart`, `Stop`, `Notification`, `PermissionDenied`, `PostToolUseFailure`, `Interrupt` (log only) |
| Settings delivery | `claude --bg --name famspike-cards-<id> --model haiku --setting-sources project,local --settings <file> "<prompt>"`; the file carries `permissions.defaultMode: default`, `worktree.bgIsolation: none`, `env` (`FAM_SPOOL`, `FAM_W`, `FAM_POLL`) and `hooks`. `--setting-sources project,local` kept the owner's user hooks and `bypassPermissions` default out of the test sessions. Nothing global or per-project of the owner was written. |
| Blocking event | `PermissionRequest` only. It fires for Bash, Write, `AskUserQuestion` and `ExitPlanMode` alike (no `PreToolUse`, which hides the terminal dialog while it waits: familiar-mobile SPK-01 criterion 1c). Matcher omitted (all tools). |
| Input payload (stdin) | `session_id, transcript_path, cwd, permission_mode, hook_event_name, tool_name, tool_input, prompt_id, model, effort, context_window`, plus `permission_suggestions` for Bash and Write (not for the two interactive tools). No `tool_use_id`. Samples: `logs/payload-samples.jsonl`. `ExitPlanMode.tool_input` = `{plan (markdown, 382 chars in the sample), planFilePath}`; `AskUserQuestion.tool_input` = `{questions:[{question, header, options:[{label, description}], multiSelect}]}` |
| Output (stdout, exit 0) | Permission allow: `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}`; deny: `...{"behavior":"deny","message":"..."}`; question: `behavior: allow` + `updatedInput = {...tool_input, answers:{"<question text>":"<label>"}}`; plan approve: `allow` + `updatedInput = tool_input` echoed; plan "keep planning": `deny` + `message`. Exit codes: always 0; no exit-2 use (not read as a decision on this event, docs read 2026-12-22). |
| Spool files | `lease` (expiry epoch s, rewritten every 5 s, lifetime 30 s), `req/<ts_ns>-<pid>.json` (raw stdin, present only while the hook waits), `dec/<id>` (tmp + rename), `cancel/<id>`, `events.jsonl` (`{v,t,id,pid,ev,what:request|end|state,reason:decided|cancelled|timeout|term|lease,session,tool,t0,sha256}`; no `tool_input`). |
| Card id | `<hook start ns>-<hook pid>` |

## 3. Timings

Panel simulator in Node (fs.watch + 250 ms scan), hook poll 50 ms, `think = 0`. All times ms.

| Stage | n | p50 | p95 | max |
|---|---|---|---|---|
| Hook start to card in the panel model (permission) | 10 | 12 | 18 | 25 |
| Hook start to card (question) | 10 | 14 | 20 | 23 |
| Hook start to card (plan) | 5 | 11 | 11 | 12 |
| Decision written to PostToolUse hook start (permission) | 10 | 56 | 89 | 147 |
| Decision written to PostToolUse (question) | 10 | 32 | 34 | 37 |
| Decision written to PostToolUse (plan) | 5 | 30 | 32 | 32 |
| Request to session proceeding (permission) | 10 | 71 | 110 | 174 |
| Request to session proceeding (question) | 10 | 48 | 55 | 60 |
| Request to session proceeding (plan) | 5 | 42 | 43 | 44 |
| Terminal: dialog visible after `claude attach` | 16 | 116 | 121 | 124 |
| Terminal: dialog gone after the decision file is written | 4 | 64 | 76 | 78 |
| Headless VS Code: hook start to card in host | 10 | 20 | 39 | 45 |
| Headless VS Code: host `postMessage` to webview received | 10 | 2 | 9 | 15 |
| Headless VS Code: webview click to host message | 10 | 2 | 4 | 6 |
| Headless VS Code: decision written to session proceeding | 10 | 101 | 129 | 129 |
| Headless VS Code: request to session proceeding | 10 | 131 | 164 | 181 |
| Hook with no fresh lease (fail-open cost, 60 runs, includes process spawn) | 60 | 9.9 | 12.7 | 13.5 |

Decision written to proceeding includes up to 50 ms hook poll granularity plus the hook's own PostToolUse process start (about 10 ms), so the real hook-to-tool time is slightly lower.

## 4. Races, failure paths and other trials

| Trial | n | Result |
|---|---|---|
| Panel answers while the terminal shows the dialog (`clear`) | 4 (perm, 2 question, plan) | dialog removed in 52-78 ms, session continues, 1 hook end `decided`, 0 double execution |
| User answers in the terminal first (Enter), panel cancels after seeing PostToolUse (`race`) | 7 (3 perm, 2 question, 2 plan) | the CLI does **not** cancel the waiting hook (same as familiar-mobile SPK-01 2b); panel sees PostToolUse and writes `cancel/<id>`: hook exits in 101-103 ms, reason `cancelled`; card removed from `req/`; a late decision written afterwards is ignored; 1 execution in 7/7 (the Bash counter file had exactly 1 line) |
| Terminal Enter and panel decision at the same instant (`raceboth`) | 5 perm | hook consumed the decision (`decided`), terminal Enter then arrived at a closed dialog; exactly 1 execution 5/5 |
| Terminal refuses (Esc, or option 4 "No") while the card is pending | 1 + 1 | The CLI emits an `Interrupt` event and sends TERM to the waiting hook itself (`end: term`); 0 executions; session returns to the composer "What should Claude do instead?". So a terminal refusal also resolves the card, from the `Interrupt` event or the removal of `req/<id>.json`. No `PermissionDenied` (auto-mode only) and no `PostToolUseFailure` fired. |
| Panel dies mid-card (lease not renewed) | 1 | hook noticed at the next lease check (5.4 s after start with a 5 s lease), reason `lease`, session `blocked` / `waitingFor: permission prompt`, normal terminal dialog stays, 0 executions |
| No answer for W (45 s) | 2 (plan trials, second card unanswered) | hook `timeout`, session `blocked`, normal dialog; fail-open confirmed |
| Plan approve with `updatedPermissions: [{type:"setMode", mode:"acceptEdits", destination:"session"}]` | 2 | accepted; the following Write ran with no card (1 card instead of 2) |
| Permission allow with `updatedPermissions: [{type:"addRules", rules:[{toolName:"Bash"}], behavior:"allow", destination:"session"}]` | 2 | accepted; the second Bash call ran with no card ("always allow for this session" is reachable from a card) |
| Variant B: documented `type: "http"` PermissionRequest hook to a loopback server | 2 | answer path works (51 ms to answer, response 200 with the same JSON). Terminal-first: the server saw no connection close for 3 s+ after the terminal answered, so there is no cancel signal either; connection refused is documented as a non-blocking error (fail-open). Needs a port known when settings are written. |

Sessions: 70 fresh sessions `famspike-cards-*` started, 70 removed with `claude rm` (5 stopped first: 2 after a driver timeout, 3 in the lease and http trials); 0 left in the scratch cwd (`claude agents --json --all --cwd .../scratch`). The list is `logs/sessions.log`.

## 5. What to reuse from familiar-mobile

| Reuse | How |
|---|---|
| Event choice: `PermissionRequest` for all three card types, never `PreToolUse` | Confirmed on VS Code side: dialog stays visible and clears on decision |
| `hook.sh` skeleton: lease first, drain stdin, fail-open, tee + sha256, TERM trap, cancel file | Reused as is; added a once-a-second lease re-check |
| Decision shapes (`fixtures/hook-decisions/*.json`) | Identical; `buildDecision` in `cards.js` produces them; payload and output fixtures can come from there |
| Spool, lease, `events.jsonl` (metadata only) | Same layout; the VS Code leg replaces SFTP with local files |
| Race rule "first writer wins; panel writes `cancel/<id>` when PostToolUse arrives" | Verified (7/7), 101-103 ms |
| Quirks from `reference-real-cli-spike-quirks.md`: strip `CLAUDE_*` markers, `--setting-sources project,local`, `bgIsolation: none`, one private tmux server per driver, `claude agents --json` for state | All applied; the trust dialog did not appear because the scratch folder is inside the already trusted familiar-vscode repo |

Not reused: the SSHSIG signature, host id and nonce check (phone only); the install/consent/backup/drift machinery (E5 task, unchanged).

## 6. Open risks and design questions

Each with options and one recommendation.

| Id | Risk or question | Options | Recommendation |
|---|---|---|---|
| Q-SIGN | A local decision is unsigned: any process of the same user can write `dec/<id>` and approve a tool call. | (a) 0700 dir, owner check, id bound to the stdin hash, no signature; (b) HMAC with a per-install secret kept in VS Code SecretStorage, verified by the hook (needs `openssl` in sh); (c) the mobile SSHSIG scheme with a local key | (a) for local, since a same-user process can already edit the hook or `settings.json`; keep SSHSIG only for the phone |
| Q-SCOPE | Which sessions get cards. Per-session `--settings` is proven, but covers only sessions Familiar starts. Sessions started elsewhere (Claude Code tab, terminal) need a user-scope hook; I did not edit any owner settings, so a user-scope hook picked up by a running session is **unverified** (familiar-mobile SPK-06 saw project-scope settings picked up live). | (a) per-session `--settings` for Familiar-started sessions only; (b) also a consented user-scope install (mobile 5.6); (c) a plugin with `--plugin-dir` | (a) for the first release of the panel, (b) as a later opt-in because mobile's install and drift code is needed anyway |
| R-MODE | Cards exist only when Claude Code would prompt. In `acceptEdits`, `auto`, `bypassPermissions` or with allow rules no `PermissionRequest` fires (mobile O5/O6, only `default` and `plan` tested here). The owner's own `defaultMode` is `bypassPermissions`, so on this workstation sessions never ask. | (a) document it and show "no approvals needed" from `permission_mode`; (b) test the other modes before E5 | (a) plus (b) in E5 |
| R-MULTI | Two VS Code windows (or window plus phone) on one spool both see a card; `rename` over `dec/<id>` lets a second writer overwrite the first before the hook's next 50 ms poll. | (a) first writer wins with `link(tmp, dec/<id>)` (fails if it exists); (b) lock file | (a) |
| R-STRAY | A terminal Enter that arrives just after a panel decision can answer the next dialog of the same session (raceboth showed the Enter lands on a closed dialog only because no second dialog followed). Inherent to terminals. | (a) accept and document; (b) panel shows "answered" state before enabling its own next card | (a) |
| R-WIN | `sleep 0.05` (fractional) is not POSIX; Windows needs Git Bash or another hook form; CI must pass on 3 OS. Not tested on macOS or Windows. | (a) the same sh hook with a Node fallback (`node hook.js`, fs.watch-free polling); (b) the `http` hook type (documented, no shell, needs a port); (c) Linux/macOS first | (a), a Node hook costs about 40 ms start but removes the shell dependency |
| R-HTTP | `http` hook is simpler (no files, no poll, 51 ms) but has no cancel signal, needs a fixed port in settings written ahead of time, and a dead extension means connection refused each request. | see R-WIN | Keep as option for a later iteration, not now |
| R-MULTIQ | Only single-question, single-select `AskUserQuestion` was driven. Multi-select (labels joined with commas per docs), up to 4 questions, and "Other" free text are untested. | Test in E5 with the same driver | Test in E5 |
| R-SUGG | `permission_suggestions` (add rule, set mode, add directories) is what the terminal turns into options 2 and 3; the card must map it to buttons and send the matching `updatedPermissions`. Verified `setMode` and `addRules` accepted; `addDirectories` not tried. | Spec side decides the buttons | Map suggestions one to one |
| R-VERSION | All numbers are CLI 2.1.348. Hook payload and decision shapes are documented, but behaviours (dialog stays visible, TERM on interrupt, no cancel on terminal answer) are observed, not documented. | A contract test in E9 with the real CLI, plus the fixtures | Add the contract test |
| R-PLANS | Plan-mode sessions write plan files to `~/.claude/plans/` (Claude Code's own behaviour). My 15 sessions left `plan-the-creation-of-*.md` there (1.7 kB total, dated 2026-12-22 01:55 to 02:08; names listed below). | Leave, or the owner trashes them | Leave; they are Claude Code's output, not ours |

Plan files created by my sessions (all in `~/.claude/plans/`): adaptive-comet, crystalline-adleman, curious-island, effervescent-puddle, fluttering-lark, frolicking-deer, imperative-kitten, iterative-quail, lively-feather, purrfect-dewdrop, rosy-kettle, snappy-teacup, snoopy-squid, vast-bumblebee, witty-elephant (each prefixed `plan-the-creation-of-`). A few may belong to `panel-spike-io` sessions running at the same time; I did not verify.

## 7. Deviations from the brief

| Item | What happened |
|---|---|
| Plan review sessions start with `--permission-mode plan` | `ExitPlanMode` is only offered in plan mode; every other session ran in `default`. |
| Scratch folder is inside the already trusted familiar-vscode repo | No trust dialog; `~/.claude.json` was not edited by me. Claude Code itself keeps writing its own state there for any session. |
| `rm -f` used once | I deleted my own file `scratch/bench/events.jsonl` (a benchmark byproduct) with `rm -f` instead of moving it to `trash/`. Nothing else was deleted; scratch files remain in `.cache/`. |
| Spool lives in `scratch/spool-*`, not `$XDG_RUNTIME_DIR` | Spike only; the production location is a design item (Windows has no `XDG_RUNTIME_DIR`). |
| A leftover tmux server and two sessions after a `timeout` killed a driver | I stopped and removed exactly those two (ids 36b0ad1e, 44f2a900, both `famspike-cards-*`); the tmux servers had already exited. |

## 8. Commands (to reproduce)

```
cd .cache/20261222_chat-panel/spikes/cards
nice -n 10 node tools/run.js perm 10 perm 0        # also deny, question, plan, planreject, perm2 (SPK_UP='[...]' for updatedPermissions)
nice -n 10 node tools/term.js clear|race|raceboth|rejectterm perm|question|plan <N> <label>
nice -n 10 node tools/lease.js
nice -n 10 node tools/http.js answer|terminal
env -u DISPLAY -u WAYLAND_DISPLAY -u XDG_SESSION_TYPE -u ELECTRON_RUN_AS_NODE nice -n 10 node tools/vscode-leg/launch.js 3 3 2
```
Results: `logs/*.json`, `logs/batch*.out`, `logs/vscode-leg.out`, `scratch/vscode-leg/results.json`, transcripts `logs/*.transcript.jsonl`, hook docs copy `docs/hooks.md` (https://code.claude.com/docs/en/hooks.md, read 2026-12-22).

## 9. Updated estimate for E5 (cards)

The plan's 4-6 d stands. Spike risk retired: the transport, the three decision shapes, the race and the fail-open paths. Remaining work is install and consent (reused from mobile), the card UI, the other permission modes (R-MODE), multi-select and "Other" questions (R-MULTIQ), cross-OS hook (R-WIN), and the first-writer-wins fix (R-MULTI).
