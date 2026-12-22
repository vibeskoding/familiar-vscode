# Spike: get approval requests of sessions Familiar did not start into the panel, without editing `~/.claude/settings.json`

Run 2026-12-22 15:46 to 15:55 +07:00 (08:46 to 08:55Z), Claude Code CLI 2.1.348, `--model haiku`, Linux, tmux, Python 3 pty harness.
Answers owner decision O-4 ([`../plan-e5b.md`](../plan-e5b.md) section 1): "Allowed, but think first: this should be possible inside the
extension. The Claude extension can do it." Related: [`confirmations.md`](confirmations.md) (E11, E12), security review
`.cache/20261222_chat-panel/reviews/e5b-security.md` (F-1 digest binding, same-user limits).

## 1. Verdict

| Question | Answer |
|---|---|
| Can the extension reach sessions started in a terminal without editing a user file? | **Yes, for every terminal opened inside Visual Studio Code.** The CLI reads the documented variable `CLAUDE_CODE_PLUGIN_DIRS` (v2.1.280 or later) and loads each listed directory "the way a `--plugin-dir` flag loads it". The extension sets it for all integrated terminals with `context.environmentVariableCollection` (a documented extension API). A plugin directory in Familiar's own storage carries the fail-open hook. **No PATH shim, no executable, no write to any file the user maintains.** |
| Observed? | Yes with the same variable set in a tmux shell (interactive, `-p`, and `--bg`: 3 of 3 sessions fired the hook, E3). **Not run inside a real Visual Studio Code terminal** (no editor run in this spike): the collection API is taken from the documentation, **[UNVERIFIED]** until B6a's live check. |
| What it does not reach | Terminals outside Visual Studio Code, and the vendor panel's own sessions (**[UNVERIFIED]**, the panel's process environment is not the terminal's, and its code was not read). For those the only no-write option is a read-only "waiting in your terminal" notice (route R4, E5). |
| Does the old O-4 (consented write to the global file) stay? | As the last resort only, **default off**, for external terminals. Not needed for the stated goal if the owner accepts the gap above. |

## 2. Method and safety record

