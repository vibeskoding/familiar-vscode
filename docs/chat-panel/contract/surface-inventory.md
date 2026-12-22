# Surface inventory: reference chat panel (contract E0, document 1 of 7, version 0.4)

**Version 0.4 (2026-12-22, checksum: recompute):** sections 2.19 and 2.20 add 13 rows of our own design (kind G; 207 in total) for shell mode, the Open routing and its flags, the mode steps, the pill dash, the diagram budget and the link title. No screenshot was added and no reference observation stands behind them. The clock keeps its row (SI-CMP-17): its hidden state while working is a state, not a surface.

**Version 0.3 (2026-12-22, checksum: recompute):** sections 2.16 to 2.18 add 47 rows (194 in total): 12 observed on the owner screenshots S19 and S20 (OBS-PNL-019, 020) and 35 of our own design from the mobile parity diff and the owner. S19 and S20 are classified as reference screenshots, owner's own session, no company data seen. Sections 3 to 7 are unchanged and keep their version labels.

Version 0.2 (2026-12-22) adds screenshots S16, S17 and S18, the owner's answers, docs W-008 to W-010, and the add-folder addition. Sections 2.1 to 2.10 and 3, 4 are the 0.1 text with their old kind letters; sections 2.11 to 2.15, 6 and 7 hold the 0.2 rows, kind changes, counts and open items, and take precedence.

Behaviour-only document, written without reference source code, DOM, CSS, string files or DevTools output, and without our implementation code. Specification side only.

| Item | Value |
|---|---|
| Reference product | Claude Code extension for Visual Studio Code (public interop id `anthropic.claude-code`) |
| Edition and design | Marketplace extension, "new look" design on (the command menu offers a switch back to the old look, OBS-PNL-010) |
| Version | **2.1.353** from the version line at the foot of the command menu (OBS-PNL-010). The public docs describe the default design as of 2.1.339 (W-002). All other screenshots, S16 to S18 (2026-12-22) included, carry no version: assumed the same or later, **[UNVERIFIED]** |
| Instance and account | The owner's own VS Code on afa-pc (Ubuntu), the owner's own login. Bypass mode was active in OBS-PNL-006, 013 and 014 |
| Themes | Dark (OBS-PNL-001 to 012, 015) and light (OBS-PNL-013, 014) |
| Observation window | Screenshots taken 2026-12-19 to 2026-12-22 (S16 to S18 on 2026-12-22, around 02:20 +07:00 judging by the 2:04 AM response time in S17), exact times unknown (OBS-PNL-005 shows a message time of 04:11 on 2026-12-21, +07:00). Docs and docs images read 2026-12-22 |
| Route and approvals | R4 (closed binary). No counsel review exists; the owner accepted the residual risk in writing on 2026-12-22 (plan O-1). No agent counts as counsel |
| Scope | Every element of the chat panel visible in the classified screenshots or described in the public docs: header, transcript, tool rows, cards, composer, menus, history, empty state, plus the reference's own Sessions view as an adjacent surface |

Reading keys. `Oxxx` is OBS-PNL-xxx (a classified owner screenshot, register in `familiar-mobile/.cache/20261222_reference/PROVENANCE.md`). `W-nnn` is a public docs page or docs image read on 2026-12-22. `B-201` is our own redesign brief quoting the owner's description of screenshots that I could not locate in the image stores. Evidence kind: **O** observed in a classified screenshot, **D** public docs text or docs image only, **B** described only in our brief (no classified screenshot), **U** unknown (neither seen nor documented).

## 1. Screenshot classification (33 images, 6 session image stores)

| Class | Count | Images |
|---|---|---|
| Reference panel, pure | 17 (S02 duplicates S01, so 16 distinct) | S01 to S13 and S15 to S18 (below) |
| Reference panel, mixed | 1 | S14: reference panel on the right, our Familiar sidebar on the left (only the panel part is used) |
| Ours or unrelated | 18 | N01 to N18 (below) |
| **Total classified** | **36** (33 in 0.1, plus S16, S17, S18) | |

