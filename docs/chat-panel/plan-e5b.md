# Plan E5b: every approval and every CLI confirmation is answerable in the Familiar chat

Date 2026-12-22. Author: tech lead. Status: **proposed; waits for the owner decisions in section 1.**
Evidence and the inventory: [`spikes/confirmations.md`](spikes/confirmations.md) (cited as "C-E1" and so on). Parent plan: [`plan.md`](plan.md) (epic E5 cards, risk table, DV-3).
Code read: `origin/feat/panel-int` at `9889d05`.

Owner requirement (hard, 2026-12-22): "All approvals and all of the CLI's confirmations must be answerable in the Familiar chat." The owner saw
"Approvals for this session appear in the terminal" (`src/core/card-copy.js:57`, key `card.notice.terminal`). The mobile app has the same rule (US-038).

## 1. Decisions that need the owner (in this order)

| Id | Decision | Options (cost) | Recommendation |
|---|---|---|---|
| **O-1** | **Re-open decision #23** ("never write into a waiting session"; in `docs/chat-panel-decisions.md` it is D-9, enforced by `isWaiting` in `src/core/input-channel.js:58`) | (a) Keep it. Then the hook route alone covers cases 1 to 3, 11 to 13 where the terminal-environment hook (O-4, R1) is on, but a prompt that is already open without a hook request (after a reload, before the install, a session from elsewhere, non-tool dialogs) stays terminal-only: **the requirement fails**. (b) **Re-open it narrowly**: a write into a waiting session is allowed only as the direct result of one user click on a card that shows exactly what the CLI asks, sends one key from a closed table, and passes a pre-flight (section 4). Cost: about 2.5 d for the gateway and tests; residual risk in R-1 to R-8. (c) Re-open it broadly (any dialog, any key, a general "terminal in the chat"). Cost 8 d+, and a stray-key class of bugs the hook route does not have. | **(b)**, with the hook route as the primary path so keys are the fallback, not the norm |
| O-2 | What "confirmation" means for the 23 TUI commands (`/config`, `/model`, `/status` ...) | (a) Confirmations and blocking prompts only; TUI pages are views: show a read-only mirror and a Close (Esc) button, and keep what E4 already has natively (model, effort, mode). (b) Every TUI page fully interactive in the chat (8 d+ and an emulator for every layout). (c) Keep DV-3 (terminal step) for TUI pages; owner accepts that this is not a "confirmation". | **(a)**; it keeps the rule meaningful without rebuilding the CLI's UI |
| O-3 | Gates that exist **before** a session does (workspace trust, first-run onboarding, custom API key, `/login`): C-E6, E7, E15 | (a) A **setup card** in the chat that runs the step in a visible terminal titled for the step (the one deliberate exception to "no terminal"; a pre-session gate is not a confirmation inside a session). (b) Blind keys in a hidden terminal (Down + Enter): unsafe, because the default is "No, exit" in one dialog and "Yes" is one key away in the API-key dialog (C-E7), and the panel cannot read which dialog it sees. (c) Do not support starting in an untrusted folder; show "Trust this folder in the terminal once" as copy only. | **(a)**; (b) fails the safety bar, (c) fails the requirement |
| O-4 | Cards for sessions Familiar did not start (C-E11). **Owner answer 2026-12-22:** a write to `~/.claude/settings.json` is allowed in principle, but first find how to do it from inside the extension, as the vendor panel does for its own sessions. **Spike done: [`spikes/hook-in-extension.md`](spikes/hook-in-extension.md).** | (R1) `environmentVariableCollection` sets the documented `CLAUDE_CODE_PLUGIN_DIRS` for every terminal opened in Visual Studio Code; a plugin in Familiar's own storage carries the fail-open hook: no write to a user file, no PATH shim (observed with the same variable in interactive, `-p` and `--bg` sessions, 3 of 3; not yet in a real Visual Studio Code terminal); (R4) read-only "waiting in your terminal" notice for external terminals and the vendor panel (a terminal session has no `attach` or `logs` target, so the key route cannot answer it); (R5) consented global write, last resort; (R3) host the session in the panel over stream-json (rejected: loses background keep-alive, `attach`, mobile hand-off); (R1b) PATH shim (rejected: executable on PATH, a second `--settings` replaces ours). | **R1 plus R4**; R5 only if the owner, after seeing the coverage, still needs external terminals. Sub-decisions O-4a to O-4d: spike section 6 |

