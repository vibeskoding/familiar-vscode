# Parity rows: reference chat panel (contract E0, document 4 of 7)

Behaviour-only document, written without reference source code or our implementation code. Reference: Claude Code extension for Visual Studio Code 2.1.353 (OBS-PNL-010), seen 2026-12-19 to 2026-12-21 (screenshots) and 2026-12-22 (docs). Our product: Familiar for Visual Studio Code 2.0 chat panel, **not built yet**, so every row starts at Planned (version 0.2: no row is Unknown). Version 0.2 of 2026-12-22 adds S16 to S18, docs W-008 to W-010 and the owner decisions OD-1 to OD-6. Last audited: 2026-12-22 (delta audit of 0.2 on the full baseline).

Fidelity classes (parity-matrix): F0 same outputs for the same inputs, verified by contract tests; F1 same job, same rules, our presentation may differ, verified by acceptance tests; F2 same task with the same look, position and size (owner floor: layout, position and size 1:1), verified by a side-by-side walk at 300, 400, 600 and 900 px plus acceptance tests. Gap priority is a separate axis (P1 to P4). **Version 0.3 (2026-12-22, checksum: recompute)** adds the class **ours**: no reference counterpart was observed, the behaviour is our own design adopted from the mobile app or from the owner, verified by acceptance tests, and kept outside the F0 to F2 floor; it adds rows P2-134 to P2-146 (S19, S20 and owner directive OD-7) and P2-301 to P2-331 (class ours). Column "Ref" cites inventory rows; "Evidence" cites observations; "Conf" is Obs1 (observed once), Doc (documented only), Brief, Unk (unknown).

**Version 0.4 (2026-12-22, checksum: recompute)** adds 21 rows of class ours: P2-340 to P2-349 (shell mode), P2-350 to P2-353 (Open routing and the two flags) and P2-360 to P2-366 (input-channel safety, pill dash, display limits); P2-080 (clock) and P2-330, P2-331 are edited in place; deviations DV-A5 to A8 and DV-P8 are added; section 8 records the decisions of 0.4. The numbers P2-354 to P2-359 and P2-367 and above are left free on purpose. Owner decisions of 0.4: OD-8 (shell mode), OD-9 (Open routing and flags), OD-10 (add-folder unchanged).

**Version 0.5 (2026-12-22, checksum: recompute)** adds 16 rows (P2-367 to P2-382) from capture S21 (OBS-PNL-021) read against two captures of our own panel (D-006, D-007) and from the owner directive OD-11 (colour, font, position, size, interaction, animation and icons are matched first); P2-129 is edited in place; DV-C1 is proposed; DV-P1 carries a note; section 9 records the decisions of 0.5. P2-321 (bookmark record) already reads "no count limit" and is unchanged. No colour is sampled and no motion is measured: the attribute rows P2-379 and P2-382 stay Planned with values pending.

## 1. Rows