| Id | Origin (session / file) | Shows |
|---|---|---|
| S01 | f97ed4fb / 3.png | Dark. Expanded tool group with agent row, send-message block, working line |
| S02 | f97ed4fb / 4.png | Dark. Same view as S01 (same dimensions; duplicate unless the checksum differs) |
| S03 | f97ed4fb / 5.png | Dark. Finished group header in keyboard focus, expanded rows |
| S04 | f97ed4fb / 6.png | Dark. Assistant paragraphs, collapse link, single-call rows |
| S05 | f97ed4fb / 7.png | Dark. User bubble with two image chips, rewind icon, timestamp, running group, working line with stop hint |
| S06 | f97ed4fb / 8.png | Dark. Composer while working, bypass mode |
| S07 | f97ed4fb / 9.png | Dark. Command menu, top |
| S08 | f97ed4fb / 10.png | Dark. Command menu, middle |
| S09 | f97ed4fb / 11.png | Dark. Command menu, lower |
| S10 | f97ed4fb / 12.png | Dark. Command menu, bottom with version line |
| S11 | f97ed4fb / 13.png | Dark. Composer footer crop with context ring |
| S12 | f97ed4fb / 15.png | Dark. Composer with typed text, footer |
| S13 | ed765c25 / 4.png | Light, full window. Editor-tab panel (header group, transcript, composer) plus the reference Sessions view |
| S14 | ed765c25 / 5.png | Light, full window. Same panel, our sidebar on the left |
| S15 | 2c15d282 / 2.png | Dark crop of the header group (diff count, bookmark, history, new chat) |
| S16 | 2c15d282 / 3.png | Dark, wide (2112 x 1635): the multi-file changes tab opened from the header pill, with a file list on the right; several session tabs in the tab strip |
| S17 | 2c15d282 / 4.png | Dark, wide: panel with the Bookmarks pane open at the right; header group with pill, toggled bookmark, history, new chat; response action row; scroll-to-bottom button; composer with an attachment chip and typed text |
| S18 | 2c15d282 / 5.png | Dark, wide: running tool-call group with agent rows, working line, composer in the working state, header pill with thousands abbreviated, markdown table, inline code (owner: the tool-call display must match) |

Not reference (kept out of the contract): N01 to N03 (f97ed4fb 1, 2, 14: mobile prototype), N04 to N07 (ed765c25 1, 2, 3, 6: Familiar sidebar), N08 (ed765c25 7: our GitHub page), N09 (ed765c25 8: VS Code crash dialog, neither product), N10 to N15 (ba189653 1 to 6: kodxgigas admin console), N16 and N17 (08c48105 1, 2: Familiar tooltip and toolbar), N18 (2c15d282 1: Familiar toolbar).

Public docs images used as extra evidence (rung 1): W-004 history popover, W-005 prompt box, W-006 side-bar overview, W-007 proposed-edit card. Their yellow outlines and numbered badges are the docs' own annotations, not UI.

## 2. Inventory rows

### 2.1 Placement and chrome (PLC, 8 rows)

| ID | Element (own words) | Evidence | Kind |
|---|---|---|---|
| SI-PLC-01 | Panel as an editor tab: tab carries the reference icon, the session title and a close button | O013, O014 | O |
| SI-PLC-02 | Panel as a side bar view: the view title bar holds history, new chat, maximise and close; a title row sits under it | W-004, W-006, W-007, W-003 | D |
| SI-PLC-03 | Launch icon in the editor title bar of an open file | W-001, W-006 | D |
| SI-PLC-04 | Status bar entry at the right that opens the panel | O013, W-006 | O |
| SI-PLC-05 | Extra actions at the right end of the tab strip: launch icon, one more icon (not identified), split editor, more | O013 | O |
| SI-PLC-06 | Tab dot: one colour while waiting for permission, another when work finished while the tab was hidden | W-002 | D |
| SI-PLC-07 | Onboarding checklist icon (hideable by a setting) | W-003 | D |
| SI-PLC-08 | Tab title follows the session title | O013 | O |

### 2.2 Header (HDR, 9 rows)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-HDR-01 | Header row in the webview with a bottom divider, one line high | O013 | O |
| SI-HDR-02 | Session title, bold, left | O013, O015 | O |
| SI-HDR-03 | Session diff count: one bordered pill with an added figure and a removed figure | O013, O015, W-006 | O |
| SI-HDR-04 | Bookmark button | O013, O015 | O |
| SI-HDR-05 | History button (clock with a counter-clockwise arrow) | O013, O015 | O |
| SI-HDR-06 | New chat button (plus) | O013, O015 | O |
| SI-HDR-07 | History popover: search field on top, rows with title left and relative time right | W-004 | D |
| SI-HDR-08 | Side bar variant: history, new chat, maximise, close live in the view title bar; the title row keeps the pill and the bookmark | W-004, W-006, W-007 | D |
| SI-HDR-09 | What the pill and the bookmark do when clicked | none | U |

