'use strict';
// The design tokens of the Familiar chat panel (no `vscode` import): the measured values of contract layout-contract.md 0.2 as CSS
// custom properties under `--familiar-`, and every colour as a Visual Studio Code theme variable (`--vscode-*`), never a value.
// The panel's stylesheet uses only these names; the host writes them into the page, so there is one source for each number.
// Contract rows are named in the comments (LC-nnn). Values marked "ours" are our design where the contract has no capture.

/** The fixed monospace stack: the face of the reference code (DejaVu Sans Mono), its metric twin, then system and generic families. */
const MONO_STACK = '"DejaVu Sans Mono", "Liberation Mono", Menlo, Consolas, monospace';

/** Lengths and other plain values. */
const SIZES = Object.freeze({
  // The two font stacks (LC-TYPE-01 to LC-TYPE-03, spec-font 2026-12-22, provisional): the chat text and every control draw in an Arial-metric sans, code in a plain
  // monospace, and neither follows the host's UI or editor font. System and generic families only (no font file ships); Arial on Windows and macOS,
  // Liberation Sans and Arimo (metric-compatible) on Linux, the generic family last. The host font variables are not part of a stack.
  'font-sans': 'Arial, "Liberation Sans", Arimo, Helvetica, sans-serif',
  // Code (OD-21, LC-345 amendment, owner 2026-12-22: "by eye it must be the same"): the editor's own code font first, then the fixed stack. On the owner's machines both are
  // DejaVu Sans Mono. The host variable is the one documented exception to "no host font in a stack"; where it is absent the fallback list stands in for it.
  'font-mono': `var(--vscode-editor-font-family, ${MONO_STACK}), ${MONO_STACK}`,
  // The editor's own size: mono text is never drawn larger than it (min() with tx-code-size in the source, JSON and table views).
  'editor-font-size': 'var(--vscode-editor-font-size, 14px)',
  // Body size (LC-TYPE-04, spec-font 2026-12-22): 14 on a 21 pitch (LC-030), no longer the host's 13.
  'font-size': '14px',
  'chat-font-size': '14px',
  'divider-width': '1px',
  'focus-width': '1px',
  // The smallest target of a control (WCAG 2.5.8, 24 x 24): a text button shorter than this gets it by padding that its negative margin takes back.
  'target-min': '24px',
  // ---- UI standard (docs/ui-standard.md, owner 2026-12-25: one look for every popup, dialog, pane and code box) ----
  // Type roles. A line height that follows the body line is written as that token, so it moves with the transcript's line setting.
  'ui-title-size': '14px',
  'ui-title-weight': '600',
  'ui-small-size': '12px',
  'ui-small-line': '16px',
  // Spacing scale 2, 4, 8, 12, 16, 24: the inset of every floating surface is 12, rows highlight 4 in from both edges with text 12 in.
  'ui-space-xs': '2px',
  'ui-space-s': '4px',
  'ui-space-m': '8px',
  'ui-space-l': '12px',
  'ui-space-xl': '16px',
  'ui-space-xxl': '24px',
  // One radius for surfaces and code boxes, one for controls, rows, chips and tags.
  'ui-radius': '8px',
  'ui-control-radius': '4px',
  // Controls: buttons, inputs and selects 26 high; icon buttons 24 with a 16 glyph; checkboxes and radios 16; chips 18.
  'ui-control-height': '26px',
  'ui-button-pad-x': '12px',
  'ui-input-pad-x': '8px',
  'ui-input-pad-y': '4px',
  'ui-icon-button': '24px',
  'ui-icon': '16px',
  'ui-check': '16px',
  'ui-chip-height': '18px',
  'ui-chip-pad-x': '6px',
  // The tint of a chip or tag: its colour at 10 % over the surface.
  'ui-chip-tint': '10%',
  // Rows: one line 28 (the body line + 4 + 4, so it follows familiar.chatLineHeight), two lines 44; a row's highlight 6 in from both edges (the 5 px scrollbar gutter kept on both edges plus 1) and its
  // text 6 further in, so 12 from the edge; the rail of a timeline 8 from the numbers and 8 from the text.
  'ui-row-inset': '6px',
  'ui-row-pad-x': '6px',
  'ui-row-height': 'calc(var(--familiar-tx-body-line) + 2 * var(--familiar-ui-row-pad-y))',
  'ui-row-pad-y': '4px',
  'ui-row-two': 'calc(var(--familiar-tx-body-line) + var(--familiar-ui-small-line) + 2 * var(--familiar-ui-row-pad-y))',
  'ui-rail-gap': '8px',
  // Every dialog (section 3): this wide at most, and this far from the panel's sides (the trace view alone is wider, `agt-width-wide`).
  'ui-dialog-width': '560px',
  'ui-dialog-margin': '16px',
  // Dimmed by 40 % (LC-023, ours): opacity 0.6.
  'disabled-opacity': '0.6',
  // The one reading column of header, transcript and composer (owner, 2026-12-23, UI overhaul): capped at 720, about 100 characters of the 14 px body; below
  // the cap the panel minus 25 on each side, with the same left and right edge for all three.
  'column-max': '720px',
  // Wide Chat of the session menu; Full Width takes the panel.
  'column-wide': '1080px',
  'column-margin': '25px',
  // Header (LC-010 to LC-023, LC-025).
  // LC-276: the header block is 34.4 in the reference against 35.6 measured for our 36; LC-274: title 14, weight 600.
  'header-height': '35px',
  'header-title-size': 'var(--familiar-ui-title-size)',
  'header-title-weight': 'var(--familiar-ui-title-weight)',
  'header-pill-height': '23px',
  'header-pill-pad-x': '5px',
  'header-pill-radius': 'var(--familiar-ui-control-radius)',
  'header-pill-size': '12px',
  'header-figure-gap': '8px',
  // LC-276: pill right edge to the bookmark glyph centre 18.3 (a 14 half button plus 4); our buttons sit right of the pill (Q-21): its 2 right margin
  // (the actions' own gap, so it keeps the pitch 30 when the pill is hidden) and the pill's 2 left margin make the same 4.
  'header-pill-gap': '4px',
  'header-pill-gap-before': '2px',
  // The session folder and its git tags in the header (owner, 2026-12-22): the folder 14 px like the title it replaces; the tags 12 px, as high as the pill, 6 apart, the
  // branch tag at most 40 % of the header, the folder cut before the tags give way.
  'header-gtag-size': '12px',
  'header-gtag-gap': '6px',
  'header-gtag-pad': '6px',
  'header-gtag-radius': '5px',
  'header-gtag-lead': '8px',
  'header-gtag-max': '40cqw',
  // A header tag has no edge (UI overhaul): a faint tint of its glyph colour is its whole surface. A draft pull request keeps a dashed edge, this strong a mix of that colour.
  'header-tag-tint': '10%',
  'header-tag-edge': '45%',
  // The header when every button is shown on a phone-narrow panel.
  'header-tight-margin': '8px',
  'header-tight-button': '26px',
  'header-dir-min': '48px',
  // The least of the folder in the narrowest header: its glyph, the gap and two letters.
  'header-dir-least': '36px',
  'header-button-size': '28px',
  // The widest the Report Issue dialog gets (ours).
  'header-button-pitch': '30px',
  'header-button-radius': '5px',
  'header-icon-size': 'var(--familiar-ui-icon)',
  // Distance of the last glyph centre from the column edge (LC-012), and with the pane open from the panel edge (LC-025).
  'header-glyph-inset-column': '6px',
  'header-glyph-inset-wide': '28px',
  'header-title-inset-wide': '11px',
  // Bookmarks pane (LC-120, LC-121).
  'pane-width': '362px',
  'pane-header-height': '30px',
  'pane-icon-inset': '17px',
  'pane-title-gap': '6px',
  // The one scrollbar of every scroller (docs/ui-standard.md section 4; LC-006, LC-125, LC-099): 5 wide, thumb radius 3, no buttons, no track (UI primitives, panel.css).
  'scrollbar-width': '5px',
  'scrollbar-radius': '3px',
  'pane-body-pad': '12px',
  // ---- E7b ---- Bookmarks pane body: the scope toggle (LC-170), list rows (LC-122, LC-123, LC-171), the list region height (LC-126:
  // five rows of 32; LC-171: four rows of 48), the divider and buttons (LC-124), the undo bar (LC-173). The scope toggle and the buttons follow docs/ui-standard.md section 4.
  // The scope toggle: the segmented control of docs/ui-standard.md, 26 high (it was 24 in a 36 row), 4 above and below it.
  'bm-scope-height': 'var(--familiar-ui-control-height)',
  'bm-scope-gap': 'var(--familiar-ui-space-s)',
  'bm-small-size': 'var(--familiar-ui-small-size)',
  // Rows 6 from both edges of the pane with their text 12 in, 28 high on the 32 pitch (docs/ui-standard.md: equal insets; it was 9.5 and 13).
  'bm-row-inset-start': 'var(--familiar-ui-row-inset)',
  'bm-row-inset-end': 'var(--familiar-ui-row-inset)',
  'bm-row-height': 'var(--familiar-ui-row-height)',
  'bm-row-pitch': '32px',
  'bm-row-pad': 'var(--familiar-ui-row-pad-x)',
  'bm-row-radius': 'var(--familiar-ui-control-radius)',
  'bm-twoline-height': '44px',
  'bm-twoline-pitch': '48px',
  'bm-list-max': '160px',
  'bm-twoline-list-max': '192px',
  'bm-divider-gap': '13px',
  'bm-undo-height': '28px',
  'bm-empty-gap': '12px',
  // ---- E3 ---- Transcript (LC-030 to LC-049, LC-140 to LC-144, LC-200 to LC-219, LC-230 to LC-235). Values the contract measured once
  // are kept as measured; ours are marked.
  // Body pitch 20 on the 14 px body, about 1.4 (owner, 2026-12-25: the 1.5 of LC-030 read too loose); every vertical gap of a reply is the old one times 0.7.
  'tx-body-line': '20px',
  'tx-small-size': 'var(--familiar-ui-small-size)',
  // A quote block in the user's own message (ours, owner 2026-12-23: like a reply quote in a messenger): text a step under the body size, the
  // lines it shows before "Show more", its padding, corner, and the room around it.
  'tx-quote-size': '13px',
  'tx-quote-line': '18px',
  'tx-quote-lines': '3',
  'tx-quote-pad-x': '10px',
  'tx-quote-pad-y': '6px',
  'tx-quote-radius': '6px',
  'tx-quote-gap': '4px',
  'tx-tiny-size': '11px',
  // Tool activity reads a step under the reply (UI overhaul): the answer first, the work quiet.
  'tx-quiet-size': '13px',
  // The vertical scale of a reply (UI overhaul, tightened by 0.7 on 2026-12-25, ratios kept): 4 between list items, 8 between blocks, 11 before a bold lead-in
  // line, 14 before a heading and 6 after it.
  'tx-para-gap': '8px',
  'tx-leadin-gap': '11px',
  'tx-heading-gap': '14px',
  'tx-after-heading': '6px',
  'tx-list-gap': '4px',
  // A list's text starts where a tool row's text does, so markers and status dots share one gutter.
  'tx-list-indent': '20px',
  'tx-bubble-pad-x': '12px',
  'tx-bubble-pad-y': '7px',
  'tx-bubble-radius': '12px',
  // A slash command in a sent bubble (LC-033, N-73): the editor's monospace face at weight 600.
  'tx-slash-weight': '600',
  // Inline code and file chips keep the normal weight inside bold text, headings and table heads (owner, 2026-12-22).
  'tx-inline-code-weight': '400',
  // Reply 8 and turn 32 (0.7 of 12 and 48). A quiet row (tool group, notice) is a 24 high target around a 13 px line, 4.75 of room above and below its
  // text: 6 to the text around it shows the same space as 8 between two paragraphs (about 12.5 from text to text).
  'tx-reply-gap': '8px',
  'tx-group-gap': '6px',
  'tx-turn-gap': '32px',
  // The space seen between the last thing of a turn (text, a quiet row) and the next prompt, and between a prompt and what answers it: two paragraph
  // gaps (owner, 2026-12-25), measured from the ink, so a row's own room around its text counts toward it.
  'tx-turn-end-gap': '16px',
  // The room a quiet row (24) holds above and below its 13 px text, and an action button (25) around its 16 px glyph, in whole pixels: the turn-end gap is
  // counted from the ink, and a half pixel in a padding made the list drift while a group opened.
  'tx-quiet-room': '5px',
  'tx-action-room': '4px',
  // A user bubble right after another one (no measured value, ours): 7, inside the 5 to 10 of LC-038. A waiting message's caption and the queue bar sit 4 under the
  // bubble in a 14 high line (the body line of 21 left them 14 and 18 away).
  'tx-user-gap': '7px',
  'tx-note-line': '14px',
  'tx-note-gap': '4px',
  // Space before a chip's thumbnail, so the picture sits inside the chip's fill and not on its edge.
  'tx-chip-inset': '3px',
  // Code text: 0.875 of the 14 px body (LC-TYPE-04, measured mono advance 7.36 to 7.4 px a character on a 0.6 em face), and the fixed pitch (LC-231).
  // The size is a fixed number (the OD-7 x-height calibration is retired), tuned for DejaVu Sans Mono, which is also the editor font on the owner's machines.
  'tx-code-size': '12.25px',
  // Inline code, in em of the text around it. The page refits it to the editor's font (code-size.js: 0.87 of the body x-height, at most 0.87em); this is
  // the value until then.
  'tx-inline-code-size': '0.84em',
  // The one mono line (docs/ui-standard.md section 1, owner 2026-12-25: mono must be consistent everywhere): the body's ratio (20 / 14) on the code
  // size, for fenced blocks, tool rows, diffs, source views, data cells, cards, command views and Report Issue alike. Replaces 16 (tool rows) and 19 (fences).
  'tx-code-line': '18px',
  // A fenced code block (ours, owner 2026-12-23: the look of common chat apps): the padding of its text and the header row with the language and the buttons.
  'tx-fence-pad-x': '12px',
  'tx-fence-pad-y': '8px',
  // The one header row of every code surface (docs/ui-standard.md section 7): a 24 icon button with 2 above and below.
  'tx-fence-head': 'calc(var(--familiar-ui-icon-button) + 2 * var(--familiar-ui-space-xs))',
  'tx-block-pad-x': '11px',
  'tx-block-pad-y': '6px',
  'tx-block-radius': '5px',
  'tx-block-radius-lg': '6px',
  'tx-table-radius': '7px',
  'tx-code-radius': 'var(--familiar-ui-radius)',
  // Copy button of a table: its gap to the box's top and right edge, so one action pitch (25) sits centred on the 28 high header row.
  'tx-cell-pad-y': '3px',
  'tx-cell-min-width': '16ch',
  'tx-cell-path-width': '20ch',
  // The width of the fade at a table's edge that has more columns.
  'tx-table-more-width': '24px',
  // Inline code chip, N-84 (spec-diff3): 3.9 CSS px from the fill edge to the glyph ink on both sides; with the 1 px border and the glyph's side bearing that is 2 of padding,
  // in a paragraph, a list and a table cell alike.
  'tx-cell-chip-pad-x': '2px',
  'tx-inline-chip-pad-x': '2px',
  'tx-cell-pad-x': '10.6px',
  'tx-chip-pad-x': '6px',
  // A chip's line height: none, so the line's own strut sets the pitch whatever the ascent and descent of the editor's font (the fill still covers the glyphs).
  'tx-chip-line': '0',
  // Pulls the chip 1px into the word space before it (owner, 2026-12-22: too far from the text); nothing after it, so a full stop or comma keeps its own gap.
  'tx-chip-gap': '-1px',
  'tx-chip-radius': 'var(--familiar-ui-control-radius)',
  // A file mention in a sent message (LC-272): radius 4, 4 each side; the height (16.7) is the text line's content area.
  'tx-mention-radius': 'var(--familiar-ui-control-radius)',
  'tx-mention-pad-x': '4px',
  // 1.3 above and below the text's content area (14 high) gives the measured 16.7; an inline box's vertical padding does not move the lines.
  'tx-mention-pad-y': '1.3px',
  // Inline code chip height (LC-040), the th row of a table (LC-268: 27.2 high), the bubble width cap (LC-034, LC-045: about 85 % of
  // the column), heading scale in em of the body size and their line height (ours), link underline offset (ours).
  'tx-th-pad-y': '2.4px',
  'tx-bubble-max': '85%',
  // 20, 17 and 15 on the 14 px body (UI overhaul).
  'tx-heading-xl': '1.43em',
  'tx-heading-lg': '1.22em',
  'tx-heading-md': '1.08em',
  'tx-heading-line': '1.4',
  'tx-underline-offset': '2px',
  // Clear space under the last item (LC-043, LC-240: 45 at least), first line centre 22.6 under a table (LC-242: 12 clear), the opaque mask under
  // the pinned prompt (LC-243: 6), and the thin transcript scrollbar (LC-006, LC-247: thumb 5, no arrow buttons).
  'tx-end-clear': '45px',
  // Floating bars (owner decision A, 2026-12-22; ours, no reference measure): the transcript is as tall as the panel, the header and the dock (task list, cards,
  // composer) float over it. The fade is the strip under the header and above the dock where the text dissolves, so it never meets a button or the box.
  'bar-fade': '16px',
  // The dock never takes more than this share of the panel (N-40: two cards, a task list, a waiting strip and a five-line box took 81 %); what is above the
  // box (cards, task list) scrolls inside itself. The strip of the transcript between the header and the dock keeps at least dock-tx-min, except that the
  // box always has its room: dock-floor is the box of one line with its footer, a waiting strip and the status row (measured 125), and a pending card adds
  // crd-min-height (its choices) and a task list its heading line (below about 330 px of height the task list gives way too), so Allow and Deny are never out of reach (the transcript strip gives way to them, nothing else does).
  'dock-max-share': '60%',
  'dock-tx-min': '120px',
  'dock-floor': '125px',
  'hdr-layer': '4',
  'dock-layer': '3',
  'tx-table-after-gap': '8px',
  // Quiet rows (2026-12-25): a group header, a tool row and an agent row are each one click target high (target-min), so a run of rows keeps close to the text pitch.
  'tx-group-height': '24px',
  'tx-group-mark': '7px',
  'tx-group-mark-center': '7px',
  'tx-group-rows-gap': '1px',
  'tx-group-ring': '8px',
  'tx-group-ring-stroke': '1.5px',
  'tx-group-text-start': '20px',
  'tx-group-chevron': '12px',
  'tx-chevron-gap': '6px',
  'tx-chevron-gap-text': '10px',
  'tx-chevron-inset': '4px',
  'tx-row-pitch': '24px',
  'tx-agent-pitch': '24px',
  'tx-agent-mark': '12px',
  'tx-dot': '8px',
  'tx-dot-center': '22.6px',
  'tx-label-start': '36.3px',
  'tx-desc-gap': '7.5px',
  'tx-path-line': '20.2px',
  'tx-meta-gap': '9px',
  'tx-badge-height': '15.5px',
  'tx-badge-pad': '6.3px',
  'tx-badge-width': '58px',
  'tx-block-gap': '10px',
  'tx-gutter-pad': '10.7px',
  'tx-gutter-number': '4ch',
  'tx-gutter-marker': '3.1ch',
  'tx-scroll-button': '29px',
  'tx-scroll-gap': '9px',
  'tx-new-dot': '7px',
  'tx-new-dot-dx': '10.7px',
  'tx-new-dot-dy': '10px',
  'tx-action-glyph': '16px',
  'tx-action-pitch': '25px',
  // Response action row (LC-048 as corrected in 0.5, FC-TRN-42): the row centre is 26 below the last text line centre, so its top is 26 - 12.5 (half the pitch) - 10.5 (half the body line) = 3 below the text.
  'tx-action-gap': '3px',
  'tx-time-gap': '9px',
  // The row under a user bubble (the time; Rewind moved beside the bubble), its room always reserved (owner, 2026-12-23): one line of the 11 px time,
  // 12 since 2026-12-25 so the bubble sits close to its reply.
  'tx-user-row': '12px',
  // LC-240: at the end of the scroll the last reply's glyph centre is 61 above the composer top; the end clear of 45 gives 12.5 + 45 = 57.5, so the row adds 3.5.
  'tx-action-end-extra': '3.5px',
  // Attachment chip of a user bubble (LC-035): thumbnail 25 x 18 in a chip 23 high, 8 clear of the text.
  'tx-thumb-w': '25px',
  'tx-thumb-h': '18px',
  'tx-chip-row-height': '23px',
  'tx-chips-gap': '8px',
  // Chevron of a clamped message (LC-045): glyph 14, 18 from the bubble edge (the 25 wide button holds it centred, so 12.5 to the button edge),
  // centred on line 2 (5 from the bubble bottom); the clamped text keeps 22 clear at the end of its lines.
  'tx-chev-size': '14px',
  'tx-chev-end': '12.5px',
  'tx-chev-bottom': '5px',
  'tx-chev-clear': '22px',
  'tx-divider-gap': '10px',
  // The wavy rule of a compaction (the drawing in webview/render.js is 12 wide and 6 high; the row height follows the token).
  'tx-wave-height': '6px',
  'tx-wave-period': '12px',
  'tx-wave-opacity': '0.5',
  'tx-working-mark': '12.5px',
  'tx-working-gap': '8px',
  'tx-working-elapsed-gap': '7px',
  'tx-working-elapsed-slot': '8ch',
  'tx-working-dot': '4px',
  'tx-working-dot-dim': '0.5',
  // System lines (LC-195, LC-042): an info glyph 14 and 12 px muted text; a notice, the working line and the compacting row are quiet rows (tx-group-gap above them).
  'tx-system-glyph': '14px',
  'tx-system-gap': '8px',
  'tx-notice-detail-rows': '12',
  // The stuck prompt is the user's bubble held at the top (LC-263 to LC-265): one line until it is opened (UI overhaul; then up to 12), 6 above
  // and below it, a chevron button at its end. The band under it is opaque and ends in a divider: no fade, nothing shows through.
  'tx-pinned-lines': '1',
  'tx-pinned-open-lines': '12',
  'tx-pinned-top': '6px',
  'tx-pinned-chev-end': '4px',
  'tx-pinned-chev-bottom': '11px',
  // Task list dock above the composer (ours: the contract has the heading `tool.todo` only): header 28, rows 22 with a 14 mark, at most 30 % of the viewport.
  // Task list popover under the header button (ours; owner order 2026-12-22): about 360 wide (the Bookmarks pane's 362), 8 from the panel edges, 4 under the button; the surface is the History popover's.
  // Every popover under the header (History, Decisions, task list, approvals, session menu): one width and one anchor rule (panel.js `placePopover`).
  'pop-width': '520px',
  'pop-margin': '8px',
  'pop-gap': '4px',
  'todo-pop-pad': 'var(--familiar-ui-row-inset)',
  'todo-mark-dot': '6px',
  'todo-mark-dot-inset': '3px',
  'tx-todo-row': '22px',
  'tx-todo-mark': '14px',
  'tx-todo-ring': '1.5px',
  'tx-status-pad': '24px',
  // History popover (LC-106, LC-107): the search row 41; its size and anchor are those of every header popover (`pop-width`).
  'history-margin': '4%',
  'history-max-height': '320px',
  'history-search-height': '41px',
  'history-pad': '4px',
  'history-gap': '8px',
  // Every popover and dialog of the panel has the standard's surface and row radius (docs/ui-standard.md section 3).
  'history-radius': 'var(--familiar-ui-radius)',
  'history-row-radius': 'var(--familiar-ui-control-radius)',
  'history-shadow': '0 4px 16px',
  // The floating surfaces that lie over the text (the selection toolbar, the inline notice, the copy menu): a tight contact shadow under a wide
  // soft one, so they read as lifted off the page and not as one more box in it (ours).
  'float-shadow-near': '0 1px 2px',
  'float-shadow-far': '0 8px 24px',
  // A dark theme's shadow barely shows on a dark page, so there the fill keeps this share of the widget colour and takes the rest from the text
  // colour: one step lighter than the page (Dark Modern: #202020 to #353535). A light page shows the shadow and keeps the plain widget colour.
  'float-keep': '88%',
  // The soft edge (owner, 2026-12-24): the composer box, the pinned prompt and the floating surfaces over the text draw a hairline of Familiar's
  // orange (the activity colour) at this share, the rest transparent; the box takes the stronger share while it has focus. High contrast keeps the
  // solid theme border.
  'edge-rest-share': '30%',
  'edge-focus-share': '55%',
  // The pinned prompt is frosted glass: its fill keeps this share of the bubble colour and the text that scrolls under it shows through, blurred by
  // this radius, so the bubble's own text stays readable (bottom-edge.test.js measures its contrast over the text below). Opaque in high contrast.
  'frost-keep': '78%',
  'frost-blur': '10px',
  // A row of the session menu: 7 above and below its line, 32 high as every menu row.
  'menu-row-pad-y': '7px',
  // The empty and failed states of the transcript: their title a step above the body.
  'status-title-size': '16px',
  // The approvals button of the header (ours): the status dot on its glyph (8 for a waiting request, 6 for the others, so the dot's size differs as well as its colour),
  // its ring in the header's colour, and the popover (the History popover's surface, 320 wide at most, 12 px text).
  'appr-dot-size': '6px',
  'appr-dot-size-pending': '8px',
  'appr-dot-inset': '2px',
  'appr-dot-ring': '1.5px',
  'appr-pop-gap': '8px',
  // Selection toolbar (ours, no measured reference): 28 high like a menu row, 8 from the text (its caret reaches about 6 of that), 8 from the edges
  // of the transcript area. The caret is a square of 8 turned 45 degrees, half outside the bar; its centre stays 16 from either end
  // (the 10 of the corner plus half its own diagonal).
  'sel-height': '28px',
  'sel-gap': '8px',
  'sel-caret': '8px',
  'sel-caret-inset': '16px',
  'sel-margin': '8px',
  'sel-pad': '2px',
  'sel-button-pad': '8px',
  'sel-button-gap': '4px',
  'sel-layer': '4',
  // The plan review tab: padding, gaps, corner, the comments column and the plan's line length.
  'pln-pad': '16px',
  'pln-gap': '8px',
  'pln-radius': 'var(--familiar-ui-control-radius)',
  'pln-side-width': '18rem',
  'pln-measure': '76ch',
});

