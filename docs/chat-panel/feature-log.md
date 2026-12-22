# Familiar chat panel: feature log

One row per user-visible feature of the Familiar chat panel (the 2.0 panel), including small ones: settings, copy changes and fixes that change what the user sees. Kept for the mobile app (owner's rule: mobile never lacks a feature the desktop has, unless a platform difference is recorded in the last column). Maintained by the spec side; updated at every install and whenever a builder pushes a branch.

**Head when this version was written:** `origin/feat/panel-int` `7016a39` (install 14, 2026-12-22). Branch states are read from git; "installed" means in the build installed at that head.

Seeded on 2026-12-22 from the branch list and merge history of `feat/panel-int`, `CHANGELOG.md` (Unreleased) and the contract. The status and branch columns are checked against git; the one-line "what the user sees" is the spec side's reading and is corrected as builders report.

Status words: **planned** (contract row only), **building** (a branch is pushed, not merged), **merged** (in `feat/panel-int`, not yet installed), **installed** (with the head sha). Platform note: **both** (the mobile app should offer it, in its own form), **desktop** (by nature of VS Code), **host** (needs the VS Code extension or the host script, mobile reads the result). Settings are `familiar.*` (22 now); copy keys are by prefix in `src/core/panel-copy.js` and the contract `copy-catalogue.md` (trn transcript, tool tool rows and groups, bm bookmarks, dgv digest, st status row, hist history, hdr header, imv image viewer, todo task list, new new-session, fmt formats, code code blocks, work working line, shell shell rows, diff diffs, chg changes, tbl tables, link links, err errors, plc placeholders, agt agents, cmp composer, menu command menu, card cards, sq side question).

## 1. Transcript

| ID | Feature | Branch | What the user sees | Status | Settings and copy keys | Platform note |
|---|---|---|---|---|---|---|
| F-001 | Transcript rendering of a session | panel-e3, panel-e2 | The session as a chat: user bubbles, assistant text, tool groups, thinking, working line, times | merged | trn.*, tool.*, work.* | both |
| F-002 | User message bubbles | ui-bubble, bubble-spacing | Right-aligned bubbles hugging their text, cap about 660 wide, clamped to two lines with a chevron when long (sticky and in flow), image chips and mention chips inside, time under the bubble | merged | trn.* | both |
| F-003 | Slash-command bubble | bubble-slash | A sent `/compact` or `/model x` shows in the monospace face, weight 600, in a normal bubble | merged | none | both |
| F-004 | Sticky prompt | sticky-prompt | The current prompt stays at the top while its reply scrolls under a fade; click goes back to it | merged | trn.* | both |
| F-005 | Markdown: text, lists, links, bold | ui-markdown | Body #BFBFBF, bold #D6D6D6, links in the link colour, file names that open the file | merged | link.*, fmt.* | both |
| F-006 | Tables | tables, tables-2, tables-3 | Rounded bordered tables that shrink to content, wrap cells, scroll sideways when wide, copy button (above the table below 640 px) | merged | tbl.* | both |
| F-007 | Inline code chips | inline-code, inline-code-gap, ui-type | Brighter chip with a border, tight padding (reference-based height 17), editor font first (OD-21) | installed (d00a6d3) | code.* | both |
| F-008 | Code blocks | ui-markdown | Bordered block with language label, copy button, syntax colours, no size limit | merged | code.* | both |
| F-009 | Mermaid diagrams (colours: one palette, Gantt like the reference) | ui-mermaid | Flowchart and sequence diagrams drawn in a rounded box with Show source, Expand and Copy; Expand opens a zoomable editor tab | merged | code.*, fmt.* | both (expand view is desktop) |
| F-010 | Reply action row | polish-action, fix/response-actions | Copy and Bookmark under a finished reply, time at the right; the row stays under the pointer, a green bookmark, a copy check that fades | installed (d00a6d3) | trn.* | both |
| F-011 | Selection toolbar | (Unreleased, Added) | Selecting text shows Copy, Quote and Side question next to the selection | merged | sq.*, trn.* | desktop (pointer), mobile needs a touch form |
| F-012 | Quote into the box | ui-markdown | Quote puts the lines into the message box with a `> ` prefix | merged | trn.* | both |
| F-013 | Live arrival fade | feat/smooth-arrival, fix/scroll-anchor-late | A block that arrives live fades in briefly and a tall one reads from its first line; late height changes above the view are corrected in the same frame | merged | none | both |
| F-014 | Scroll behaviour | scroll-anchor, scroll-perf | Follows the end, a scroll-to-bottom button with a new-content dot, no jump when rows change above | installed (d00a6d3) | trn.* | both |
| F-015 | Compaction divider | ui-context | A divider line "Conversation compacted . 168k to 12k tokens . auto" with a chevron | merged | trn.* | both |
| F-016 | Shell lines (`!cmd`) | ui-toolbody | "You ran a command" row with the command and its collapsible output | merged | shell.* | both |

## 2. Tool rows, groups and approvals

| ID | Feature | Branch | What the user sees | Status | Settings and copy keys | Platform note |
|---|---|---|---|---|---|---|
| F-020 | Tool groups | ui-toolbody, polish-tools, toolrows | One sentence per group ("Read a file, ran 2 commands ...") with figures, chevron, green, amber or grey mark; Collapse link at the end of an open group | merged | tool.* | both |
| F-021 | Nested tool rows | ui-toolbody, row-chevron | Rows with kind, description, meta and a chevron right after the text (OD-20), path on a second line for reads | merged | tool.* | both |
| F-022 | Command card and hook output | ui-toolbody, row-colours | Command in a card with program names bold, hook output in a lighter band | merged | tool.*, shell.* | both |
| F-023 | Diff snippets | ui-toolbody, row-colours | Edit and write rows with line numbers, red and green tints, word highlight, syntax colours | merged (colours: row-colours) | diff.* | both |
| F-024 | Blocked rows | row-colours | Amber dot and an amber "Blocked" pill, amber group mark and "N blocked" | installed (d00a6d3) | tool.* | both |
| F-025 | Send-message rows | ui-toolbody | Row with the recipient and subject, a body card, a mono footer, a status line | merged | tool.* | both |
| F-026 | Thinking rows | ui-toolbody, row-colours | Grey dot and "Thought for {time}", no chevron at rest | merged | tool.*, trn.* | both |
| F-027 | Image previews and viewer | image-preview, image-viewer | Thumbnails in bubbles and chips, a viewer tab with zoom | merged | imv.* | both |
| F-028 | Approval cards | panel-e5, polish-cards, card-accent | Permission, question and plan cards with an amber accent border, numbered options, Esc hint on Deny | merged | card.*, cards.keyAnswers, cards.terminalSessions | both (answers go through the host) |
| F-029 | Read-only cards for waiting terminals | e5b-hook | A card with the full request and "waiting in the terminal" for sessions the panel cannot answer | merged | card.* | host |
| F-030 | Signed decisions and the approval hook | e5b-hook, e5b-keys, no-inject | Answers acknowledged within 2 s or the terminal decides; Familiar never injects a prompt | merged | settings above | host |

## 3. Composer

| ID | Feature | Branch | What the user sees | Status | Settings and copy keys | Platform note |
|---|---|---|---|---|---|---|
| F-040 | Message box and footer | ui-attach, ui-status, polish-cmp-left, polish-cmp-right | Box with placeholder, add, commands button, agents chip, model and effort, clock with minutes, mode label, send or stop | merged | cmp.*, st.*, plc.* | both |
| F-041 | Footer fit at 320 px | footer-320 | Send, Queue and Stop stay inside the box; the mode shows its icon alone, the agents chip its count, Queue an icon | merged | cmp.* | both |
| F-042 | Queue while a reply runs | ui-queue | Typing while working queues the message ("Queue" button next to stop), queue bar | merged | cmp.*, st.* | both |
| F-043 | Stop button | ui-attach | Solid coral square on a dark glyph while working | merged | cmp.* | both |
| F-044 | Attachments | ui-attach | Chips for files and images, paste and drop, `[Image #N]` tokens, files kept while the session exists | merged | composer.attachOpenFile, composer.attachSelection, cmp.* | both (file chips are desktop) |
| F-045 | Open file and selection chips | ui-attach | The open file and the selected text show as chips, sent as `@path` and `@path#Lstart-end` | merged | familiar.composer.attachOpenFile, familiar.composer.attachSelection | desktop |
| F-046 | Cache clock | cache-clock | Clock with minutes, visible while a reply runs; warm, cooling, cold states | installed (7016a39) | st.* | both |
| F-047 | Context ring | ui-context | Ring in the footer from a share of the context window | merged | familiar.contextRing.threshold, st.* | both |
| F-048 | Command menu | ui-select, polish-menus | Ctrl+K menu with sections, toggles, effort slider, model picker, version line | merged | menu.*, cmp.* | both (keyboard parts desktop) |
| F-049 | Keyboard | ui-keys, e5b-keys | Ctrl+K, Esc closes a popover then stops the turn, Focus the Message Box, no default key bindings | merged | commands | desktop |
| F-050 | Waiting strip and hints | waiting-strip, hints-working | A strip when a request is waiting, working-line hints, no Esc hint (OD-14) | merged | work.*, st.* | both |
| F-051 | Task list header button and popover | feat/todo-header | A checklist icon next to the context text, only while there is a list; hover gives a text summary, click opens a popover under it (replaces the dock) | installed (d00a6d3) | todo.*, hdr.todo | both |
| F-052 | Side question | ui-btw | A popup that asks a question outside the session | merged | sq.* | both |
| F-053 | Plan mode | ui-plan | Plan document, approval card, mode label | merged | card.*, cmp.* | both |
| F-054 | Empty and error states | ui-empty, ui-errors | Empty session welcome, error, interrupted and offline rows | merged | new.*, err.* | both |
| F-055 | Add-folder button | ui-layout, polish-hdr | Adds a folder to the session (our addition, left of the pill) | removed from the header (feat/session-menu; the action moves to the three-dot menu) | addDir.*, familiar.move.addPreviousFolder | desktop |

## 4. Header, panes and navigation

| ID | Feature | Branch | What the user sees | Status | Settings and copy keys | Platform note |
|---|---|---|---|---|---|---|
| F-056 | Approvals button | feat/approvals-icon (ca510cb) | A header button between the pill and the bookmark that opens the pending approvals; the waiting strip keeps only the bypass words | installed (7016a39) | st.*, hdr.* | both |
| F-078 | Header context text | feat/header-context (1c2a5f0) | "861k/1M 86%" after the title (warning from 80 %, danger from 95 %), hidden at 480 px and below | installed (d00a6d3) | hdr.ctx, st.* | both |
| F-079 | Background-tasks chip | feat/header-context (1c2a5f0) | "{n} tasks" chip before the agents chip; opens the Agents modal at Background tasks | installed (d00a6d3) | agt.*, cmp.* | both |
| F-080 | Per-item message queue | feat/queue-items | A queued message is a dashed box above the composer with "Queued"; on hover trash, edit and send-now buttons | building | cmp.*, st.* | both |
| F-081 | Header order swap | fix/header-swap (386bf5c) | pill before our buttons; context text and pill drop at narrow widths | pushed | hdr.* | desktop |
| F-082 | Header shows directory and git tags, no title | feat/header-dir-git | The header shows the session directory followed by git tags (branch, worktree, PR #n) instead of the session title; no reference capture shows git tags (our design) | pushed (feat/header-dir-git 325fa68) | hdr.* | both (mobile shows the same tags in its session header) |
| F-083 | Branch moved from the composer to the header | feat/header-dir-git | The branch (and PR) no longer sit in the status row under the message box; they are header tags | pushed (feat/header-dir-git 325fa68) | hdr.*, st.* | both |
| F-084 | Auto-compact on "Prompt is too long" | feat/autocompact | When the CLI answers "Prompt is too long", the panel sends /compact once and re-queues the failed message; the reference behaviour (the vendor compacts by itself) has no capture | pushed (feat/autocompact 8b9f89c) | cmp.*, st.* | both (the host runs it; mobile shows the state) |
| F-085 | Wavy "Compacted" divider with the pre-compaction percent and time | feat/autocompact | A full-width wavy line labelled "Compacted . 97% of 1M context . 14:32" marks a compaction; earlier history stays visible; amends FC-TRN-23 (was a plain rule); no reference capture | pushed (feat/autocompact 8b9f89c) | trn.* | both |
| F-086 | Context popover: inline "Compact now" that queues while the agent works | feat/autocompact | Compact now is inline in the context popover and, while the agent is working, queues the compaction instead of blocking (non-blocking chat) | pushed (feat/autocompact 8b9f89c) | cmp.*, st.* | both |
| F-087 | Chat history (the header History button lists this chat's messages) | feat/chat-history | The History button (renamed "Chat history") lists the messages of THIS chat: with an empty search only the user's own messages (prompts and typed slash commands), newest first, first line ellipsised, a picture marker, the time right-aligned (HH:mm today, else 5m / 3h / 2d; tooltip full local time). Typing searches user messages and assistant reply text (never thinking, tool input or output, meta, compaction summaries), case- and accent-insensitive, every word must match; each hit shows You or AI, a snippet with the hit highlighted (text only) and the time. The search runs in the host over a text index built backwards from the end of the transcript, debounced 150 ms, newer keystrokes cancel older ones, results paged 100 at a time with no cap, updated live. Enter or a click closes the popover and scrolls to the message (older pages load as needed, messages above a compaction divider are reachable, kept clear of the sticky prompt bar), flashes it 1.5 s (a still tint under reduced motion) and highlights the matched words in an assistant reply. Keys: Up and Down, Enter, Esc back to the button. Wire format for a mobile client: history.open, history.query {query, rows}, history.choose {i}, history.close; reply history {query, state, mode, more, rows [{n, i, role, label, marks, lead, trail, pics, time, tip}]}; reveal = transcript.reveal {epoch, item, terms} | pushed | hist.* | both (mobile needs the same list and reveal; the index is built on the host) |
| F-088 | Switch Session command | feat/chat-history | Session switch, rename, archive and delete left the header popover: they live in the sidebar and in the command "Familiar: Switch Session..." (a quick pick with Rename, Archive and Delete buttons) | pushed | commands | desktop (quick pick); mobile has its own session list |
| F-089 | Prompt recall in the composer | feat/chat-history | Up and Down in the message box walk this chat's sent prompts (newest first, no cap, consecutive duplicates collapsed, text only); the draft and chips are restored past the newest; Up on the first visual line or an empty box, Down on the last line; not during IME composition or while the slash or mention popup is open; prompts sent from the terminal or other devices and typed slash commands count. Wire: recall.want {below, count} -> recall.page {below, items [{i, text}], end}; live recall.tail {from, items} | pushed | cmp.* | both (mobile: a history gesture in the composer) |
| F-090 | Session three-dot menu in the header | feat/session-menu | A three-dot menu after "new chat": Open in Terminal, Rename Session..., Dismiss Background (confirm; runs `claude rm <jobId>`, keeps the conversation, never forces, shows the CLI's refusal; background jobs only), Change Directory... (stops the process, moves with `/cd`), Add Directory... (`/add-dir`), Manage Directory... (live list: primary plus added directories from the job's respawn flags, transcript records of added and removed directories, and settings additionalDirectories; removal only in the CLI's /permissions > Workspace), Copy Title, Copy Session ID, Copy Directory, Delete Session... (red, confirm); the header add-folder button is removed; the sidebar loses "Open in Familiar Panel" (Open does it), Attach to Terminal becomes Open in Terminal (on by default), Restart on Current Version becomes Restart, Move to Folder becomes Change Directory, Add and Manage Directory show on running sessions | pushed | commands, hdr.* | both (mobile: the same actions in its session screen menu; Open in Terminal maps to its terminal fallback) |
| F-060 | Header | polish-hdr, header | Title, +added -removed pill, bookmark, history, new session | merged | hdr.* | both |
| F-061 | History popover | e7, polish-hdr | Search row and sessions with their time, under the title row | merged | hist.* | both |
| F-062 | Bookmarks pane | panel-e7b, polish-bmk | Bookmarked replies of the session, Show in session, undoable removal; a picker of all sessions' bookmarks | merged | bm.*, command familiar.bookmarks | both |
| F-063 | Floating layout | ui-layout, dock-height | Header and composer float over a full-height transcript; the dock never exceeds about 60 % of the panel | merged | none | desktop layout (mobile has its own) |
| F-064 | Agents modal | ui-agents, ui-agents-modal, fix/agents-state | A centred dialog listing the main agent, sub-agents (status, time, tokens), background tasks; detail view with report, prompt, tool calls, Open transcript; narrow and wide | installed (d00a6d3) | agt.* | both |
| F-065 | Agents chip | ui-context | "N agents" with a three-dot mark in the footer; opens the modal | merged | agt.*, cmp.* | both |
| F-057 | Model menu and two-step picker | ui-model (new branch) | The footer model button opens a menu with the models (description and price per row), a check on the current one, an Effort slider and an Ultracode toggle; our picker chooses the family first, then the version | installed (7016a39) | cmp.*, menu.* | both |
| F-058 | Commands menu complete and working | ui-model (new branch) | Sections Context, Session, Model, Customize, Settings, Account, Support with hints, toggles, slider and the version line; every row works (FC-MNU-20) | installed (7016a39) | menu.*, cmp.*, st.* | both (some rows host-only) |
| F-066 | Decision digest | digest-core, digest-ui | An assistant reply that ends with a `familiar-digest` block gets answer buttons; a "Decisions" chip in the status row; a dialog listing open and decided items | installed (d00a6d3) | familiar.digest.enabled, familiar.digest.answerMode, dgv.* | both |
| F-067 | Needs-you banner and tab badge | feat/tab-badge | A bar when something needs you; a badge on the chat panel tab | installed (d00a6d3) | st.* | both |
| F-068 | File links | feat/file-links | Paths in the text open the file; the host resolves and stats them | installed (7016a39) | link.* | host |

## 5. Sessions, open flow and hand-off (extension)

| ID | Feature | Branch | What the user sees | Status | Settings and copy keys | Platform note |
|---|---|---|---|---|---|---|
| F-070 | Open goes to the Familiar panel | panel-e8, open-flow | Open, a row click and every notification button open the session in a Familiar tab of this window | merged | familiar.otherFolderOpen | desktop |
| F-071 | Hand-off to the Claude Code panel (off) | panel-e8 | Retry in Chat Panel, Send to Background and the continue flow only when the setting is on | merged | familiar.officialPanel.enabled, familiar.attachInTerminal.enabled | desktop |
| F-072 | Familiar mark on tab and rows | familiar-icon, ui-brand | The mark on the tab, on the project row and "Familiar" in the row description | merged | none | desktop |
| F-073 | Status column ring | ui-brand | A working session shows a ring with a turning amber arc | merged | none | desktop (tree) |
| F-074 | Instant send | latency | The working line and Stop appear in the same frame; first byte about 250 ms after the press | merged | work.* | host |
| F-075 | No artificial limits | no-limits | No caps on images, sizes, paths, commands or diagrams; context window is the only limit | merged | none | both |
| F-076 | Transcript text antialiasing | fix/lcd-text | Transcript text is drawn with LCD subpixel antialiasing like the reference (body 0.52, bubbles 0.53 of the ink pixels fringed) | installed (d00a6d3) | none | desktop |
| F-077 | Row click target | fix/row-click-target | A tool or agent row opens from a click anywhere on the row | installed (d00a6d3) | none | both |

## 6. How to update

- A builder pushes a branch: add or edit its row (status `building`, the sha).
- A branch merges into `feat/panel-int`: status `merged`, the head sha.
- An install: status `installed` with the head sha, and the line "Installed build" at the top.
- A new setting or copy prefix: the settings and copy column; a new parity row: `contract/parity-rows.md`.