### 2.3 Transcript (TRN, 23 rows)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-TRN-01 | One centred reading column holding every item; thin vertical scrollbar at the panel's right edge | O013 | O |
| SI-TRN-02 | User message: right-aligned, shrink-to-fit rounded bubble; slash-command text in monospace | O013, O005 | O |
| SI-TRN-03 | Attachment chips in a user bubble: small thumbnail and a numbered label, above the text | O005 | O |
| SI-TRN-04 | Message time under the bubble, right-aligned, muted | O005 | O |
| SI-TRN-05 | Rewind affordance: a small curved-arrow icon left of each user bubble | O005, W-002 | O |
| SI-TRN-06 | Fork from a message | B-201, W-002 | B |
| SI-TRN-07 | Context chip at the top of a user message (file or selection, with file icon) | W-006, W-007 | D |
| SI-TRN-08 | Assistant text: plain paragraphs, no avatar, no bubble | O004, O013 | O |
| SI-TRN-09 | Inline code chip | O013, O004 | O |
| SI-TRN-10 | Bold text and bullet lists | O013 | O |
| SI-TRN-11 | Table: full column width, bordered cells, first column in monospace | O013 | O |
| SI-TRN-12 | Fenced code block inside an assistant message | none (only the tool-row preview is seen, W-006) | U |
| SI-TRN-13 | Grey dot marker for assistant text lines that sit among tool rows | W-006, B-201 | D |
| SI-TRN-14 | File names as accent-coloured links followed by a dimmed folder path | O003, W-006 | O |
| SI-TRN-15 | Section divider: wavy rule with a centred muted label (seen once, after a session-exit command) | O013 | O |
| SI-TRN-16 | Idle notice: info icon and one muted sentence saying the next message may be slower and costlier | O013, W-002 | O |
| SI-TRN-17 | Diagram rendering for flowchart text | W-002 | D |
| SI-TRN-18 | Response action row: copy, bookmark, time | B-201, W-002 | B |
| SI-TRN-19 | Selecting transcript text offers a quote that lands in the composer | B-201 | B |
| SI-TRN-20 | Scroll-to-bottom button | B-201 | B |
| SI-TRN-21 | Your message pinned at the top while a long reply scrolls | W-003 | D |
| SI-TRN-22 | Message times shown on hover | W-003 | D |
| SI-TRN-23 | Find in conversation | W-002 | D |

### 2.4 Tool rows (TOL, 17 rows)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-TOL-01 | Tool group header: a sentence summarising what ran, with a chevron | O003, O005 | O |
| SI-TOL-02 | Running group header: ring status mark, call count with a chevron | O001 | O |
| SI-TOL-03 | Keyboard focus outline around a whole group header | O003 | O |
| SI-TOL-04 | Timeline: one thin vertical rule with a status dot per row (done, running ring, failed) | O001, O003 | O |
| SI-TOL-05 | Tool row: muted tool name, one-line description, right meta (result size or duration), chevron | O001, O003 | O |
| SI-TOL-06 | Tool row whose target is a file: accent link plus dimmed folder | O001, W-006 | O |
| SI-TOL-07 | Write or edit row with an added-lines count and an expand control | W-006 | D |
| SI-TOL-08 | Expanded input block: bordered, label row, body, monospace footer strip | O001 | O |
| SI-TOL-09 | Code preview in a row: line numbers, "N more lines" toggle, open-in-editor link | W-006 | D |
| SI-TOL-10 | Agent (sub-agent) row: label and a muted right side with tokens, tool count, time | O001, O005 | O |
| SI-TOL-11 | Background indicator row with a transcript icon at the right | O001 | O |
| SI-TOL-12 | "Collapse" link at the end of an expanded group | O001, O004 | O |
| SI-TOL-13 | Single-call row in past tense with a chevron | O004, O005 | O |
| SI-TOL-14 | Run-in-background action under a running command or agent | W-002 | D |
| SI-TOL-15 | To-do list that stays visible in focus view | W-003 | D |
| SI-TOL-16 | Focus view: tool calls, results and thinking collapse behind rows (switch in the command menu) | O009, O010, W-003 | O |
| SI-TOL-17 | Thinking row | W-003 | D |

### 2.5 Working line (WRK, 4 rows)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-WRK-01 | Animated three-dot mark, a rotating verb, elapsed time | O001, O005 | O |
| SI-WRK-02 | Phase and token count after the elapsed time | B-201 | B |
| SI-WRK-03 | **Withdrawn (DV-C3, owner request 2026-12-22):** was the key hint at the right, a keycap for Esc and the word for stop | O005 | O |
| SI-WRK-04 | Queue state: the input placeholder changes while the agent works | O006, W-005 | O |

### 2.6 Cards (CRD, 11 rows)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-CRD-01 | Edit permission card: title with the file name in monospace, collapse chevron, folder and added count, diff preview, four numbered options, selected option filled, Esc hint on the decline row | W-007 | D |
| SI-CRD-02 | Permission card for a command or other tool | W-002 | D |
| SI-CRD-03 | Left and right arrow keys change where an approval is saved | W-003 | D |
| SI-CRD-04 | Question card | W-002, W-003 | D |
| SI-CRD-05 | Plan review: the plan opens as a Markdown document in the editor, the approval prompt stays in the panel | W-002 | D |
| SI-CRD-06 | Prompt asking to share terminal text with the agent | W-002 | D |
| SI-CRD-07 | Consent prompts for usage credits and for switching model after a flagged request | W-003 | D |
| SI-CRD-08 | Proposed edit opened as a diff in the editor with accept and reject per change | W-002, W-007 | D |
| SI-CRD-09 | Notebook cell run confirmation (a VS Code quick pick, outside the panel) | W-003 | D |
| SI-CRD-10 | Sign-in screen with account choices | W-001 | D |
| SI-CRD-11 | Error row inside the conversation | none | U |