/** Colour roles (layout contract section 11): theme variables only. */
const COLOURS = Object.freeze({
  fg: 'var(--vscode-foreground)',
  // Transcript text and table colours. In a dark theme the measured values of FIXED below replace these; in every other theme (light, high contrast)
  // these theme variables stand in as the nearest roles (colour pass, 2026-12-22).
  text: 'var(--vscode-foreground)',
  'text-strong': 'var(--vscode-foreground)',
  'code-text': 'var(--vscode-foreground)',
  'bubble-ink': 'var(--vscode-foreground)',
  'table-fill': 'var(--vscode-sideBar-background)',
  'table-border': 'var(--vscode-editorWidget-border)',
  'table-divider': 'var(--vscode-editorWidget-border)',
  'table-head-divider': 'var(--vscode-editorWidget-border)',
  'table-text': 'var(--vscode-foreground)',
  'table-head-text': 'var(--vscode-foreground)',
  'scrollbar-thumb': 'var(--vscode-scrollbarSlider-background)',
  'scrollbar-thumb-hover': 'var(--vscode-scrollbarSlider-hoverBackground)',
  'scrollbar-thumb-active': 'var(--vscode-scrollbarSlider-activeBackground)',
  muted: 'var(--vscode-descriptionForeground)',
  // The wavy rule and the label of a compaction divider (spec: the description colour at reduced opacity).
  wave: 'var(--vscode-descriptionForeground)',
  // Meta text of a tool row (19-meta): the variable where no fixed value applies; see FIXED.
  meta: 'var(--vscode-descriptionForeground)',
  icon: 'var(--vscode-icon-foreground)',
  bg: 'var(--vscode-editor-background)',
  divider: 'var(--vscode-panel-border)',
  'pill-border': 'var(--vscode-editorWidget-border)',
  // LC-276, LC-277: the header's own divider, the pill's edge and its added figure; measured values in FIXED (dark), these variables for the other kinds.
  'header-divider': 'var(--vscode-panel-border)',
  // Header glyph colours (owner, 2026-12-23: not bland): one per kind, from the theme's chart colours; no blue (the needs-input dot's colour). A pull
  // request's colour follows its status, which also has a glyph of its own.
  'tag-dir': 'var(--vscode-charts-yellow, var(--vscode-editorWarning-foreground))',
  'tag-worktree': 'var(--vscode-charts-orange, var(--vscode-editorWarning-foreground))',
  'tag-branch': 'var(--vscode-charts-purple, var(--vscode-symbolIcon-methodForeground))',
  'tag-pr-open': 'var(--vscode-charts-green, var(--vscode-gitDecoration-addedResourceForeground))',
  'tag-pr-draft': 'var(--vscode-descriptionForeground)',
  'tag-pr-review': 'var(--vscode-charts-yellow, var(--vscode-editorWarning-foreground))',
  'tag-pr-approved': 'var(--vscode-charts-green, var(--vscode-gitDecoration-addedResourceForeground))',
  'tag-pr-changes': 'var(--vscode-charts-red, var(--vscode-errorForeground))',
  'tag-pr-merged': 'var(--vscode-charts-purple, var(--vscode-symbolIcon-methodForeground))',
  'tag-pr-closed': 'var(--vscode-charts-red, var(--vscode-errorForeground))',
  // The session folder in the title's place (OD-12, spec-diff3): #D6D6D6 in 2026 Dark.
  'header-dir': 'var(--vscode-foreground)',
  'header-pill-border': 'var(--vscode-editorWidget-border)',
  'pill-added': 'var(--vscode-gitDecoration-addedResourceForeground)',
  added: 'var(--vscode-gitDecoration-addedResourceForeground)',
  removed: 'var(--vscode-gitDecoration-deletedResourceForeground)',
  hover: 'var(--vscode-toolbar-hoverBackground)',
  pressed: 'var(--vscode-toolbar-activeBackground)',
  // Option C (owner, 2026-12-22): a measured colour that no theme variable matches within dE 3 is a FIXED value per theme kind (FIXED below); this variable
  // is the nearest one and the fallback for every kind without a measured value. Muted text and action glyphs of the reference, #989899 in 2026 Dark (F5): input.placeholderForeground #989898, dE 0.6 in Dark Modern.
  'ref-muted': 'var(--vscode-input-placeholderForeground)',
  // Toggled-on glyph (LC-026): the accent colour; contract names no variable, a link colour keeps contrast in every theme.
  accent: 'var(--vscode-textLink-foreground)',
  // The one text button of docs/ui-standard.md section 4 (`.ui-btn`, `.ui-btn-primary`): the theme's own secondary and primary button.
  'ui-btn-bg': 'var(--vscode-button-secondaryBackground)',
  'ui-btn-fg': 'var(--vscode-button-secondaryForeground, var(--vscode-foreground))',
  'ui-btn-hover': 'var(--vscode-button-secondaryHoverBackground)',
  // The edge of a secondary button: the widget edge, as the Report Issue and Bookmarks buttons drew it.
  'ui-btn-border': 'var(--vscode-editorWidget-border)',
  'ui-btn-primary-bg': 'var(--vscode-button-background)',
  // The one check box and radio (section 4), the theme's own; a checked one takes the stronger edge.
  'ui-check-bg': 'var(--vscode-checkbox-background)',
  'ui-check-fg': 'var(--vscode-checkbox-foreground, var(--vscode-foreground))',
  'ui-check-border': 'var(--vscode-checkbox-border, var(--vscode-widget-border))',
  'ui-check-on-border': 'var(--vscode-checkbox-selectBorder, var(--vscode-checkbox-border))',
  'ui-btn-primary-fg': 'var(--vscode-button-foreground)',
  'ui-btn-primary-hover': 'var(--vscode-button-hoverBackground)',
  'rpt-contrast': 'var(--vscode-contrastBorder, var(--vscode-button-background))',
  focus: 'var(--vscode-focusBorder)',
  // ---- E3 ---- Colour roles of the transcript (layout contract section 11); syntax roles follow the editor theme's symbol colours
  // (R7 of the render spike: the page has no token colours of the editor, the nearest theme variables are the symbol icon colours).
  // The activity role (running mark, working dots, running disc and halo): Familiar's amber in dark and light (FIXED); a high-contrast theme's own
  // contrast colour, else the progress bar colour, for every other kind.
  activity: 'var(--vscode-contrastActiveBorder, var(--vscode-progressBar-background))',
  // Needs input (N-54): the border of a pending permission, question or plan card and the approvals button's pending dot. Yellow, as the needs-input
  // session bullet (owner, 2026-12-22: orange means running); FIXED in dark and light, the theme's warning colour elsewhere.
  'crd-accent': 'var(--vscode-editorWarning-foreground)',
  green: 'var(--vscode-charts-green)',
  'done-ink': 'var(--vscode-charts-green)',
  warning: 'var(--vscode-editorWarning-foreground)',
  // A blocked call (LC-204, LC-209): its dot, its pill text and the group's count; the pill fill. Measured values in FIXED (dark).
  blocked: 'var(--vscode-editorWarning-foreground)',
  'blocked-fill': 'var(--vscode-inputValidation-warningBackground)',
  // The dot of a thinking row (LC-215).
  'think-dot': 'var(--vscode-disabledForeground)',
  // The cards of a tool row (LC-206 to LC-208, LC-212): the command card, the message and diff card, their edge and the hook band; measured values in FIXED (dark).
  'card-bg': 'var(--vscode-textCodeBlock-background)',
  'msg-bg': 'var(--vscode-editorWidget-background)',
  'card-border': 'var(--vscode-editorWidget-border)',
  'hook-bg': 'var(--vscode-editorWidget-background)',
  // The marker of a removed line of a diff snippet (LC-213).
  'diff-del-mark': 'var(--vscode-gitDecoration-deletedResourceForeground)',
  error: 'var(--vscode-errorForeground)',
  // The plan review tab: commented text and the text of a comment being written.
  'pln-mark': 'var(--vscode-editor-findMatchHighlightBackground)',
  'pln-mark-draft': 'var(--vscode-editor-selectionBackground)',
  'widget-bg': 'var(--vscode-editorWidget-background)',
  // The sent bubble (LC-286) and a file mention in it (LC-272); in a dark theme the sampled values of FIXED replace these (the mention text is the link colour).
  'bubble-bg': 'var(--vscode-editorWidget-background)',
  'mention-bg': 'var(--vscode-textPreformat-background)',
  'mention-text': 'var(--vscode-textLink-foreground)',
  'widget-border': 'var(--vscode-editorWidget-border)',
  // The timeline rule of a tool group: sampled equal to this variable in 2026 Dark (dE 0.0, SR-19).
  'timeline-rule': 'var(--vscode-editorGroup-border)',
  'code-bg': 'var(--vscode-textCodeBlock-background)',
  // Inline code (owner, 2026-12-23): a barely visible tint of its own text colour (transcript.css), no border.
  'inline-code-text': 'var(--vscode-foreground)',
  // The two kinds of link (owner request 2026-12-22): a local path and an internet address never share a colour with each other or with plain inline code
  // (Material palette, FIXED below for the four theme kinds); these variables stand in only when the body carries no kind.
  'path-ink': 'var(--vscode-foreground)',
  'url-ink': 'var(--vscode-textLink-foreground)',
  link: 'var(--vscode-textLink-foreground)',
  'quote-border': 'var(--vscode-textBlockQuote-border)',
  'line-number': 'var(--vscode-editorLineNumber-foreground)',
  'diff-add': 'var(--vscode-diffEditor-insertedLineBackground)',
  'diff-del': 'var(--vscode-diffEditor-removedLineBackground)',
  'diff-add-word': 'var(--vscode-diffEditor-insertedTextBackground)',
  'diff-del-word': 'var(--vscode-diffEditor-removedTextBackground)',
  'hit-bg': 'var(--vscode-editor-findMatchHighlightBackground)',
  'badge-bg': 'var(--vscode-badge-background)',
  'badge-fg': 'var(--vscode-badge-foreground)',
  'kbd-bg': 'var(--vscode-keybindingLabel-background)',
  'kbd-border': 'var(--vscode-keybindingLabel-border)',
  'kbd-fg': 'var(--vscode-keybindingLabel-foreground)',
  'list-hover': 'var(--vscode-list-hoverBackground)',
  'hl-keyword': 'var(--vscode-symbolIcon-keywordForeground)',
  'hl-string': 'var(--vscode-symbolIcon-stringForeground)',
  'hl-number': 'var(--vscode-symbolIcon-numberForeground)',
  'hl-function': 'var(--vscode-symbolIcon-functionForeground)',
  'hl-type': 'var(--vscode-symbolIcon-classForeground)',
  'hl-variable': 'var(--vscode-symbolIcon-variableForeground)',
  'hl-property': 'var(--vscode-symbolIcon-propertyForeground)',
  'hl-constant': 'var(--vscode-symbolIcon-constantForeground)',
  'hl-meta': 'var(--vscode-symbolIcon-namespaceForeground)',
  'hl-comment': 'var(--vscode-descriptionForeground)',
  // History popover: the editor widget look, the list selection colours and the input colours of the theme.
  'widget-fg': 'var(--vscode-editorWidget-foreground)',
  shadow: 'var(--vscode-widget-shadow)',
  // The floating surfaces over the text: the editor's own widget colours (find and hover widgets); a high-contrast theme's contrast border first, so
  // that the edge is solid there. In a dark theme the stylesheet lifts the fill towards the text colour (`float-keep`).
  'float-bg': 'var(--vscode-editorWidget-background)',
  'float-border': 'var(--vscode-contrastBorder, var(--vscode-editorWidget-border))',
  // The line at a table's edge that has more columns: only a high-contrast theme draws it.
  'table-more-border': 'var(--vscode-contrastBorder)',
  'list-active-bg': 'var(--vscode-list-activeSelectionBackground)',
  'list-active-fg': 'var(--vscode-list-activeSelectionForeground)',
  'input-bg': 'var(--vscode-input-background)',
  'input-fg': 'var(--vscode-input-foreground)',
  'input-border': 'var(--vscode-input-border)',
});

