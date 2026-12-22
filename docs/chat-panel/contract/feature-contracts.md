# Feature contracts: reference chat panel (contract E0, document 3 of 7, version 0.3)

**Version 0.3 (2026-12-22), checksum: recompute.** Sections 1 to 13 are the 0.2 text with ten rules edited in place (FC-BMK-03, FC-BMK-07, FC-CMP-06, FC-CMP-07, FC-CMP-08, FC-CMP-10, FC-HDR-03, FC-MNU-02, FC-MNU-03, FC-SES-06, and the Empty line of the state matrix, each marked "0.3"). New behaviour is in section 14 (rules FC-TRN-20 and following, FC-CRD-09 and following, and the new areas FC-SQ and FC-AGT). Wording note: where sections 1 to 13 say "chat" for our product, read "session"; the shipped words are in `copy-catalogue.md` 0.3 and `copy-resolution-0.3.md`.

Behaviour-only document, written without reference source code, DOM, CSS or DevTools output, and without our implementation code. Reference: Claude Code extension for Visual Studio Code, 2.1.353 on the command-menu screenshot (O010); screenshots S16 to S18 carry no version. Docs read 2026-12-22. Evidence keys: `Oxxx` owner screenshot (OBS-PNL-xxx), `W-nnn` public docs (W-008 troubleshooting, W-009 permissions, W-010 commands), `OD-n` an owner decision of 2026-12-22 (recorded in parity-rows section 6), `DEC-n` our mobile decision records. Confidence: Obs (observed, count in brackets), Doc (documented only), Owner (owner decision), **Our design (F2 or F1, re-check in E9)** where neither a capture nor the docs settle it. No rule is Unknown. Examples use our own test data (sessions "Docs sweep", "Refactor parser").