### 2.7 Composer and footer (CMP, 19 rows)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-CMP-01 | Composer box: bordered, rounded, text row on top, footer row below | O006, O012, O013, W-005 | O |
| SI-CMP-02 | Text row with a muted placeholder; Enter sends, Shift+Enter adds a line | O006, O013, W-002 | O |
| SI-CMP-03 | Suggested next prompt as ghost text, accepted with Tab | W-003 | D |
| SI-CMP-04 | Add button (plus) | O006, O013 | O |
| SI-CMP-05 | Commands button (slash in a small box) | O006, O013 | O |
| SI-CMP-06 | Model and effort button: model name plain, effort muted | O006, O013 | O |
| SI-CMP-07 | Selection chip: line count and a remove cross | W-005 | D |
| SI-CMP-08 | Open-file chip with a remove cross | W-006 | D |
| SI-CMP-09 | Agents chip: animated mark, count, label, in the activity colour | O006, O011, O012 | O |
| SI-CMP-10 | Context ring: partly filled circle between the commands button and the agents chip | O011, W-002 | O |
| SI-CMP-11 | Clock with minutes remaining on the prompt cache | O006, O013 | O |
| SI-CMP-12 | Mode button: icon and mode name | O006, O013, W-005 | O |
| SI-CMP-13 | Send button: square, arrow up; pale when empty | O013, W-005 | O |
| SI-CMP-14 | Stop button replaces send while working and the box is empty | O006, W-006 | O |
| SI-CMP-15 | Queue plus Stop together when text is typed while working | none | U |
| SI-CMP-16 | Box border colour depends on mode (danger colour in bypass, accent in auto; others not seen) | O006, W-005 | O |
| SI-CMP-17 | Footer order: add, commands, ring, agents, model, then at the right clock, mode, send or stop | O006, O011, O013 | O |
| SI-CMP-18 | Footer at narrow widths (overflow, truncation) | none | U |
| SI-CMP-19 | Pasted image chips | W-002, W-003 | D |

### 2.8 Menus (MNU, 14 rows)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-MNU-01 | Command menu: popover above the composer with a filter field pinned on top | O007 to O010 | O |
| SI-MNU-02 | Seven section headers: Context, Session, Model, Customize, Settings, Account, Support | O007 to O010 | O |
| SI-MNU-03 | Action rows with an optional muted hint column (30 rows in total) | O007 to O010 | O |
| SI-MNU-04 | Switch rows (workflows, flagged-request fallback, focus view) | O007 to O009 | O |
| SI-MNU-05 | Effort row: five-step slider with the value in the label | O007 | O |
| SI-MNU-06 | Value row: current model shown at the right | O007 | O |
| SI-MNU-07 | Row that opens the terminal, marked with a terminal glyph at the right | O009, O010 | O |
| SI-MNU-08 | Version line at the foot, right-aligned | O010 | O |
| SI-MNU-09 | Single scroller with a thin scrollbar | O007 to O010 | O |
| SI-MNU-10 | Row states: hover fill, keyboard focus outline | O007, O008, O009 | O |
| SI-MNU-11 | Model picker with model list, effort, workflow switch | W-002 | D |
| SI-MNU-12 | Mode menu: auto, manual, plan, accept edits, and bypass only when enabled by a setting | W-002, W-003 | D |
| SI-MNU-13 | @ mention menu: files, folders, terminal output, browser | W-002 | D |
| SI-MNU-14 | Rewind choices opened from the icon next to a user message | W-002 | D |

### 2.9 Reference Sessions view (SES, 9 rows, adjacent surface)

Not part of the 2.0 chat panel unless the owner decides; Familiar's own sidebar already covers the job.

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-SES-01 | View header with title and two actions at the right (new, add folder) | O013 | O |
| SI-SES-02 | Toolbar row with a filter and a search icon | O013 | O |
| SI-SES-03 | Session row: status dot, title, relative time at the right, selected row filled | O013 | O |
| SI-SES-04 | Collapsible groups | W-002 | D |
| SI-SES-05 | Archived section at the bottom; auto-archive after a number of idle days | W-002, W-003 | D |
| SI-SES-06 | Session stats block: cost, API time, elapsed time, lines added and removed | O013 | O |
| SI-SES-07 | Collapsible Account and usage row with a details link | O013 | O |
| SI-SES-08 | Row hover actions: rename, archive | W-002 | D |
| SI-SES-09 | Row context menu: move to group, delete | W-002 | D |

### 2.10 States (EMP, 3 rows)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-EMP-01 | Empty state of a new chat | none | U |
| SI-EMP-02 | Loading or blank state of a resumed conversation | none | U |
| SI-EMP-03 | Offline or error state of the panel | none | U |