/** Panel width in CSS px below which the Bookmarks pane covers the chat area instead of sitting beside it (FC-BMK-11, ours). */
const PANE_OVERLAY_BELOW_PX = 640;

/**
 * The ONE table of fixed colours: measured values (colour-samples.md, 2026 Dark capture against the reference) for a role whose sampled colour is more
 * than dE 3 from every theme variable. Key = the body selector they apply under, value = role to hex. Every role keeps its theme variable in COLOURS as
 * the fallback for the other theme kinds. Kept out of COLOURS and ALL, which the no-literal-colour checks cover; toFixedCss() is the only emitter.
 */
const FIXED = Object.freeze({
  'body.vscode-dark:not(.vscode-high-contrast)': Object.freeze({
    text: '#D1D1D1', // UI overhaul: the answer reads a step above the muted work around it (LC-291 sampled #BFBFBF)
    'bubble-ink': '#D6D6D6', // LC-291: user bubble text is brighter than the running text
    'bubble-bg': '#232425', // LC-286: ours #202122 was dE 0.9 off
    'mention-bg': '#27343A', // LC-272, LC-286
    'mention-text': '#73CAF3', // LC-286 (fixed)
    'text-strong': '#EDEDED', // bold lead-ins and headings, a step above the running text
    'code-text': '#DEDEDE',
    muted: '#989899', // SR-08: descriptionForeground #8C8C8C is dE 4.1 away
    meta: '#989899', // F5: ref meta text of a tool row
    'ref-muted': '#989899', // F5: action row glyphs and time; placeholderForeground is the fallback
    'header-dir': '#D6D6D6', // OD-12: the header's folder name, as the title it replaces was drawn
    'header-divider': '#252526', // LC-276: the reference header divider; panel-border #2A2B2C is dE > 3 away
    'header-pill-border': '#252526', // LC-276
    'pill-added': '#86C69D', // LC-276: the added figure of the pill; gitDecoration #73C991 measured darker
    'table-fill': '#1C1D1E',
    blocked: '#E1C08D', // LC-204, LC-209: the amber dot, the pill text and the "N blocked" count
    'blocked-fill': '#352B1D', // LC-209: the pill fill
    'think-dot': '#686869', // LC-215
    'card-bg': '#1C1D1E', // LC-206: the command card
    'msg-bg': '#1C1D1E', // LC-207, LC-212: the message card and the diff snippet
    'card-border': '#323334',
    'hook-bg': '#28292A', // LC-208: the hook band is lighter than its card
    'line-number': '#989899', // LC-212
    'diff-add': '#22362B', // LC-213
    'diff-add-word': '#2B593D',
    'diff-del': '#392827',
    'diff-del-mark': '#E7A3A2', // LC-213: the marker of a removed line
    'inline-code-text': '#F48FB1', // Material pink 200
    'path-ink': '#80CBC4', // Material teal 200: 9.3:1 on the panel
    'url-ink': '#64B5F6', // Material blue 300: 8.4:1 on the panel
    'table-border': '#323334',
    'table-divider': '#333334', // LC-286: row dividers
    'table-head-divider': '#3A3B3C', // LC-286: the line under the header row
    'table-text': '#D1D1D1',
    'table-head-text': '#D6D6D6',
    'scrollbar-thumb': '#737373',
    // Composer (colour-samples.md SR-11 to SR-15): no theme variable within dE 3; each keeps its variable in composer-tokens COLOURS.
    'cmp-bypass-border': '#F75C66',
    'cmp-bypass-ink': '#FFB1B0',
    'cmp-bypass-fill': '#40282A',
    'cmp-bypass-arrow': '#B64951',
    'cmp-clock-ink': '#989899',
    'cmp-placeholder': '#989899',
    'qi-dash-colour': '#585959', // LC-391: the dashes of a queued item (their ends antialias to #3B3C3C)
    'qi-hover': '#2A2B2C', // LC-393: the button under the pointer
    'cmp-stop-fill': '#F75C66', // LC-261: the stop button's solid fill, the bypass border hue
    'cmp-stop-ink': '#121314', // LC-261: its square glyph, the panel colour
    // LC-352 to LC-361 (spec-diff3 2026-12-22): the menu switch and the effort slider.
    'cmp-switch-on': '#3D8CAF',
    'cmp-switch-off': '#262728',
    'cmp-switch-knob-off': '#989899',
    'cmp-slider-fill': '#3D8CAF',
    'cmp-slider-rest': '#3B3C3D',
    'cmp-dot-fill': '#A7CBDB',
    'cmp-dot-rest': '#636565',
    'cmp-title-checked': '#D6D6D6',
    'cmp-level-ink': '#A1A2A2',
    // Code colours of a reply (owner, 2026-12-23): our own palette, each token kind a visible hue of its own, 4.5:1 on the code block in every kind.
    // No teal and no blue, which are the two link colours a code block also holds. The theme variables (the fallback) draw most tokens as plain text.
    'hl-keyword': '#FF7AB8',
    'hl-string': '#A5DC6E',
    'hl-number': '#FFAB5E',
    'hl-function': '#F2D15C',
    'hl-type': '#EFA3F5',
    'hl-variable': '#FF9C9C',
    'hl-property': '#BCA8FF',
    'hl-meta': '#F2D15C',
    // Mermaid box and drawing (colour-samples LC-285, pixel-sampled in 2026 Dark): no theme variable is within dE 3 of the edge grey or the underline.
    'dg-bg': '#1C1D1E',
    'dg-border': '#323334',
    'dg-node-fill': '#2A2B2C',
    'dg-node-border': '#7E7E7F',
    'dg-text': '#BFBFBF',
    'dg-line': '#7E7E7F',
    'dg-actor-line': '#7E7E7F',
    'dg-signal': '#BFBFBF',
    'dg-action': '#989899',
    'dg-underline': '#79797A',
    // Charts (owner request 2026-12-22: colour like the vendor's gantt; spec-diff3, LC-370 to LC-379, pixel-sampled in 2026 Dark). Measured: bar fill and
    // border, today line, grid, section bands, axis and section text. Ours (not in the capture): active, done and critical bars, the series of the other chart types
    // (accent and coral mixes dark enough for 4.5:1 text), and the text colour of the chart types.
    'dg-bar-fill': '#2D455F',
    'dg-bar-border': '#57A3F8',
    'dg-bar-active-fill': '#33506F',
    'dg-bar-done-fill': '#2A2B2C',
    'dg-bar-done-border': '#7E7E7F',
    'dg-crit-fill': '#503733',
    'dg-crit-border': '#EF8773',
    'dg-today': '#EF8773',
    'dg-grid': '#262729',
    'dg-section-fill': '#1D1E1F',
    'dg-section-fill-alt': '#1C1D1E',
    'dg-axis-text': '#9D9D9E',
    'dg-section-text': '#BFBFBF',
    'dg-text-light': '#BFBFBF',
    'dg-text-dark': '#1F1F1F',
    'dg-s1': '#2D455F',
    'dg-s2': '#33506F',
    'dg-s3': '#503733',
    'dg-s4': '#3C3F44',
    'dg-s5': '#1F3A57',
    'dg-s6': '#5A4540',
    'hl-comment': '#9AA6AD',
    // Activity role: the mascot's own fill (media/chat-panel-dark.svg). 8.8:1 on #121314, dE00 19.9 and 23 degrees of CIELAB hue from the reference's brand orange.
    // The owner may swap the hue by changing this one value and the light one below; panel-brand.test.js keeps both away from the terracotta.
    activity: '#FF9A1F',
    'crd-accent': '#FFF000',
    // Agents popup (contract LC-336, sampled from the owner's captures 2026-12-22); each keeps its theme variable in agents-tokens COLOURS.
    'agt-surface': '#1D1E1F',
    'agt-border': '#373839',
    'agt-backdrop': '#000000', // with agt-backdrop-alpha: a 50 % black overlay over the whole panel
    'agt-title-ink': '#D6D6D6',
    'agt-text-ink': '#BFBFBF',
    'agt-muted-ink': '#A6A6A6',
    'agt-hover-ink': '#BFBFBF',
    'agt-hover': '#292A2B',
    'agt-tree': '#414243',
    'agt-divider': '#2E2F30',
    'done-ink': '#5FB983', // a done state of a reply action (bookmarked, copied): the same green as a finished agent
    'cmp-pie': '#8B6CF0',
    'cmp-busy': '#F27B21',
    'agt-idle': '#8B6CF0',
    'agt-running': '#F27B21',
    'agt-input': '#FFF000',
    'agt-done': '#40A34D',
    'agt-killed': '#FF1F75',
    'agt-archived': '#8E8E8E',
    'agt-box-fill': '#171819',
    'agt-box-border': '#323334',
    'agt-prompt-fill': '#2E2E2F',
    'agt-button-border': '#3B3C3D',
    'agt-button-ink': '#CCCCCC',
    'agt-underline': '#838383',
  }),
  // The same for the light kind.
  'body.vscode-light:not(.vscode-high-contrast-light)': Object.freeze({
    // Charts in a light theme: dark steel-blue fills with light text read on a light box as well (4.5:1 text, 3:1 borders); no capture (ours).
    'dg-bar-fill': '#2F4A6B',
    'dg-bar-border': '#005FB8',
    'dg-bar-active-fill': '#2B5A8A',
    'dg-bar-done-fill': '#4B5563',
    'dg-bar-done-border': '#6B7280',
    'dg-crit-fill': '#7A2A31',
    'dg-crit-border': '#C0343C',
    'dg-today': '#C0343C',
    'dg-axis-text': '#616161', // 5.5:1 on the Light Modern code block fill; descriptionForeground #717171 gives 4.3
    'dg-text-light': '#FFFFFF',
    'dg-text-dark': '#1F1F1F',
    'dg-s1': '#1F3A57',
    'dg-s2': '#2B5A8A',
    'dg-s3': '#3A6EA5',
    'dg-s4': '#4B4F55',
    'dg-s5': '#6A6D72',
    'dg-s6': '#34506E',
    'hl-keyword': '#B0126E',
    'hl-string': '#2E6B0F',
    'hl-number': '#A04300',
    'hl-function': '#765400',
    'hl-type': '#8A179C',
    'hl-variable': '#B3261E',
    'hl-property': '#5B2EC4',
    'hl-meta': '#765400',
    'hl-comment': '#55636B',
    // Activity role in light: the mascot's light fill #E86A00 reaches only 3.2:1 on white and 2.9:1 on #F3F3F3, so a darker amber: 4.0:1 on white,
    // 3.6:1 on #F3F3F3, dE00 17.0 from the terracotta.
    activity: '#BA6C00',
    'crd-accent': '#8F8A00',
    'cmp-pie': '#6A45D9',
    'cmp-busy': '#B85A00',
    'agt-idle': '#6A45D9', 'agt-running': '#B85A00', 'agt-input': '#8F8A00', 'agt-done': '#1E7A32', 'agt-killed': '#B8006B', 'agt-archived': '#6B6B6B',
    'inline-code-text': '#880E4F', // Material pink 900: over 7:1 on the chip tint
    'path-ink': '#004D40', // Material teal 900: over 7:1 on the chip tint
    'url-ink': '#0D47A1', // Material blue 900
  }),
  // High contrast: the code and link colours and the context pie; every other role keeps the theme variables (a light one carries both
  // classes, so the dark selector excludes it).
  'body.vscode-high-contrast:not(.vscode-high-contrast-light)': Object.freeze({
    // The context pie is the idle purple here too (docs/status-icons.md: the dark value, and in the light kind the light one).
    'cmp-pie': '#8B6CF0',
    'cmp-busy': '#F27B21',
    'inline-code-text': '#F8BBD0', // Material pink 100
    'path-ink': '#A7FFEB', // Material teal A100
    'url-ink': '#90CAF9', // Material blue 200
    'hl-keyword': '#FF9ED0',
    'hl-string': '#C3F08C',
    'hl-number': '#FFC38A',
    'hl-function': '#FFE27A',
    'hl-type': '#F7BEFF',
    'hl-variable': '#FFB4B4',
    'hl-property': '#D1C4FF',
    'hl-meta': '#FFE27A',
    'hl-comment': '#C3CCD2',
  }),
  'body.vscode-high-contrast-light': Object.freeze({
    // The context pie is the idle purple here too (docs/status-icons.md: the dark value, and in the light kind the light one).
    'cmp-pie': '#6A45D9',
    'cmp-busy': '#B85A00',
    'inline-code-text': '#880E4F', // Material pink 900
    'path-ink': '#004D40', // Material teal 900
    'url-ink': '#0D47A1', // Material blue 900
    'hl-keyword': '#850D52',
    'hl-string': '#1F4D08',
    'hl-number': '#7A3200',
    'hl-function': '#5A4000',
    'hl-type': '#68107A',
    'hl-variable': '#8C1A14',
    'hl-property': '#3F1D96',
    'hl-meta': '#5A4000',
    'hl-comment': '#3A474E',
  }),
});