Mapping note: the owner calls the rule "decision #23". The repository's log has it as D-9 (`docs/chat-panel-decisions.md:128`); the numbering of the owner's list was not available to me. If they differ, O-1 applies to whichever says "nothing is written into a session that waits".

## 2. Epic E5b: acceptance rules

Each rule is pass or fail and has a test (section 7).

| Id | Rule |
|---|---|
| **AR-1** | **Every confirmation or blocking prompt of the CLI that a session can show is answerable in the chat**, for every row of the inventory (C section 4) with class H, K, D, L or P. The copy tables contain no string that names the terminal as the only place to answer. `card.notice.terminal` is **deleted**, as are `card.term.only`, `card.too.large`, and the "or answer in the terminal" tail of `card.partial` and `cmp.note.waiting` (rewritten, section 5). A test fails the build if a key of `card-copy.js` or `composer-copy.js` matches `/in the terminal/i` (the key `act.openTerminal` stays as an optional action, never the only one). |
| AR-2 | **Narrow writes** (if O-1 is approved). A key reaches a waiting session only (a) after a click by the user on that card, (b) from the closed table `ANSWER_KEYS`, (c) after the pre-flight of section 4 passed, (d) once per card, (e) never on a timer, never from page text, never as text (the paste frame stays closed to a waiting session). Esc (Stop) stays allowed as today. |
| AR-3 | **Not an injected prompt.** A card click that answers a CLI prompt is an answer by the user to a question the CLI asked, not text the user did not type: the card shows what the CLI asks, the user chose an option on it, and the bytes are the option's own key. It sends no text, no draft, no message, no slash command. The panel still never sends text the user did not type. |
| AR-4 | **Real time.** The hook route: card in the page within 50 ms p95 of the hook writing its request (SPK-P3: 20 ms p50, 45 ms max in the host). The key route: the card is drawn within one frame (16 ms) of the host learning that the session waits; its buttons are enabled when the pre-flight read has confirmed the wait, within 300 ms p95 (the `agents --json` call took 60 to 190 ms, C-E12). Both measured in E9; a miss fails the gate. |
| AR-5 | **Non-blocking.** Answering is asynchronous; the composer keeps accepting typing and the Stop key; no step waits without a bound (`ROW_MS` 3 s, answer confirmation 3 s). While a prompt waits, a send is still refused by the existing rule (the shared prompt would take Enter), and the note says "Answer the request above first" with the card visible. |
| AR-6 | **Exactly what the CLI asks.** A card shows the request in full or says what is cut and offers the whole text (`Open in editor`); control and bidi characters are chips (E5-6). Allow is never enabled on text the user could not read: an oversize request offers Deny at once and Allow only after the full text was opened. |
| AR-7 | **One answer.** A double click, a second window and the terminal answering at the same time produce one answer and a card that says who answered (first writer wins, `link()` for the spool; one key per card nonce for the key route). |
| AR-8 | **Stale and gone.** A card whose prompt is no longer pending is drawn "Answered elsewhere" or "Expired" and has no buttons; a click on it sends nothing. |
| AR-9 | **Fail closed.** Anything unknown (kind, signature, CLI version, a failed read) leaves only Deny (Esc) and the read-only details; never a guessed grant. |
| AR-10 | The hook coverage rule: with the terminal environment on (R1, O-4a), cards exist for sessions started in any terminal opened inside Visual Studio Code and for background jobs started from one, in new or relaunched terminals; nothing is written to `~/.claude/settings.json` or any file the user maintains (a test lists the files written). Sessions in external terminals and in the vendor panel get the read-only notice (R4), and the key route only where a background job exists; the card says in plain words where to answer. Without consent, or with a CLI older than 2.1.280, the same fallback applies. |

## 3. Design

### 3.1 Routes

```mermaid
flowchart TD
  P[Prompt appears in a session] --> H{Hook request in the spool?}
  H -->|yes| A[Route H: card from the request; answer is a decision file]
  H -->|no| W{Row waiting, or job file needs?}
  W -->|permission, question, plan| K[Route K: card from transcript pending call; answer is one key]
  W -->|dialog or blocked with no waitingFor| D[Route D: mirror from claude logs; keys only if the signature matches]
  W -->|no| N[No card]
  K --> G[Answer gateway: pre-flight, one key, verify]
  D --> G
  A --> S[Spool answer: unchanged]
```