## 1. Header group (HDR)

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-HDR-01 | In an editor tab the header row shows the session title at the left and, at the right in this order, the diff pill, the bookmark button, the history button, the add-folder button (our addition, section 4) and the new chat button. The reference has the same row without the add-folder button | O013, O015, O017, O018 | Obs (4) |
| FC-HDR-02 | The pill shows lines added (added colour) and lines removed (removed colour), each with its sign | O013, O015, O017, O018 | Obs (4) |
| FC-HDR-03 | A figure below 1,000 is exact (357, 77, 654, 589, 925); a figure in the thousands uses a k and one decimal (6.7k, 5.5k); each figure abbreviates on its own (925 beside 5.5k). Our rule for the rest: from 9,950 up a figure shows whole thousands (10k), rounded half up. **0.3:** S19 and S20 show a removed figure of tens of thousands as "26k" (a whole thousand, no decimal), which supports that rule | O013, O015, O017, O018, O019, O020 | Obs (5); the rest our design, one supporting capture |
| FC-HDR-04 | With nothing removed the pill shows only the added figure; with nothing added and some removed it shows both (plus 0) | W-006 | Doc; second half our design |
| FC-HDR-05 | A session without changes shows no pill | W-004 | Doc |
| FC-HDR-06 | **Counting rule (owner decision OD-1):** the pill counts the git diff of the session's working directory: lines added and removed against the repository's last commit, over tracked files with changes. Our clarification, re-check in E9: untracked files that are not ignored count their lines as added; ignored files never count; binary files count no lines; a folder that is not a repository shows no pill. The figure follows changes within about 2 seconds of a tool call ending or a file being saved, and at most once every 2 seconds while the agent works. The reference counts the files the session edited (S16 lists ignored folders and a second repository root; the docs describe the session's edited files); the added figure rose from 357 to 589 with the removed figure at 77 between S15 and S17, so it updates live. Difference recorded as DV-P6 | OD-1, O015, O016, O017, W-003 | Owner; reference Obs (3) |
| FC-HDR-07 | Hovering the pill shows a tooltip with a summary: the number of files changed, lines added, lines removed and the folder name, then a hint that a click opens the review. Look is ours | OD-1 | Owner; our design |
| FC-HDR-08 | Clicking the pill opens the changes view (section 3) | OD-1, O016 | Owner + Obs (1) |
| FC-HDR-09 | The bookmark button toggles the Bookmarks pane (section 2). While the pane is open the button shows its toggled-on look: a solid glyph in a filled square | OD-2, O017 | Owner + Obs (1) |
| FC-HDR-10 | The history button opens a popover under the title row: a search field on top, then one row per past session (title at the left, relative time at the right); choosing a row resumes it. Order: most recent first; search filters by title as you type (our design, re-check in E9) | W-004, W-002 | Doc; order and filter our design |
| FC-HDR-11 | The new chat button opens a new tab with an empty chat; the current tab stays open; each session has its own tab. The new tab shows the title "New chat" until the first message names it (our design) | OD-3, O016, O017 | Owner + Obs (2) |
| FC-HDR-12 | Alignment: with no pane open the header content aligns to the column (title on the column's left edge, last glyph about 7 inside the column's right edge); with the Bookmarks pane open the header spans the whole panel (title 11 from the left, last glyph centre 28 from the right) | O013, O018, O017 | Obs (3) |
| FC-HDR-13 | In the side bar placement the history, new chat, maximise and close buttons sit in the view title bar and the title row keeps the pill and the bookmark button | W-004, W-006, W-007 | Doc |

Examples (our data)
- HDR-A. Given "Docs sweep" has changes that add 357 lines and remove 77 in a git folder, when the panel is open in an editor tab 1,190 px wide, then the header shows the title on the column's left edge and a pill reading plus 357 and minus 77, then bookmark, history, add-folder and new chat buttons 30 px apart.
- HDR-B. Given "Refactor parser" has changes that add 925 lines and remove 5,512, then the pill reads plus 925 and minus 5.5k.
- HDR-C. Given the session's folder is not a git repository, then no pill is shown.
- HDR-D. Given the pill shows plus 12 and minus 3, when the user hovers it, then a tooltip names 2 files, 12 added, 3 removed and the folder; when the user clicks it, the changes tab opens.

## 2. Bookmarks pane (BMK)

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-BMK-01 | The bookmark button opens a pane at the right of the panel, under the header, about 362 wide with a left border. The chat area keeps the rest and its column narrows to fit | O017, OD-2 | Obs (1) |
| FC-BMK-02 | Pane header: bookmark glyph, the title, a close cross at the right. The cross and the header bookmark button both close the pane | O017 | Obs (1); close by the button our design |
| FC-BMK-03 | The list shows this session's bookmarked responses (the "This session" scope, the default when the pane opens from the header button or the command menu): one row each with the first words on one line (ellipsis) and the relative time at the right. Order: oldest first (one capture, three entries). **0.3:** the pane also has an "All sessions" scope (FC-BMK-12) | O017, W-002 | Obs (1) |
| FC-BMK-04 | The first entry is selected when the pane opens; the selected row has a focus-coloured border; choosing another row selects it and shows its text | O017, W-002 | Obs (1) + Doc |
| FC-BMK-05 | Below a divider: a button that shows the selected response in the chat, and at the right a solid bookmark toggle; then the full response text with the same styles as the transcript, scrolling on its own | O017 | Obs (1) |
| FC-BMK-06 | The show-in-chat button scrolls the transcript to that response and highlights it briefly | O017 (the label) | Our design |
| FC-BMK-07 | The toggle removes the bookmark: the row disappears and the next row is selected; with none left the empty state shows. The response's own action row shows its bookmark glyph solid while bookmarked. **0.3:** a removal can be undone for 8 seconds (FC-BMK-14); it is no longer silent | O017 | Obs (1); removal our design |
| FC-BMK-08 | Bookmarks persist across reloads and are kept per session | W-008 | Doc |
| FC-BMK-09 | Empty: one muted line saying no bookmarks exist yet and how to add one (the bookmark icon under a response) | none | Our design |
| FC-BMK-10 | With more than five entries the list region stops at five rows and scrolls inside; the detail keeps the rest | O017 (three rows seen) | Our design |
| FC-BMK-11 | The pane at narrow panel widths: below 640 px of panel width it covers the chat area instead of sitting beside it (our design) | none | Our design |

Example BMK-A. Given "Docs sweep" has three bookmarked responses, when the user clicks the bookmark button, then the pane opens with three rows oldest first, the first selected and its full text below; when the user clicks the second row, then its text replaces the first.

## 3. Changes view (CHG)

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-CHG-01 | Clicking the pill opens a read-only changes tab next to the chat tabs, titled with the session name and the number of files in brackets (our copy in the catalogue); if one is open for this session it is focused and refreshed | O016, OD-1 | Obs (1) |
| FC-CHG-02 | The tab holds one collapsible section per changed file: chevron, file icon, name, muted folder, status letter, an action icon at the right; the diff body shows line numbers and tints added and removed lines; a file that is new shows all lines as added | O016 | Obs (1) |
| FC-CHG-03 | A list of the changed files sits at the right (about 265 wide): icon, name, muted folder, status letter A (added) or M (modified); the row of the section in view is filled; choosing a row scrolls to its section | O016 | Obs (1) |
| FC-CHG-04 | The tab strip carries refresh, previous change, next change, a layout toggle, split and a view-mode dropdown. They come from the host editor | O016 | Obs (1) |
| FC-CHG-05 | The count in the title equals the number of rows in the file list and the number of files behind the pill's tooltip | O016, OD-1 | Obs (1) + Owner |
| FC-CHG-06 | The file set follows the pill rule (FC-HDR-06): files with git changes in the session's working directory. The reference's set differs (DV-P6) | OD-1, O016 | Owner |

Example CHG-A. Given the pill shows plus 12 and minus 3 over 2 files, when the user clicks it, then a tab titled with "Docs sweep" and 2 files opens with 2 sections and a 2-row list.

## 4. Add-folder button and Move to Folder (ADD; our addition, owner request OD-5)

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-ADD-01 | A header button between history and new chat runs only the add-directory action. One click opens the folder picker at once, starting at the session's working folder; no menu. The reference has no such button (DV-A1) | OD-5 | Owner |
| FC-ADD-02 | After the pick the panel sends the add-directory command with the chosen absolute path through the same input channel as typed messages. If the agent is working, the command is queued and runs after the turn; the panel says so | OD-5, W-010, W-009 | Owner + Doc |
| FC-ADD-03 | The CLI asks to trust a folder that workspace trust does not cover (from CLI 2.1.326); while that prompt waits, the panel shows a wait line and uses the terminal step (DV-3), or a card if the hooks spike shows one; the button stays disabled until it resolves. The CLI's prompt may offer to remember the folder; that choice is answered in the terminal step | W-009 | Doc |
| FC-ADD-04 | On success the CLI's reply appears in the transcript, the panel adds one short note and the tooltip list updates; hooks that run on a folder being added run as the docs describe and have no panel UI | W-009 | Doc |
| FC-ADD-05 | On refusal (a network path, a missing folder, a permission rule) the CLI's own message is shown verbatim in an error row; nothing is changed | W-009 | Doc |
| FC-ADD-06 | The tooltip shows the button name and, when the transcript records any, the folders already added: read-only, up to 5, long paths cut in the middle, then "plus N more". No separate popover | OD-5 | Owner; look our design |
| FC-ADD-07 | The button is disabled when there is no live session: an ended session, a history-only view, or a session whose input another client owns | OD-5 | Owner |
| FC-ADD-08 | **Move to Folder** (Familiar's existing command in the sidebar and the session's context menu) is the only way to move a session. When the session is live in the Familiar panel, Move to Folder uses the move-directory command, so the running session is not stopped and the conversation is kept; the new folder's project settings, hooks, tools and instruction files apply, folders added during the session stay, a trust prompt may appear and a permission rule can refuse the move. When the session is not live, Move to Folder keeps today's behaviour. After a successful move the header title and the Familiar sidebar show the session under its new folder. The panel has no move control | OD-5, W-009, W-010 | Owner + Doc |

Examples
- ADD-A. Given "Docs sweep" is live and idle, when the user clicks the add-folder button and picks a folder inside the home folder, then the add-directory command with that path is sent and a note confirms the folder was added.
- ADD-B. Given "Docs sweep" is working, when the user picks a folder, then the command is queued and the note says it runs after the current turn.
- ADD-C. Given the picked folder is not covered by workspace trust, when the CLI asks to trust it, then the panel shows the wait line and reveals the session's terminal for that step.
- ADD-D. Given the session has ended, then the add-folder button is disabled with a tooltip saying there is no live chat.
- ADD-E. Given "Docs sweep" is live in the panel, when the user chooses Move to Folder from the sidebar, then the move-directory command is sent and the session keeps running.

## 5. Sending, queueing and stopping (SND)

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-SND-01 | Enter sends; Shift+Enter adds a line. A setting makes Ctrl or Cmd plus Enter send instead | W-002, W-003 | Doc |
| FC-SND-02 | While the agent works and the box is empty, the send arrow is replaced by a stop button (solid fill, white square); stopping ends the reply, but background work already started can keep running | O006, O018, W-002 | Obs (2) |
| FC-SND-03 | While the agent works, a message you send is queued; the placeholder changes to say so; a command typed while working also queues | O006, O018, W-010 | Obs (2) + Doc |
| FC-SND-04 | A queued message keeps the selection that existed when it was sent | W-002 | Doc |
| FC-SND-05 | Esc stops the turn while the panel is focused; a setting turns this off, then only the stop button works. Esc still closes menus and declines permission requests | O005, W-003 | Obs (1) + Doc |
| FC-SND-06 | After a reply, a suggested next prompt can appear as ghost text; Tab accepts it; a setting turns it off | W-003 | Doc |
| FC-SND-07 | With text typed while the agent works, two buttons show at the right of the footer: stop, then queue (each 26 x 26, 4 apart). F2, our design from DEC-79, re-check in E9 | DEC-79 | Our design |
| FC-SND-08 | With text typed and the agent idle, the send button is enabled: a solid fill in the mode accent with a white arrow | O017 | Obs (1) |

## 6. Composer controls (CMP)

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-CMP-01 | The add button attaches a file; pasting an image also attaches it. An attached image shows as a chip above the text (thumbnail, label, remove cross) | O017, W-002 | Obs (1) + Doc |
| FC-CMP-02 | Typing @ and part of a name offers files and folders; @terminal: offers terminal output; @browser starts a browser task | W-002 | Doc |
| FC-CMP-03 | The commands button opens the command menu; typing the slash at the start of the box does the same | O007, W-002 | Obs (1) |
| FC-CMP-04 | The model button opens the model picker: model choice, an effort level where supported, a workflow switch | W-002 | Doc |
| FC-CMP-05 | The editor selection and the open file are attached by default and shown as chips with a cross that drops them; settings turn each off | W-005, W-006, W-003 | Doc |
| FC-CMP-06 | The agents chip counts running sub-agents and background tasks (mark in the activity colour, label in the normal text colour) and opens the agent map. **0.3:** with one agent the label is singular ("1 agent", copy key cmp.agents.one) | O006, O018, O019, O020, W-002 | Obs (4) |
| FC-CMP-07 | The context ring appears once usage passes a threshold (default half; a setting changes it); clicking it opens the context popover with the figures and the compact action (**0.3**, FC-CMP-14) | O011, W-002, W-003 | Doc |
| FC-CMP-08 | The clock shows when the prompt cache expires; the minutes show while it is warm. **0.3: the exact definition (what starts the count, the cache lifetime, when it hides) is pending SPK-cache, a spike shared with the mobile app; until it reports, the build side draws the clock without a number and does not invent one** | O006, O018, W-002 | Obs (2); definition pending SPK-cache |
| FC-CMP-09 | The mode button opens the mode menu: auto, manual, plan, accept edits, and bypass only if enabled in settings | W-002, W-003 | Doc |
| FC-CMP-10 | The box border is danger-coloured in bypass (S06, S13, S18) and accent-coloured in auto (docs image); in S17 it looks neutral in bypass. Our rule: danger in bypass, accent in auto, neutral otherwise. F2, our design, re-check in E9. **0.3 (replaces the rule and resolves C-04): S19 (box without focus) shows a neutral border and S20 (caret in the box) a danger-coloured border in the same mode; the rule is that in bypass the border is danger-coloured while the box has focus and neutral otherwise, auto the same with the accent colour (unobserved extension), other modes neutral. The mode label and the stop fill stay danger-coloured in bypass in both captures. Hover as the cause cannot be excluded; E9 re-check** | O006, O013, O017, O018, O019, O020, W-005 | Obs (5); focus cause inferred |
| FC-CMP-11 | **Narrow footer (our design from DEC-79 and DEC-91; F2, re-check in E9).** An item overflows into a menu button at the end of the footer when the row cannot hold it at its natural width. Order of overflow, first to last: the clock text, the model and effort text, the context ring, the commands button. Never overflowing: add, mode (icon only when short), send or stop, and the agents chip (count only when short). The menu button appears only when something overflowed; its entries keep their icons and live values. The footer never wraps | DEC-79, DEC-91 | Our design |
| FC-CMP-12 | The box grows with the text up to 40 % of the panel height, then the text scrolls inside; chips stay above the text | O017 | Obs (1) + our design for the cap |
| FC-CMP-13 | Quote: selecting transcript text offers a quote; choosing it puts the selected lines into the composer text with a quote prefix on each line, then a blank line, and focuses the box (the S17 composer text shows that pattern; inferred) | O017 | Obs (1, inferred) |

## 7. Command menu (MNU)

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-MNU-01 | One popover with a filter field on top and a single scrolling list | O007 to O010 | Obs (4) |
| FC-MNU-02 | Sections in order: Context (2 rows: attach a file, mention a project file); Session (**0.3: 8 rows** (DV-A2): rewind, bookmarks, export, clear, then our four additions compact conversation, agents, workflow runs and side question, in that order; the reference has the first four); Model (5: switch model, effort slider, workflow switch, fast mode, flagged-request fallback switch); Customize (10: connected tools, plugins, slash commands, hooks, instruction files, memory, output styles, permission rules, sandbox, open in terminal); Settings (3: panel settings, focus view switch, switch back to the old look); Account (3: usage, switch account, sign out); Support (3: status, help docs, report a problem); a right-aligned version line | O007 to O010 | Obs (4) |
| FC-MNU-03 | Total rows: 30 in the reference, plus 7 section headers and the version line. **0.3: 34 rows in Familiar** (the four added Session rows, DV-A2); the one scrolling list already covers the extra height | O007 to O010 | Obs (4); addition ours |
| FC-MNU-04 | A hint can follow a label; a value, switch or slider can sit at the right; the open-in-terminal row carries a terminal glyph and opens the terminal | O007 to O010, W-003 | Obs (4) |
| FC-MNU-05 | Rows run on click; the focused row shows an outline; Esc closes the menu | O008, W-003 | Obs (1) + Doc |
| FC-MNU-06 | Filtering narrows rows by text over labels, hints and the session's slash commands (matching words anywhere in a name, ignoring separators, as the docs describe for commands). F2, our design, re-check in E9 | W-010, DEC-89 | Doc + our design |
| FC-MNU-07 | Familiar's Account section shows usage only and one muted line about sign-in (DV-P3) | DV-P3 | Owner |

## 8. Transcript, tool rows and working line (TRN)

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-TRN-01 | User messages are right-aligned bubbles that hug their text (a one-letter answer is a small bubble); assistant text is plain paragraphs with no avatar and no bubble | O013, O005, O004, O017, O018 | Obs (5) |
| FC-TRN-02 | Contradiction C-01: docs images show a full-width user card; observation shows a bubble. Observation is the rule | O005, O017, W-006 | Contradicted |
| FC-TRN-03 | A long user message clamps to two lines with an ellipsis and a chevron at its right end; the chevron expands it (expansion assumed from the chevron) | O017 | Obs (1) |
| FC-TRN-04 | **Tool-call group (owner: must match).** Consecutive tool calls sit under one header: a status ring, a sentence (while running: the present tense and a call count, for example "3 tool calls"; when done: past tense, for example "Ran a command"), and a chevron | O018, O001, O003, O004, O005 | Obs (5) |
| FC-TRN-05 | While a group runs its rows are listed under the header; a finished group is collapsed and opens on a click; an opened group ends with a collapse link | O018, O001, O003, O004 | Obs (4) |
| FC-TRN-06 | A tool row has a status dot, a muted tool name, a one-line description and at the right a result size or duration with a chevron; a click expands the input and result inline | O001, O003 | Obs (2) |
| FC-TRN-07 | An agent row has a running mark, a title of the form "label: current task" cut with an ellipsis, and at the right a muted tally of tokens (k, one decimal; only when known), tools (singular for one) and elapsed time, joined by a middle dot; the tally is never cut | O018, O001, O005 | Obs (3) |
| FC-TRN-08 | A finished group's header can end with a count: "blocked" in the warning colour with a filled amber mark, or "stopped" in muted with a hollow ring | O017 | Obs (1) |
| FC-TRN-09 | A background indicator row offers a transcript icon; a run-in-background action shows under a running command or agent | O001, W-002 | Obs (1) + Doc |
| FC-TRN-10 | Focus view collapses tool calls, results and thinking; the to-do list stays visible; a menu switch, a shortcut and a setting control it | O009, W-003 | Obs (1) + Doc |
| FC-TRN-11 | Hovering a user message shows an icon that opens rewind choices; forking is a command | O005, W-002 | Obs (1) + Doc |
| FC-TRN-12 | Under the last finished response: a copy button and a bookmark button at the left and the time at the right; earlier responses show the row on hover (our design for the hover part). The bookmark glyph is solid while bookmarked | O017, W-002 | Obs (1) |
| FC-TRN-13 | A scroll-to-bottom button (circle, arrow down) shows centred above the composer while the view is away from the end | O017 | Obs (1) |
| FC-TRN-14 | A long idle period adds a notice under the last item saying the next message may be slower and costlier | O013, W-002 | Obs (1) |
| FC-TRN-15 | A session-exit command leaves a wavy divider with a short muted label | O013 | Obs (1) |
| FC-TRN-16 | Sending scrolls to the bottom by default; your message stays pinned at the top during a long reply by default; message times show on hover; settings exist for each | W-003 | Doc |
| FC-TRN-17 | Find in conversation opens with the usual find shortcut when the panel is focused | W-002 | Doc |
| FC-TRN-18 | Working line: an animated three-dot mark at the column's left edge, a rotating verb, the elapsed time; phase and token count after it; at the right a keycap for Esc and the word stop | O001, O005, O018 | Obs (3) |
| FC-TRN-19 | Text styles: bold lead-in lines, bullet lists, tables with a bold header row and a rounded border, inline code chips, blockquotes with a bar at the left; code blocks follow our design (box, copy icon, language label, sideways scroll) | O013, O017, O018, W-003 | Obs (3) + Doc |

Example TRN-A. Given a turn in "Refactor parser" runs 3 agents, then the header reads "3 tool calls" with a ring, three rows list label, task and tally (for example "221.7k tokens · 4 tools · 10s"), and under them the working line shows the three-dot mark, a verb and the elapsed time.

## 9. Cards and diffs (CRD)

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-CRD-01 | A permission request for an edit shows a card with the file, folder, added count, a diff preview and four numbered choices: allow once, allow all edits this session, decline, tell the agent what to do instead; Esc declines | W-007 | Doc |
| FC-CRD-02 | A proposed edit opens a diff in the editor; keep it unsaved until you answer; changes can be accepted or rejected one by one (diffs up to 100 changes) or rewritten | W-002, W-007 | Doc |
| FC-CRD-03 | Left and right arrows on an option change where an approval is saved | W-003 | Doc |
| FC-CRD-04 | Plan mode: the plan opens in the editor as a Markdown document with comments; accept or send feedback from the panel | W-002 | Doc |
| FC-CRD-05 | Terminal text is shared only after a prompt in manual and accept-edits modes | W-002 | Doc |
| FC-CRD-06 | Review of the session's changes opens a read-only changes tab (section 3) | W-003, O016 | Doc + Obs (1) |
| FC-CRD-07 | Question card, permission card for a command and plan card follow the layout of FC-CRD-01 (title, preview, numbered choices, Esc hint) at the same size; F2, our design, re-check in E9 | W-002, W-007 | Doc + our design |
| FC-CRD-08 | **Error row (our design).** One row in the transcript with an error icon, a plain sentence and one recovery action, in the muted style of the idle notice with the error colour on the icon. Situations from the docs: the session connection ended before a message finished (action: send again; the message may not have been processed); a chat did not reopen twice (action: try reopening; a new chat was started); a load failure (steps: reload, show logs); sign-in needed (Familiar: one line, DV-P3) | W-008 | Doc + our design |

## 10. History and sessions (SES)

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-SES-01 | The history popover resumes a session by choosing its row | W-004, W-002 | Doc |
| FC-SES-02 | The Sessions view lists sessions of the open folder with status dots; filters by status and an active-only toggle; groups; an archived section; auto-archive after 14 idle days by default; archive and rename on hover; delete from the context menu | O013, W-002, W-003 | Obs (1) + Doc |
| FC-SES-03 | A stats block shows cost, API time, elapsed time and lines added and removed for the open session (lifetime figures) | O013 | Obs (1) |
| FC-SES-04 | After a reload the editor-tab conversation returns; a side bar conversation returns only if active within 10 minutes; an interrupted step continues by default within an hour; plan mode is restored only in the cases the docs list | W-002, W-008 | Doc |
| FC-SES-05 | Parallel conversations: one tab per session; tab dot colours tell waiting versus finished | O016, O017, W-002 | Obs (2) + Doc |
| FC-SES-06 | If another process has the session open, the prompt box is replaced by a line saying so with an action to open it here anyway; waiting about 10 minutes also clears a stale holder. **0.3:** the line names the holder when known (copy key st.readonly); it never appears for another Familiar client (SPK-P2: three clients, no fork); when the holder lets go the line switches live (FC-SES-07) | W-008 | Doc |

## 11. State matrix (every state specified)

| State | Behaviour | Source |
|---|---|---|
| Empty (new session) | **0.3:** two muted lines centred in the column (heading "No messages yet", then the line about asking or typing a slash; C-26), the composer focused, a link to the tour; the reference's onboarding checklist icon and suggested prompts are documented | W-003; our design, F2, re-check in E9 |
| Loading (resumed chat) | The messages area stays blank for about a second; then a muted status line appears in the empty space (two example states: waiting for plugins, starting the session); messages appear when the session is ready, or after 20 seconds at most | W-008 |
| Working | Working line, stop button, queue placeholder, agents chip, running group rows; border by mode | O001, O005, O006, O018 |
| Idle after a long pause | Notice row; clock shows the cache state | O013 |
| Error | Error row (FC-CRD-08) or, for a failed load, a panel-wide notice with the recovery steps | W-008; our design |
| Offline | The error row for a lost connection plus a reconnect action; composer stays usable, messages wait | W-008; our design |
| Read-only | Prompt box replaced by the "open elsewhere" line (FC-SES-06) | W-008 |
| Disabled controls | Add-folder disabled without a live session; send disabled with an empty box | OD-5, O013 |

## 12. Observation status

All twelve planned observations of 0.1 are closed or moved to E9 by the decisions of 2026-12-22.

| Id | State |
|---|---|
| OP-01 header count | Closed by OD-1, S16, S17, S18 (reference rule seen as the edited-files set; ours is OD-1, DV-P6); E9 compares the pill on one session |
| OP-02 bookmark button | Closed by S17 and OD-2 |
| OP-03 new chat | Closed by OD-3 |
| OP-04 four widths | Measured in E9 |
| OP-05 empty, OP-06 loading, OP-07 error | Closed by W-008 and our design (section 11) |
| OP-08 history popover order and search | Our design, re-check in E9 |
| OP-09 queue plus stop | Our design (FC-SND-07), re-check in E9 |
| OP-10 border by mode | Our rule (FC-CMP-10), re-check in E9 |
| OP-11 filter scope | Our design (FC-MNU-06), re-check in E9 |
| OP-12 other cards | Our design (FC-CRD-07), re-check in E9 |

## 13. Change history

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-12-22 | First release: header group, composer, menu, transcript, cards; 9 rows Unknown |
| 0.2 | 2026-12-22 | Owner decisions OD-1 to OD-6; S16 to S18; docs W-008 to W-010; sections 2 to 4 added; every state specified; no Unknown left; FC-HDR-03, 06, 07, 09, 11 replaced; the 0.1 decision paragraph (interim pill rule) is superseded by OD-1 |
| 0.3 | 2026-12-22 | Mobile parity items (24 of the 39 become rules), copy resolution, /btw side question, bookmarks across sessions, tool-call rows from S19 and S20, code size rule OD-7; section 14 added; ten rules and the Empty state edited in place |

## 14. Added in 0.3 (our own designs, fidelity "ours")

Source: the mobile session's parity diff (`familiar-mobile/.cache/20261222_parity/parity-diff.md`, items M-01 to M-39, 2026-12-22) and its shared design note (`.cache/20261222_proto-chat/shared-designs.md`, side question and global bookmarks). Sections 14.1 to 14.11 have no reference counterpart that we observed; section 14.12 comes from the owner screenshots S19 and S20 and from owner decision OD-7. Every rule of 14.1 to 14.11 is **ours** (no capture, no reference docs), traced to the mobile item it adopts, and verified by acceptance tests, not by a side-by-side walk. Decisions behind the rules were taken by the orchestrator in auto mode on 2026-12-22 and may be undone by the owner (parity-rows section 7). Where a rule depends on a spike that has not reported, it says so.

### 14.1 Transcript and messages

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-TRN-20 | **Message menu.** The icon beside a user message (FC-TRN-11, shown on hover or keyboard focus) opens a menu of four rows in this order: Rewind to here, Fork from here, Edit and resend, Copy. Rewind to here opens the three choices of FC-TRN-11 (Restore files and conversation, Conversation only, Files only), the first one focused. Fork from here starts a new session from that message, titled "Fork of {title}", in a new tab. Edit and resend rewinds the conversation only, to just before that message, and puts its text into the composer with focus; nothing is sent until the user sends; if the rewind fails the error row of FC-CRD-08 shows and the composer is left as it was. Copy copies the message text. While the agent works, Rewind to here and Edit and resend are disabled with the reason "Stop the turn first"; Fork from here and Copy stay enabled | M-01, mobile SC-15, DEC-87, DEC-136, G-06 | Ours (Q-1 to confirm the Edit and resend meaning with the mobile session) |
| FC-TRN-21 | **Delivery state.** A message typed in this panel shows its state on the line under the bubble, where the time is: Sending (on its way), Queued (the agent is working, FC-SND-03), Sent (the state line gives way to the time, as in 0.2) or Not sent. Not sent shows in the error colour with a Retry action and the bubble stays; Retry sends the same text again. A message still Sending after 15 seconds without showing in the transcript becomes Not sent. If the transcript shows the message after all, the state becomes Sent and Retry disappears (so Retry cannot double-send a message that arrived). The tooltip of Not sent says the message may not have arrived | M-03, mobile SC-15, US-028 | Ours |
| FC-TRN-22 | **Client tag.** A user message typed in another client shows "from {client}" after the time, muted: phone, terminal or another window. Messages typed in this panel carry no tag. The tag shows only when the client is known from a record both clients can read; when it is not known there is no tag, never a guess. Where that record comes from is open (SPK-client, Q-2) | M-04, mobile SC-15, US-053 | Ours; depends on SPK-client |
| FC-TRN-23 | **Compaction divider.** A compaction leaves a plain rule (not wavy; the wavy rule stays for the end of a session, FC-TRN-15) across the column with a centred label: "Conversation compacted · {before} → {after} tokens", with " · auto" appended when the compaction was automatic; when the figures are unknown, only "Conversation compacted". Figures use the rule of FC-HDR-03; from 999,500 up a figure shows millions with one decimal and no trailing zero (1M, 1.2M). A chevron after the label opens the summary text the CLI wrote, below the rule, in the transcript's text styles; closed by default. Enter or Space toggles it | M-06, mobile SC-15, DEC-90, DEC-105 | Ours |
| FC-TRN-24 | **Unsupported and large items.** A transcript record of a kind we cannot draw shows one muted row: "Unsupported item: {kind}", with the record's type name as plain text, cut at 40 characters with an ellipsis, never interpreted. A single record larger than 1 MiB (1,048,576 bytes) is not drawn: the row reads "Large item ({size})" with sizes as KiB or MiB to one decimal, and an Open action that shows its text in a read-only editor tab. Neither row stops the rest of the transcript from drawing | M-07, mobile SC-15, US-020.4 | Ours |
| FC-TRN-25 | **Table extras.** Under a Markdown table a line offers Copy as Markdown (copies the whole table, all rows, as Markdown; shown on hover or focus of the table) and, when the table has more than 50 body rows, "Show all {n} rows" (always shown). Up to 50 body rows draw in full; with 51 or more only the first 50 draw until the user chooses Show all; then "Show fewer rows" returns to 50. The header row is not counted. The table look of P2-124 does not change | M-08, mobile B1 | Ours |
| FC-TRN-26 | **Diagram switch (0.3.1, adopted from mobile SC-100 / DEC-143, 2026-12-22).** A fenced `mermaid` block in a message is a figure with a header (`Preview | Source` segmented control, default Preview; one Copy button that copies the source, never the picture) and a body. Source view is the ordinary code block (OD-7 sizes apply). Not used in tool output or diff text. States: drawing (spinner + 'Drawing diagram...'); preview (parses, <= 200 nodes, not known-slow: SVG in a box); error (parse rejects: Source selected, one line above it 'Diagram error: <first line of the parser message>' <= 140 chars, Preview shows the same line); gated (> 200 nodes, or this source took > 500 ms before: 'Large diagram (N nodes). The preview may be slow.' + Show preview). 200 drawn, 201 gated. Preview box fits the width, 120-320 px tall, zoom 1x-8x of fit; Ctrl/Cmd + wheel and drag when zoomed act inside the box, plain wheel scrolls the transcript; keys +, -, 0, arrows, Enter opens it full size in an editor tab. Rendering: local only, Mermaid (MIT) bundled with the extension and loaded on the first diagram only, `securityLevel: strict`, no HTML labels, no fetches, CSP allows only the bundled script; theme follows the VS Code colour theme kind (light, dark, high contrast), redraw on theme change only; parse first, draw second, calls serialised. While a message streams, a mermaid fence is drawn only after its closing fence; the Preview/Source choice survives re-renders. Mermaid needs a dependency evaluation before it is added (about 2.6 MiB minified: VSIX size grows). | mobile mermaid-design.md (2026-12-22), SC-100, DEC-143 | Shared design |
| FC-TRN-27 | **Model change row.** When the model changes, a muted system row at that point of the transcript reads "Model set to {model}". It appears when the change is made in this panel's picker, and when the transcript shows a different model on consecutive replies (a change made elsewhere). One row per change; effort changes get no row | M-29, mobile SC-23 | Ours |
| FC-TRN-28 | **Fork title.** A forked session's title is "Fork of {title}" (copy key trn.fork.title) until it is renamed | M-01, mobile SC-15 | Ours |

### 14.2 Cards and waiting

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-CRD-09 | **Card lifecycle.** Permission, question, plan and needs-terminal cards (FC-CRD-01, 04, 07, 12) pass through these states. **Pending**: as in 0.2. **Sending**: after a choice the choices are disabled and the card says "Sending…". **Answered here**: when the request resolves, the card collapses to one line: an icon, the outcome (Allowed once, Allowed for this session, Denied, Denied with a note, Answered, Plan approved, Kept planning), the subject in muted text (file or command, cut) and the time at the right; a click or Enter shows the original card again, read-only. **Answered on {client}**: another client answered while the card was pending: the collapsed line reads "Answered on {client}" with the subject and time; the outcome is not claimed. **Expired**: the request is no longer pending and nobody is known to have answered (the turn ended or was stopped, the session ended, the request timed out): the collapsed line reads "Expired"; a terminal-only card on a live session adds the action Open terminal. **Not sent**: the answer could not be sent (no channel, or no resolution within 10 seconds): the card stays open with its choices disabled and an error row, "Not sent" with Retry; Retry sends the same answer once more, and if the request has meanwhile been answered elsewhere the state becomes Answered on {client}. A collapsed card never becomes pending again. State changes are announced politely | M-15, mobile SC-24, US-038, SPK-P3 | Ours |
| FC-CRD-10 | **Verbatim input.** A card that shows a command, a path or any input the agent wrote shows it whole and exactly as written, in monospace, under the label "Written by the agent"; long input scrolls inside a block 160 high and is never cut. These characters are never drawn as themselves but as a small chip reading "U+" and the hexadecimal code (at least four digits): C0 control characters except line feed, DEL, C1 control characters, a carriage return that is not part of a line break, tab, the bidirectional formatting characters (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069), the zero-width characters (U+200B to U+200D, U+2060, U+FEFF) and the line and paragraph separators (U+2028, U+2029). A line feed, or a carriage return and line feed pair, is a real line break. The text after a chip reads in written order and is not reordered. Under the block, one muted line with a warning mark lists up to three risk hints, joined by a middle dot: "Deletes files" (the command removes or empties files or folders), "Uses the network" (the command sends or fetches data over a network), "Outside the project" (a path in the command or the file target lies outside the session's folders, folders added later included). The hints are a guide: no hint line means none of the three was recognised, never that the request is safe; no word of reassurance is ever shown, and a hint never changes which choice is focused or highlighted. Examples in 14.9 | M-16, mobile SC-24, mobile security rule | Ours |
| FC-CRD-11 | **Needs you bar.** While at least one card is pending and at least one pending card is outside the visible part of the transcript, a bar sits directly above the composer: a warning dot, "Needs you" (with " · {n} waiting" for two or more pending cards) and a Review button. Review scrolls to the oldest pending card and focuses its first choice; the bar then hides. The bar hides as soon as no pending card is out of view. It appears as a polite announcement once. While it shows, the scroll-to-bottom button moves up by the bar's height plus a gap | M-19, mobile SC-15, US-135 | Ours |
| FC-CRD-12 | **Needs-terminal card.** A request that only the CLI's own terminal screen can answer (the DV-3 cases: its interactive menus and terminal-only questions) shows a card that says so and offers Open terminal, which reveals the session's terminal step. The card follows FC-CRD-09: answered in the terminal it collapses to "Answered on terminal"; if the request goes away it reads Expired. In 0.2 these cases opened the terminal step with no card | M-20, mobile SC-28, US-039 | Ours |
| FC-CRD-13 | **Trust explanation.** While the CLI waits for a folder to be trusted (a folder first opened, or FC-ADD-03), the wait line is followed by one muted sentence explaining what trusting means. When the prompt is answered in the terminal step and the CLI goes on, the wait line is replaced by a muted system row, "Folder trusted"; if the user declines, the CLI's own message shows as in FC-ADD-05 | M-21, mobile SC-13, US-043 | Ours |

### 14.3 Composer

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-CMP-14 | **Context popover.** Clicking the ring (or Enter on it) opens a popover above it holding: the line "{pct}% of context used" (whole percent), the line "{used} of {limit} tokens" (figures per FC-HDR-03 and the million rule of FC-TRN-23), a bar of the same proportion (neutral below 80 %, warning from 80 %, danger from 95 %; the ring takes the same colours) and a Compact now button. Compact now is disabled, with the reason shown under it, while the agent works ("Wait for the turn to end") and when the session has ended or is read-only ("Not available in this session"). Pressing it sends the CLI's compact command through the input channel; the working line then shows "Compacting conversation" and the divider of FC-TRN-23 appears when it is done. Esc, a click outside, or pressing Compact now closes the popover. If the figures are not known the figure lines are left out | M-27, mobile SC-88, SPK-43 | Ours |
| FC-CMP-15 | **Message size limit.** A message may be at most 102,400 bytes of UTF-8 (the CLI limit that the mobile app states; **[UNVERIFIED]** for our input channel, to be confirmed in SPK-P1, Q-4). From 92,160 bytes (90 %) a 20-high strip inside the box, above the footer, shows the counter "{bytes} of {limit} bytes" at the right in muted text. Over the limit the strip shows "Message too long ({bytes} bytes; limit {limit})" in the error colour and Send and Queue are disabled; Enter does nothing; Stop is unaffected. Nothing is ever cut: a paste that crosses the limit is kept whole. The count covers the text as it will be sent (quote prefixes and a typed slash command included), not chips or attachments. Exactly 102,400 bytes is allowed; 102,401 is refused | M-28, mobile SC-15 | Ours |

### 14.4 Menu, export and version

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-MNU-08 | **Added Session rows (DV-A2).** After the four rows of the reference: Compact conversation (same action as Compact now; disabled with the reasons of FC-CMP-14, shown as its hint), Agents (opens the agents pane, FC-AGT-01; the value at the right is the running count, left out at zero), Workflow runs (opens the workflow runs pane, FC-AGT-04; disabled with the hint "No workflow runs in this session" when there are none) and Side question (opens the popup, FC-SQ-02). Typing "btw" in the filter finds Side question; typing "btw" and a space and text shows a first row "Ask: {text}" that asks at once on Enter | M-27, M-14, M-13, M-12, mobile G-02 | Ours |
| FC-MNU-09 | **Export session.** The row opens two choices under it: Copy as text and Save as Markdown file. Both hold the same content: the messages in order, each with who wrote it and the time; tool calls as one line each (kind and target); compaction rules as their label; thinking and tool results left out. The whole session is exported, not only the drawn part. The copy is plain lines and shows "Copied"; the file uses Markdown headings, opens the host's save dialog with the session title as the file name and the session's folder as the start folder, and then shows "Saved {file}" | M-25, mobile SC-87, DEC-109, DEC-14 | Ours |
| FC-MNU-10 | **Version drift.** When the CLI found is newer than the highest version we tested, the panel shows no header icon. A small dot (info colour) sits on the corner of the commands button; if that button has moved into the footer's More options menu (FC-CMP-11), the dot sits on that button. In the Support section, above the version line, a row "Agent version is newer than tested" opens in place a short text, "Agent {agentVersion} is newer than tested (up to {testedVersion}). The session may miss details; the terminal always works.", and the action Open terminal. "Newer" means a higher major or minor number than the highest tested; a higher patch alone is not drift. The dot and the row stay while it is true and are never dismissed | M-35, mobile SC-68, B1 | Ours |

### 14.5 Sessions

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-SES-07 | **Live switch from read-only.** While the read-only line of FC-SES-06 shows and the holder lets go, within about 5 seconds the line is replaced for 4 seconds by "Now running in the background. You can continue here.", then the composer returns; focus moves to the composer only if the panel had focus. The wait of about 10 minutes for a stale holder stays as the fallback | M-34, mobile SC-18, US-049, US-050 | Ours |
| FC-SES-08 | **Deleted session.** When the session the panel shows, or is asked to open (a history entry, a bookmark, a link), no longer exists, the panel says "This session no longer exists" with one action, Go to sessions, which focuses Familiar's sessions view. If the panel already holds the transcript, it stays readable and only the composer is replaced by the message and the action; if nothing was loaded, the message is centred in the column. Nothing else is offered | M-37, mobile SC-15, UX-05 | Ours |
| FC-SES-09 | **Other clients (proposed).** When another client begins to hold the session while the panel is open, one muted system row "Also open on {client}" appears, once per client per panel opening; there is none for this panel itself. Same source of the client name as FC-TRN-22 (SPK-client). Proposed: the item is a "Consider" of the mobile diff that this contract proposes to adopt | M-33, mobile DEC-123, SPK-P2 | Ours; proposed |
| FC-SES-10 | **Continued case (placeholder).** The shared-corpus case for sessions that were continued is to be written when the mobile session sends it; it concerns the behaviour after a reload (FC-SES-04). No rule yet | mobile session, pending | Placeholder |

### 14.6 Agents and workflow runs (area AGT)

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-AGT-01 | **Agents pane.** The agents chip (FC-CMP-06) and the Agents row open a pane at the right of the panel with the frame of the Bookmarks pane (362 wide, under the header; below 640 px of panel width it covers the chat area). The Bookmarks pane, the Agents pane and the Workflow runs pane share one slot: opening one closes the other. Header: icon, "Agents", close cross. Body: a tree of this session's agents (helpers indented under the one that started them), running ones first, finished ones muted; each row has a status mark, "label: task" cut with an ellipsis and the tally of FC-TRN-07 that is never cut. A section "Background tasks" lists the session's background commands: the command in monospace, cut, with elapsed time and state; read-only. Empty: "No agents are running". At most 200 rows, then the action "Show earlier agents" | M-14, mobile SC-85, DEC-97, DEC-127 | Ours |
| FC-AGT-02 | **Agent detail.** Choosing an agent row selects it (focus border as the bookmark rows) and shows below the list: the label "Prompt" and the prompt text it was given, verbatim, scrolling inside; the label "Tool calls" and its last 50 calls, one line each (kind and target); the actions Open transcript (the agent's own transcript in a read-only editor tab; absent when none exists) and Stop agent (running agents only) | M-14, mobile SC-85 | Ours |
| FC-AGT-03 | **Stop agent.** One click, no confirmation, asks the CLI to stop that one agent through the input channel; the row then reads stopped, in the muted hollow-ring style of FC-TRN-08. **[UNVERIFIED]** whether the CLI can stop one agent from outside its terminal screen (SPK-P4 classifies it, Q-3); when it cannot, the button is disabled with the reason "Stopping one agent is not available in this version" | M-14, mobile DEC-127 | Ours; depends on SPK-P4 |
| FC-AGT-04 | **Workflow group and runs.** When agents run as a multi-agent workflow, the transcript shows one group instead of their separate rows: running, "Running workflow {name} · phase {k} of {n}"; done, "Ran workflow {name} · {n} agents"; the group follows the geometry and states of FC-TRN-04 and FC-TRN-05. The Workflow runs row and a click on the group's name open the Workflow runs pane (same slot as FC-AGT-01): runs newest first (name, state, phase and time); the selected run shows its phases as a vertical stepper (mark, name, state Waiting, Running, Done or Stopped) and the actions Stop workflow (running runs; same rule as FC-AGT-03) and Copy result (finished runs; copies the final result as Markdown and shows "Result copied"). Empty: "No workflow runs in this session". **[UNVERIFIED]** how much of a workflow the transcript records: when phases are not recorded the stepper has one row (Running or Done) and the group sentence omits "phase {k} of {n}" (Q-3) | M-13, mobile SC-98, DEC-132 | Ours; depends on the shared corpus |

### 14.7 Bookmarks across sessions

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-BMK-12 | **Scope toggle.** Under the pane header, a two-segment control: "This session" and "All sessions". The header button and the command menu row open the pane on This session (FC-BMK-03). All sessions lists every bookmark, newest saved first; each row has two lines: the first line of the reply (Markdown marks removed, cut at 120 characters), then muted "{session title} · {time}" with the time as hh:mm for today and yyyy-mm-dd hh:mm otherwise (the title shortens first). Selection, detail text and the Show in chat button work as in FC-BMK-04 to 06; for a reply of another session Show in chat opens or focuses that session's tab and scrolls to the reply there, leaving this pane as it is | decision of 2026-12-22, mobile SC-86, M-26, SD (global bookmarks) 4, 5 | Ours |
| FC-BMK-13 | **Record and limit.** A bookmark is stored as three fields: the session id, the entry id and the time saved; no message text is stored, the text is read from the transcript when a list opens (rows appear at once with the title and time, the first line fills in as it is read). Bookmarks are kept per machine, in Familiar's user-level storage, not per workspace, because Familiar lists sessions of every folder in one sidebar and a window of any folder must see them (the mobile note suggests per workspace; this differs on purpose). At most 500: saving a 501st silently drops the one with the oldest saved time. Bookmarks survive a reload (FC-BMK-08) | SD 1, 4, mobile DEC-109 | Ours |
| FC-BMK-14 | **Undo.** Every removal (the pane's toggle, the reply's own bookmark glyph set off, the picker's row button) shows "Bookmark removed" with Undo for 8 seconds. Undo restores the original saved time, so the row returns to the same place. After a removal focus moves to the row that took its place, or to the empty state, or to the scope toggle when the list is empty | SD 7, M-26 | Ours |
| FC-BMK-15 | **Gone replies and sessions.** If the reply is no longer in the transcript (rewind, cleanup), the row reads "Response no longer available" in muted text, keeps its session and time, still opens the session without a jump, and can be removed. If the session itself is gone, the row reads "Session no longer available", cannot be opened and can be removed. A transcript that cannot be read is treated as a gone reply | SD 8 | Ours |
| FC-BMK-16 | **Empty states.** Nothing saved anywhere: "No bookmarks yet" with the line "Use the bookmark icon under a reply to keep it here." Nothing in this session while others exist: "No bookmarks in this session yet" with a Show all sessions button that switches the scope | SD 9, C-07 | Ours |
| FC-BMK-17 | **Entry points.** (1) The header button, pane on This session. (2) The Bookmarks row of the command menu, same. (3) A title action of Familiar's sessions view, with the tooltip "Bookmarks ({n})" and no number at zero, which opens the picker of FC-BMK-18. (4) The command "Familiar: Bookmarks" in the command palette, the same picker. Saving a bookmark shows "Saved to Bookmarks" in the status bar for 3 seconds (no View action; the mobile app shows a snackbar with View: platform difference DV-M4) | SD 2, 3 | Ours |
| FC-BMK-18 | **Picker.** A quick pick of all sessions' bookmarks, newest first, in the host's own list: line one the first line of the reply, line two "{session title} · {time}", an end button that removes the bookmark (FC-BMK-14), a filter over both lines. Choosing a row opens or focuses that session's tab, loads older items first when the reply lies outside the drawn part, scrolls to the reply and highlights it for 1.5 seconds; a gone reply opens the session without a jump; a gone session does nothing but show its row text | SD 6, 3 | Ours |

### 14.8 Side question (area SQ)

Adapted from the mobile shared design (mobile SC-99). Behaviour follows only the CLI's public documentation of side questions; the overlay is our own.

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-SQ-01 | **Purpose.** A quick question about the current session. The question and its answer are never added to the conversation, never written to the transcript and never queued behind a running turn. It works while a turn runs and does not interrupt it. No tools run; the answer comes only from what the session already holds. One answer per question; to ask again, ask again. A fork of the answer into a background agent (documented for the CLI) is not built, on purpose | SD 1 to 3 | Ours |
| FC-SQ-02 | **Entry points.** (a) Sending text that starts with "/btw" from the box, with or without a question: with a question the popup opens and asks it; a bare "/btw" opens the popup on the latest exchange. The typed text never reaches the session as a message and the box is emptied. (b) The Side question row of the command menu, and the "Ask: {text}" row (FC-MNU-08). The slash menu lists the command with the hint "Side question". The add button has no menu (FC-CMP-01), so it is not an entry point here | SD 4 | Ours |
| FC-SQ-03 | **Exchanges.** The popup shows the newest exchange (question, answer, note, copy button). Above it, in dimmed text, up to 5 earlier exchanges, each a button on its question; activating one shows its answer in place, one at a time; a line "{n} older questions" counts the rest. At most 20 exchanges are kept per session; the 21st drops the oldest. Reopening the popup shows the latest exchange. The answer can be copied as raw Markdown ("Answer copied") | SD 2 | Ours |
| FC-SQ-04 | **Limits.** A question has 1 to 2,000 characters (Unicode characters, after trimming spaces at both ends); empty after trimming is refused (Ask disabled), 2,001 is refused with the note "A question can have up to 2,000 characters". One question at a time per session: while one is being answered, Ask is disabled with the tooltip "Wait for the answer". Line breaks in a paste become spaces. Questions and markup in them are shown as text; the answer uses the transcript's Markdown styles, raw HTML in it is shown as literal text, no remote image is loaded and links behave as in the transcript | SD 7 | Ours |
| FC-SQ-05 | **States.** Empty: one sentence and three example questions, each a button that fills the field without asking. Asking: the working dots of FC-TRN-18 and "Answering…", the field and its text kept, Ask disabled. Answer: Markdown text, the note "From this conversation only. Not saved in it." and the copy button. Error: an error row with the cause and Retry (Retry is disabled while the session is unreachable). Offline or read-only: a reason line, the field disabled, earlier answers stay readable | SD 6 | Ours |
| FC-SQ-06 | **Storage.** Exchanges live in memory only, per session, for the life of the VS Code window host: they survive closing and reopening the panel and are gone after a window reload. Nothing reaches the transcript, the settings or disk | SD 9 | Ours |
| FC-SQ-07 | **Clear.** A Clear button in the title row removes all exchanges of this session and shows "Side questions cleared" with Undo for 8 seconds inside the popup; disabled when there are none | SD 5 | Ours |
| FC-SQ-08 | **Keyboard and accessibility.** The popup is a dialog named "Side question"; focus starts in the question field and stays inside; Enter asks; Esc, the close cross or a click outside closes it and returns focus to where it was; a question being answered keeps running when the popup closes and its answer is there on reopening. "Answer ready" or "Could not get an answer" is announced once, politely. Earlier questions are buttons | SD 8 | Ours |

### 14.9 Examples (our test data)

- CRD-A. Given "Docs sweep" shows an edit card for notes.md, when another client allows it before the user answers, then the card collapses to a line reading "Answered on phone" with the file and the time, and no choice is offered.
- CRD-B. Given a command card for "ls ../other-project" in a session whose folder is docs-sweep, then the hint line reads "Outside the project" and nothing else.
- CRD-C. Given a command card for "rm -rf build", then the hint line reads "Deletes files".
- CRD-D. Given a command card for "curl https://example.test/data" then "Uses the network"; for "rm -rf ../x && curl example.test" then "Deletes files · Uses the network · Outside the project".
- CRD-E. Given a command card for "ls" in the session's folder, then no hint line is shown and no word says it is safe.
- CRD-F. Given the command text "echo a", then a right-to-left override character (U+202E), then "b", then the card shows "echo a", a chip "U+202E" and "b" in written order.
- CRD-G. Given a pending card scrolled out of view, then the Needs you bar shows; when the user presses Review, the card is in view with its first choice focused and the bar is gone.
- CRD-H. Given the user chooses Allow once and nothing resolves within 10 seconds, then the card shows an error row "Not sent" with Retry.
- CMP-A. Given 34,133 euro signs (3 bytes each, 102,399 bytes), then the message is accepted; given 34,134 (102,402 bytes), then the counter reads "Message too long (102,402 bytes; limit 102,400)" and Send is disabled.
- CMP-B. Given a message of exactly 92,159 bytes, then no counter shows; at 92,160 bytes the counter shows "92,160 of 102,400 bytes".
- TRN-A2. Given a table with 50 body rows, then all 50 draw and no Show all appears; given 51 rows, then 50 draw and "Show all 51 rows" shows.
- TRN-B. Given "Refactor parser" was compacted from 168,000 to 21,000 tokens automatically, then the divider reads "Conversation compacted · 168k → 21k tokens · auto".
- MNU-A. Given the CLI is 2.6.0 and the highest tested version is 2.5.x, then the dot shows; given 2.5.9, no dot; given 3.0.0, the dot shows.
- SES-A. Given "Docs sweep" was deleted from the sidebar while its panel was open, then the transcript stays readable, the composer is replaced by "This session no longer exists" and the action Go to sessions.
- BMK-A2. Given 500 bookmarks, when the user saves another, then the one with the oldest saved time disappears and 500 remain.
- BMK-B. Given the user removes a bookmark and chooses Undo within 8 seconds, then it returns at its original place in the list.
- SQ-A. Given a turn is running in "Docs sweep", when the user sends "/btw why that file?", then the popup opens, the turn keeps running, the answer appears in the popup and the transcript is unchanged.
- SQ-B. Given a question of 2,000 characters, then Ask is enabled; given 2,001, then Ask is disabled and the note shows.
- SQ-C. Given 21 exchanges were asked, then 20 are kept; the popup shows the newest, 5 dimmed earlier ones and "14 older questions".

### 14.10 Mobile items that are "Consider": proposals

| Item | Proposal | Reason | State |
|---|---|---|---|
| M-02 rewound entries greyed | **Skip** | The CLI writes no marker for a rewind (mobile DEC-136), so greying would be a guess | proposed |
| M-05 previous-turn button | **Skip** | P2-104 already lists shortcuts for the previous and next prompt; a second control adds nothing for a pointer user | proposed |
| M-12 side question | **Adopt** (FC-SQ) | Both products use the CLI's command; same label; already in the task | decided 2026-12-22 |
| M-18 approval history | **Skip** | The collapsed card lines of FC-CRD-09 are the history, in place, with client and time | proposed |
| M-22 plan approval with next mode | **Skip** | The plan card shows the choices the CLI offers (SPK-P3); a mode set of our own would be invented. Revisit if the spike shows the CLI hands over the choice | proposed |
| M-23 mode switch confirmation | **Skip** | A mode change is one click and reversible; Bypass is already hidden until enabled in settings (FC-CMP-09) | proposed |
| M-24 native sheets for Customize rows | **Skip** (labels shared) | The CLI's own menus open in the terminal step (DV-3); the shared row labels are done (C-27) | proposed |
| M-26 bookmarks across sessions | **Adopt** (FC-BMK-12 to 18) | Decided with the mobile session | decided 2026-12-22 |
| M-33 attach notice | **Adopt** as FC-SES-09 | One muted row; the same client name source as the client tag | proposed |

### 14.11 Open items

| Id | Item | Options | Recommendation |
|---|---|---|---|
| Q-1 | Does mobile's "Edit and resend" rewind the conversation to before the message, as FC-TRN-20 says? | A confirm with the mobile session and keep FC-TRN-20; B copy the text to the composer without rewinding | A |
| Q-2 | SPK-client: what record tells this panel which client typed a message or holds a session (FC-TRN-22, FC-SES-09) | A a shared spike with mobile; B drop both rules | A, and leave both rules inactive until it reports |
| Q-3 | Can the CLI stop one agent or one workflow from outside its terminal screen, and how much of a workflow does the transcript record (FC-AGT-03, 04) | A SPK-P4 classifies it; B skip stop and run pane | A |
| Q-4 | Is the 102,400-byte limit right for our input channel | A confirm in SPK-P1 | A |
| Q-5 | Continued case (FC-SES-10); Mermaid resolved in 0.3.1 | wait for the mobile corpus GO | wait |
| Q-6 | SPK-cache: definition of the clock (FC-CMP-08, P2-080) | shared spike with mobile | wait |

### 14.12 Tool-call presentation from S19 and S20, and the code size rule (OD-6 reaffirmed, OD-7)

Owner on S19 and S20: the tool-call display is again a must-match area (as S18; OD-6): P2-134 to P2-142 at tolerance 2 px on every LC value of LC-200 to LC-215. Owner directive OD-7 (deliberate deviation DV-P7) overrides the reference for the size of code text. Evidence "O019" and "O020" are OBS-PNL-019 and 020; every statement rests on one capture unless marked.

| Rule | Behaviour | Evidence | Conf |
|---|---|---|---|
| FC-TRN-29 | **Finished group header.** The sentence is a list of parts joined by a comma and a space; the first part starts with a capital, later parts in lowercase. Parts and order: read, searched, fetched, ran, agents, used (any other tool), created, edited; **observed for four of them (read, ran, used, edited, in that order); the other four are placed by our design**. A part appears only if the group holds such a call. **Reads and edits count distinct files** (S19: two reads of one file read "Read a file"; edit rows of one file read "edited a file"); the other parts count calls. One reads "a" or "an" with the noun ("ran a command", "used a tool", "edited a file"), more read the number ("ran 4 commands"). After the sentence, one space, then the figures of lines added and removed over the group's edit and write calls (rule FC-HDR-04), then " · " and a count of blocked calls in the warning colour, and a count of stopped calls muted. The leading mark takes the warning colour while any call in the group is blocked. In keyboard focus the whole header row, edge to edge of the column, is outlined | O019 | Obs (1) |
| FC-TRN-30 | **Row anatomy.** A row inside an opened group: a status dot, the tool kind in muted text, the description, and at the right a meta and a chevron. The kind label is our own word per kind (copy keys tool.kind.*): read, edit, write, command, search, fetch, agent, message, tool. Meta seen: a line count for a command with output; a state word for a message; the figures of lines added and removed for an edit; the blocked badge. Read rows and thinking rows have no meta and no chevron. Chevron right when closed, down when open. A click toggles a row that has a chevron; the observed open rows are edit rows (diff shown), the send-message row (body shown) and the blocked command (command and hook output shown); other command rows were closed. Whether those were defaults or the user's clicks is not known; **our default: edit rows, message rows and blocked rows start open, other rows closed** | O019, O020 | Obs (2); default our design |
| FC-TRN-31 | **Blocked call.** A call that a hook or a permission rule refused shows a warning dot, the badge "Blocked" in place of the meta, and in the open body the command and, below it, the reason text the hook returned, verbatim, under a bold label and followed by a muted line with the hook event's name. The group suffix counts such calls | O019 | Obs (1) |
| FC-TRN-32 | **Message to another agent.** The row's kind is the message kind, its description is the subject, its meta is a state word (Queued), and a body is shown: a muted line "To {recipient}", then the message text | O019 | Obs (1) |
| FC-TRN-33 | **File row.** After the kind label the file name is a link that opens the file, then, muted and in brackets, the lines read (read rows). The full path is muted and sits on the same line when it fits before the meta, otherwise on its own line under the row; the row is then taller by one line of text. The path is never replaced by a shortened name; a path too long for a line is cut in the middle with an ellipsis (our design) | O019, O020 | Obs (2) |
| FC-TRN-34 | **Edit row and snippet.** The open body of an edit shows a snippet of the change: one unchanged line above and below each changed part (observed), a line number column, a marker column (minus for a removed line, plus for an added one), the code. Added lines have a green tint over the whole row, removed lines a red tint, and the changed words inside a changed line a stronger tint (word-level). A changed line wraps onto a further line with an indent of two characters; an unchanged line stays on one line and is cut with an ellipsis. A removed line carries its old number, an added line its new number. On hover an icon at the right shows the edit in the editor. Code colours follow the editor theme | O020 | Obs (1) |
| FC-TRN-35 | **Thinking row.** A neutral dot and the muted text "Thought for {time}" (time as fmt.time.*); no meta, no chevron | O019 | Obs (1) |
| FC-TRN-36 | **New-content marker.** While the view is away from the end and new content has arrived, a small dot in the activity colour sits on the upper right of the scroll-to-bottom button; it goes when the view is at the end | O019, O020 | Obs (2) |
| FC-CODE-01 | **Code text looks smaller than body text (owner decision OD-7).** On every code surface the rendered x-height of the code text is 0.85 to 0.90 of the x-height of body text, and the code line pitch is at most 0.80 of the body line pitch. The rule is about the visual size, not the font-size number: at the same number a monospace font looks larger. The surfaces are listed in LC-232: diff snippets, command blocks, write previews, the expanded input block, code blocks in messages, inline code, the permission card's diff preview and the verbatim input block; host-drawn surfaces are exempt. The reference draws its diff snippets larger than body text and its command blocks slightly smaller; this is a deliberate difference (DV-P7) | OD-7, O019, O020 | Owner decision |
| FC-CODE-02 | **Proof.** The rule is accepted only by the webview measurement of LC-234 (x-height ratio on the editor's monospace font and three others, line pitch of consecutive rows), never by comparing font-size numbers | OD-7 | Owner decision |

Examples
- TOL-A. Given a finished group in "Refactor parser" with two reads of one file, four commands, one message to another agent, three edits of one file adding 80 lines and removing 15, and one blocked command, then the header reads "Read a file, ran 4 commands, used a tool, edited a file", then +80, −15, then " · 1 blocked".
- TOL-B. Given a read row for a file with a path too long to fit before the meta, then the path shows on its own line under the row and the next row starts 20.8 lower than usual.
- TOL-C. Given an edit that changes one line, then its snippet shows one unchanged line above, the removed line, the added line and one unchanged line below.
- CODE-A. Given body text with an x-height of 6.9 px in the test, then the code text of every surface of LC-232 measures between 5.7 and 6.4 px, on the editor's monospace font and on the three other fonts.
- CODE-B. Given a diff snippet of 10 rows, then its rows are 16 high (15 to 17) and the snippet is 160 high plus padding, not 210.

Clean-room statement for section 14: inputs are our own two products' documents, the owner's screenshots S19 and S20 for 14.12, and the owner's words of 2026-12-22. The CLI behaviours named here come from its public documentation as the mobile session cites it; none was observed by me.

Clean-room statement: inputs are the owner's screenshots O001 to O018, the owner's answers OD-1 to OD-6 (his own project's words), docs W-001 to W-010 read 2026-12-22, our brief B-201 and the mobile decision records; strict tier; no read exception. Rules marked "our design" have no reference evidence and are re-checked in the E9 side-by-side walk. Observed rules rest on one to five captures; none was reproduced from a fresh state by me.