### 2.11 Added in 0.2: Bookmarks pane (BMK, 9 rows)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-BMK-01 | Pane at the right of the panel under the header, with a left border; the chat area narrows | O017 | O |
| SI-BMK-02 | Pane header: bookmark glyph, title, close cross at the right | O017 | O |
| SI-BMK-03 | List of this session's bookmarked responses: one row each, first words on one line with an ellipsis, relative time at the right; oldest first in the one capture (13, 7 and 4 minutes ago from top to bottom) | O017 | O |
| SI-BMK-04 | Selected row with a focus-coloured border; the first row is selected | O017 | O |
| SI-BMK-05 | "Show in chat" button under the list | O017 | O |
| SI-BMK-06 | Solid bookmark toggle at the right of that button row | O017 | O |
| SI-BMK-07 | Full response text of the selected entry below, with quote and table styles, scrolling on its own | O017 | O |
| SI-BMK-08 | The response's own bookmark glyph is solid while it is bookmarked (action row under the response) | O017 | O |
| SI-BMK-09 | Empty bookmarks state | none | G |

### 2.12 Added in 0.2: Changes view (CHG, 5 rows)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-CHG-01 | A changes tab among the chat tabs, titled with the session name and the file count in brackets | O016 | O |
| SI-CHG-02 | One collapsible section per file: chevron, file icon, name, folder, status letter, action icon; diff body with line numbers, added lines tinted | O016 | O |
| SI-CHG-03 | File list at the right: icon, name, folder, status letter (A or M), selected row filled | O016 | O |
| SI-CHG-04 | Toolbar at the right end of the tab strip: refresh, previous and next change, layout toggle, split, view mode, more | O016 | O |
| SI-CHG-05 | Hover tooltip on the header pill with a summary (owner statement, no capture) | OD-1 | B |

### 2.13 Added in 0.2: add-folder button (ADD, 4 rows; our addition, owner request OD-5)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-ADD-01 | Add-folder button in the header group between history and new chat | OD-5 | G |
| SI-ADD-02 | Tooltip with the button name and the folders already added (read-only, up to 5, only when the transcript shows them) | OD-5 | G |
| SI-ADD-03 | Folder picker opened by the click, starting at the session's folder; the add-directory command with the absolute path is then sent through the panel's input channel | OD-5, W-009 | G |
| SI-ADD-04 | States: disabled without a live session; wait line while a trust prompt is open; the CLI's refusal message (network path, missing folder); a short note on success | OD-5, W-009 | G |

### 2.14 Added in 0.2: other rows (12 rows)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-HDR-10 | The header spans the whole panel while the Bookmarks pane is open and is aligned to the column otherwise | O017, O013, O018 | O |
| SI-HDR-11 | Bookmark button toggled-on look: solid glyph in a filled square | O017 | O |
| SI-HDR-12 | Pill figures abbreviate independently (925 beside 5.5k) | O018 | O |
| SI-TRN-24 | Long user message clamps to two lines with an ellipsis and a chevron at the right end | O017 | O |
| SI-TRN-25 | Blockquote with a thin bar at the left | O017 | O |
| SI-TOL-18 | Group header suffix "blocked": warning-coloured count and a filled amber mark | O017 | O |
| SI-TOL-19 | Group header suffix "stopped": muted count and a hollow ring | O017 | O |
| SI-TOL-20 | Agent rows listed under a running group header: running mark, "label: task" title, right meta | O018, O001 | O |
| SI-TOL-21 | The row title truncates with an ellipsis; the meta stays whole | O018 | O |
| SI-TOL-22 | Meta formats: tokens with k and one decimal, "1 tool" singular, seconds, middle dot separators | O018 | O |
| SI-CMP-20 | Attachment chip above the text in the composer: thumbnail, label, remove cross | O017 | O |
| SI-CMP-21 | The composer grows with multi-line text | O017 | O |

### 2.15 Kind changes in 0.2 (11 rows)

| Row | 0.1 | 0.2 | Reason |
|---|---|---|---|
| SI-HDR-09 | U | O | S16 and S17 show what the pill and the bookmark do when clicked |
| SI-TRN-12 | U | D | Docs: code blocks follow the chat font settings; the look is our design |
| SI-TRN-18, 19, 20 | B | O | S17 shows the response action row, the quote prefix in the composer text (inferred) and the scroll-to-bottom button |
| SI-CRD-11 | U | D | W-008 lists the error situations and recoveries |
| SI-CMP-15, 18 | U | G | Our design from DEC-79 and DEC-91 |
| SI-EMP-01 | U | G | Our design |
| SI-EMP-02, 03 | U | D | W-008: blank start then a status line; failed load, connection ended, not reopened, open elsewhere |