| Route | Source of the card | Answer | Layout dependence | Covers |
|---|---|---|---|---|
| **H** hook | `PermissionRequest` request (full `tool_input`, suggestions) | decision JSON in the spool | none | cases 1 to 3 wherever the hook is installed (H2: user scope) |
| **H3** patience | same as H | same | none | after a reload or closed tab: window-level lease, hook waits up to 10 min with no lease (poll 250 ms) before failing open |
| **K** key | row `waitingFor` + the pending `tool_use` of the transcript + job `needs` (three signals) | one key frame through the existing attach burst | **yes**: needs the dialog's option layout | cases 1 to 3 when no hook request exists |
| **D** dialog mirror | `claude logs <id>` last frame through an emulator, matched against a signature table | Esc always; Enter, digits or arrows only for a matched signature | yes | cases 7, 10, 14 and the K verification |
| **L** large | the stored request | the hook decision; Allow gated on opening the full text | none | case 21 |
| **P** setup | the CLI's own start error or the missing hook-free state | a visible terminal titled for the step | n/a | cases 8, 9, 15, 17 to 19 |

### 3.2 Recommendations per case

| # | Case | Recommendation (one) | Trade-off, one line |
|---|---|---|---|
| 1 to 3 | Tool permission, question, plan | **H everywhere (H2 + H3), K as the fallback.** Reuse the existing permission, question and plan cards (`card-model.js`, `card-html.js`) for both; the card does not know its route | K adds a key write; H adds an install the owner must consent to. Both are needed: H cannot reach a prompt already open |
| 4, 5 | Sandbox, worker request | Spike S-SBX first (0.75 d); expect H if `PermissionRequest` fires, else D | unverified (C-E9) |
| 6 | MCP elicitation | D with Esc ("Dismiss") and, after S-VT, option keys; docs: the form is the CLI's own | needs the emulator |
| 7 | 23 TUI commands | Per O-2(a): read-only mirror and Close | not fully interactive |
| 8, 9, 15, 17 to 19 | Gates before a session | Setup card per O-3(a) | one visible terminal step |
| 10 | MCP project approval | D: arrow keys only with a matched signature; until then the card offers "Continue without it" (Enter is the default, C-E5) and "Reject" (Esc) | the grant ("Use this MCP server") waits for the emulator |
| 11, 13 | Session Familiar did not start | Terminal opened in Visual Studio Code: R1 (env plugin, B6a), the same hook route as 1 to 3. External terminal or vendor panel: R4 read-only notice (B6d); K cannot reach it. K only for background jobs | no write to a user file; external terminals stay read-only unless O-4b picks R5 |
| 12 | After reload | H3 plus a card rebuilt from the row on page ready (the card region reads K when no request file exists) | |
| 14 | Rewind | D mirror; Esc and Enter frames exist; list selection after S-VT | |
| 16 | Update prompts | Nothing to build: no blocking CLI prompt exists (docs) | none |
| 21 | Too large, malformed | L: draw the request, Deny at once, Allow after Open in editor; a malformed question becomes a card with the raw text, Skip and Deny | the 200,000 character display limit stays, text beyond it goes to the editor |
| 22 | Hung prompt | Keep "Not sent" with Retry; for K, Retry runs the full pre-flight again and sends only if the same prompt still waits | |

### 3.3 Components (files)

| Module | New or changed | Role |
|---|---|---|
| `src/core/answer-keys.js` | new | The closed table `ANSWER_KEYS` (frames: `allowOnce '1'`, `deny Esc`, `option n` digit 1 to 9, `enter`) and `planAnswer(card, choice, signature)` returning `{ frame, precondition }` or `undefined`. No raw byte outside the table. |
| `src/core/pending-call.js` | new | From transcript records: the one unresolved `tool_use` (id, name, input, fingerprint = sha256 of canonical JSON), and its kind; O(records in the tail). |
| `src/core/waiting-hint.js` | new | Reads the job file `needs`/`tempo` (undocumented, optional) and the row; classifies the 7 situations of C section 4. |
| `src/core/dialog-signatures.js` | new | Golden signatures per CLI version range: expected lines and the key each option needs (label to digit, exact match). |
| `src/core/vt-screen.js` | new (after S-VT) | Minimal terminal emulator for `claude logs`; or a bundled dependency if S-VT picks one (dependency-evaluation required). |
| `src/core/card-model.js`, `card-copy.js`, `card-protocol.js` | changed | `source: hook | waiting | dialog`, states `stale`, `gone`, `unconfirmed`; copy keys of section 5; remove `terminalOnly`. |
| `src/vscode/panel-answers.js` | new | `AnswerGateway`: the only code that writes an answer key; runs the pre-flight inside `InputChannel.serial` and the confirm step. |
| `src/vscode/panel-cards.js` | changed | Route K and D sources; window-level lease; no `notice 'terminal'`. |
| `src/core/hook-settings.js`, `media/hook/familiar-hook.sh`, `.js` | changed | Patience (no lease for the `session_id` means exit 0 at once; a lease means wait up to 10 min, poll 250 ms); one global spool routed by `session_id`. |
| `src/core/plugin-env.js`, `src/core/approval-plugin.js`, `src/vscode/terminal-env.js` | new | R1: value builder for `CLAUDE_CODE_PLUGIN_DIRS`, generated plugin (hook program, folder and public key as arguments) in `globalStorage`, the terminal environment collection, stop command. |
| `src/core/terminal-waiting.js` | new | R4: read-only waiting notice from `sessions/<pid>.json` (undocumented, optional) and the transcript tail. |
| `src/vscode/hook-install.js` | new only if O-4b picks R5 | Consent, dry-run diff, backup, install, uninstall, drift check (reuse of the mobile design). |
| `src/core/input-channel.js` | changed | New operation `answer(sessionId, frame, precondition)` next to `send` and `stop`; `isWaiting` refuses `send` as today but allows `answer`. |