const PREFIX = '--familiar-';
const cardTokens = require('./card-tokens');
const composerTokens = require('./composer-tokens');
const motionTokens = require('./motion-tokens');
const sessionTokens = require('./session-tokens');
const sqTokens = require('./sq-tokens');
const agentsTokens = require('./agents-tokens');
const diagramTokens = require('./diagram-tokens');
const digestTokens = require('./digest-tokens');
const commandTokens = require('./command-tokens');

const ALL = Object.freeze({ ...SIZES, ...COLOURS, ...composerTokens.SIZES, ...composerTokens.COLOURS, ...cardTokens.SIZES, ...cardTokens.COLOURS, ...motionTokens.SIZES, ...sessionTokens.SIZES, ...sessionTokens.COLOURS, ...sqTokens.SIZES, ...sqTokens.COLOURS, ...agentsTokens.SIZES, ...agentsTokens.COLOURS, ...diagramTokens.SIZES, ...diagramTokens.COLOURS, ...digestTokens.SIZES, ...digestTokens.COLOURS, ...commandTokens.SIZES, ...commandTokens.COLOURS });
/** A literal colour (hex, a colour function) or the reference's terracotta; none may appear in a token, a stylesheet or markup. */
const COLOUR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\(/;

/** The full custom property name of token `name`. */
const prop = (name) => `${PREFIX}${name}`;

/** `<selector> { --familiar-...: <hex>; }` for each key of FIXED: the one emitter of the fixed colours. O(fixed colours). */
function toFixedCss() {
  return Object.entries(FIXED).map(([selector, values]) => `${selector} {\n${Object.entries(values).map(([name, value]) => `  ${prop(name)}: ${value};`).join('\n')}\n}\n`).join('');
}

/** `:root { --familiar-...: ...; }`, one property per token, in a stable order, then the fixed colours. O(tokens). */
function toCss() {
  const lines = Object.entries(ALL).map(([name, value]) => `  ${prop(name)}: ${value};`);
  return `:root {\n${lines.join('\n')}\n}\n${motionTokens.reducedMotionCss()}${toFixedCss()}`;
}

/** The literal colours found in `source` (a stylesheet, markup or script text); empty when there is none. */
function literalColours(source) {
  return String(source).match(new RegExp(COLOUR_LITERAL, 'g')) || [];
}

module.exports = { SIZES, COLOURS, FIXED, ALL, toFixedCss, PANE_OVERLAY_BELOW_PX, PREFIX, prop, toCss, literalColours };
