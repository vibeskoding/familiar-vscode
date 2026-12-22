# Familiar chat panel for Visual Studio Code: plan

Owner request, 2026-12-22: Familiar gets its own chat panel in Visual Studio Code. Its layout, positions, sizes and
features match the chat panel of the Claude Code extension for Visual Studio Code 1:1; this is the floor, not negotiable.
Features follow `familiar-mobile` (prototype SPEC/CONTRACT/PARITY, plan `docs/plan/`); only components, style and icons are
chosen anew. Known gap named by the owner: the header group `+357 −77` (session diff count), Bookmark, History and New chat.

## 1. Outcome and done

| Item | Definition |
|---|---|
| Milestone | **Familiar 2.0: the Familiar chat panel** |
| Demo the owner accepts | In the owner's VS Code: open any session (any folder, background or new) in the Familiar panel; chat, slash commands, @-mentions, attachments, approvals, plan review, questions, diffs, bookmarks, history and New chat work; close the panel and the session keeps running; reopen it from another window or the phone and it shows the same live session; no continue prompt is ever injected |
| Parity floor | Every parity row (§5) at F2 (looks and behaves the same to the user) or better, side by side with the reference, except the rows in the deviation register (§7) |
| Pain points closed | 1 instant close detection, 2 no stop/restart and no injected prompt, 3 one live session on many clients, 4 every project's sessions in one place, 5 full slash commands, 6 copy on select |

## 2. Route (reverse-engineering playbook)

| Component | Route | Allowed inputs | Forbidden inputs |
|---|---|---|---|
| Claude Code extension for VS Code (`anthropic.claude-code`, proprietary, closed) | **R4** (closed binary) | Public docs (code.claude.com/docs, the VS Code page); observation of its UI in the owner's own VS Code: screenshots and pixel measurements | Its code, webview bundle, DOM, CSS, strings files; DevTools on its webview; its icons, logo, copy and screenshots in our product |
| Claude Code CLI | R4 | Public CLI reference; documented flags and output (`agents --json`, `attach`, `--bg`, hooks); transcripts on our own machine | Its code; undocumented internals as a contract |
| Claude Agent SDK | Not used | — | Bundling it (proprietary code in our MIT bundle); reading its code |
| familiar-mobile prototype, plan, conformance corpus | Ours (MIT) | Everything | — |

- Counsel gate: Vibeskoding has no lawyer on retainer. The owner accepts the residual risks in writing (open item O-1);
  agents never count as counsel.
- Trademark rules of `familiar-vscode/CLAUDE.md` hold: no Claude mark, spark shapes, terracotta `#D97757` or cream
  palette; our copy and icons. Layout, sizes and positions may match (functional, standard VS Code chat pattern).
- Separation: the specification side (parity analyst) alone looks at the reference screenshots and writes the contract in
  numbers and words; build agents get the released contract only, never the screenshots.

## 3. Architecture

The panel renders; it never owns the session. This is the familiar-mobile host design, run locally.

```mermaid
flowchart LR
  W[Familiar panel webview] --> X[Extension host]
  X -->|read, tail| T[Transcript jsonl]
  X -->|bracketed paste| P[Hidden terminal: claude attach]
  X -->|list, start, stop| C[claude agents and bg]
  H[familiar-hook] -->|cards| S[Spool]
  X -->|read cards, write answers| S
  P --> D[Background session]
  D --> T
  D --> H
```