Reuse: existing permission, question and plan card views and their risk hints; `InputChannel` attach burst (D-5: attach only while an operation is in flight, 400 ms settle, dispose after the key); `transcript-tail.js`; `sources.js` agents rows.

### 3.4 The answer gateway (route K and D)

```mermaid
sequenceDiagram
  participant U as User
  participant W as Card page
  participant G as AnswerGateway
  participant C as agents row and transcript
  participant T as Attach burst
  U->>W: click option
  W->>G: card.answer(id, choiceId, nonce)
  G->>G: single flight per card, nonce unused
  G->>C: re-read row, tail, job file
  C-->>G: same kind, same pending id, same fingerprint
  G->>T: attach, settle 400 ms, one key from ANSWER_KEYS
  T-->>G: key written
  G->>C: wait for result record or row change, 3 s
  G-->>W: answered, or not confirmed (no resend)
```

Pre-flight (all must hold, else the card turns `stale` or `unconfirmed` and **nothing is written**):

1. The card is `pending`, its nonce unused, no other answer in flight for the session.
2. A fresh row (age at most 300 ms) says `status: waiting` and `waitingFor` equals the card's kind (`permission prompt` for tool permission and plan, `input needed` for a question).
3. The transcript tail has exactly one unresolved `tool_use` and its id and fingerprint equal the card's.
4. The job file `needs`, when present, starts with the expected verb and tool (`approve Bash`); a mismatch fails (it is one more independent signal, not a requirement when absent).
5. For a digit key: the signature check (route D) found a line `N. <label>` whose label equals the label the card promises, with N the digit sent. Without a signature, only `allowOnce '1'` on a tool-permission dialog (3 of 3 observed, C-E1, E4, E9) and Esc are allowed.
6. The key is in the closed table and nothing else is written; the sanitiser and paste frame are not used.

After the write: wait up to 3 s for the matching `tool_result` or a row change; if neither arrives the card is `unconfirmed` ("Not confirmed. The request may still be open"), and **Retry re-runs the pre-flight from step 1**; it never resends blindly.

## 4. Re-opening decision #23: the amended text (proposed D-9a)

> A write into a waiting session is allowed only when all of these hold: it is caused by one click of the user on a card of that session that shows the
> request; it is one key from the closed table `ANSWER_KEYS`; the pre-flight of the answer gateway passed at that moment; it is sent once; it is
> never sent on a timer, a retry that did not re-check, or from text of the page or of the session. Everything else in D-9 stays: no paste, no CR
> typed for a message, no Ctrl+U, no Shift+Tab into a waiting session; Esc (Stop) stays allowed.

## 5. Card designs and copy keys

Reused cards: permission (`card.cmd.title`, `card.edit.title`, `card.tool.title`), question, plan: unchanged views. New or changed:

| Card | When | Content | Buttons |
|---|---|---|---|
| Request card, route K | no hook request; waiting confirmed | Same views as the hook cards, built from the pending call. A line under the title: `card.src.waiting` | Allow once, Deny (and stop this turn); question: the options; plan: Keep planning, and Approve only when a signature matched (shows which mode it grants) |
| Large request card (L) | over the display limit or malformed | head and tail, "N characters not shown", full text in the editor | Deny; Allow after the editor was opened |
| Dialog card (D) | `dialog open`, MCP approval, rewind, elicitation | Mirrored lines (sanitised text, no markup, chips for controls) | Close (Esc); options only for a matched signature |
| Setup card (P) | start refused, API key, login | The CLI's message and what the step does | Run setup (visible terminal), Cancel |
| State line | every card | `card.state.stale`, `card.state.gone`, `card.state.unconfirmed` | none, or Retry (re-checks) |