### 2.16 Added in 0.3: tool-call rows observed on S19 and S20 (12 rows; owner: must match)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-TOL-23 | Finished tool-call group header in keyboard focus: outline on the column edges, leading mark, sentence of joined parts (reads and edits as distinct files), line figures, a blocked count in the warning colour, chevron | O019 | O |
| SI-TOL-24 | Nested row: status dot, muted kind label, description, right meta (line count, state word, line figures) and chevron; read rows and thinking rows without meta | O019, O020 | O |
| SI-TOL-25 | Blocked call: warning dot and a pill badge in place of the meta | O019 | O |
| SI-TOL-26 | Message body block of a send-message row: a muted "To" line and the message text in a bordered box | O019 | O |
| SI-TOL-27 | Command block: prompt glyph, bold program names, continuation glyph, hook output band with a bold label and a muted event line | O019 | O |
| SI-TOL-28 | File row: file link, lines read in brackets, the full path beside the link or on its own line under the row | O019, O020 | O |
| SI-TOL-29 | Edit row: file link, path, line figures, chevron-down, hover action icon | O020 | O |
| SI-TOL-30 | Diff snippet: line numbers, markers, row tints, word-level highlight, wrapped changed lines, cut unchanged lines, one unchanged line each side | O020 | O |
| SI-TOL-31 | Thinking row "Thought for {time}" with a neutral dot | O019 | O |
| SI-TRN-26 | New-content dot on the scroll-to-bottom button | O019, O020 | O |
| SI-CMP-22 | Composer border in bypass without focus (neutral, S19) and with focus (danger, S20) | O019, O020 | O |
| SI-CMP-23 | Agents chip with one agent ("1 agent") | O019, O020 | O |

### 2.17 Added in 0.3: our own designs from the mobile app and the owner (35 rows, kind G)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-TRN-27 | Message menu opened by the icon beside a user message: Rewind to here (three choices), Fork from here, Edit and resend, Copy | M-01 | G |
| SI-TRN-28 | Delivery state line under a typed message (Sending, Queued, Not sent with Retry) | M-03 | G |
| SI-TRN-29 | Client tag "from {client}" after the message time | M-04 | G |
| SI-TRN-30 | Compaction divider with figures and expandable summary | M-06 | G |
| SI-TRN-31 | Unsupported item row and large item row | M-07 | G |
| SI-TRN-32 | Table action line: Copy as Markdown, Show all rows | M-08 | G |
| SI-TRN-33 | Diagram box with Show source, expand and copy (component pass; was the Source and Preview switch) | M-09, FC-TRN-26 | G |
| SI-TRN-34 | System row "Model set to {model}" | M-29 | G |
| SI-CRD-12 | Card states: Sending, collapsed answered line, answered on another client, expired, not sent | M-15 | G |
| SI-CRD-13 | Verbatim input block with escape chips, "written by the agent" label and risk hint line | M-16 | G |
| SI-CRD-14 | Needs you bar above the composer | M-19 | G |
| SI-CRD-15 | Needs-terminal card | M-20 | G |
| SI-CRD-16 | Trust explanation line and "Folder trusted" row | M-21 | G |
| SI-CMP-24 | Context popover: figures, bar, Compact now | M-27 | G |
| SI-CMP-25 | **Withdrawn (no message size limit, FC-CGP-06):** was the size counter strip inside the composer box | M-28 | G |
| SI-MNU-15 | Four added Session rows: Compact conversation, Agents, Workflow runs, Side question (and the "Ask: {text}" row) | M-27, M-14, M-13, M-12 | G |
| SI-MNU-16 | Export choices under the Export session row | M-25 | G |
| SI-MNU-17 | Version drift: dot on the commands button and the Support row with its text | M-35 | G |
| SI-SES-10 | Live switch line after the holder lets go | M-34 | G |
| SI-SES-11 | Deleted-session state | M-37 | G |
| SI-SES-12 | Muted row "Also open on {client}" (proposed) | M-33 | G |
| SI-AGT-01 | Agents pane: tree, background tasks | M-14 | G |
| SI-AGT-02 | Agent detail: prompt, tool calls, Open transcript, Stop agent | M-14 | G |
| SI-AGT-03 | Workflow group in the transcript | M-13 | G |
| SI-AGT-04 | Workflow runs pane with phase stepper | M-13 | G |
| SI-BMK-10 | Scope toggle of the Bookmarks pane | M-26 | G |
| SI-BMK-11 | All-sessions row with two lines; gone-reply and gone-session rows | M-26 | G |
| SI-BMK-12 | Undo bars (pane) and the undo message (picker) | M-26 | G |
| SI-BMK-13 | Sessions view title action, command palette command and the picker | M-26 | G |
| SI-BMK-14 | Empty states with the Show all sessions button | M-26 | G |
| SI-SQ-01 | Side question popup frame and title row with Clear and close | M-12 | G |
| SI-SQ-02 | Exchanges: current answer, up to 5 dimmed earlier questions, older count, note, copy | M-12 | G |
| SI-SQ-03 | Question field row with the Ask button | M-12 | G |
| SI-SQ-04 | Popup states: empty with examples, asking, error, offline or read-only | M-12 | G |
| SI-SQ-05 | Clear undo bar | M-12 | G |

### 2.18 Counts at version 0.3 (194 rows)

| Area | Rows | Change from 0.2 |
|---|---|---|
| PLC 8, HDR 12, ADD 4, CHG 5, WRK 4, EMP 3 | 36 | none |
| BMK | 14 | +5 |
| TRN | 34 | +9 |
| TOL | 31 | +9 |
| CRD | 16 | +5 |
| CMP | 25 | +4 |
| MNU | 17 | +3 |
| SES | 12 | +3 |
| AGT (new) | 4 | +4 |
| SQ (new) | 5 | +5 |
| **Total** | **194** | **+47** (12 observed, 35 our design) |