| ID | Class | Area | Capability (own words) | Ref | Evidence | Conf | Our status | Dev |
|---|---|---|---|---|---|---|---|---|
| P2-001 | F2 | Header | Header row geometry: height, divider, alignment to the column | HDR-01 | O013 | Obs1 | Planned | |
| P2-002 | F2 | Header | Session title in the header | HDR-02 | O013 | Obs1 | Planned | |
| P2-003 | F2 | Header | Diff pill geometry and added/removed colours | HDR-03 | O013, O015 | Obs1 | Planned | |
| P2-004 | F0 | Header | Figure format: exact below 1,000, k with one decimal in the thousands, each figure on its own (925 beside 5.5k, 26k); observed values only | HDR-03 | O013, O015, O017, O018, O019, O020 | Obs5 | Planned | |
| P2-005 | F1 | Header | Pill hidden without edits; removed figure omitted when zero | HDR-03 | W-004, W-006 | Doc | Planned | |
| P2-006 | F1 | Header | The pill counts the git diff of the session's working directory (owner decision OD-1), updates live, shows a summary tooltip on hover and opens the changes view on click. The reference counts the files the session edited (C-03) | HDR-03, HDR-09, CHG-01 to 05 | O013, O015, O016, O017, OD-1 | Obs1 + owner decision | Planned | DV-P6 |
| P2-007 | F2 | Header | Bookmark button geometry and states | HDR-04 | O013, O015 | Obs1 | Planned | DV-P5 |
| P2-008 | F1 | Header | The bookmark button toggles the Bookmarks pane at the right of the panel (list, selected entry with a show-in-chat action, toggle icon, full response text) | HDR-04, HDR-09, HDR-11, BMK-01 to 08 | O017, OD-2, W-002 | Obs1 + owner decision | Planned | |
| P2-009 | F2 | Header | History button geometry | HDR-05 | O013, O015 | Obs1 | Planned | |
| P2-010 | F2 | Header | History popover layout | HDR-07 | W-004 | Doc | Planned | |
| P2-011 | F1 | Header | History popover: search, resume a session | HDR-07 | W-004, W-002 | Doc | Planned | |
| P2-012 | F2 | Header | New chat button geometry | HDR-06 | O013, O015 | Obs1 | Planned | |
| P2-013 | F1 | Header | New chat opens a new tab; the current tab stays open (one tab per session) | HDR-06 | OD-3, O016, O017 | Owner decision | Planned | |
| P2-014 | F2 | Header | Side bar variant header: view title actions plus title row | HDR-08 | W-004, W-006, W-007 | Doc | Planned | |
| P2-015 | F1 | Placement | Panel opens as an editor tab or in the side bar, chosen by a setting | PLC-01, 02 | O013, W-003 | Obs1 | Planned | |
| P2-016 | F2 | Placement | Editor tab chrome: icon, session title, close | PLC-01, 08 | O013 | Obs1 | Planned | DV-1 |
| P2-017 | F1 | Placement | Launch from the editor title icon and the status bar entry | PLC-03, 04, 05 | O013, W-001 | Obs1 | Planned | DV-1 |
| P2-018 | F1 | Placement | Tab dot: waiting versus finished while hidden | PLC-06 | W-002 | Doc | Planned | |
| P2-019 | F2 | Transcript | Centred reading column, 768 to 779 wide (about 775), filling the area minus about 25 each side when the area is narrower | TRN-01 | O013, O006, O017, O018 | Obs3 | Planned | |
| P2-020 | F2 | Transcript | User bubble geometry (hugging, right-aligned) | TRN-02 | O013, O005 | Obs1 | Planned | |
| P2-021 | F2 | Transcript | Attachment chips in a user bubble | TRN-03 | O005 | Obs1 | Planned | |
| P2-022 | F2 | Transcript | Message time under the bubble | TRN-04 | O005 | Obs1 | Planned | |
| P2-023 | F1 | Transcript | Rewind affordance and choices | TRN-05, MNU-14 | O005, W-002 | Obs1 | Planned | |
| P2-024 | F1 | Transcript | Fork from a message | TRN-06 | B-201, W-002 | Brief | Planned | |
| P2-025 | F2 | Transcript | Context chip on a user message | TRN-07 | W-006, W-007 | Doc | Planned | |
| P2-026 | F2 | Transcript | Assistant paragraphs, spacing, no avatar | TRN-08 | O004, O013 | Obs1 | Planned | |
| P2-027 | F2 | Transcript | Inline code, bold, bullets | TRN-09, 10 | O013 | Obs1 | Planned | |
| P2-028 | F2 | Transcript | Tables | TRN-11 | O013 | Obs1 | Planned | |
| P2-029 | F2 | Transcript | Code block in a message: our design (box, copy icon, language label, monospace, scroll sideways); docs confirm code blocks exist and follow the editor chat font settings | TRN-12 | W-003, W-006 | Doc; our design, re-check in E9 | Planned | |
| P2-030 | F2 | Transcript | Links with dimmed folder path | TRN-14 | O003, W-006 | Obs1 | Planned | |
| P2-031 | F2 | Transcript | Wavy section divider with label | TRN-15 | O013 | Obs1 | Planned | |
| P2-032 | F1 | Transcript | Idle notice about slower, costlier next message | TRN-16 | O013, W-002 | Obs1 | Planned | |
| P2-033 | F1 | Transcript | Diagram rendering | TRN-17 | W-002 | Doc | Planned | |
| P2-034 | F1 | Transcript | Response actions: copy, bookmark, time | TRN-18 | O017, W-002 | Obs1 | Planned | |
| P2-035 | F1 | Transcript | Quote selection into the composer | TRN-19 | O017, B-201 | Obs1 (inferred) | Planned | |
| P2-036 | F1 | Transcript | Scroll-to-bottom button | TRN-20 | O017 | Obs1 | Planned | |
| P2-037 | F1 | Transcript | Pinned prompt during a long reply | TRN-21 | W-003 | Doc | Planned | |
| P2-038 | F1 | Transcript | Message times on hover | TRN-22 | W-003 | Doc | Planned | |
| P2-039 | F1 | Transcript | Find in conversation | TRN-23 | W-002 | Doc | Planned | |
| P2-040 | F2 | Tool rows | Group header with summary sentence | TOL-01 | O003, O005 | Obs1 | Planned | |
| P2-041 | F2 | Tool rows | Running group header (ring, count) | TOL-02 | O001 | Obs1 | Planned | DV-P1 |
| P2-042 | F2 | Tool rows | Keyboard focus outline on a group header | TOL-03 | O003 | Obs1 | Planned | |
| P2-043 | F2 | Tool rows | Timeline rule and status dots | TOL-04 | O001, O003 | Obs1 | Planned | DV-P1 |
| P2-044 | F2 | Tool rows | Tool row layout and right meta | TOL-05 | O001, O003 | Obs1 | Planned | |
| P2-045 | F2 | Tool rows | File target link with folder | TOL-06 | O001, W-006 | Obs1 | Planned | |
| P2-046 | F1 | Tool rows | Write row with added count, code preview, open in editor | TOL-07, 09 | W-006 | Doc | Planned | |
| P2-047 | F2 | Tool rows | Expanded input block | TOL-08 | O001 | Obs1 | Planned | |
| P2-048 | F2 | Tool rows | Agent row with tokens, tools, time | TOL-10 | O001, O005, O018 | Obs2 | Planned | |
| P2-049 | F1 | Tool rows | Background indicator and transcript access | TOL-11 | O001 | Obs1 | Planned | |
| P2-050 | F1 | Tool rows | Run in background action | TOL-14 | W-002 | Doc | Planned | |
| P2-051 | F1 | Tool rows | To-do list stays visible in focus view | TOL-15 | W-003 | Doc | Planned | |
| P2-052 | F1 | Tool rows | Focus view switch, setting and shortcut | TOL-16 | O009, W-003 | Obs1 | Planned | |
| P2-053 | F1 | Tool rows | Thinking rows | TOL-17 | W-003 | Doc | Planned | |
| P2-054 | F2 | Working | Working line geometry | WRK-01 | O001, O005 | Obs1 | Planned | DV-P1 |
| P2-055 | F1 | Working | Working line content: verb, elapsed, phase, tokens | WRK-01, 02 | O001, B-201 | Obs1 | Planned | DV-P2 |
| P2-056 | F2 | Working | **Withdrawn (DV-C3, owner request 2026-12-22): no visible stop hint with keycap**; the Esc key and the Stop button remain | WRK-03 | O005 | Obs1 | Planned | |
| P2-057 | F1 | Working | Queue while working | WRK-04 | O006, W-002 | Obs1 | Planned | |
| P2-058 | F2 | Cards | Edit permission card layout | CRD-01 | W-007 | Doc | Planned | |
| P2-059 | F1 | Cards | Permission choices, numbers, Esc declines, save-scope arrows | CRD-01, 03 | W-007, W-003 | Doc | Planned | |
| P2-060 | F1 | Cards | Question card | CRD-04 | W-002 | Doc | Planned | |
| P2-061 | F1 | Cards | Plan review in the editor plus approval in the panel | CRD-05 | W-002 | Doc | Planned | |
| P2-062 | F1 | Cards | Consent prompts (terminal text, credits, flagged request) | CRD-06, 07 | W-002, W-003 | Doc | Planned | |
| P2-063 | F1 | Cards | Proposed-edit diff with accept or reject per change | CRD-08 | W-002, W-007 | Doc | Planned | |
| P2-064 | F1 | Cards | Review session changes in one read-only diff | CRD-08 | W-003 | Doc | Planned | |
| P2-065 | F1 | Cards | Sign-in screen with account choices | CRD-10 | W-001 | Doc | Descoped (DV-P3 approved by the orchestrator in auto mode; owner sign-off by not undoing) | DV-P3 |
| P2-066 | F2 | Cards | Error row in the conversation: our design, one row with an error icon, a plain message and one recovery action, for the situations the docs list | CRD-11 | W-008 | Doc; our design, re-check in E9 | Planned | |
| P2-067 | F2 | Composer | Box geometry, border, padding | CMP-01 | O013, O006 | Obs2 | Planned | |
| P2-068 | F1 | Composer | Enter, Shift+Enter, optional Ctrl+Enter to send | CMP-02 | W-002, W-003 | Doc | Planned | |
| P2-069 | F1 | Composer | Suggested prompt ghost text, Tab | CMP-03 | W-003 | Doc | Planned | |
| P2-070 | F2 | Composer | Add button geometry | CMP-04 | O013, O006 | Obs2 | Planned | |
| P2-071 | F1 | Composer | Attach a file, paste an image | CMP-04, 19 | W-002 | Doc | Planned | |
| P2-072 | F2 | Composer | Commands button geometry | CMP-05 | O013, O006 | Obs2 | Planned | |
| P2-073 | F2 | Composer | Model and effort button geometry | CMP-06 | O013, O006 | Obs2 | Planned | |
| P2-074 | F1 | Composer | Model and effort picker behaviour | MNU-11 | W-002 | Doc | Planned | |
| P2-075 | F2 | Composer | Selection and open-file chips with cross | CMP-07, 08 | W-005, W-006 | Doc | Planned | |
| P2-076 | F1 | Composer | Attach selection and open file by default, with settings | CMP-07, 08 | W-002, W-003 | Doc | Planned | |
| P2-077 | F2 | Composer | Agents chip (singular label "1 agent", 0.3; the chip opens the agents pane, P2-312) | CMP-09 | O006, O011, O012, O019, O020 | Obs3 | Planned | DV-P1 |
| P2-078 | F2 | Composer | Context ring geometry | CMP-10 | O011 | Obs1 | Planned | DV-P1 |
| P2-079 | F1 | Composer | Context ring appears past a threshold; compact action | CMP-10 | W-002, W-003 | Doc | Planned | |
| P2-080 | F2 | Composer | Clock with minutes remaining. **0.4: the SPK-cache definition replaces "pending"** (shared with the mobile app): the latest real main-session reply sets a 5-minute or 1-hour lifetime; minutes left rounded up; states hidden, warm, cooling (last fifth), cold; **visible while the session is working (decision #13 reversed 2026-12-22, Q-22 option B)**; FC-CMP-17 | CMP-11 | O006, O013, SPK-cache | Obs1 + our spike | Planned | |
| P2-081 | F2 | Composer | Mode button geometry | CMP-12 | O006, O013 | Obs2 | Planned | |
| P2-082 | F1 | Composer | Mode picker and starting mode setting | MNU-12 | W-002, W-003 | Doc | Planned | |
| P2-083 | F2 | Composer | Send button geometry, disabled look | CMP-13 | O013 | Obs1 | Planned | |
| P2-084 | F2 | Composer | Stop button geometry | CMP-14 | O006 | Obs1 | Planned | DV-P1 |
| P2-085 | F1 | Composer | Send, stop, queue state machine | CMP-13, 14, 15 | O006, W-002 | Obs1 | Planned | |
| P2-086 | F2 | Composer | Border colour by mode; **0.3: in bypass the border is danger-coloured only while the box has focus (S19 without focus neutral, S20 with focus danger; C-04 resolved, see P2-144)** | CMP-16 | O006, W-005, O019, O020 | Obs3 | Planned | DV-P1 |
| P2-087 | F2 | Composer | Footer at narrow widths: priority overflow into a menu button (our design from DEC-79 and DEC-91) | CMP-18 | DEC-79, DEC-91 | Our design, re-check in E9 | Planned | |
| P2-088 | F2 | Menus | Command menu container and filter | MNU-01 | O007 | Obs1 | Planned | |
| P2-089 | F2 | Menus | Section headers and action rows | MNU-02, 03 | O007 to O010 | Obs1 | Planned | |
| P2-090 | F2 | Menus | Switch, slider and value rows | MNU-04, 05, 06 | O007, O008 | Obs1 | Planned | |
| P2-091 | F1 | Menus | Filtering and keyboard navigation | MNU-01, 10 | O008, W-003 | Obs1 | Planned | |
| P2-092 | F1 | Menus | Context section (2 rows) | MNU-02 | O007 | Obs1 | Planned | |
| P2-093 | F1 | Menus | Session section: 4 rows in the reference; 8 in Familiar since 0.3 (four additions, P2-330, DV-A2) | MNU-02 | O007 | Obs1 | Planned | |
| P2-094 | F1 | Menus | Model section (5 rows) | MNU-02 | O007, O008 | Obs1 | Planned | |
| P2-095 | F1 | Menus | Customize section (10 rows) | MNU-02, 07 | O008, O009 | Obs1 | Planned | |
| P2-096 | F1 | Menus | Settings section (3 rows) | MNU-02 | O009, O010 | Obs1 | Planned | |
| P2-097 | F1 | Menus | Account section (3 rows) | MNU-02 | O009, O010 | Obs1 | Planned | DV-P3 |
| P2-098 | F1 | Menus | Support section (3 rows) and version line | MNU-02, 08 | O010 | Obs1 | Planned | |
| P2-099 | F1 | Menus | At-mention menu | MNU-13 | W-002 | Doc | Planned | |
| P2-100 | F1 | Menus | Mode menu list | MNU-12 | W-002, W-003 | Doc | Planned | |
| P2-101 | F2 | Sessions view | Reference Sessions view layout (adjacent surface) | SES-01, 02, 03, 06, 07 | O013 | Obs1 | Deferred (owner decides) | |
| P2-102 | F1 | Sessions view | Rows, filters, groups, archive, rename, delete | SES-03, 04, 05, 08, 09 | O013, W-002, W-003 | Obs1 | Planned | |
| P2-103 | F1 | Sessions view | Session stats block | SES-06 | O013 | Obs1 | Planned | |
| P2-104 | F1 | Keys | Shortcuts: focus input, new tab, previous or next prompt, focus view, new conversation, reopen closed | none | W-003 | Doc | Planned | |
| P2-105 | F1 | Settings | Settings that shape the panel: placement, look, attach selection and file, scroll and pin, timestamps, suggestions, context threshold, escape, send key, auto-archive, continue after reload | none | W-003 | Doc | Planned | |
| P2-106 | F1 | Settings | Panel text follows the editor's chat font settings | none | W-003 | Doc | Planned | |
| P2-107 | F1 | Accessibility | Screen reader announcements, heading per turn, focus-last-message command | none | W-003 | Doc | Planned | |
| P2-108 | F2 | States | Empty state of a new chat: our design (two muted lines in the column since 0.3, a heading and a line, C-26; composer focused, tour link; the reference's onboarding checklist icon and suggested prompts are documented) | EMP-01 | W-003, W-008 | Our design, re-check in E9 | Planned | |
| P2-109 | F1 | States | Loading state of a resumed chat: messages area blank for about a second, then a muted status line in the empty space; messages appear when the session is ready or after 20 seconds at most | EMP-02 | W-008 | Doc | Planned | |
| P2-110 | F2 | States | Offline or error state: our design (error row or top banner with a recovery action) for the documented situations: failed load, connection ended, chat not reopened, session open elsewhere | EMP-03 | W-008 | Doc; our design, re-check in E9 | Planned | |
| P2-111 | F1 | States | Read-only when another process holds the session | none | W-002 | Doc | Planned | |
| P2-112 | F1 | States | Reload restore and continue-after-reload | none | W-002 | Doc | Planned | |
| P2-113 | F1 | States | Parallel conversations | none | W-002 | Doc | Planned | |
| P2-114 | F2 | Bookmarks | Bookmarks pane layout: right side of the panel under the header, pane header, list, divider, show-in-chat button, toggle icon, detail text | BMK-01 to 07 | O017 | Obs1 | Planned | |
| P2-115 | F1 | Bookmarks | Bookmarks pane behaviour (This session scope; the All sessions scope, entry points and Undo are P2-319 to P2-322): this session's bookmarks, oldest first, first entry selected, choosing an entry shows its full text, show-in-chat, toggle icon removes the bookmark, close, bookmarks persist across reloads | BMK-03 to 08 | O017, W-002, W-008 | Obs1 + Doc | Planned | |
| P2-116 | F2 | Header | Bookmark button toggled-on look: solid glyph in a filled square while the pane is open | HDR-11 | O017 | Obs1 | Planned | DV-P5 |
| P2-117 | F1 | Header | Changes view opened from the pill: a tab titled with the session and the file count, per-file collapsible sections with status letters, a file list at the right, previous and next change | CHG-01 to 04 | O016, OD-1 | Obs1 | Planned | DV-P6 |
| P2-118 | F2 | Header | Pill tooltip with a summary: files changed, lines added, lines removed, folder | CHG-05 | OD-1 | Our design, re-check in E9 | Planned | |
| P2-119 | F2 | Transcript | Response action row: copy and bookmark at the left under the response, time at the right | TRN-18 | O017 | Obs1 | Planned | |
| P2-120 | F2 | Transcript | Scroll-to-bottom button centred above the composer | TRN-20 | O017 | Obs1 | Planned | |
| P2-121 | F2 | Transcript | Long user message clamps to two lines with an ellipsis and an expand chevron | TRN-24 | O017 | Obs1 | Planned | |
| P2-122 | F2 | Tool rows | Group header suffix states: blocked (warning colour, filled mark) and stopped (muted, hollow ring) | TOL-18, 19 | O017 | Obs1 | Planned | |
| P2-123 | F2 | Transcript | Blockquote: thin bar at the left, indented muted text | TRN-25 | O017 | Obs1 | Planned | |
| P2-124 | F2 | Transcript | Table: header row, rounded border, row dividers, wrapping cells | TRN-11 | O017, O018 | Obs2 | Planned | |
| P2-125 | F2 | Composer | Attachment chip above the text and multi-line growth of the box | CMP-20, 21 | O017 | Obs1 | Planned | |
| P2-126 | F2 | Composer | Send button enabled state: solid fill in the mode accent with a white arrow | CMP-13 | O017 | Obs1 | Planned | |
| P2-127 | F1 | Transcript | Quote insertion: selected lines go into the composer text with a quote prefix on each line | TRN-19 | O017 | Obs1 (inferred) | Planned | |
| P2-128 | F2 | Header | Header spans the whole panel while the Bookmarks pane is open; aligned to the column otherwise | HDR-10 | O017, O013, O018 | Obs3 | Planned | |
| P2-129 | F2 | Tool rows | Agent row meta: tokens (k with one decimal), tools (singular or plural), elapsed, joined by a middle dot and right-aligned to the column edge; the title truncates, the meta never does. Owner: must match. **0.5: a figure absent for a row is omitted with its dot (P2-380)** | TOL-21, 22 | O018, O005 | Obs2 | Planned | |
| P2-130 | F2 | Tool rows | Agent row geometry: running mark 12, 16 right of the header ring, title 14 after the mark, row pitch 26, rows listed under the group header. Owner: must match | TOL-20 | O018, O001 | Obs2 | Planned | DV-P1 |
| P2-131 | F1 | Tool rows | Expansion: a running group shows its rows; a finished group is collapsed and opens on a click. Owner: must match | TOL-01, 20 | O018, O003, O004 | Obs2 | Planned | |
| P2-132 | F2 | Tool rows | Group vertical rhythm: block gap above, header to first row, last row to working line. Owner: must match | TOL-20, WRK-01 | O018, O001 | Obs2 | Planned | |
| P2-133 | F2 | Transcript | Paragraph rhythm: 9 between paragraphs, 14 before a bold lead-in line, 4 between list items | TRN-08, 10 | O013, O017, O018 | Obs3 | Planned | |
| P2-134 | F2 | Tool rows | Finished group header: sentence of joined parts in a fixed order with reads and edits counted as distinct files, line figures after it, blocked and stopped counts, warning-coloured leading mark while a call is blocked, focus outline on the column edges, header centre to first row centre 31. Owner: must match | SI-TOL-23 | O019 | Obs1 | Planned | |
| P2-135 | F2 | Tool rows | Nested row anatomy: status dot (centre 22.6), muted kind label (starts 36.3), description (7.5 later), right meta and chevron (right when closed, down when open), pitch 31; read and thinking rows have no meta. Owner: must match | SI-TOL-24 | O019, O020 | Obs2 | Planned | |
| P2-136 | F2 | Tool rows | Blocked call: warning dot and a pill badge 58 x 15.5 in place of the meta. Owner: must match | SI-TOL-25 | O019 | Obs1 | Planned | |
| P2-137 | F2 | Tool rows | Message body block of a send-message row: border, radius 6, padding 11 x 6, a muted "To" line, the text at pitch 21. Owner: must match | SI-TOL-26 | O019 | Obs1 | Planned | |
| P2-138 | F2 | Tool rows | Command block: prompt glyph, bold program names, continuation glyph on wrapped lines, and under it a lighter hook output band with a bold label, pitch 19 and a muted event line. Owner: must match, except the code text size and pitch (OD-7) | SI-TOL-27 | O019 | Obs1 | Planned | DV-P7 |
| P2-139 | F2 | Tool rows | File row: file link, lines read in brackets, the full path on the row line when it fits before the meta and otherwise on its own line (row pitch 51.2). Owner: must match | SI-TOL-28 | O019, O020 | Obs2 | Planned | |
| P2-140 | F2 | Tool rows | Edit row: file link, path, line figures, chevron-down while open, hover action to show the edit in the editor. Owner: must match | SI-TOL-29 | O020 | Obs1 | Planned | |
| P2-141 | F2 | Tool rows | Diff snippet: line number column, marker column, green and red row tints, word-level highlight, one unchanged line each side, changed lines wrap with a 2-character indent, unchanged lines cut with an ellipsis. Owner: must match, except the code text size and pitch (OD-7) | SI-TOL-30 | O020 | Obs1 | Planned | DV-P7 |
| P2-142 | F2 | Tool rows | Thinking row: neutral dot and the muted text "Thought for {time}". Owner: must match | SI-TOL-31 | O019 | Obs1 | Planned | |
| P2-143 | F1 | Transcript | New-content dot on the scroll-to-bottom button | SI-TRN-26 | O019, O020 | Obs2 | Planned | DV-P1 |
| P2-144 | F2 | Composer | Composer border in bypass by focus: danger-coloured with focus, neutral without (resolves C-04); auto the same with the accent colour (our extension) | SI-CMP-22 | O019, O020 | Obs2 (cause inferred) | Planned | DV-P1 |
| P2-145 | F1 | Composer | Agents chip label is singular for one agent ("1 agent") | SI-CMP-23 | O019, O020 | Obs2 | Planned | |
| P2-146 | F1 | Code surfaces | Code text looks smaller than body text on every code surface: x-height 0.85 to 0.90 of the body x-height, line pitch at most 0.80 of the body pitch; proved by a webview measurement, not by font-size numbers (owner directive OD-7) | SI-TOL-30 and the surfaces of LC-232 | OD-7, O019, O020 | Owner decision | Planned | DV-P7 |
| P2-201 | F2 | Header (addition) | Add-folder button in the header group between history and new chat, 30 apart | ADD-01 | OD-5 | Owner decision | Planned | DV-A1 |
| P2-202 | F1 | Header (addition) | Click opens the folder picker at the session's folder; the chosen absolute path is sent as the add-directory command through the panel's input channel | ADD-03 | OD-5, W-009 | Owner decision | Planned | DV-A1 |
| P2-203 | F1 | Header (addition) | Tooltip names the button and lists the folders already added (up to 5, read-only, only when the transcript shows them) | ADD-02 | OD-5 | Owner decision | Planned | DV-A1 |
| P2-204 | F1 | Header (addition) | States: disabled without a live session; wait line while a trust prompt is open; the CLI's message on refusal; a short note on success | ADD-04 | OD-5, W-009 | Owner decision | Planned | DV-A1 |
| P2-205 | F1 | Sessions (addition) | Familiar's existing Move to Folder uses the move-directory command when the session is live in the panel and keeps today's behaviour otherwise; the panel has no move control | none | OD-5, W-009 | Owner decision | Planned | DV-A1 |
| P2-301 | ours | Transcript (0.3) | Message menu: Rewind to here (three choices), Fork from here, Edit and resend, Copy; rewind and edit and resend disabled while the agent works (M-01) | SI-TRN-27 | M-01, FC-TRN-20, Q-1 | Ours | Planned | DV-A4 |
| P2-302 | ours | Transcript (0.3) | Delivery state of a typed message: Sending, Queued, Sent, Not sent with Retry (M-03) | SI-TRN-28 | M-03, FC-TRN-21 | Ours | Planned | DV-A4 |
| P2-303 | ours | Transcript (0.3) | Client tag "from {client}" on a message typed in another client (M-04); only when the client is known | SI-TRN-29 | M-04, FC-TRN-22, Q-2 | Ours; needs SPK-client | Planned | DV-A4 |
| P2-304 | ours | Transcript (0.3) | Compaction divider with before and after token figures, "auto" mark and an expandable summary (M-06) | SI-TRN-30 | M-06, FC-TRN-23 | Ours | Planned | DV-A4 |
| P2-305 | ours | Transcript (0.3) | Unsupported item row and large item row (over 1 MiB, drawn in pages, never refused) with Open (M-07; FC-CGP-06) | SI-TRN-31 | M-07, FC-TRN-24 | Ours | Planned | DV-A4 |
| P2-306 | ours | Transcript (0.3) | Table: Copy as Markdown, and "Show all N rows" beyond 50 body rows (M-08) | SI-TRN-32 | M-08, FC-TRN-25 | Ours | Planned | DV-A4 |
| P2-307 | ours | Transcript (0.3) | Diagram box with Show source, an expand glyph (separate viewer tab) and a copy glyph (M-09), per FC-TRN-26 (component pass; replaces the Preview|Source switch of 0.3.1) | SI-TRN-33 | M-09, FC-TRN-26 | Shared design | Planned | DV-A4 |
| P2-308 | ours | Side question (0.3) | Behaviour of the side question: never in the conversation, works during a turn, every exchange kept (no count limit), 5 earlier shown dimmed with paging, no length limit (only an empty question is not asked), memory-only storage, Clear with Undo (M-12) | SI-SQ-01 to 05 | M-12, FC-SQ-01, 03, 04, 06, 07 | Ours | Planned | DV-A4 |
| P2-309 | ours | Side question (0.3) | Surface and states of the side question popup: frame, title row, body, field row; empty, asking, answer, error, offline | SI-SQ-01 to 04 | M-12, FC-SQ-05, LC-160 to 168 | Ours | Planned | DV-A4 |
| P2-310 | ours | Side question (0.3) | Entry points (the /btw text, Command menu rows), keyboard, accessibility and shared wording | SI-SQ-01, SI-MNU-15 | M-12, FC-SQ-02, 08 | Ours | Planned | DV-A4 |
| P2-311 | ours | Agents (0.3) | Workflow group sentence in the transcript and the Workflow runs pane with phase stepper, Stop workflow and Copy result (M-13) | SI-AGT-03, 04 | M-13, FC-AGT-04, Q-3 | Ours; depends on the shared corpus | Planned | DV-A4 |
| P2-312 | ours | Agents (0.3) | Agents pane: tree, background tasks, agent detail with prompt, tool calls, Open transcript and Stop agent (M-14) | SI-AGT-01, 02 | M-14, FC-AGT-01 to 03, Q-3 | Ours; Stop agent depends on SPK-P4 | Planned | DV-A4 |
| P2-313 | ours | Cards (0.3) | Approval card lifecycle: Pending, Sending, Answered here, Answered on another client, Expired, Not sent; collapsed one-line form (M-15) | SI-CRD-12 | M-15, FC-CRD-09 | Ours | Planned | DV-A4 |
| P2-314 | ours | Cards (0.3) | Verbatim input with control and bidirectional characters made visible, a "written by the agent" label and a risk hint line that never implies safety (M-16) | SI-CRD-13 | M-16, FC-CRD-10 | Ours | Planned | DV-A4 |
| P2-315 | ours | Cards (0.3) | Needs you bar above the composer for a pending card out of view, with Review (M-19) | SI-CRD-14 | M-19, FC-CRD-11 | Ours | Planned | DV-A4 |
| P2-316 | ours | Cards (0.3) | Needs-terminal card with Open terminal (M-20) | SI-CRD-15 | M-20, FC-CRD-12 | Ours | Planned | DV-A4 |
| P2-317 | ours | Cards (0.3) | Trust explanation and "Folder trusted" note around the trust wait (M-21) | SI-CRD-16 | M-21, FC-CRD-13 | Ours | Planned | DV-A4 |
| P2-318 | ours | Menus (0.3) | Export session with two choices, Copy as text and Save as Markdown file (M-25) | SI-MNU-16 | M-25, FC-MNU-09 | Ours | Planned | DV-A4 |
| P2-319 | ours | Bookmarks (0.3) | Scope toggle in the Bookmarks pane: This session and All sessions; all-sessions rows with two lines, newest first | SI-BMK-10, 11 | M-26, FC-BMK-12 | Ours | Planned | DV-A3 |
| P2-320 | ours | Bookmarks (0.3) | Global entry points: sessions view action with count tooltip, command palette command, the picker, and the "Saved to Bookmarks" message | SI-BMK-13 | M-26, FC-BMK-17, 18 | Ours | Planned | DV-A3, DV-M4 |
| P2-321 | ours | Bookmarks (0.3) | Bookmark record of three fields kept per machine, **no count limit (0.5)**, gone-reply and gone-session rows | SI-BMK-11 | M-26, FC-BMK-13, 15 | Ours | Planned | DV-A3 |
| P2-322 | ours | Bookmarks (0.3) | Removal with Undo for 8 seconds, focus after removal, empty states with "Show all sessions" | SI-BMK-12, 14 | M-26, FC-BMK-14, 16 | Ours | Planned | DV-A3 |
| P2-323 | ours | Composer (0.3) | Context popover with the percentage, the token figures, a bar and Compact now with its disabled reason (M-27) | SI-CMP-24 | M-27, FC-CMP-14 | Ours | Planned | DV-A4 |
| P2-324 | ours | Composer (0.3) | **Withdrawn (component pass, FC-CGP-06): no message size limit**; the 102,400-byte limit, the counter from 90 % and the refusal are removed (M-28) | SI-CMP-25 | M-28, FC-CMP-15, Q-4 | Ours | Planned | DV-A4 |
| P2-325 | ours | Transcript (0.3) | System row "Model set to {model}" after a model change (M-29) | SI-TRN-34 | M-29, FC-TRN-27 | Ours | Planned | DV-A4 |
| P2-326 | ours | Sessions (0.3) | Muted row "Also open on {client}" when another client holds the session (M-33). **Proposed** (a Consider item of the mobile diff) | SI-SES-12 | M-33, FC-SES-09, Q-2 | Ours; needs SPK-client | Proposed | DV-A4 |
| P2-327 | ours | Sessions (0.3) | Live switch from the read-only line to the composer when the holder lets go (M-34) | SI-SES-10 | M-34, FC-SES-07 | Ours | Planned | DV-A4 |
| P2-328 | ours | Menus (0.3) | Version drift: no header icon; a dot on the commands button (or the More options button) and a Support row with the explanation and Open terminal (M-35) | SI-MNU-17 | M-35, FC-MNU-10 | Ours | Planned | DV-A4 |
| P2-329 | ours | Sessions (0.3) | Deleted-session state with Go to sessions (M-37) | SI-SES-11 | M-37, FC-SES-08 | Ours | Planned | DV-A4 |
| P2-330 | ours | Menus (0.3) | Session section gains Compact conversation, Agents, Workflow runs and Side question (34 rows in all; **35 since 0.4** with the Shell command row of P2-345) | SI-MNU-15 | M-27, M-14, M-13, M-12, FC-MNU-08 | Ours | Planned | DV-A2 |
| P2-331 | ours | Copy (0.3) | One shared wording for each of the 30 copy conflicts and "session" as the noun everywhere (copy-resolution-0.3.md). **0.4:** the noun check was repeated on rules, examples and the catalogue (FC-CPY-01; catalogue section 10); the new-tab title is now "New session" | none (copy catalogue) | C-01 to C-30, decision #5 of 0.4 | Ours | Planned | |
| P2-340 | ours | Composer (0.4) | Shell state of the box: entered by a leading exclamation mark typed in an empty box, shown by a "$" glyph and monospace code text at the OD-7 sizes; left by Backspace on an empty box or Esc | SI-CMP-26 | OD-8, FC-SHL-01 to 03 | Owner decision | Planned | DV-A5 |
| P2-341 | ours | Composer (0.4) | A shell command is sent in the same frame as a message (leading mark restored); delivery states, size limit, Queue and Stop apply; Send tooltip "Run command" | SI-CMP-26 | OD-8, FC-SHL-04 | Owner decision | Planned | DV-A5 |
| P2-342 | ours | Composer (0.4) | A shell command is never written into a waiting session: Send disabled with a reason, the command stays in the box | SI-CMP-29 | OD-8, FC-SHL-05, dec #23 | Owner decision | Planned | DV-A5 |
| P2-343 | ours | Composer (0.4) | Quote and every programmatic insert never produce a leading exclamation mark or Shell state (a space goes before it) | SI-CMP-26 | OD-8, FC-SHL-06, FC-CMP-13, Q-8 | Owner decision; space our reading | Planned | DV-A5 |
| P2-344 | ours | Composer (0.4) | A multi-line paste that starts with the mark is kept whole and shows a warning strip | SI-CMP-27 | OD-8, FC-SHL-07 | Owner decision | Planned | DV-A5 |
| P2-345 | ours | Menus (0.4) | Command menu row "Shell command" (Context section, third row; 35 rows in the menu) puts the box in Shell state without inserting the mark | SI-MNU-18 | OD-8, FC-SHL-09, FC-MNU-03, Q-9 | Owner decision | Planned | DV-A5, DV-A2 |
| P2-346 | ours | Composer (0.4) | While the agent works, a strip reads "Runs when the turn ends"; the panel states nothing about sandboxing because the state is unreadable | SI-CMP-27 | OD-8, FC-SHL-08, FC-SHL-10 | Owner decision | Planned | DV-A5 |
| P2-347 | ours | Transcript (0.4) | Shell row, user-initiated: "$ command" in monospace, standard output and standard error as two folded parts, no exit status; not a tool call | SI-TRN-35 | OD-8, FC-SHL-11, Q-10 | Owner decision | Planned | DV-A5 |
| P2-348 | ours | Transcript (0.4) | Pairing of the CLI's two user records (input marker, then output and error markers) into one shell row; a lone second record is an unsupported item | SI-TRN-35 | OD-8, FC-SHL-12 | Observed by the orchestrator, not by me | Planned | DV-A5 |
| P2-349 | ours | Transcript (0.4) | Shared-corpus area `shellRecord` for the record pairs and their rows. **Placeholder**: pending the mobile session | SI-TRN-35 | FC-SHL-13 | Placeholder | Planned (placeholder) | DV-A5 |
| P2-350 | ours | Sessions (0.4) | Open goes to the Familiar panel (new or focused tab) from the sessions view, history, bookmarks and links | none (behaviour) | OD-9, FC-OPN-01 | Owner decision | Planned | DV-A6 |
| P2-351 | ours | Sessions (0.4) | "Attach on Terminal" is offered only with the setting `familiar.attachInTerminal.enabled`; default false; not in any menu or the palette otherwise | SI-SES-14 | OD-9, FC-OPN-02 | Owner decision | Planned | DV-A6 |
| P2-352 | ours | Sessions (0.4) | The hand-off to the official panel is offered only with the setting `familiar.claudePanel.enabled`; default false | SI-SES-15 | OD-9, FC-OPN-03 | Owner decision | Planned | DV-A6 |
| P2-353 | ours | Sessions (0.4) | Opening a session held by the official panel is refused with a one-line note unless the hand-off is on, when it is handed over | SI-SES-13 | OD-9, FC-OPN-04, Q-11 | Owner decision | Planned | DV-A6 |
| P2-360 | ours | Input channel (0.4) | Never write into a waiting session; held-back actions listed; the one exception is the trust answer to the prompt the panel's own add-directory command caused | SI-CMP-29 | dec #23, FC-SND-09, FC-ADD-03, Q-12 | Orchestrator decision | Planned | DV-A7 |
| P2-361 | ours | Menus (0.4) | The command probe runs only in trusted folders; otherwise the static list and a muted line | SI-MNU-19 | dec #24, FC-MNU-11, Q-13 | Orchestrator decision | Planned | DV-A7 |
| P2-362 | ours | Composer (0.4) | Mode picker: a host modal on every step, one press per step, a persisted per-session lock, a stale reading counts as unknown | SI-CMP-28 | dec #25, FC-CMP-16, Q-14 | Orchestrator decision; lock release and limit open | Planned | DV-A7 |
| P2-363 | ours | Header (0.4) | Diff pill shows a dash with a reason tooltip for an outside or untrusted folder | SI-HDR-13 | dec of 0.4, FC-HDR-14, Q-15 | Orchestrator decision | Planned | DV-P8 |
| P2-364 | ours | Transcript (0.4) | Diagrams draw lazily when on screen and the browser is idle, one at a time; no node, time or per-reply count limit; an open fence shows its source (component pass; replaces the 3-per-reply budget) | SI-TRN-36 | dec of 0.4, FC-TRN-37, FC-TRN-26 | Orchestrator decision | Planned | DV-A8 |
| P2-365 | ours | Transcript (0.4) | Syntax colouring only for code blocks of at most 4,000 characters | none (behaviour) | dec of 0.4, FC-TRN-38 | Orchestrator decision | Planned | DV-A8 |
| P2-366 | ours | Transcript (0.4) | A link's title shows its normalised URL | SI-TRN-37 | dec of 0.4, FC-TRN-39, Q-16 | Orchestrator decision | Planned | DV-A8 |
| P2-367 | ours | Transcript (0.5) | Our CLI's own bookkeeping records draw nothing; a run of undrawable records collapses into one "N items not shown" line; a failure record is never hidden (gap G-01) | none (behaviour) | FC-TRN-40, FC-TRN-24, Q-17, D-006, D-007 | Obs by eye + our design | Planned | |
| P2-368 | ours | Transcript (0.5) | A user-role record that is only machine tag blocks draws as one compact system line with a chevron to the raw text, no bubble, no time (G-02) | none (new, no inventory row yet) | FC-TRN-41, LC-195, D-007 | Our design; no reference capture | Planned | |
| P2-369 | F2 | Transcript (0.5) | Clear space under the last item above the composer: at least 45, 53 under a reply action row (G-05) | TRN-01 | LC-240, O021, D-006 | Obs1 (Der) | Planned | |
| P2-370 | F2 | Transcript (0.5) | One column for header, transcript and composer: same left and right edges, cap 775, centred (G-04) | TRN-01, CMP-01, HDR-01 | LC-241, LC-002, 003, 070, O021, D-006 | Obs1 (Der) | Planned | |
| P2-371 | F2 | Transcript (0.5) | Gap after a table: next paragraph's first line centre 22.6 below the table bottom (G-09) | TRN-11 | LC-242, O021, D-007 | Obs1 (Der) | Planned | |
| P2-372 | F2 | Transcript (0.5) | Reply action row corrected: centre 26 below the last line, glyph centres 6.5 to 8 and 25 apart, two-sheet copy glyph, hour without leading zero (G-08) | TRN-18 | LC-048, FC-TRN-42, O021, D-006 | Obs1 (Der) | Planned | |
| P2-373 | ours | Transcript (0.5) | Pinned prompt bar is opaque with a divider and at least 6 clear before the text below (G-13) | TRN-21 | LC-243, Q-20, D-007 | Our design, from one capture of ours | Planned | |
| P2-374 | F2 | Composer (0.5) | Composer box rhythm for one line: height 75 to 77, bottom inset 17, text centre 22, text to footer 35, border 1 px (G-03) | CMP-01 | LC-244, O021, D-006 | Obs2 (Der) | Planned | |
| P2-375 | F1 | Composer (0.5) | Model button shows a readable name and capitalised effort, not the raw identifier (G-11) | CMP-06 | FC-CMP-18, O021, D-006 | Obs1 | Planned | |
| P2-376 | F2 | Composer (0.5) | Send is an arrow up, clock is a round face, bypass send is a tinted fill with a softer 1 px border and a lighter mode label (G-10, G-17); the longer reference mode label is DV-C1 (G-19) | CMP-12, 13, 14 | LC-083, 084, 217, 253, icon-map 0.5, O021, D-006 | Obs1 by eye; colours pending SR-11 to 15 | Planned | DV-C1 |
| P2-377 | ours | Composer (0.5) | Waiting strip: one muted inline line above the composer, never danger-coloured; no duplicate host notification while the panel is visible (G-12) | SI-CMP-29 | FC-SND-10, FC-SND-09, LC-245, D-007 | Our design | Planned | |
| P2-378 | F2 | Header (0.5) | Closed header group (pill or dash, bookmark, history, add-folder, new session), pitch 30, last glyph centre 7 inside the column edge; the Files edited button is withdrawn (G-06, G-07, G-15) | HDR-01 to 06 | FC-HDR-15, LC-246, O021, D-006, D-007 | Obs1 (Der) | Planned | |
| P2-379 | F2 | Attributes (0.5) | Colour, font and icon parity rule of owner directive OD-11: variable when within 3 of the sampled reference, else a fixed per-theme token; family classes and sizes per LC-250; icon shapes per LC-253; the brand orange and spark are stand-ins (TRADEMARK - owner decision). **Values pending sampling (SR-01 to 26)** | none (all surfaces) | FC-ATT-01, LC-250, 251, 253, OD-11 | Owner directive; not sampled | Planned | DV-P1 |
| P2-380 | F2 | Tool rows (0.5) | Agent row meta leaves out an absent figure with its dot; elapsed in seconds below a minute, minutes with seconds above (G-14) | TOL-21, 22 | LC-142, P2-129, O021 | Obs1 | Planned | |
| P2-381 | F1 | Frame (0.5) | Scrollbar thin, thumb 5 wide, no arrow buttons (G-18) | none | LC-247, LC-006, O021, D-006 | Obs1 (Der) | Planned | |
| P2-382 | F1 | Motion (0.5) | Motion rule: every animation has stated timing in one token file, unmeasured ones labelled and claiming no parity, hover fades at most 150 ms, reduced motion removes movement. **Timing pending recordings (REC-01 to 14)** | none (all surfaces) | FC-ANM-01, LC-252, OD-11 | Owner directive; unmeasured | Planned | |
| P2-383 | F2 | Transcript (0.5 component pass) | A sent message's bubble stops at a fixed width of about 660, not a share of the column; the text wraps inside it | TRN-02 | LC-260, LC-034, O021, O017 | Obs2 (Der) | Planned | |
| P2-384 | F2 | Composer (0.5 component pass) | Stop button: solid coral fill (same hue as the bypass border), dark square glyph, same 26 box as send; corrects the white glyph of LC-082 | CMP-12, 13 | LC-261, LC-082, O019, O020 | Obs2 by eye; colour pending sample | Planned | |
| P2-385 | F2 | Menus (0.5 component pass) | A scrolling list fades the rows within about 20 of a cut edge (command menu top and bottom) | MNU-01 | LC-262, O008 to O010 | Obs3 | Planned | |
| P2-386 | F2 | Tool rows (0.5 component pass) | A closed group that still has running agents keeps those agent rows visible under its header; other rows stay hidden until the group is opened | TOL-01, TOL-21 | FC-CGP-01, O005, O021 | Obs2 | Planned | |
| P2-387 | F2 | Transcript (0.5 component pass) | Reply action row, whenever it is shown (last reply, or hover on earlier ones per FC-TRN-12), owns its space and never overlaps the working line or the time (the stop hint is withdrawn, DV-C3); the at-rest-on-earlier-replies reading of S17 is unverified (pointer not excluded) | TRN-18 | FC-CGP-02, FC-TRN-12, LC-048, O017, O021 | Obs1 (at-rest rule unverified) | Planned | |
| P2-388 | F2 | Composer (0.5 component pass) | Send and stop states: empty and idle shows send in its tinted idle look; text typed shows send solid; reply running and box empty shows stop; reply running with text typed is not observed (our design: send to the queue) | CMP-12, 13 | FC-CGP-03, LC-083, LC-261, O017, O019 | Obs2 + our design | Planned | |
| P2-389 | F1 | All surfaces (0.5 component pass) | Owner directive "ours on top": a reference control keeps its measured place, size and colour by default; an extra of ours is added without moving any reference control, and is switched off by a setting where the owner asks | all | FC-CGP-04, OD-11, Q-21 | Owner directive | Planned | |
| P2-390 | F2 | Frame (0.5 component pass) | Layering and fit: menus and popovers draw above the pinned prompt bar; with the Bookmarks pane open the transcript column, the bar and the composer fit the chat area and never run under the pane | TRN-21, BMK-01, SES-01 | FC-CGP-05, LC-120, LC-243, R:pane-bookmarks-1190, R:popover-history-600 | Obs1 + owner directive | Planned | |
| P2-391 | F2 | Transcript (S22 to S26) | The sticky prompt is the user's own bubble held at the top while its reply scrolls under it: right-aligned, hugging, 56.4 high for two lines, 11.7 below the header divider, two lines with an ellipsis and a chevron only in the stuck state (whole in the flow), reply text fading under it; replaces the separate pinned bar (P2-037, P2-373, Q-20) | TRN-21 | LC-263 to LC-266, LC-045, O023 to O025 | Obs3; fade ramp by eye | Planned | |
| P2-392 | F2 | Transcript (S22) | Tables: column widths follow the content, cell and row geometry, no header fill, rounded 1 px outer border, chips without border | TRN-11 | LC-267 to LC-271, LC-039 (replaced in part), O022 | Obs1 by eye; colours pending SR-27 to 30 | Planned | |
| P2-393 | F2 | Transcript (S24) | A mention in a sent message draws as an inline chip; a pasted-content wrapper and leading blank lines never show in the bubble | TRN-02 | LC-272, LC-273, O024, D-009 | Obs1 + our design | Planned | |
| P2-394 | F2 | Header (S22, D-009) | Title size 14 (settles Q-18), column cap 767 (not 775), header block 34.4 high | HDR-01 | LC-274 to LC-276, LC-241, LC-246, O022, D-009 | Obs2 (Der) | Planned | |
| P2-395 | F2 | Mermaid (S26) | Diagram box with Show source, expand and copy actions, diagram at its own size and centred, theme variables for the dark theme; expand opens a separate panel (owner), details unknown | TRN-26 | LC-279 to LC-284, FC-TRN-26, O026 | Obs1; colours pending SR-41 to 49 | Planned | |
| P2-396 | F1 | All surfaces (component pass) | No count or size limit anywhere: the context window is the only limit; remaining counts are paging for rendering cost with an always-available control, and one technical safeguard with a stated reason (syntax colouring); diagrams have no limit and draw lazily one at a time; withdrawn: message size limit and counter, 20-exchange retention, 2,000-character question refusal, 200-row agent cap, "not drawn" above 1 MiB | all | FC-CGP-06, FC-CMP-15, FC-SQ-03, FC-SQ-04, FC-AGT-01, FC-TRN-24 | Owner rule 2026-12-22 | Planned | DV-A8 (safeguards kept) |
| P2-397 | ours | Frame (OD-15) | Full-height transcript with the header and the whole composer floating over it; scroll padding equals the bars' current heights and follows them in the same frame; last line always fully visible above the composer, first line fully below the header; acceptance tests LAY-A to LAY-H | HDR-01, CMP-01, TRN-01 | FC-LAY-01 to 03, LC-300 to LC-309, OD-15 | Owner decision | Planned | DV-L1 |

## 2. Summary (baseline, 2026-12-22, reference 2.1.353)

| Measure | Value |
|---|---|
| Rows | **138** (113 from 0.1, 15 added from S16 and S17: P2-114 to 128, 5 from S18: P2-129 to 133, 5 for the add-folder addition: P2-201 to 205) |
| By class | F0 1, F1 69, F2 68 |
| By status | Planned 136, **Unknown 0**, Descoped 1 (P2-065, owner sign-off outstanding), Deferred 1 (P2-101) |
| Rows by evidence | 85 observed (Obs1 to Obs3), 40 documented only, 1 brief only (P2-024), 6 owner decision (P2-013, 201 to 205), 6 our design to re-check in E9 (P2-029, 066, 087, 108, 110, 118); 0 reproduced from a fresh state |
| Rows resolved by 0.2 | The nine Unknown rows of 0.1: P2-006, 008, 013 by owner decision and S16, S17; P2-029, 066, 087, 108, 110 by our design from the docs (class F2, re-check in E9); P2-109 by the docs |
| Verified | 0 of 138 (nothing is built) |

Definition of done for the 2.0 parity floor: F0 Verified 0 of 1; F1 and F2 at least Implemented 0 of 137; F2 walks PASS 0 of 68 rows (4 widths each); open rows without a record 0 (no row is Unknown); proposed deviations 0 (DV-P1 to DV-P6 and DV-A1 approved, DV-P4 superseded); floor reached: **no** (nothing is built). No cell is blank. The tool-call presentation is a must-match set by owner decision OD-6: P2-040 to 049, 054 to 056, 122, 129 to 132; tolerance 2 px on every LC value of those rows.

Priorities of the gaps (all rows are open, so priority is for the contract phase): P1 none open (the owner's named header gap is specified: P2-006, 008, 013); P2 layout at widths 300, 400 and 600 has no observation, so every F2 row is measured there in E9; P3 the six our-design rows to re-check in E9 (P2-029, 066, 087, 108, 110, 118); P4 none. P1 decision (orchestrator, auto mode, 2026-12-22; the owner may undo): OP-01 to OP-12 are deferred to the E9 side-by-side walk; the header pill now follows the owner decision OD-1 (DV-P6, which replaced the interim DV-P4) and the remaining widths are measured in E9. The release does not wait for them.

### 2.1 Summary at 0.3 (2026-12-22; supersedes the table above where they differ)

| Measure | Value |
|---|---|
| Rows | **182** = 138 of 0.2 + 13 (P2-134 to P2-146: 12 from S19 and S20, 1 owner directive) + 31 (P2-301 to P2-331, class ours) |
| By class | F0 1, F1 72, F2 78, ours 31 |
| By status | Planned 179 (P2-307 as a placeholder), Proposed 1 (P2-326), Descoped 1 (P2-065), Deferred 1 (P2-101), **Unknown 0** |
| Rows by evidence | 97 observed (85 + 12), 40 documented only, 1 brief only, 7 owner decision (6 + P2-146), 37 our design (6 of 0.2 to re-check in E9, 31 of 0.3); 0 reproduced from a fresh state |
| Mobile diff section 2 | 39 items: 21 Adopt (21 rows), 9 Consider (3 proposed adopt: M-12, M-26, M-33; 6 proposed skip), 6 N/A (no row), 3 already equivalent (no row); the 24 adopted items (21 + M-12, M-26, M-33) take 29 rows (21 + 3 + 4 + 1), the Session menu row and the copy row make 31 |
| Verified | 0 of 182 (nothing is built) |
| Must-match set (owner OD-6, tolerance 2 px on every LC value) | P2-040 to 049, 054 to 056, 122, 129 to 132 and P2-134 to 142; the code text size and pitch of P2-138 and P2-141 follow OD-7 instead (DV-P7) |
| Floor | F0 verified 0 of 1; F1 and F2 at least Implemented 0 of 150; F2 walks PASS 0 of 78 rows (4 widths each); class ours: acceptance tests passed 0 of 31; floor reached: **no** |

### 2.2 Summary at 0.4 (2026-12-22; supersedes 2.1 where they differ)

| Measure | Value |
|---|---|
| Rows | **203** = 182 of 0.3 + 21 (P2-340 to 349: 10, P2-350 to 353: 4, P2-360 to 366: 7, all class ours) |
| By class | F0 1, F1 72, F2 78, ours 52 |
| By status | Planned 200 (P2-307 and P2-349 as placeholders), Proposed 1 (P2-326), Descoped 1 (P2-065), Deferred 1 (P2-101), **Unknown 0** |
| Rows by evidence | 97 observed, 40 documented only, 1 brief only, 21 owner decision (7 of 0.3 + 14: P2-340 to 353), 44 our design or orchestrator decision (37 of 0.3 + 7: P2-360 to 366); 0 reproduced from a fresh state. Total 203 |
| Rows edited in place | P2-080 (clock defined), P2-330 (35 menu rows), P2-331 (noun check) |
| Verified | 0 of 203 (nothing is built) |
| Floor | F0 verified 0 of 1; F1 and F2 at least Implemented 0 of 150 (unchanged); F2 walks PASS 0 of 78 rows (unchanged); class ours: acceptance tests passed 0 of 52; floor reached: **no** |

### 2.3 Summary at 0.5 (2026-12-22; supersedes 2.2 where they differ)

| Measure | Value |
|---|---|
| Rows | **219** = 203 of 0.4 + 16 (P2-367 to 382) |
| By class | F0 1, F1 74, F2 88, ours 56 |
| By status | Planned 216 (P2-307 and P2-349 as placeholders), Proposed 1 (P2-326), Descoped 1 (P2-065), Deferred 1 (P2-101), **Unknown 0** |
| Rows of 0.5 by evidence | 10 observed by eye on S21 and our captures (P2-369 to 372, 374 to 376, 378, 380, 381), 4 our design (367, 368, 373, 377), 2 owner directive with values pending (379, 382) |
| Rows edited in place | P2-129 (absent figure omitted) |
| Verified | 0 of 219 (nothing is audited against a build) |
| Floor | F0 verified 0 of 1; F1 and F2 at least Implemented 0 of 162; F2 walks PASS 0 of 88 rows; class ours: acceptance tests passed 0 of 56; floor reached: **no** |
| Visual gap list | 19 gaps in `reviews/visual-gaps.md`: rank 1 six, rank 2 eight, rank 3 five; 4 reported fixed by the owning agents (G-07, G-10 partly, G-15 partly, G-17), not re-audited by me |

## 3. Deviation register

| Id | Rows | Reference behaviour | Our behaviour | Kind | Reason | State | Decider | Date |
|---|---|---|---|---|---|---|---|---|
| DV-1 | 016, 017 and all icons | Reference icons and marks | Codicons, our own marks | difference | Trademark, clean room | approved (plan section 7) | owner | 2026-12-22 |
| DV-2 | all | Reference brand colour and logo | No brand colour, no logo | difference | Trademark | approved (plan section 7) | owner | 2026-12-22 |
| DV-3 | 095, 096 | Menus drawn inside the panel | Interactive CLI menus open in the terminal for that step | difference | Only the CLI draws them | approved (plan section 7) | owner | 2026-12-22 |
| DV-4 | any | Private protocol with the CLI | Closest documented behaviour, recorded when found | difference | Clean room | approved (plan section 7) | owner | 2026-12-22 |
| DV-P1 | 041, 043, 054, 077, 078, 084, 086 | Activity marks and stop fill in a warm orange | Activity role uses `--vscode-progressBar-background`; danger stays red; positions and sizes unchanged | difference | Trademark rule: no terracotta or orange brand colour. **0.5 (OD-11): the owner asked for every other attribute to match first; this stand-in and the missing spark stay until the owner overrides the project trademark rule. TRADEMARK - owner decision** | approved | orchestrator (auto mode; owner may undo) | 2026-12-22 |
| DV-P2 | 055 | Rotating working verbs | Our own cat-themed list (brief section 24 S6) | difference | Clean room, own copy | approved | orchestrator (auto mode; owner may undo) | 2026-12-22 |
| DV-P3 | 065, 097 | Sign-in, switch account, sign out inside the panel | Not offered; one muted line says sign-in is managed by the CLI on the computer | difference | Project rule: never offer a Claude login | approved | orchestrator (auto mode; owner may undo) | 2026-12-22 |
| DV-P4 | 006 | Unknown counting rule | Interim: lines added and removed by the session's edit and write calls in the loaded transcript | difference | Reference rule unknown at the time; superseded by DV-P6 | superseded | owner (OD-1) | 2026-12-22 |
| DV-P5 | 007 | Bookmark toggled state not observed | Codicons have no filled bookmark: toggled state shown by accent colour and pressed fill | difference | Icon set limit | approved | orchestrator (auto mode; owner may undo) | 2026-12-22 |
| DV-P6 | 006, 117 | The pill counts lines added and removed over the files the session edited; S16 lists files in ignored folders and under a second repository root, with status letters A and M; it updates live | The pill counts the git diff of the session's working directory against the repository's last commit; a folder that is not a repository shows no pill; hover shows a summary, click opens the changes view | difference | Product: owner decision OD-1 ("simple") | approved | owner | 2026-12-22 |
| DV-A1 | 201 to 205 | The header group has no folder control | Add-folder button between history and new chat; the pill, bookmark and history buttons sit 30 px further left than in the reference; Move to Folder stays in Familiar's sidebar and session menu and uses the move-directory command when the session is live in the panel | additive | Product: owner request OD-5 | approved | owner | 2026-12-22 |
| DV-A2 | 093, 330, 345 | The Session section of the command menu has four rows | Eight rows: the four plus Compact conversation, Agents, Workflow runs and Side question; 34 rows in the menu (**0.4: 35**, with the Shell command row in the Context section, DV-A5) | additive | Product: parity with the mobile app (G-02) and our own session control | approved | orchestrator (auto mode; owner may undo) | 2026-12-22 |
| DV-A3 | 319 to 322 | The Bookmarks pane lists this session's bookmarks only; removal is silent | Adds the All sessions scope, global entry points, a picker, a record kept per machine, no count limit (0.5), gone-reply rules and Undo for removals | additive | Product: one bookmark model on both products (mobile SC-86) | approved | orchestrator (auto mode; owner may undo) | 2026-12-22 |
| DV-A4 | 301 to 318, 323 to 329 | No counterpart observed | Our own designs adopted from the mobile app: message menu, delivery state, client tag, compaction figures, odd-item rows, table extras, side question, workflow and agents panes, card lifecycle, verbatim input, Needs you bar, terminal card, trust text, export, context popover, size limit, model row, other-client row (proposed), live switch, version drift, deleted session | additive | Product: parity with the mobile app (parity diff section 2) | approved (P2-326 proposed) | orchestrator (auto mode; owner may undo) | 2026-12-22 |
| DV-P7 | 138, 141, 146 | Code text in diff snippets is larger than body text (about 14 px against 13 px, derived), in command blocks slightly smaller (about 12 px) | On every code surface the x-height of code text is 0.85 to 0.90 of the body x-height and the line pitch at most 0.80 of the body pitch; held by ratio, proved by a webview measurement | difference | Owner directive OD-7 | approved | owner | 2026-12-22 |
| DV-A5 | 340 to 349 | Not observed: no counterpart seen for a shell state of the box | Leading exclamation mark enters a visible Shell state (glyph, monospace); same send frame; never into a waiting session; no programmatic leading mark; multi-line paste warning; "Runs when the turn ends"; a Shell command menu row (35 rows); transcript row `$ command` with two folded parts and no exit status; no sandbox statement | additive | Product: owner decision OD-8 (the sandbox state is unreadable, so nothing is claimed) | approved | owner | 2026-12-22 |
| DV-A6 | 350 to 353 | Not observed | Open goes to the Familiar panel; Attach on Terminal and the hand-off to the official panel sit behind two settings, both false by default; a session held by the official panel is refused with a one-line note unless the hand-off is on | additive | Product: owner decision OD-9 | approved | owner | 2026-12-22 |
| DV-A7 | 360 to 362 | Not observed | Nothing is written into a waiting session (one exception: the trust answer to the panel's own add-directory prompt); the command probe runs only in trusted folders; the mode picker works step by step with a host modal on every step, a persisted lock and a stale reading as unknown | additive | Safety of the input channel: decisions #23, #24, #25 | approved | orchestrator (auto mode; owner may undo) | 2026-12-22 |
| DV-P8 | 363 | Not observed: the reference pill for an untrusted or outside folder was not seen | The pill shows a dash with a reason tooltip, nothing counted | difference | Extends DV-P6: our rule counts git changes, which must not run in an untrusted folder | approved | orchestrator (auto mode; owner may undo) | 2026-12-22 |
| DV-A8 | 364 to 366 | Not observed | Syntax colouring only up to 4,000 characters (the diagram budget of 3 per reply was withdrawn in the component pass); a link's title shows its normalised URL | additive | Cost and safety limits of the panel | approved | orchestrator (auto mode; owner may undo) | 2026-12-22 |
| DV-M1 | 058, 059 | Approval cards: numbered choices and Esc | Mobile: two buttons (Deny, Allow once) and a More entry; the words are shared | platform difference (between our two products) | Pointer and keyboard against touch | approved | orchestrator (auto mode; owner may undo), agreed with the mobile session | 2026-12-22 |
| DV-M2 | 029, 106 | Code colours follow the VS Code theme | Mobile has its own code theme picker | platform difference | Editor theme is the platform convention | approved | same | 2026-12-22 |
| DV-M3 | 045, 139, 140 | File icons follow the user's file icon theme, plus codicons | Mobile uses its own icon set | platform difference | Same | approved | same | 2026-12-22 |
| DV-M4 | 320 | Saving a bookmark shows "Saved to Bookmarks" in the status bar for 3 seconds, without a View action | Mobile shows a snackbar with View | platform difference | A pop-up notification per save is noisy in an editor; the header and pane already show the bookmark | proposed by the analyst (not in the agreed list); the orchestrator decides | pending | 2026-12-22 |
| DV-C1 | 376 | The mode label in bypass is longer than ours, so the reference's right footer group is about 56 px wider and its clock sits 212 to 215 px from the box edge | Our one-word label (copy is ours); the right group is narrower | difference | Clean room: our own copy; the owner's list of matched attributes (OD-11) does not name copy | proposed by the analyst (Q-19); the build side was told to keep our word | pending (product manager or owner) | 2026-12-22 |
| DV-C2 | LC-269, LC-286 | Inline code chip: fill #28292A, text #C9C9C9, no border, 16 high (S22 to S25) | Our chip is deliberately more highlighted: fill #3A3D42, 1 px border #52575E, text #F2F2F2 | difference | Owner request 2026-12-22 ("this block must be more highlighted", recorded as decisions 44 and 49 in the orchestrator's session; D-W3-inline-code in the implementation decisions file, not read by the spec side) | approved | the owner | 2026-12-22 |
| DV-A9 | FC-AGT-01, LC-191 | What the agents chip opens is not captured (E-12) | A centred modal dialog (not the right-hand pane of 0.3) | additive | Owner request 2026-12-22, per FC-AGT-01 (this row was referenced there but missing from this table until the component pass) | approved | the owner | 2026-12-22 |
| DV-C3 | LC-060, P2-056, SI-WRK-03, FC-TRN-18 | The working line shows at its right a keycap for Esc and the word for stop (S05, S19, S20) | Not drawn. The Esc key still stops the turn (FC-SND-05) and the Stop button stays | difference | Owner request 2026-12-22 ("Esc to stop is not needed"); the build is `fix/no-esc-hint` | approved | the owner | 2026-12-22 |
| DV-L1 | LC-005, LC-010 to LC-012, LC-015 to LC-020, LC-025, LC-043, LC-049, LC-070 to LC-087, LC-120, LC-121, LC-143, LC-144, LC-150, LC-175, LC-216, LC-240, LC-244, LC-245, LC-263 to LC-266, FC-CMP-11 (see layout-contract section 18) | The header and the composer are docked: the transcript lives between them and ends at the composer's top | The transcript is full height; the header and the whole composer float over it with scroll padding equal to the bars' current heights, updated in the same frame | difference | Owner decision 2026-12-22, option A of the layout question ("Layout dan Insiden clean room, ikut rekomendasi"); builder `ui-layout`, branch `feat/ui-layout`; the mobile app follows the same rule | approved | the owner | 2026-12-22 |
| DV-L2 | LC-203, LC-210, LC-142 | In nested tool rows and agent rows the meta and chevron are right-aligned (right edge on the column edge, chevron centre 4 inside it; S19, S20, S21) | The meta and chevron follow the last text of the row (chevron 10 after the text, 6 after the meta); the blocked pill keeps the column edge | difference | Owner request 2026-12-22 ("make the arrow come right after the last text only"), confirmed by the orchestrator; build commit 41d798f, tool-row builder; see OD-20 | approved | the owner | 2026-12-22 |
| DV-L3 | LC-020, LC-150, LC-246, LC-397 | The diff pill sits directly before the bookmark, history and new-chat buttons (S15, S21) | Our buttons (add-folder, approvals, decisions) sit between the pill and the bookmark | difference | Owner request 2026-12-22 ("swap the positions"); fix/header-swap 386bf5c | approved | the owner | 2026-12-22 |
| DV-L4 | LC-399 | The header title is weight 600 (S19 to S36) | The directory name in the title slot is weight 400, its parent muted | difference | Owner words 2026-12-22 ("basename normal weight"), relayed by ui-status; feat/header-dir-git 6e31fdd (built at 600 first; to change to 400) | approved | the owner | 2026-12-22 |
| DV-L5 | LC-020, LC-406 | The header ends with the new-chat button; the vendor trio sits 6 inside the column edge (S15, S21) | A three-dot session menu follows new chat, so the vendor buttons sit one 30 pitch further left | difference | Owner request 2026-12-22 via ui-menu; feat/session-menu | approved | the owner | 2026-12-22 |

Additive items (no reference row, no parity claim): one live session on several clients, background sessions, panel closes without stopping the session (plan section 1).

## 4. Audit log

| Audit date | Type | Reference version | Our build | Rows checked | Status changes | Auditor role |
|---|---|---|---|---|---|---|
| 2026-12-22 | full (baseline) | 2.1.353 (command-menu line); docs design 2.1.339 | none | 113 | none | clean-room-parity-analyst |
| 2026-12-22 | decision record (deviations ruled, observations deferred) | 2.1.353 | none | 9 deviation rows, 9 Unknown rows | no status change; DV-P1 to DV-P5 proposed to approved | clean-room-parity-analyst |
| 2026-12-22 | delta (contract 0.2: owner answers, S16 to S18, docs W-008 to W-010, add-folder addition) | 2.1.353 and later (S16 to S18 carry no version) | none | 25 rows added, 9 rows resolved, 3 evidence cells upgraded from brief to observed (P2-034, 035, 036) | 9 Unknown to Planned; DV-P4 superseded by DV-P6; DV-A1 added | clean-room-parity-analyst |
| 2026-12-22 | delta (contract 0.3: mobile parity diff, copy resolution, side question, global bookmarks, owner screenshots S19 and S20, owner directive OD-7) | 2.1.353 and later (S19 and S20 carry no version) | none | 13 rows added from S19, S20 and OD-7; 31 rows of class ours added; 7 rows edited in place (P2-004, 077, 080, 086, 093, 108, 115); C-04 resolved | no status change except P2-326 Proposed; DV-A2, A3, A4, P7, M1 to M4 added | clean-room-parity-analyst |
| 2026-12-22 | delta (contract 0.4: shell mode, Open routing and flags, add-folder unchanged, decisions #23, #24, #25 and #13, pill dash, display limits, noun check) | 2.1.353 and later (no new observation) | none | 21 rows added (class ours); 3 rows edited in place (P2-080, 330, 331); the clock is no longer pending | no status change; DV-A5 to A8 and DV-P8 added; DV-A2 count 34 to 35 | clean-room-parity-analyst |
| 2026-12-22 | delta (contract 0.5: capture S21 against two captures of our panel, owner directive OD-11) | 2.1.353 and later (S21 carries no version) | older installed build (13:04 and 13:10), not the current branches | 16 rows added (P2-367 to 382); P2-129 edited in place; 19 visual gaps listed | no status change; DV-C1 proposed; DV-P1 note; the bookmark record P2-321 confirmed as "no count limit" | clean-room-parity-analyst |

## 5. Decisions recorded 2026-12-22 (orchestrator, decision mode auto; the owner may undo)

| No | Decision | Effect on this document |
|---|---|---|
| 1 | Approve DV-P1 to DV-P5 | Deviation register states changed from proposed to approved; decider "orchestrator (auto mode; owner may undo)" |
| 2 | Header pill rule = option A: the sum of the session's Edit and Write line counts | Interim rule of 0.1; superseded on the same day by OD-1 and DV-P6 (see section 6) |
| 3 | Screenshots S13 and S14 stay restricted | Kept in the restricted reference folder only |
| 4 | OP-01 to OP-12 deferred to the E9 side-by-side walk; the four-width cells are "unmeasured, to be measured in E9"; the release does not wait | Superseded in 0.2 for the nine rows (no row is Unknown now); the width measurements (OP-04 and the re-checks) stay deferred to E9 |

Superseded wording: feature-contracts.md section 9 ("Decision needed" and "Options for how to run OP-01 to OP-12") and surface-inventory.md section 4 (C-02 "Blocks build: Yes", U-05 transcript images) are superseded by this table and by RELEASE.md; those two files are unchanged so their checksums stay valid.

## 6. Owner decisions and findings recorded in 0.2 (2026-12-22)

Owner words are quoted verbatim (Indonesian) because they are our own project's words, not reference text.

| No | Source | Decision or finding | Effect |
|---|---|---|---|
| OD-1 | Owner: "simple, on hover dia keluarkan tooltip summary this session directory git diff. saat klik dia tampilannya spt gambar-1" | The pill counts the git diff of the session's working directory; hover shows a summary tooltip; click opens the multi-file changes view of S16. Replaces the interim DV-P4 | P2-006, 117, 118; DV-P6 |
| OD-2 | Owner: "gambar-2 on click bookmark" | The header bookmark button toggles the Bookmarks pane shown in S17 | P2-008, 114 to 116 |
| OD-3 | Owner: "baru" | New chat opens a new tab | P2-013 |
| OD-4 | Owner: "itu kamu kan bs tau sendiri yg saya tidak paham, kamu bisa cek dokumentasi" | The owner does not know the code-block, error, narrow-footer, empty, loading and offline behaviour; resolve from the docs and screenshots; otherwise our design, class F2, re-check in E9 | P2-029, 066, 087, 108, 109, 110 |
| OD-5 | Owner: "sebelum tombol plus sepertinya saya ingin ada handle add-dir/change-dir ..." then "kita sudah ada move directory kan nah itu kan cd, tinggal adddir aja kan" | A header button runs only add-directory; moving a session stays Familiar's Move to Folder command, which uses the move-directory command while the session is live in the panel | P2-201 to 205; DV-A1 |
| OD-6 | Owner on S18: "toolcall nya asik" | The tool-call presentation is a must-match area at F2 or better, 2 px tolerance | P2-040 to 049, 054 to 056, 122, 129 to 132 |
| OD-6 (reaffirmed) | Owner on S19 and S20: "nih toolcall lagi, mantep kan" ("here is the tool call again, great, right?") | The tool-call presentation measured on S19 and S20 is a must-match area like S18, tolerance 2 px | P2-134 to 142 |
| OD-7 (**calibration mechanism superseded by OD-17, 2026-12-22; the intent stays**) | Owner on the code-change snippets of S20: "untuk code changes snippet terlalu besar fontnya, harusnya ukurannya lebih kecil dari normal chat secara view (bukan fontsize, karena bisa jadi lebih besar untuk size yg sama)" (in English: the code-change snippets have too large a font; they must be smaller than normal chat text as seen, not by font-size number, because the same number can look larger) | A deliberate deviation from the reference: on every code surface the rendered x-height of code text is 0.85 to 0.90 of the body x-height and the line pitch at most 0.80 of the body pitch, proved by a webview measurement. The orchestrator extended it to every code surface of the panel; whether inline code chips belong is listed as Q-OD7 below | P2-138, 141, 146; DV-P7; LC-230 to 235; FC-CODE-01, 02 |

Findings that differ from what a decision says, listed once for the owner (not re-argued; the decisions stand):

| Id | Finding | Options | Recommendation |
|---|---|---|---|
| C-03 | S16 lists 36 files including ignored folders and a second repository root with status letters A and M, and the docs describe the session's edited files (W-003). Both point to a session-edit set, not a git diff. S15 and S17 show the added figure grew from 357 to 589 with the removed figure unchanged at 77 (same session assumed), so the reference updates live | A keep the git diff (the owner's decision, executed as DV-P6); B session-edit sum (matches the reference); C git diff where the folder is a repository, session-edit sum elsewhere | A, as decided; look at C in the E9 walk if the pill visibly differs from the reference |
| C-04 | The composer border is danger-coloured in bypass in S06, S13 and S18 and looks neutral in S17 with the same mode | A follow the majority (danger in bypass); B treat as focus-dependent | A (three captures against one; E9 re-check). **0.3: resolved in favour of B.** S19 (box without focus: neutral) and S20 (caret in the box: danger) show the focus dependence in one session; the earlier danger captures fit a focused box. Rule changed in FC-CMP-10, LC-217, P2-086, P2-144. This reverses the choice A of 2026-12-22; E9 re-check, hover not excluded |
| C-05 | The agents chip label is in the activity colour in S06 and in the normal text colour in S18 (mark stays in the activity colour) | A follow the newest (S18) | A |
| C-06 | S19 shows the blocked state as an amber leading mark of the group header and a suffix that is text only; 0.2 (LC-061, FC-TRN-08) read S17 as a suffix with its own filled amber mark. I did not re-view S17 for this | A follow S19 (newer, larger, clearer: LC-200, LC-204); B keep the 0.2 reading | A, and re-view S17 in the E9 walk; the two readings differ by one 7 px mark |
| C-07 | The focus outline of a group header in S19 lies on the column edges (772 wide, 29 high); LC-052 (docs image, 15 % uncertainty) had it about 5 outside the text and 30 high | A S19 replaces LC-052 (done, LC-200) | A |
| C-08 | S20 draws diff text at about 14 px and S19 draws command text at about 12 px (both derived from the character advance under an assumed 0.60 em, **[UNVERIFIED]**); body text is 13 px | The owner directive OD-7 sets the ratio rule for ours; the reference sizes are recorded only for DV-P7 | no action |

## 7. Decisions recorded for 0.3 (orchestrator, decision mode auto, 2026-12-22; the owner may undo)

| No | Decision | Effect |
|---|---|---|
| 1 | "session" is the noun in both products, not "chat" | copy-catalogue 0.3; copy-resolution-0.3.md; P2-331 |
| 2 | Compact, Agents and Workflow runs become rows of the Session section; a fourth row, Side question, follows the /btw decision | DV-A2; P2-330; FC-MNU-08 |
| 3 | Bookmarks: an All sessions toggle in the pane and a global entry, aligned with mobile SC-86 | DV-A3; P2-319 to 322; FC-BMK-12 to 18 |
| 4 | Tables: "Show all N rows" beyond 50 rows, and Copy as Markdown | P2-306; FC-TRN-25 |
| 5 | Version drift: no header icon; a dot on the overflow menu and an item inside it | P2-328; FC-MNU-10 |
| 6 | Prompt-cache clock: "definition pending SPK-cache" | P2-080; FC-CMP-08 |
| 7 | Intentional platform differences: approval cards, code colours, file icons | DV-M1 to M3 |
| 8 | The 21 Adopt items of the mobile diff become rows; Consider items are proposals (3 adopt, 6 skip) | feature-contracts 14.10 |
| 9 | The /btw side question and the global bookmarks list adapted to the panel | FC-SQ; FC-BMK-12 to 18; P2-308 to 310 |

Questions the orchestrator may answer (each with a recommendation):

| Id | Question | Options | Recommendation |
|---|---|---|---|
| Q-OD7 | Do inline code chips in running text belong to OD-7? The owner spoke of code-change snippets; the orchestrator said every code surface | A yes, every surface (LC-232 as written); B only snippets, command blocks and code blocks; inline chips stay as measured | A, one rule is simpler to test, and chips shrink by about one pixel |
| Q-M4 | DV-M4: the status bar message instead of a snackbar with View | A accept; B add a View action through a notification | A |

## 8. Decisions recorded for 0.4 (2026-12-22)

Owner words are summarised in English; the source is the orchestrator's brief of 2026-12-22.

| No | Decider | Decision | Effect |
|---|---|---|---|
| OD-8 | owner | Shell mode: a leading exclamation mark gives a visible Shell state (monospace, OD-7 sizes, "$" glyph); Backspace on an empty box or Esc leaves it; same send frame as a message; nothing is ever written into a waiting session; Quote and programmatic inserts never produce a leading mark; a multi-line paste starting with it warns; while working the box says "Runs when the turn ends"; the command menu gets a "Shell command" row; "Runs outside the sandbox" is not shown because the state is unreadable; the transcript row is user-initiated, `$ command`, two folded parts, no exit status; the CLI writes two user records; corpus area `shellRecord`, pending | P2-340 to 349; DV-A5; FC-SHL-01 to 13 |
| OD-9 | owner | Open goes to the Familiar panel. "Attach on Terminal" sits behind `familiar.attachInTerminal.enabled` and the hand-off to the official panel behind `familiar.claudePanel.enabled`, both false by default; opening a session held by the official panel is refused with a one-line note unless the hand-off is on | P2-350 to 353; DV-A6; FC-OPN-01 to 04 |
| OD-10 | owner | Add-folder stays as is (add-directory command, session scope); Move uses the move-directory command when the session is live | no new row; FC-ADD-08 worded; P2-202, 205 unchanged |
| 1 | orchestrator (auto) | #23: never write into a waiting session; the only exception is the trust answer the panel's own add-directory command triggered | P2-360; FC-SND-09; DV-A7 |
| 2 | orchestrator (auto) | #24: the command probe runs only in trusted folders; otherwise the static list | P2-361; FC-MNU-11; DV-A7 |
| 3 | orchestrator (auto) | #25: the mode picker shows a host modal on every step, one press per step, a persisted per-session lock, and a stale reading counts as unknown | P2-362; FC-CMP-16; DV-A7 |
| 4 | orchestrator (auto) | #13 (**reversed 2026-12-22 by Q-22 option B: the clock stays visible while the session works**): the clock is hidden while the session works; the SPK-cache definition replaces "definition pending" | P2-080; FC-CMP-08, FC-CMP-17; Q-6 resolved |
| 5 | orchestrator (auto) | Every user-visible "chat" noun becomes "session" | P2-331; FC-CPY-01; catalogue section 10 |
| 6 | orchestrator (auto) | The diff pill for an outside or untrusted folder shows a dash with a reason tooltip | P2-363; FC-HDR-14; DV-P8 |
| 7 | orchestrator (auto) | **Superseded by OD-13 (component pass):** Mermaid limits stay; diagrams are drawn only when visible, at most 3 automatically per reply | P2-364; FC-TRN-37; DV-A8 |
| 8 | orchestrator (auto) | highlight.js is capped at 4,000 characters | P2-365; FC-TRN-38; DV-A8 |
| 9 | orchestrator (auto) | Links show the normalised URL as their title | P2-366; FC-TRN-39; DV-A8 |

Open questions of 0.4 are Q-7 to Q-16 in feature-contracts section 15.7; Q-8, Q-12, Q-13 and Q-14 touch rows P2-343, 360, 361 and 362.

## 9. Decisions recorded for 0.5 (2026-12-22)

| No | Decider | Decision | Effect |
|---|---|---|---|
| OD-11 | owner | Owner's words, quoted verbatim (our own project's words): "warna, font, posisi, ukuran, interaksi, animasi, icon, samakan dl aja" (in English: make colour, font, position, size, interaction, animation and icons the same first). Relayed by the orchestrator. Exceptions that stand until the owner overrides the project trademark rule: the brand spark or asterisk mark and the brand terracotta colour, replaced by neutral stand-ins and flagged "TRADEMARK - owner decision" | P2-379, 382; FC-ATT-01, FC-ANM-01; LC-250 to 253; DV-P1 note |
| 1 | analyst proposal; orchestrator confirms | The "Files edited" header button requested by panel-e6 (hdr.files) is withdrawn: the reference header has no such button, the changes view opens from the pill (OD-1), and the owner's default is 1:1. The build side has already removed it | FC-HDR-15; P2-378; copy keys hdr.files, diff.files.title and diff.files.none are withdrawn |
| 2 | analyst | A sampling request (SR-01 to 26) and a recording request (REC-01 to 14) are issued to the orchestrator; no colour or timing value exists in 0.5 | LC-251, LC-252 |
| OD-12 | orchestrator, under the owner's rule "same as the reference by default"; 2026-12-22 | **Text colours (dark): plain text #BFBFBF, bold lead-ins, table header cells, user-bubble text and the title #D6D6D6**; adopted because five reference rects in four captures from two windows agree (S22, S23, S25, S27) and the first capture S21 is the outlier (plain #D6D6D6, bold #E9E9E9). Other themes keep theme variables | LC-291 (SR-63); supersedes the text rows of `colour-samples.md` (03, 08, 09) |
| OD-13 | owner (rule relayed by the orchestrator); 2026-12-22 | **No artificial limits: the context window is the only limit.** Counts that remain are paging for rendering cost with an always-available control; syntax colouring above 4,000 characters is the one technical safeguard kept; diagrams have no limit and draw lazily one at a time | FC-CGP-06; FC-CMP-15, FC-SQ-03, 04, FC-AGT-01, FC-TRN-24, 26, 37 withdrawn or reworded; P2-396; builder cleanup `fix/no-limits` (7ba5ae1) |
| OD-14 | owner (words relayed by the orchestrator: "Esc to stop is not needed"); 2026-12-22 | The visible Esc keycap and word on the working line are withdrawn; the Esc key and the Stop button remain | DV-C3; LC-060, P2-056, SI-WRK-03, FC-TRN-18 |
| 3 | orchestrator | Decision 7 of 0.4 above (Mermaid limits stay; at most 3 diagrams automatically per reply) is **superseded** by OD-13: diagrams draw lazily, one at a time, with no count limit (FC-TRN-37 reworded) | P2-364; DV-A8 reduced to the syntax-colouring safeguard |
| OD-17 | orchestrator, under the owner's request "make the font type the same too" (the same font as the reference), 2026-12-22 | **Fixed font stacks with measured sizes replace the OD-7 calibration against the editor font.** Sans `Arial, "Liberation Sans", Arimo, Helvetica, sans-serif` at 14 px / 21 for chat text; code areas (inline code 13 px; code blocks, diff rows and shell rows 12.25 px) use `'DejaVu Sans Mono', 'Liberation Mono', monospace`; the user's editor font is **not** applied by default and no setting is invented (Q-27 resolved). This overrides the calibration mechanism of OD-7 (x-height ratio and line pitch against the editor font), **not its intent**: code stays smaller than the 14 px chat text | LC-340 to LC-345, LC-230 (note), Q-27, DV-P7 (the diff snippet stays smaller than the reference's about 14 px) |
| OD-18 | orchestrator, under the owner's standing rules; 2026-12-22 | **Dock height ceiling confirmed (ours, no reference):** the dock never exceeds about 60 % of the panel (formula in LC-311); the cards and task-list regions scroll inside, a pending card's action buttons are always reachable, and the transcript keeps a minimum at very small heights. Accepted because nothing is refused or cut and a layout maximum with an inner scroll is allowed | LC-311, FC-LAY-06, N-40; builder branch `fix/dock-height` (511f653) |
| OD-19 | orchestrator, under the owner's 1:1 rule; 2026-12-22 | **Q-22 decided, option B:** the footer clock stays visible while a reply runs and reads like an idle session (decision 13 of 0.4 reversed); the latest real reply sets the lifetime and the minutes; during a long turn the figure counts from the last written reply and can reach cooling or cold before the new reply is recorded | FC-CMP-17, P2-080, copy key cmp.clock.min; builder `ui-context`, `fix/cache-clock` (f7bc8dc) |
| OD-15 | owner (his words: "Layout dan Insiden clean room, ikut rekomendasi", relayed by the orchestrator); 2026-12-22 | **Layout option A, a deliberate deviation (DV-L1):** the transcript is full height; the header and the whole composer (text box, toolbar, status row, notices) float over it; scroll padding equals the bars' current heights so the last line is always fully visible above the composer and the first line fully below the header; the mobile app follows the same rule | layout-contract section 18 (LC-300 to LC-309), FC-LAY-01 to 03, LAY-A to LAY-H, P2-397, DV-L1; open items Q-25, Q-26 |
| OD-16 | owner (same words); 2026-12-22 | **Clean-room exposure (S24, ui-bubble): option A.** Recorded as a documented minor incident; no counsel exists and the owner accepts the risk. Remediation: originals moved to `owner-shots-originals/`; the review of the post-exposure `feat/ui-bubble` changes against the S24 facts is done by a party that may read code (not the specification side), see PROVENANCE.md | PROVENANCE.md log, "exposure review" rows |
| OD-20 | owner (words relayed by the orchestrator, 2026-12-22, about the row chevrons: "make the arrow come right after the last text only"; his screenshot showed chevrons pinned to the far right of short rows); confirmed by the orchestrator 2026-12-22 | **Row chevron placement, a deliberate deviation (DV-L2):** in nested tool rows (command, send message, read, edit, write) and in agent rows inside a group, the meta (line count, state word, added and removed figures) and the chevron follow the row's last text (chevron 10 after the text, 6 after the meta); they are no longer right-aligned. The reference (S19, S20, S21) right-aligns them (right edge on the column edge, chevron centre 4 inside it). Only the blocked pill keeps the column edge (LC-209). The group header already puts its chevron after its text, as the reference does. Closes gap N-57 (component-gaps 3f); the tool-row builder keeps commit 41d798f | LC-203, LC-210, LC-142, LC-209; N-57 |
| OD-21 | owner (words relayed by the orchestrator, 2026-12-22: "by eye it must be the same; I do not care about font size"; chips must not have wide padding); evidence by spec-diff3 | **Code font and chip box:** (1) code areas use `var(--vscode-editor-font-family)` first, then the fixed stack of LC-343 (reverses Q-27 option A); the family is DejaVu Sans Mono in both (glyph evidence), so on the owner's machines the output does not change; (2) the inline chip padding and height follow the reference (LC-346: edge to ink 3.9, height 16.5 to 17); the fill, border and text colour stay the owner's earlier request; (3) transcript text must be drawn with LCD antialiasing like the reference (LC-347): the likely true cause of "looks different" | LC-343, LC-345, LC-346, LC-347, Q-27, N-84 to N-86 | **Evidence status (2026-12-22, confirmed on re-reading):** proven: the reference code face is DejaVu Sans Mono (per-glyph ink widths of "13871f2" in S21, the shapes of l, f, r and i), and the owner's own editor in S16 shows the same face; on his PC and laptop `editor.fontFamily` is unset and `fc-match monospace` is DejaVu Sans Mono. **Not proven:** that the vendor reads the editor font variable; the glyphs are identical by construction on both machines, so no capture can show it. The editor font was chosen first because the owner ordered "by eye it must be the same" and because it gives the same output on his machines and follows his font if he changes it; if a capture of a machine with another editor font ever shows the vendor staying on DejaVu, revert to the fixed stack (the token is one line in `panel-tokens.js`).

Open questions of 0.5 are Q-17 to Q-20 in feature-contracts section 16.3.

Re-audit triggers: a new reference version (the owner's VS Code updates), the open observations OP-01 to OP-12, and before any release that claims parity.

Clean-room statement: inputs are owner screenshots O001 to O015, docs W-001 to W-007, our brief B-201 and mobile decision records; strict tier; no read exception; all rows observed once or documented only.