| Copy key | Text (ours) |
|---|---|
| `card.notice.terminal` | **removed** |
| `card.notice.hookoff` (new, only until the owner consents) | `Approvals appear here once you allow Familiar to watch this session` |
| `card.src.waiting` | `Read from the session. Answering sends the key for you` |
| `card.term.only`, `card.too.large` | **removed**; replaced by `card.large.title` `This request is long. Open it in the editor to allow it` and `card.large.open` `Open full text` |
| `card.partial` | `Part of this change is cut in this view. Open it in the editor to read all of it` (no terminal tail) |
| `card.opt.deny.stop` | `Deny and stop this turn` (Esc interrupts, C-E1) |
| `card.state.stale` | `This request is no longer open` |
| `card.state.gone` | `Answered elsewhere` (reuses `card.state.elsewhere`) |
| `card.state.unconfirmed` | `Not confirmed. The request may still be open` |
| `card.state.checking` | `Checking the session` (buttons disabled up to 300 ms p95) |
| `card.dialog.close` | `Close` |
| `card.setup.title` / `card.setup.run` | `One step before this session can start` / `Run setup` |
| `cmp.note.waiting` | `The session is waiting for an answer. Answer the request above first` (the Open terminal action is dropped from the note) |

## 6. Spikes before the briefs that need them (time-boxed, pass or fail)

| Id | Question | Pass when | Box |
|---|---|---|---|
| **S-VT** | Can a correct screen be rebuilt from `claude logs <id>` (the documented command) with a terminal emulator at the right size | For 6 real dialogs (permission, plan, question, MCP, rewind, trust-like) the emulator output contains each option line intact and in order in 10 of 10 runs, at the three sizes 80x30, 140x45, 200x50 | 1 d; candidates: bundled `@xterm/headless` (MIT) and our own minimal emulator; `dependency-evaluation` before adopting either |
| S-SBX | Do `sandbox request`, `worker request` and MCP elicitation rows and dialogs occur, and does `PermissionRequest` fire for them | Each observed with row and pane captured | 0.75 d |
| S-DLG | Classify the remaining 26 `T?` and 41 `?` commands of SPK-P4 as view, confirmation or wizard | A table with the key that closes each | 0.5 d |
| S-MCPD | Does the MCP approval dialog exist with no client attached | Row and `claude logs` of an unattached session | 0.25 d |

S-VT failing means: routes K and D keep only `1` for tool permission and Esc for everything (AR-9); plan approve, question options and MCP grants are answered only through the hook route, and the owner is told which cases then depend on the consented install (O-4). A spike that fails twice stops its brief (plan.md section 4).

## 7. Tests

Every test builds a fake tree under `.cache/` and passes `configDir`; none touches the real `~/.claude` (CLAUDE.md rule). The fake CLI is `test/e2e/fixtures/fake-claude.js` plus `fake-attach.js`, extended with a `scenario` argument. Unit and integration tests are written with each brief and run once at the end of the epic.