By kind: O 105, D 43, B 3, G 43, U 0.

### 2.19 Added in 0.4: shell mode (owner decision OD-8; kind G)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-CMP-26 | Shell state of the box: "$" glyph, monospace code text at the OD-7 sizes, Send tooltip "Run command" | OD-8, FC-SHL-01 to 04, 06 | G |
| SI-CMP-27 | Strips above the footer: multi-line paste warning, "Runs when the turn ends" (each 20 high, stacked) | OD-8, FC-SHL-07, 08 | G |
| SI-CMP-29 | Reason line under the box while a session waits ("Answer the request first") | dec #23, FC-SND-09, FC-SHL-05 | G |
| SI-MNU-18 | Command menu row "Shell command", third row of the Context section | OD-8, FC-SHL-09 | G |
| SI-TRN-35 | Shell row: "$ command" line and two folded parts (Output, Errors), no exit status, working mark while the output is awaited | OD-8, FC-SHL-11, 12 | G |

### 2.20 Added in 0.4: routing, steps, pill and limits (kind G)

| ID | Element | Evidence | Kind |
|---|---|---|---|
| SI-SES-13 | One-line note when Open is refused for a session held by the official panel | OD-9, FC-OPN-04 | G |
| SI-SES-14 | "Attach on Terminal" action in the sessions view (only with its setting) | OD-9, FC-OPN-02 | G |
| SI-SES-15 | Hand-off action to the official panel in the sessions view (only with its setting) | OD-9, FC-OPN-03 | G |
| SI-CMP-28 | Mode steps: the host's modal dialog on every step, the picker disabled while the lock holds, "Mode unknown" label | dec #25, FC-CMP-16 | G |
| SI-MNU-19 | Muted line "Commands from this folder are not loaded because it is not trusted" above the static command list | dec #24, FC-MNU-11 | G |
| SI-HDR-13 | Pill dash (muted) with a reason tooltip for an outside or untrusted folder | FC-HDR-14 | G |
| SI-TRN-36 | **Withdrawn (no diagram budget, FC-TRN-37):** was the not-drawn state with the Show preview button | FC-TRN-37 | G |
| SI-TRN-37 | Link title (hover text) showing the normalised URL | FC-TRN-39 | G |

### 2.21 Counts at version 0.4 (207 rows)

| Area | Rows | Change from 0.3 |
|---|---|---|
| CMP | 29 | +4 (SI-CMP-26, 27, 28, 29) |
| MNU | 19 | +2 (SI-MNU-18, 19) |
| TRN | 37 | +3 (SI-TRN-35, 36, 37) |
| SES | 15 | +3 (SI-SES-13, 14, 15) |
| HDR | 13 | +1 (SI-HDR-13) |
| Others (PLC 8, ADD 4, CHG 5, WRK 4, EMP 3, BMK 14, TOL 31, CRD 16, AGT 4, SQ 5) | 94 | none |
| **Total** | **207** | **+13** (all our design) |

By kind: O 105, D 43, B 3, G 56, U 0.

## 3. Counts (version 0.1, superseded by section 6)

| Area | Rows | O | D | B | U |
|---|---|---|---|---|---|
| PLC | 8 | 4 | 4 | 0 | 0 |
| HDR | 9 | 6 | 2 | 0 | 1 |
| TRN | 23 | 12 | 6 | 4 | 1 |
| TOL | 17 | 12 | 5 | 0 | 0 |
| WRK | 4 | 3 | 0 | 1 | 0 |
| CRD | 11 | 0 | 10 | 0 | 1 |
| CMP | 19 | 13 | 4 | 0 | 2 |
| MNU | 14 | 10 | 4 | 0 | 0 |
| SES | 9 | 5 | 4 | 0 | 0 |
| EMP | 3 | 0 | 0 | 0 | 3 |
| **Total** | **117** | **65** | **39** | **5** | **8** |

Confidence note: every O row is "observed once" unless the layout contract says "two agreeing"; nothing was reproduced from a fresh state by me, because I cannot operate the reference (no shell, no screen).

## 4. Contradictions and unknowns (version 0.1, superseded by section 7)