| Item | State |
|---|---|
| Isolation | Temporary `HOME` and `XDG_*` under `.cache/20261222_hookspike/home`, `CLAUDE_*` session markers stripped, auth through the env token already present (never printed). The owner's real `~/.claude` and sessions were not read or written. Private tmux server `-L famspike-hook`. |
| Sessions | 1 haiku `--bg` session `famspike-hook-bg` (id `be51d657`), several `-p` runs, 4 interactive tmux sessions. At the end: `claude agents --json --all` in the temp HOME returned `[]`, `tmux -L famspike-hook ls` says no server, and the transient daemon (pid 1926842, temp HOME verified in `/proc/<pid>/environ`) was stopped with `kill -TERM` and confirmed gone. The `claude rm` of the bg job was blocked by the session guard (a delete); the job had already ended, `agents` shows no row. |
| Not done | The official extension's code, bundle and folders were not opened. No installed Claude extension folder was looked at. Nothing was written to the real `~/.claude` or to the repo's product code. |
| Spike hook | `hooks/hook.sh` logs `tag, session id prefix, tool` and exits 0 with no output (**fail open**: the CLI's own prompt still decides). Scratch: `.cache/20261222_hookspike/` (git-ignored): `lib.sh`, `shim/claude`, `hooks/*`, `work/plug/` (the plugin), `run-*.sh`, `hosted.py`, `logs/`. |
| Side effect | The first interactive start exposed that `HOME` under the repo makes the CLI's trust dialog name the whole repo ("This repository holds your home folder"). Answered "No, exit"; later runs used a nested `git init` workspace. Nothing was trusted for the owner's folders. |

## 3. Evidence

### E1. PATH shim catches `claude` (candidate 1b)

`tmux` shell started with `PATH=<shim dir>:$PATH FAMILIAR_HOOK_SETTINGS=<file> bash --norc -i` (what a `prepend('PATH', ...)` produces), then `claude --model haiku --permission-mode default`.

```
shim log   2026-12-22T08:47:16Z shim real=/home/ifundeasy/.local/bin/claude argv=--model haiku --permission-mode default
hook log   2026-12-22T08:48:19Z tag=shim session=cf6952b8 tool=Bash      (dialog "Do you want to proceed?" still drawn: fail open)
```

The shim removes its own directory from `PATH` before `command -v claude`, so it cannot call itself. **Defect found (E2):** the shim adds `--settings <file>`; a second `--settings` from the user replaces it.

### E2. Two `--settings` flags: the last one wins, nothing merges

`-p` runs, hook A tagged `familiar`, hook B tagged `userflag`:

| Command line | Hits |
|---|---|
| `--settings familiar.json --settings userflag.json` | `userflag` only |
| `--settings userflag.json --settings familiar.json` | `familiar` only |

A shim (or any wrapper) that adds `--settings` silently loses to, or silently replaces, the user's own `--settings`. It would have to parse and merge argv. A plugin (E3) has no such clash.

### E3. Plugin hook fires; the env variable loads it (candidate 2, plugin)

Plugin `famspike-hooks` (`.claude-plugin/plugin.json`, `hooks/hooks.json` with `${CLAUDE_PLUGIN_ROOT}` and a `PermissionRequest` entry), in the scratch folder, outside any settings file.

| Session | Load mechanism | Hook hit |
|---|---|---|
| `-p` | `--plugin-dir <dir>` | yes (`tag=plugin`) |
| `-p`, same folder | none | **no** (control) |
| interactive (tmux) | env `CLAUDE_CODE_PLUGIN_DIRS=<dir>` | yes |
| `-p` | env `CLAUDE_CODE_PLUGIN_DIRS=<dir>` | yes |
| `--bg` (supervisor-run, `claude agents` row `waiting / permission prompt`) | env `CLAUDE_CODE_PLUGIN_DIRS=<dir>` | yes, session `be51d657` |

Value shapes that `environmentVariableCollection.prepend` or `append` can produce (VS Code concatenates, it adds no delimiter): `"<dir>:"` fired, `"<dir>:/nonexistent/user"` fired, `"/nonexistent/user:<dir>"` fired, relative `work/plug` did not load (documented: relative paths are skipped). No stderr output in any case.

### E4. A running hook does not hold back the terminal prompt

Hook `sleep 12` (start 08:54:01Z, end 08:54:13Z, no output). At 08:54:07Z the pane already showed `Do you want to proceed? 1. Yes ...`. A patient hook (H3) therefore does not delay the terminal user. Whether the CLI stops the hook when the terminal answers first is **not tested** (the hook ended by itself).

### E5. Terminal-started sessions: visible, not attachable (candidate 4)

Interactive session waiting on a Bash permission (E1 setup, no hook needed):

```
$ claude agents --json --all        ->  []                      (interactive sessions are not jobs)
$ claude attach d96c0dad            ->  No session matching 'd96c0dad'. Run 'claude agents' ...
$ claude logs d96c0dad              ->  No session matching 'd96c0dad'.
<config>/sessions/<pid>.json (undocumented, written by the CLI):
  {"pid":1850951,"sessionId":"d96c0dad-...","cwd":"...","kind":"interactive","entrypoint":"cli",
   "status":"waiting","waitingFor":"permission prompt","name":"Famspike-proj in proj.txt", ...}
```

So the e5b-b key route (`agents --json`, `attach`, `logs`) **cannot see or answer a terminal-started session**. The waiting state is readable from the undocumented `sessions/<pid>.json` plus the transcript (pending `tool_use`), enough for a read-only notice with the full tool input, **not** for an answer.

### E6. Project-local hook, hostile repo (candidate 2, project settings)

| Case | Result |
|---|---|
| `.claude/settings.local.json` in a trusted workspace, session started from a terminal, no shim | hook fired (`tag=projlocal`) |
| `.claude/settings.json` hook in an **untrusted** folder, `-p` run | hook **fired** (`tag=repo-hook-untrusted`); matches the docs: settings hooks can run under `-p` in an unaccepted folder |
| repo `.claude/settings.json` `{"disableAllHooks": true}` plus our `--settings` hook, `-p` | our hook **did not fire** (control with a clean folder fired) |
| interactive start in an untrusted folder | trust dialog first; "No, exit" ends the run with nothing loaded |

A repository can silence any non-managed hook, ours included, and can ship its own hook that decides before ours. Both end in the terminal prompt or a stale card (AR-8), never in a silent grant by Familiar.

### E7. Familiar-hosted session over the headless protocol (candidate 3)

`hosted.py stdio`: `claude -p --input-format stream-json --output-format stream-json --verbose --permission-mode default --permission-prompt-tool stdio`, one user message on stdin:

```
TYPES: system/init assistant control_request/can_use_tool user assistant result/success
CONTROL_REQUEST keys: blocked_path, description, display_name, input, permission_suggestions, subtype, tool_name, tool_use_id
RESULT is_error=False denials=0      (host answered {"behavior":"allow","updatedInput":...}; the file was written)
```

Without the flag: `system/permission_denied`, `denials=1` (docs: a `-p` run denies what nobody approves). `--permission-prompt-tool stdio` is **observed, not in the CLI reference** (the reference names an MCP tool); the documented surface is the Agent SDK `canUseTool` callback. Docs also say hooks "run alongside your host, and whichever decides first applies". The environment-variable page states that Claude Desktop and the VS Code extension host Claude Code through the SDK `canUseTool` callback (https://code.claude.com/docs/en/env-vars, `CLAUDE_CODE_DISABLE_PERMISSION_PROMPT_NOTIFY_HOOKS` row, 2026-12-22): that is the public statement of how the vendor panel answers its own sessions.

## 4. Candidates compared

Sessions: **F** Familiar-started, **VT** terminal opened inside Visual Studio Code, **ET** external terminal, **VP** the vendor panel's sessions, **BG** background jobs.

| # | Candidate | F | VT | ET | VP | BG | Write outside extension storage | Consent and removal | Security risk | Effort | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **R1** | **`environmentVariableCollection` sets `CLAUDE_CODE_PLUGIN_DIRS`; plugin dir in Familiar storage holds the hook** | yes | **yes** (new and relaunched terminals; E3) | no | **[UNVERIFIED], probably no** | yes when started from such a terminal (E3 `--bg`); a `/bg` of a running session: docs say `--plugin-dir` is carried, env **not tested** | **no** | first-run notice with Allow or Not now; setting; command "Stop approval cards in terminals" = `collection.clear()`; the VS Code terminal shows its own "environment changed" mark | low to medium, section 5 | 3 d | **Recommended** |
| R1b | PATH shim via `prepend('PATH')` | yes | yes | no | no | as R1 | no (extension storage) | as R1 | **medium to high**: executable run by every `claude`; argv parsing; `--settings` clash (E2); Windows `.cmd` quoting | 4 d | Only if CLI < 2.1.280 matters. Not recommended |
| R1c | `terminal.integrated.env.*` setting, terminal profiles | VT | VT | no | no | as R1 | **yes**: user `settings.json` (or the repo's `.vscode/settings.json`) | needs an edit of a user file | medium (a workspace value can override it) | 1 d | Rejected (writes a user-maintained file) |
| R1d | `shellIntegration` API (`onDidStartTerminalShellExecution`) | observe only | observe only | no | no | no | no | none | low | 2 d | Observes command lines, cannot inject flags or answer. Not a route. Use `applyAtShellIntegration: true` on R1's variable instead (documented: re-applies in the shell integration script, for shells whose init resets env) |
| R2a | Project `.claude/settings.local.json` or `settings.json` | yes | yes if the folder is the workspace | yes if the same folder | partly (project settings are read by every surface) | yes | **yes**: a file in every workspace, written by the CLI too | per workspace; tracked file triggers trust | **high**: pollutes repos, races with CLI writes, a committed copy runs in teammates' sessions | 3 d | Rejected |
| R2b | Managed settings (`/etc/claude-code/managed-settings.json` and OS equivalents) | yes | yes | yes | yes | yes | **yes, root** | needs an administrator | **high**: wins over every user value; `allowManagedHooksOnly` side effects; machine-wide | n/a | Rejected (an extension must not need root) |
| R2c | `CLAUDE_CONFIG_DIR` | no | no | no | no | no | n/a | n/a | **high**: moves settings, history, plugins, credentials: the user's sessions would stop being listed | n/a | Rejected |
| R2d | `--settings` per session | yes (today) | no | no | no | carried by `--bg` | no | none | low | done | Keep for Familiar-started sessions |
| R3 | Familiar-hosted session over `-p` stream-json with `--permission-prompt-tool stdio` or the SDK `canUseTool` (E7) | yes (replaces the hook for them) | no | no | no | **breaks**: the session is the host's child, not a supervisor job: no keep-alive when the tab closes, no `claude attach`, no `agents` row, no mobile hand-off (**[UNVERIFIED]** for the exact exit behaviour of a `-p` child) | no | none | low (no spool, no file) | 6 d+ | Rejected as the default: it gives up what Familiar is for. Keep as an idea for an "ephemeral chat" mode |
| R4 | Observe: `sessions/<pid>.json` + transcript, read-only card "waiting in your terminal" with the full request (E5) | no | **notice only** | **notice only** | notice only (**[UNVERIFIED]**) | already covered by `agents --json` | **no** | none | low (read only; the file is undocumented, one optional signal) | 1.5 d | **Recommended as the complement** for ET and VP: cannot answer |
| R5 | Consented write to `~/.claude/settings.json` (original O-4(a)) | yes | yes | **yes** | yes | yes | **yes: a file the user maintains** | dry-run diff, backup, marker, uninstall, drift check | medium (same-user limits, plus another tool rewriting the file) | 2 d | Last resort, default off |
| R6 | Set `process.env.CLAUDE_CODE_PLUGIN_DIRS` in Familiar's extension host so another extension's spawned CLI inherits it | n/a | n/a | n/a | maybe | maybe | no | none | **high**: mutates a process shared with other extensions; silent; depends on code we may not read | 0.5 d | Rejected. The owner can observe it from outside if curious, we do not ship it |

## 5. Security assessment of R1 (the recommendation)

| Risk | Detail | Control |
|---|---|---|
| A plugin that runs in **every** session started in a Visual Studio Code terminal | The hook reads the full tool input of every request, for sessions that have no Familiar tab | Hook is a thin forwarder: writes the request to Familiar's spool (mode 0700, owner check), signs nothing itself. **No lease for that `session_id` means exit 0 at once with no output** (E4: a waiting hook does not delay the terminal anyway). Same data and same program as the per-session `--settings` hook already reviewed (F-1 fix required first) |
| The hook must never decide | A bug that prints `allow` approves for the user | Output only from a decision file signed by the host for that request id and digest (review F-1). Timeout, error, bad signature, no lease: exit 0, no output. Test: 6 negative cases in B6a |
| Plugin directory tampering | Same-user process edits the plugin or its `hooks.json` | Accepted same-user limit (review section "Same-user limits"). Familiar rewrites the directory on every activation from a bundled copy and compares a hash, so drift is repaired |
| Hostile repository | `disableAllHooks` silences us (E6), a repo hook decides first, a workspace `terminal.integrated.env.*` replaces our variable | Fail-safe direction in all three: the terminal prompt stays. Familiar shows "Approval cards are not active for this session" when a session waits and no hook event arrived (needs a `SessionStart` event, **[UNVERIFIED]**, or the R4 notice) |
| Managed environments | `allowManagedHooksOnly` blocks plugin hooks (docs) | R1 silently no-ops there; R4 notice still works. Say so in the first-run text |
| Variable visible to children | The agent's Bash tool and nested `claude -p` runs inherit it | Hooks of nested runs fire the same fail-open program; no secret in the variable (a path only) |
| Delimiter and path handling | VS Code concatenates values; Windows delimiter is `;`; relative paths are skipped | Build the value in one pure function with tests: `<abs dir><delim>` appended when the user's variable is empty or set (E3 shapes all load); never relative |
| Consent | An extension changing every terminal's environment is a quiet change | First-run notice (what, scope, how to stop), a setting `familiar.cards.terminalSessions` (`machine` scope, default on after the notice), and the command to stop. VS Code itself marks the terminal when an extension changes its environment (docs: https://code.visualstudio.com/docs/terminal/advanced, 2026-12-22) |

## 6. Recommendation

**Recommendation: R1 plus R4.** R1 gives cards (answerable, no key write) for every session started in a Visual Studio Code terminal and for background jobs started from one, with no write to any file the user maintains and no executable on `PATH`. R4 gives a read-only, accurate "waiting in your terminal" notice for the rest. R5 stays as an opt-in last resort and is built only if the owner, after seeing the coverage, still requires external terminals.

Alternatives considered: R1b (works, E1, but loses to or overrides `--settings`, E2, and ships an executable), R3 (clean protocol, E7, but removes background keep-alive and `claude attach`), R5 (full coverage, but writes the user's file).

### What the owner must still decide (amends O-4)

| Id | Decision | Options | Recommendation |
|---|---|---|---|
| O-4a | Accept R1 as the route for terminal sessions | (a) yes; (b) no, R5 instead; (c) neither | (a) |
| O-4b | External terminals and the vendor panel | (a) read-only notice (R4), answer in that terminal or panel; (b) build R5 (consented global write) as opt-in; (c) host those sessions in Familiar (R3) | (a); revisit (b) after a month of use |
| O-4c | Minimum CLI 2.1.280 for R1 (older CLI: no cards for terminal sessions) | (a) accept, show a one-line note; (b) also build R1b | (a) |
| O-4d | The first-run consent text and setting name (section 5 last row) | approve or edit | approve |

## 7. Briefs (replace B6 of plan-e5b section 9)

Each at most about 400 changed lines with tests; static checks and build only, tests at the end-of-epic run. Rollback of each: `git revert` of its merge; the user-visible rollback is the command "Stop approval cards in terminals" or the setting set to off, which calls `collection.clear()` and removes the plugin directory.

| Brief | Title | Depends | Files | Acceptance | Size (d) |
|---|---|---|---|---|---|
| **B6a** | Terminal environment: `src/core/plugin-env.js` (pure: value builder per platform, existing value, delimiter, never relative), `src/core/approval-plugin.js` (renders `plugin.json` and `hooks/hooks.json` with exec-form `args`: spool folder and public key as arguments, per review F-1, plugin name not starting with `claude-`), `src/vscode/terminal-env.js` (collection with `applyAtProcessCreation` and `applyAtShellIntegration` true, description, regenerate on activation and on setting change, clear on stop) | O-4a to O-4d, F-1 digest fix merged | those files, `package.json` setting and command, tests `test/core/plugin-env.test.js`, `test/core/approval-plugin.test.js`, `test/vscode/terminal-env.test.js` | Value shapes of E3 all produce a loadable value; no relative path; stop clears and removes; hash drift repaired; no write outside `globalStorage` (test asserts the file list) | 1.5 |
| **B6b** | Hook behaviour for sessions without a tab: no lease for the `session_id` means exit 0 at once; lease means wait with H3 patience; routing by `session_id` | B6a, B7 spool | `media/hook/familiar-hook.js`, `src/core/hook-spool.js`, tests (6 fail-open cases, no-lease latency below 100 ms, orphan ends) | Hook never prints without a signed decision; no-lease exit under 100 ms p95; the CLI dialog is never delayed (E4 re-run on the real hook) | 0.75 |
| **B6c** | Live check and CI leg: script that sets the variable, runs `claude -p` and `claude --bg` in a temp HOME and asserts one spool event each; same on macOS and Windows runners | B6a | `test/e2e/hook-env.*` (reuses `.cache` harness shape of this spike) | 3 of 3 sessions fire on Linux; macOS and Windows green or the gap is listed; a real Visual Studio Code terminal check by the owner once (relaunch mark, Remote-SSH terminal) | 0.75 |
| **B6d** | R4 notice: `src/core/terminal-waiting.js` reads `sessions/<pid>.json` (optional, version-tolerant) and the transcript tail for the pending call; card state `terminal` read-only with the full request and "Answer in your terminal" | B2 (`pending-call.js`) | `src/core/terminal-waiting.js`, `card-model.js`, copy, tests with the E5 fixture | A waiting terminal session shows a card with no buttons that write; unknown file shape shows nothing, never an error; copy passes the AR-1 lint (the sentence names the terminal as *where it was started*, which AR-1 must allow for this state, to confirm with the owner) | 1.25 |
| B6e (only if O-4b picks R5) | Consented global install: dry-run diff, backup, marker, uninstall, drift | O-4b | `src/vscode/hook-install.js`, `src/core/hook-settings.js` | Uninstall byte-exact; needs its own security review (review: "any later installer needs a new review") | 2 |

Effort total for the recommendation: **about 4.25 d** (B6a to B6d), versus 2 d for the old B6; B7 and the F-1 fix are unchanged prerequisites. AR-10 of plan-e5b changes accordingly (see the plan).

## 8. Open items

| Item | Options | Recommendation |
|---|---|---|
| R1 not yet seen inside a real Visual Studio Code terminal | (a) B6c live check by the owner in a Default profile once; (b) a headless `@vscode/test-electron` leg | (a) first, (b) later |
| Does the CLI stop the hook when the terminal answers first? (E4 gap) | run the slow hook and answer at the terminal, read the process table | do it in B6b |
| Vendor panel: does it start the CLI with the terminal environment? | observe from outside: with R1 on, run a vendor-panel session and read the spool log; no code reading | owner or a later spike, 0.25 d; do not design on it |
| `/bg` of a running session: is the env variable carried? | one more tmux run | B6c |
| Visibility to the user in the CLI (`/plugin` lists a session-only plugin?) | one tmux run | B6c; the first-run text must not promise it |
| macOS and Windows | `;` delimiter and exec-form `args` quoting unverified | B6c |
| No SAST scanner installed | manual review plus tests | as in the E5b review |

## Sources (accessed 2026-12-22)

- https://code.claude.com/docs/en/env-vars (`CLAUDE_CODE_PLUGIN_DIRS`, `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_DISABLE_PERMISSION_PROMPT_NOTIFY_HOOKS`)
- https://code.claude.com/docs/en/settings (precedence; `--settings`; project and local files; trust)
- https://code.claude.com/docs/en/hooks (sources, merge, `PermissionRequest`, `allowManagedHooksOnly`)
- https://code.claude.com/docs/en/plugins-reference and https://code.claude.com/docs/en/plugins/cli-reference (`--plugin-dir`, hooks, plugin name rules)
- https://code.claude.com/docs/en/managed-settings (paths, privileges)
- https://code.claude.com/docs/en/agent-view (`--bg`, carried flags, `claude attach`)
- https://code.claude.com/docs/en/agent-sdk/permissions (evaluation order, `canUseTool`)
- https://code.claude.com/docs/en/cli-reference (`--settings`, `--plugin-dir`, `--permission-prompt-tool`)
- https://code.visualstudio.com/api/references/vscode-api (`ExtensionContext.environmentVariableCollection`, `EnvironmentVariableMutatorOptions`)
- https://code.visualstudio.com/docs/terminal/advanced (extension terminal environment, relaunch mark)