| Fake CLI scenario | Asserts |
|---|---|
| `perm-bash`, `perm-write` (options 1 Yes, 2 context, 3 or 4 No) | card appears; `allowOnce` writes exactly `1`; the decision clears the dialog; tool runs once |
| `question-single`, `question-multi`, `question-other` | digit n only after the label at line n equals the card's label; free text is typed only by the user through the existing composer path, never by the card |
| `plan-auto-first` (option 1 grants auto mode), `plan-reordered` | no digit is sent without a matching signature; "Keep planning" sends Esc only |
| `mcp-approval`, `trust`, `rewind`, `sandbox`, `elicitation` | row shapes of C-E5 (no `waitingFor`), E6, E8; card shows the mirror; only Esc or matched keys |
| `hung` (ignores the key) | card ends `unconfirmed` within 3.1 s; no second key; Retry re-reads the row and sends only if the same prompt still waits |
| `double` (two clicks, 20 ms apart; also two windows) | exactly one key and one decision; the second click and the second window see "Answered elsewhere" |
| `stale` (the user answered in the terminal first) | card turns `stale` on the next row or transcript event; a click sends 0 bytes (assert on the fake pty log) |
| `changed` (prompt A replaced by prompt B between render and click) | fingerprint mismatch: 0 bytes written; card A `stale`, card B drawn |
| `idle-stray` (card clicked after the session went idle) | 0 bytes; the composer draft is unchanged (C-E10 shows a stray `1` would become a draft) |
| `hostile` (tool_input with ANSI, bidi, a fake "Yes, and use auto mode" line, 300 KB text) | card shows chips; no key derived from card text; oversize goes to L; `AnswerGateway` never receives text |
| `version-drift` (unknown dialog text) | only Deny (Esc) and read-only details (AR-9) |
| Hook route: request, then lease lost, then tab reopened | card returns from the request file (H3); fail-open after 10 min |
| Copy lint | AR-1 regex test over every copy table |
| Install | dry run prints a diff; install is idempotent; backup restores byte for byte; uninstall removes only our entries; a user entry with the same event is preserved |
| Latency | AR-4 numbers on the fake and in the real-CLI leg (3 runs, p95) |
| Real CLI leg (E9, own `famspike-*` haiku sessions, temp HOME, `worktree.bgIsolation: none`) | the captures of C-E1 to E9 replayed as golden signatures; permission, question, plan answered by key and by hook |

Edge cases per the working agreement: empty and null requests, a label with Unicode, RTL and combining marks, a digit boundary (option 9 and 10), time zones are not involved, one true and one false positive and negative for every signature match (a near-miss label must not match).

## 8. Security: risks of writing key frames