| Id | Item | Why it matters | Cheapest observation | Blocks build |
|---|---|---|---|---|
| C-01 | Docs image W-006 and W-007 show the user message as a full-width card; the owner's screenshots O005 and O013 show a right-aligned shrink-to-fit bubble. Observation wins: specify the bubble. The docs image may predate 2.1.353 | Visual parity of the commonest transcript item | One fresh screenshot of a short user message at panel width 400 and 900 | No |
| C-02 | In O013 the header pill shows about 6.7 thousand added and 654 removed while the Sessions view's stats block for the same session shows 20,571 added and 1,384 removed. The two figures use different scopes or different counting; neither is documented | The owner's named gap; our count must match something definable | Plan OP-01 in feature-contracts (a scratch session with known edits, then rewind, compact, reload) | Yes for the pill's value, not for its look |
| U-01 | Bookmark button behaviour in the header (open the session's bookmarks, or bookmark something) | Header group completeness | OP-02 | No |
| U-02 | New chat button in an editor tab: replaces the conversation, or opens a second tab | Session model | OP-03 | No |
| U-03 | Widths 300, 400, 600 and 900 px: no screenshot of any element at those widths | The owner asked for 4 widths | OP-04 | Yes for the layout contract at those widths |
| U-04 | Empty, loading, error, read-only states | State coverage | OP-05 to OP-07 | No |
| U-05 | Screenshots from the transcripts (`*.jsonl`, base64 image blocks, sessions of 2026-12-21) | Possible extra reference views | The orchestrator extracts them to files in the reference folder; I classify them afterwards | No |

## 5. For the gatekeeper and for counsel

- Gatekeeper: this document, the six siblings and the provenance register are one release set; it contains no image, no code, no quoted reference string. Screenshots S13 and S14 show an unrelated company session (titles, cost figure) and stay in the restricted reference folder only.
- Interface names proposed for the approved list (counsel's list does not exist; the owner accepted the risk): the public extension id `anthropic.claude-code`, the permission-mode setting values `default`, `plan`, `acceptEdits`, `bypassPermissions` and the mode name "auto" (all in public docs W-003).
- Counsel: there is none. The owner's written acceptance of 2026-12-22 stands in; no agent verdict replaces it.

## 6. Counts at version 0.2 (147 rows)

| Area | Rows | O | D | B | G | U |
|---|---|---|---|---|---|---|
| PLC | 8 | 4 | 4 | 0 | 0 | 0 |
| HDR | 12 | 10 | 2 | 0 | 0 | 0 |
| ADD | 4 | 0 | 0 | 0 | 4 | 0 |
| BMK | 9 | 8 | 0 | 0 | 1 | 0 |
| CHG | 5 | 4 | 0 | 1 | 0 | 0 |
| TRN | 25 | 17 | 7 | 1 | 0 | 0 |
| TOL | 22 | 17 | 5 | 0 | 0 | 0 |
| WRK | 4 | 3 | 0 | 1 | 0 | 0 |
| CRD | 11 | 0 | 11 | 0 | 0 | 0 |
| CMP | 21 | 15 | 4 | 0 | 2 | 0 |
| MNU | 14 | 10 | 4 | 0 | 0 | 0 |
| SES | 9 | 5 | 4 | 0 | 0 | 0 |
| EMP | 3 | 0 | 2 | 0 | 1 | 0 |
| **Total** | **147** | **93** | **43** | **3** | **8** | **0** |

Kind G (our design or our addition) means no reference evidence for the look or the behaviour: the row is specified by us, in class F2 or F1, and re-checked in the E9 walk. No row is of kind U.

## 7. Contradictions and open items at version 0.2

| Id | Item | State | Next step |
|---|---|---|---|
| C-01 | Docs images show a full-width user card; owner screenshots O005, O013, O017 and O018 show a hugging bubble. Observation wins | Specified (bubble) | Re-check at 400 and 900 in E9 |
| C-02 | Header pill in O013 (about 6.7 thousand added, 654 removed) against the Sessions view's lifetime stats (20,571 and 1,384) | Unexplained and moot: the pill rule is the owner's decision OD-1 | none |
| C-03 | Owner decision OD-1 (git diff of the session's working directory) against S16 (36 files, ignored folders and a second repository root, letters A and M) and the docs (files edited in the session) | Recorded as DV-P6; decision stands | E9: compare the pill with the reference on one session |
| C-04 | Composer border in bypass: danger in S06, S13, S18; neutral in S17 | Specified: danger in bypass | E9 |
| C-05 | Agents chip label colour: activity colour in S06, normal text colour in S18 | Specified: S18 (newest) | E9 |
| U-03 | Layout at widths 300, 400, 600 and 900 | Measured in E9 (decision of 2026-12-22) | E9 |
| closed | 0.1 items U-01 (bookmark), U-02 (new chat), U-04 (states), U-05 (transcript images: 0 blocks found) | Closed by S17, OD-3, W-008 and our design, and by the orchestrator's extraction | none |

Clean-room statement (0.2): inputs used are ladder rungs 1 (public docs W-001 to W-003, W-008 to W-010 and docs images W-004 to W-007) and 4 (owner screenshots O001 to O018 of the owner's own VS Code), plus the owner's answers OD-1 to OD-6 (our own project's words) and the mobile decision records. Original 0.1 statement follows. Clean-room statement (0.1): inputs used are ladder rungs 1 (public docs W-001 to W-003 and docs images W-004 to W-007) and 4 (owner screenshots O001 to O015 of the owner's own VS Code), plus our own documents B-201 and the mobile decision records. Strict tier. No read exception. Rungs 5 to 7 were not used. Areas observed once: all.