| Concern | Design | Reuse |
|---|---|---|
| Output | Tail the session transcript (append-only, offset commit at the last newline); the same tolerant parser as mobile | `familiar-mobile/conformance/` corpus; familiar-vscode `projects.js`, `search.js` readers |
| Input | `claude attach <id>` in a VS Code terminal created with `hideFromUser: true` (VS Code's own pty: no native module); text sent as one bracketed paste + Enter after stripping control characters; Esc and Ctrl+C sent as keys | familiar-mobile §6.5 composer rules; familiar-vscode `terminals.js` |
| Session life | Background sessions of Claude Code (`--bg`); the panel attaches and detaches; closing the panel only disposes the hidden terminal (`onDidDispose`, instant) | familiar-vscode agents source |
| Approvals, questions, plan review | The familiar-mobile hook package (consent, global install, spool, lease); cards in the panel answer through the spool; the terminal stays the fallback | familiar-mobile §5 (host contract) |
| Interactive slash commands (menus in the TUI) | Shown by revealing the session's terminal in the editor area for that step (dialog fallback), then back to the panel | familiar-mobile "dialog fallback" |
| Diffs | Edit and Write tool calls open VS Code's own diff editor (`vscode.diff`); the header count `+n −m` sums the session's edits | VS Code API |
| History and New chat | History lists sessions from the Projects data (all folders, search); New chat starts a background session in a chosen folder | familiar-vscode Projects source, search index |
| Bookmarks | Per response, stored in Familiar global state; Bookmarks list in History | familiar-mobile DEC-92, SC-86 |
| Look | Webview with VS Code theme variables; codicons (MIT) for icons; one token module with the contract's measured values | familiar-mobile DEC-101 tokens (values re-measured for desktop) |

**Open goes to the Familiar panel only (owner, 2026-12-22).** Familiar no longer opens sessions in the Claude Code extension's
panel. Two of today's features stay in the code but are switched off by default, each behind its own setting:

| Setting | Default | When on |
|---|---|---|
| `familiar.attachInTerminal.enabled` | `false` | "Attach on Terminal" is offered (menus, commands) |
| `familiar.claudePanel.enabled` | `false` | "Open with the Claude Code extension" is offered: today's hand-off (stop, open in that panel, pre-filled continue prompt) |

While a setting is off, its commands, menu entries and inline buttons are hidden, and no code path starts it (including
needs-input notifications and the click on a row). Open, a click on a session row and every notification action open the
Familiar panel. Both of the owner's machines keep the defaults (no user setting enables them).

## 4. Spikes first (each time-boxed, pass/fail)

| Id | Question | Pass when | Box |
|---|---|---|---|
| SPK-P1 | Hidden-terminal attach as the input channel | Send text, a slash command, Esc and Ctrl+C to a background session from a webview; the transcript shows each within 1 s; disposing the panel leaves the session running; Linux, macOS and Windows in CI | 1 d |
| SPK-P2 | Two clients on one session | The Familiar panel in two VS Code windows plus `claude attach` in a terminal: all see the same turns, input from any reaches it, none forks the session | 0.5 d |
| SPK-P3 | Approvals in the panel | A permission request, a question and a plan review appear as cards through the hook spool and are answered from the panel; the terminal prompt clears | 1 d |
| SPK-P4 | Slash command coverage | Every command in the session's list classified: runs from the panel / needs the terminal step / not available; list read without starting a model turn | 0.5 d |
| SPK-P5 | Render budget | A 10,000-turn transcript opens in ≤ 1 s to the last screen, scrolls at 60 fps, live tail adds ≤ 16 ms per turn, webview heap ≤ 150 MB | 1 d |

A spike that fails twice stops its epic; the figures go to the owner with options.

## 5. Contract phase (specification side, before any build task)

| Artefact | Content | Source |
|---|---|---|
| Surface inventory | Every element of the reference panel: header (title, diff count, Bookmark, History, New chat), transcript items, tool rows, cards, composer and its footer, menus (`/`, `@`, mode, model), empty state, history list, settings entry; count with source and date | Owner screenshots (copied from the familiar-mobile session image store into `familiar-mobile/.cache/<date>_reference/` with a provenance list), fresh observation in the owner's VS Code, public docs |
| Layout contract | Per element: position, size, padding, gap, font size and weight, radius, colour role (theme variable, not a value), hover and focus states, at panel widths 300, 400, 600, 900 px | Pixel measurements of the screenshots; familiar-mobile CONTRACT.md as a cross-check |
| Feature contracts | Behaviour per feature with examples and states (empty, loading, working, error, offline, read-only) | familiar-mobile SPEC SC-xx chat screens, DEC-79/91/92/94/97 |
| Parity rows | One row per observable capability: id, fidelity class (F0/F1/F2), status, test | — |
| Copy catalogue | Every string, our own words | familiar-mobile copy, VS Code conventions |
| Icon map | Each control to a codicon (MIT); no reference icon redrawn | codicons |

## 6. Epics and tasks (build side, after the contract is released)

Sizes are ideal days, a range per task, summed from leaf tasks; the anchor (familiar-vscode 0.1.x–1.0 delivery) is not
measured yet, so these are estimates to recalibrate after E2 (open item O-3).

| Epic | Tasks | Size (d) |
|---|---|---|
| E0 Contract | Route record and owner acceptance; reference copy and provenance; surface inventory; layout contract at 4 widths; feature contracts; parity rows; copy catalogue; icon map | 3–5 |
| E1 Spikes | SPK-P1..P5 | 4–5 |
| E2 Panel shell | WebviewPanel in the editor area and a secondary side bar view; CSP and message protocol (typed, versioned); state restore on reload; token module; header: title, diff count, Bookmark, History, New chat | 3–4 |
| E3 Transcript | Tolerant parser on the shared corpus; markdown and code (one highlighter, VS Code palette); tool-call timeline with grouping; subagent rows; thinking; compaction divider; images; response row (copy, bookmark, time); quote selection into the composer; live tail; load earlier | 6–9 |
| E4 Composer | Text box (grows to 40 %); `+` attach file and image; `@` file mentions (workspace index); `/` menu from the command registry; mode picker (session's own modes); model and effort; context gauge; working line and clock; Send, Stop, Queue; Esc interrupt; shortcuts; copy on select | 5–7 |
| E5 Cards | Hook package install with consent (reuse mobile's); permission card (full verbatim input, control and bidi characters visible); question card; plan review; races (answered elsewhere); terminal step for interactive commands | 4–6 |
| E6 Diffs | Edit and Write rows open `vscode.diff` (before and after from the tool input); session diff count; per-file list | 2–3 |
| E7 Sessions | History (all folders, search, bookmarks list); New chat (folder pick, starts `--bg`); open from the Familiar sidebar into the panel; one panel per session, reuse on reopen; read-only state when another client owns input, if SPK-P2 requires it | 3–4 |
| E8 Integration | Open, row click and notification actions go to the Familiar panel; `familiar.attachInTerminal.enabled` and `familiar.claudePanel.enabled` (both default `false`) gate Attach on Terminal and the Claude-panel hand-off, hiding their commands, menus and buttons when off; migrate tests; docs, walkthrough, CHANGELOG | 2–3 |
| E9 Verify | Unit and integration tests per task; E2E on 3 OS (fake CLI + real-CLI leg); side-by-side walk against the reference at 4 widths with a findings list; accessibility review; performance gate (SPK-P5 budget) | 4–6 |
| **Total** | | **36–52** |

Order: E0 and E1 in parallel → E2 → E3 and E4 in parallel → E5, E6, E7 → E8 → E9. Each epic ends with its own
end-of-unit test run and review, per the working agreement. Releases: 1.x patch releases continue; the panel ships as
**2.0.0-rc** pre-releases (0.9-style channel rules adapted) and then 2.0.0.

## 7. Deviation register (known differences, each decided)

| Id | Difference | Reason |
|---|---|---|
| DV-1 | Our icons (codicons) and our copy | Trademark and clean room |
| DV-2 | No Claude logo, spark or brand colours | Trademark |
| DV-3 | Interactive TUI menus open the terminal for that step | Only the CLI draws them; nothing else documented |
| DV-4 | Anything the reference does through its own private protocol with the CLI that has no documented route | Clean room; each case recorded when found, with the closest documented behaviour |

## 8. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Hidden-terminal input is unreliable on one OS | Input lost or garbled | SPK-P1 on 3 OS; fallback: visible terminal step |
| Hooks needed for cards | Global install touches the user's settings | Mobile's consent screen, dry-run preview, backup, uninstall; same package for both products |
| Reference UI changes | Parity drifts | Re-observe before each release; new observations are new decisions |
| Transcript lags the live screen | Late turns | The PTY is truth for "now" (working line from the agents feed) |
| Scope size (36–52 d) | Long time before value | Spikes first; ship the panel behind the setting from E4 on as pre-releases |

## 9. Open items for the owner

| Id | Item | Options | Recommendation |
|---|---|---|---|
| O-1 | Residual-risk acceptance (no counsel) | **Accepted by the owner, 2026-12-22** ("resiko hukum apa si ... langsung aja"): no counsel review; trademark and clean-room rules of §2 still hold | Done |
| O-2 | Start | **Started 2026-12-22** (owner: "langsung aja") | Done |
| O-3 | Sizing anchor | Re-measure after E2 / keep the range | Re-measure after E2 |