| Id | Risk | Mitigation | Brief |
|---|---|---|---|
| R-1 | **Wrong prompt**: the key lands on a different dialog than the card shows (C-E4: option 3 is No in one dialog and "switch to auto mode" in another) | Closed table; pre-flight kind, pending call id and fingerprint, job `needs`; digits only with a label-verified signature; unknown layout gives Esc only | B1, B3, B5 |
| R-2 | **Stale card**: the user or another client answered, the card still shows buttons | Row and transcript events move the card to `stale`; the gateway re-reads before every write; a stale click writes 0 bytes (test `stale`) | B3, B4 |
| R-3 | **Prompt changed between render and click** (the next tool call raises prompt B at once; C-E10 had prompt 2 up within 120 ms) | Fingerprint of tool name and input compared inside the serial chain right before the write; one key per card nonce; after the key, no second key until a new card is drawn and clicked; confirm by the `tool_result` of that id | B3 |
| R-4 | **Hostile `tool_input`** shown in the card (fake option lines, ANSI, bidi, 300 KB) | Existing `cleanDisplay`, control and bidi chips (E5-6); nothing from the card text becomes a byte; the page sends only a `choiceId` from an enum and a nonce; labels compared exactly, never by regex on hostile text; oversize is L | B3, B6 |
| R-5 | **Digit drift**: the number of an option moves between versions or modes (plan option 1 is auto mode, C-E3) | Label to digit map comes from the matched signature of the same moment; no static digit except `allowOnce '1'` on a matched "Do you want to proceed?" dialog | B1, B5 |
| R-6 | **Stray key into the composer** (it becomes a draft, C-E10; the draft is shared with other clients, SPK-P2 C1) | Pre-flight refuses when the row is not waiting; after an `unconfirmed` outcome no key is retried without a new pre-flight | B3 |
| R-7 | **Esc side effects**: Esc denies and interrupts the turn (C-E1) | The button says so (`card.opt.deny.stop`); same effect as the terminal | B4 |
| R-8 | **Two clients at once** (terminal user presses in the same millisecond) | First answer wins in the CLI; the second key meets a closed dialog or the next prompt: covered by R-3 verification; the residual same-millisecond window is accepted and documented | B3 |
| R-9 | **Layout side effect of attaching** (a shared session lays out at the smallest client) | The key route uses the existing attach burst: attach only for the operation, dispose at once (D-5) | B3 |
| R-10 | **Terminal environment plugin runs in every session started in a Visual Studio Code terminal** (was: user-scope hook edits the owner's settings; see the spike, section 5) | No write to a user file; hook forwards only, exits 0 at once without a lease, prints only a signed decision; plugin folder regenerated and hash-checked; consent notice and stop command; hostile repo can only silence it (fail-safe) | B6a, B6b |
| R-11 | **Orphan hooks** from the patient wait (H3) | Poll 250 ms without a lease, exit after 10 min or when the parent CLI is gone (`kill -0`), TERM trap | B6 |
| R-12 | **Global spool** serves many sessions: a card for a session that has no tab, or a window answering another window's session | Routing by `session_id` in the request; a window answers only sessions it has a tab for; first writer wins by `link(tmp, dec/<id>)` (SPK-P3 R-MULTI) | B7 |
| R-13 | **Hostile text from `claude logs`** | Rendered as text only, sanitised, never used to build bytes; only the signature table decides keys | B8 |
| R-14 | **CLI version drift** (all observations are CLI 2.1.348) | Signatures keyed by version range; unknown means AR-9; a real-CLI contract test in E9 | B5, B8 |
| R-15 | **Wrong-session routing**: a key written to the terminal of another session | `InputChannel` keys terminals by job id and re-resolves by `sessionId` each time (`/clear`, `/cd` change it); the pre-flight compares row id to the card's session | B3 |

## 9. Briefs (ordered; each at most about 400 changed lines, tests included)

Sizes are ideal days, ranges, an estimate to recalibrate after B3 (the parent plan's anchor is not measured yet). Each brief runs only static checks and the build; the end-of-epic run covers the tests (working agreement). Rollback for every brief: `git revert` of its merge commit; no data migration exists except B6, whose rollback is the uninstall command and the restored backup.

| Brief | Title | Depends on | Files | Acceptance | Size (d) |
|---|---|---|---|---|---|
| **B0** | Owner decisions O-1 to O-4 recorded in `chat-panel-decisions.md` (D-9a text of section 4) | none | `docs/chat-panel-decisions.md` | Owner dated answer for each; D-9 amended or kept | 0.25 |
| **S-VT, S-SBX, S-DLG, S-MCPD** | Spikes of section 6 | none, parallel to B1 to B4 | `docs/chat-panel/spikes/` | Pass criteria of section 6; report with raw evidence | 2.5 |
| **B1** | `answer-keys.js` closed table, `planAnswer`, precondition type; copy lint test (AR-1); the `card.notice.terminal` family removed from the tables | B0 | `src/core/answer-keys.js`, `card-copy.js`, `composer-copy.js`, `test/core/answer-keys.test.js`, `test/core/copy-lint.test.js` | AR-1 lint red on the old strings, green after; table has no raw byte outside; digits 1 to 9 only | 0.75 |
| **B2** | `pending-call.js` and `waiting-hint.js`: unresolved call, fingerprint, row and job-file classification of the 7 situations | B1 | `src/core/pending-call.js`, `waiting-hint.js`, tests with the captured rows of C-E1 to E5 as fixtures | Classifies each captured row correctly; MCP row (no `waitingFor`) is recognised; an auto-approved call is not "waiting" | 1 |
| **B3** | `AnswerGateway` and `InputChannel.answer`: pre-flight, single flight, nonce, key write in the attach burst, confirm, `unconfirmed`; D-9a enforced in `isWaiting` paths | B1, B2 | `src/vscode/panel-answers.js`, `src/core/input-channel.js`, tests with fake attach (`perm-bash`, `hung`, `double`, `stale`, `changed`, `idle-stray`) | 0 bytes on every refusal path; 1 key on the happy path; confirm bound 3 s | 1.5 |
| **B4** | Route K cards in the page: `source: waiting` in `card-model`, states `stale`, `gone`, `unconfirmed`, `checking`; delete `terminalOnly` paths for requests the key route can serve; composer note rewrite | B3 | `src/core/card-model.js`, `card-protocol.js`, `card-copy.js`, `src/vscode/panel-cards.js`, `src/webview/*` card renderer, tests | AR-4 key-route numbers on the fake; AR-5, AR-7, AR-8 pass; the page has no terminal-only line | 1.5 |
| **B5** | Dialog signatures (versioned) and label-verified digits for question and plan; Approve plan only when the signature names the granted mode | B4, S-VT or its fallback | `src/core/dialog-signatures.js`, tests with golden captures (C-E2, E3, E4, E9), near-miss negatives | Plan layout `plan-auto-first` sends Esc only; a matched layout sends its own digit; unknown layout gives AR-9 | 1 |
| **B6a** to **B6d** | Replace the old B6 (user-scope install), per [`spikes/hook-in-extension.md`](spikes/hook-in-extension.md) section 7: B6a terminal environment and plugin (1.5 d), B6b hook patience and no-lease fail-open (0.75 d), B6c live check and CI leg (0.75 d), B6d read-only terminal notice R4 (1.25 d). **B6e** (consented global install, 2 d) is built only if O-4b picks R5 | B0 (O-4a to O-4d) and the F-1 digest fix; B6d needs B2 | as listed in the spike | The hook fires in interactive, `-p` and `--bg` sessions started with the variable; no file written outside `globalStorage`; the stop command clears it; the hook never prints without a signed decision | 4.25 (6.25 with B6e) |
| **B7** | Global spool routing by `session_id`, window-level lease, cards for sessions without a tab appear when the tab opens, first-writer-wins `link` | B6 | `src/core/hook-spool.js`, `src/vscode/panel-cards.js`, tests (two windows, closed tab, reload) | After a reload the pending card returns (H3); two windows give one decision | 1.5 |
| **B8** | Route L (large and malformed requests answerable) | B4 | `card-model.js`, `card-html.js`, copy, tests `hostile` | AR-6 pass; no `card.too.large` left | 1 |
| **B9** | Route D: `vt-screen.js` and dialog cards (MCP approval, rewind, elicitation, TUI view with Close) | S-VT pass, B5, O-2 | `src/core/vt-screen.js` (or the adopted dependency), `dialog-card` view, tests with the 6 golden frames | S-VT numbers hold in tests; Esc always; options only on a matched signature | 2 (split in two briefs if over 400 lines) |
| **B10** | Setup card (P): start refusal, API key, `/login`, first run, per O-3 | O-3, B4 | `src/vscode/panel-sessions.js`, card view, tests (`trust`, refusal text of C-E6) | A refused `--bg` start shows the card and retries after the step; no blind keys | 1 |
| **B11** | Epic end: fake CLI scenarios of section 7, real-CLI leg, latency gate, docs and CHANGELOG, `chat-panel-decisions.md` entries E5b-1 to E5b-n | all | `test/e2e/fixtures/*`, `test/e2e/*`, docs | All section 7 rows green; AR-1 to AR-10 verified by an independent reviewer; owner demo: every case of the inventory answered in the chat | 2 |
| **Total** | | | | | **about 17 to 21** (B6 grows from 2 to 4.25) |

### Recommended order

1. **Now, in parallel:** B0 (owner), spikes S-VT, S-SBX, S-DLG, S-MCPD, and the safe slice that needs no owner decision: **B6b** (hook behaviour) and **B1**; B6a and B6c once O-4a to O-4d are answered.
2. B2, then B3, then B4 (the key route, only after O-1 is approved).
3. B7 (global spool; fixes the reload gap without any key), B8.
4. B5 after S-VT; B9 and B10 after their decisions.
5. B11.

Why this order: the hook route (B6a to B6c, B7) answers cases 1 to 3 without writing a key, so it is the safest coverage and can ship first as a pre-release; the key route (B3 to B5) is the part that re-opens #23 and ships only after the owner's go and the independent security review.

## 10. Rollback and rollout

| Item | Rollback |
|---|---|
| Key route | One setting `familiar.cards.keyAnswers` (default off until B11 passes) turns the gateway into a no-op; cards then show read-only details with the Deny that goes through the hook, or Esc |
| Terminal environment (R1) | Command "Stop approval cards in terminals" or the setting off: `collection.clear()` and the plugin folder is removed; terminals already open keep the variable until relaunched, and the hook is fail-open. If O-4b picks R5: `Familiar: Remove approval hook` restores the backup |
| Patient hook | Setting `WAIT_SECONDS` back to 45 in `hook-settings.js`; no state |
| Copy removal | `git revert` of B1 restores the strings |

Ships as 2.0.0-rc pre-releases like the rest of the panel (plan.md section 6).

## 11. Open items and risks

| Item | Options | Recommendation |
|---|---|---|
| O-1 to O-4 | section 1 | as stated |
| S-VT fails | (a) fall back to AR-9 for plan, question and MCP grants and lean on the hook route; (b) a native pty helper (rejected: no native modules); (c) ask for a CLI-side answer API (no documented one: agent-view.md says a reply "doesn't answer" a dialog) | (a) |
| All numbers are CLI 2.1.348 | contract tests per version; signatures keyed by range | add the real-CLI leg to CI as a non-blocking job, blocking before a release |
| Job file `needs` is undocumented | use as one optional signal, never required | as stated |
| macOS and Windows key frames unverified | extend SPK-P1's `ci-check` with `1` and Esc frames | do it in B11 (0.25 d) |
| Owner is in `bypassPermissions` here | none: no prompts occur; the cards matter on other machines and on the phone | note in the demo |
