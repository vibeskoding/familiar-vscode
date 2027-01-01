# UI standard of the webviews

One look for every surface of the chat panel, the plan review, preview and image viewer tabs, and the Report Issue tab. Measured
and applied on 2026-12-25; the work list with its status is the table at the end. The ratios are the transcript's: body 14 px on a 20 px line,
8 px between paragraphs. Every value becomes one `--familiar-*` token; no surface keeps a private copy of a number.

Sources: the [webview UX guidelines](https://code.visualstudio.com/api/ux-guidelines/webviews) (every element themeable, contrast, ARIA,
keyboard), the [webview guide](https://code.visualstudio.com/api/extension-guides/webview) (body theme classes, `--vscode-*` colours, editor
font variables) and the [theme colour reference](https://code.visualstudio.com/api/references/theme-color) (all read 2026-12-25). Colours
are theme variables only. Brand rules hold: no spark, starburst or asterisk shapes, no terracotta or cream palette (CLAUDE.md, trademark rules).

## 1. Type
| Role | Size / line | Weight | Use |
|---|---|---|---|
| Body | 14 / 20 | 400 | Transcript text, dialog body, menu and list rows, buttons, inputs |
| Title | 14 / 20 | 600 | Title of every dialog, popover, pane and card; never 13, 16 or 700 |
| Quiet | 13 / 20 | 400 | Transcript tool and notice rows only |
| Small | 12 / 16 | 400 | Secondary facts, hints, helper text, chips and tags, times, counts, language labels |
| Section | 12 / 16 | 600 | Section headings inside a surface |
| Mono | 12.25 / 18 | 400 | Every mono text that is not inline: code boxes, tool input and output, diffs, source views, data cells, paths and rules in rows, Report Issue fields |
| Inline code | fitted (0.87 x-height), inherits the line | 400 | Code inside a sentence, heading or row; never sets its own line height |

- Sans is `--familiar-font-sans`, mono `--familiar-font-mono`. Mono 12.25 is the nominal value of the block fit (code-size.js: 0.92 of the
  body x-height); 18 keeps the body ratio (20 / 14 = 1.43; 12.25 x 1.43 = 17.5, rounded up to a whole pixel).
- No `line-height: normal` and no 11, 13.33 (native control default), 16 or 20 px text outside the transcript's markdown headings.

## 2. Spacing
Scale: **2, 4, 8, 12, 16, 24 px**. Anything else needs a reason in the token comment.
| Step | Use |
|---|---|
| 4 | Title to its subtitle, label to its hint, chip to chip, icon to its text, list items |
| 8 | Paragraphs and blocks, buttons in a row, control to its helper line, rail or dot to the text after it |
| 12 | Inset of every floating surface (left = right = top = bottom of its content), section after section |
| 16 | Space above a section heading that follows a divider |
| 24 | Empty-state padding |

**Equal insets.** In every popup, menu, dialog and pane, rows, dividers and controls sit the same distance from the left and the right
edge, with and without a scrollbar: the scroller uses `scrollbar-gutter: stable both-edges` and a padding of the inset less the 5 px gutter.
Row highlights are inset 6 from both edges (the 5 px gutter plus 1); row text starts 12 from both edges.

## 3. Surfaces: dialog, popover, menu, pane
- One radius: **8** for every floating surface and every code box; **4** for controls, rows, chips and tags; 12 only for message bubbles
  and the approval cards that stand on the composer (they share its corner).
- 1 px `widget.border`, `widget.shadow`, one fill (`editorWidget.background`, lifted 12 % to the foreground in dark themes).
- A dialog is at most 560 wide and stays 16 from the panel's sides; only the agent's trace view is wider (1000).
- Anatomy, top to bottom:
  1. **Title row**: 8 top, 12 sides; optional 16 px glyph, 8 gap, title (Title role); secondary facts (Small, muted) on the same row after a
     4 gap or right-aligned before the close control; close is a 24 x 24 icon button at the right edge. No icon tiles.
  2. Optional subtitle: one Small line, 4 under the title. No divider under the title row unless the body scrolls under it.
  3. **Body**: 12 inset all round, blocks 8 apart, sections 12 apart.
  4. **Footer** (only when there are actions): 8 above, 12 sides and bottom, buttons right-aligned 8 apart, primary rightmost, secondary to
     its left, at most one primary. A divider above it only when the body scrolls.
- Menus and pickers: no title row unless they hold a filter; rows as in section 5.
- A pane (Bookmarks) keeps the panel column margins and the same title row, body and row rules.

## 4. Controls
| Control | Spec |
|---|---|
| Button | 26 high, padding 0 12, radius 4, Body text, 1 px border. Primary: `button.background` / `button.foreground`, border the same. Secondary: `button.secondaryBackground`, border `button.border` or `widget.border` |
| Icon button | 24 x 24, 16 glyph, radius 4, hover `toolbar.hoverBackground`. The header toolbar keeps its 28 (contract LC-012) |
| Quiet action | Small text, muted, no underline, hover underline; for "Show more", "Collapse" |
| Input, select | 26 high, padding 0 8, radius 4, Body text, 1 px `input.border` (`dropdown.*` for select), focus 1 px `focusBorder` |
| Textarea | Input rules, padding 4 8, vertical resize only; mono content uses Mono 12.25 / 18 |
| Checkbox, radio | 16 x 16, `checkbox.*` colours, 8 to its label (Body) |
| Segmented control | One row of equal segments, 26 high, radius 4 outside. Selected = a check mark before its label in the title colour, no fill (as every picker; owner 2026-12-25: one mark is enough) |
| Selected row in a list or menu | Check mark only, no fill. A fill means hover or keyboard focus, never selection |
| Chip, tag | 18 high, padding 0 6, radius 4, Small text, tint of its colour at 10 %, no border (a dashed edge only for a draft state) |
| Scrollbar | 5 wide, thumb radius 3, `scrollbarSlider.*`, no track, no buttons, on every scroller including textareas and code boxes; `scrollbar-color: auto` so the webview's default does not bring back the native bar |

**Helper text**: one short line (about 60 characters, fits 320 px) in Small, muted, 8 under its control. More than that goes in a
tooltip or the docs. Never two helper paragraphs in one surface.

## 5. List and timeline rows
- One-line row: 28 high (Body on 20, 4 above and below), padding 0 6 inside a 6 inset (text 12 from the edge), radius 4.
- Two-line row: title (Body) and one Small line, 4 + 20 + 16 + 4 = 44. Secondary facts (time, count, status) go right-aligned on the title
  row in Small, not on a line of their own.
- Timeline (rewind, history): number column right-aligned, Small, tabular figures; 1 px rail; **8 from number to rail and 8 from rail to
  text**; the current-point dot centred on the rail.
- Transcript tool rows keep their 24 target on the Quiet line, dot to text 8.
- **Click area of a row that opens and closes** (owner, 2026-12-29): from its icon or text to its chevron. Pointer cursor, hover effect, tooltip,
  click and focus ring cover that area only; the empty rest of the line does nothing. A figure or badge at the row end stands beside the area.

## 6. Section headings
Section role (12 / 16, 600, `descriptionForeground`), 12 above (16 after a divider), 4 below to the first row. A count follows in the same
style: "Decided for you (59)". Never a divider directly under a heading; the divider, when used, goes above the section.

## 7. Code surfaces
One box for every code surface: fenced blocks, diffs, tool input and output, approval-card commands, source views (CSV, TSV, JSON,
Mermaid, draw.io, Excalidraw, notebooks), Report Issue diagnostics and preview, code in the plan review and preview tabs.
- Box: radius 8, 1 px `widget.border`, fill `textCodeBlock.background`, text padding 8 12, Mono 12.25 / 18, 5 px scrollbars.
- Height: no line cap on fenced blocks (owner, 2026-12-25: the 10-line limit is off for now). Long lines scroll sideways unless Wrap is on.
- Header row (fences and rendered blocks alike): 28 high, the language or format label at the left (Small, muted, 12 inset), the action
  group at the right: 24 icon buttons, 4 apart, the last one 8 from the edge (its glyph 12 in). Rendered blocks put the Source / Preview
  toggle first in that group as a quiet action (Small, muted, no underline until hovered). Markdown tables keep the same 24 px buttons beside
  their top-right corner, shown on hover and focus, so a table gets no extra header row.
- Tool boxes (Bash, Read, Edit, Write) and approval-card commands: the same box without a header; the command is the first line after `$`.
- Diffs: Mono 12.25 / 18 in the box, a 2-character `+` / `-` gutter, `diffEditor.*` line fills.
- Inline code: the fitted size of section 1, a 4 radius tint, padding 0 2, no border.

## 8. Measured today (ce5d6bb3, harness at 600 px dark, 2026-12-25)
| Property | Values in use |
|---|---|
| Sans text sizes | 10, 11, 12, 12.25, 13, 13.33 (native controls), 14, 16 px; line heights normal, 14 to 28 px (24 distinct in the stylesheets) |
| Mono | inline 0.84 em (11.8 px); fences 12.5 / 19; tool rows, diffs, source views, cards, agents 12.5 / 16; data cells 12.5 / 20; command views 12 / 18; Report Issue 14 / normal; plan review 12.25 / 19 and 14 / normal |
| Titles | 13 / 600 (side question), 14 / 600 (digest, todo, bookmarks, cards), 14 / 700 (Manage Directory, Report Issue), 16 / 600 (agents, command views, rewind) |
| Surface radius | 7 (dialogs), 8 (code), 10 (popovers, Report Issue controls), 12 (cards, queue textarea); 21 radii in all |
| Surface inset | 0, 2, 4, 6, 8, 12, 14, 16.1 px |
| Text buttons | heights 22, 24, 25, 26, 28, 30; radii 3.5, 4, 5, 10; text 12, 13, 14 |
| Inputs | heights 24, 26, 28, 36, 40; radii 0, 4, 6, 10, 12 |
| Rows | 22, 24, 27, 28, 30, 32, 36, 46 high |
| Scrollbars | 5 px custom in transcript, pane, menus, agents, cards, sq; native 15 px in Report Issue (body and textareas) |
| Left / right inset (px) | equal: digest 16/16, session menu 4/4, Manage Directory 8/8, todo 8/8, mode menu 6/6, cache popover 12/12; unequal: model picker, slash menu, mentions 6/11; command views 8/13; agents 8/16; queue edit 12/17; bookmarks 9.5/13; Report Issue 9/24 |

## 9. Phase 2 work list
| Surface | What breaks the standard | Fix | Status (2026-12-25) |
|---|---|---|---|
| /rewind view | Rail 5 from the text and 5 from the numbers (`cv-row-gap` 10 halved); title 16 / 28 with an icon tile; insets 8 / 13; subtitle wraps to 3 lines at 320 | Rail 8 / 8; title row of section 3; both-edges gutter; one-line subtitle | Done 19f1de2b; subtitle one short line (fix/ui-rest), may wrap at 320 |
| Command views (/mcp, /permissions, /hooks, /config, /usage, /status, /help, /memory, loading) | Title 16 / 28, labels 13 / 18, chips 11 / 18, rows 36 radius 6, dialog radius 7, buttons 13 px, mono 12 / 18, insets 8 / 13 (`scrollbar-gutter: stable`, agents.css:193) | Type roles, 28 / 44 rows, radius 8 / 4, Mono role, both-edges gutter | Done 19f1de2b |
| Rewind confirmation | Title 16 / 28 with tile, body 13 px, native 13 px radios, bordered 40 high choice rows | Section 3 anatomy; 16 px radios; rows of section 5 | Done 19f1de2b, 7a61ce2c |
| Agents list and detail | Title 16 / 24, sections 13 / 19.5, padding 16.1, radius 7, insets 8 / 16, buttons 28 high 13 px, names mono 12.5 / 16 | Section 3, 4 and 6 values; Mono role | Shell and insets done 19f1de2b; list geometry kept |
| Queue message editor | Agents-dialog title 16; textarea radius 12, 13 px; insets 12 / 17 | Section 3; textarea of section 4 | Done 7a61ce2c |
| Decisions (digest) | "Waiting for you" and "Decided for you (59)" 12 / normal, 400, with 0 px under them to the next row's divider; head padding 16.1 left, 6 right | Section 6 heading; 12 / 12 head padding | Done 19f1de2b |
| Manage Directory | Title 700 with no title-row spacing (row 25 high, inset 8); rows 24 high at line-height normal; bordered "Primary" chip; footer glued to the hint line | Section 3 anatomy; 28 rows; chip of section 4; footer 8 above | Done 19f1de2b |
| Report Issue (panel and tab) | "Close" text button instead of an icon; title 700; controls radius 10 and 28 high; native 15 px scrollbars; mono 14 / normal; insets 9 / 24; native 13 px checkboxes; two-line helper text; field labels in 600 as headings | Section 3 title row and footer; inputs 26 radius 4; 5 px scrollbars with `scrollbar-color: auto`; Mono role; one-line helpers | Done 19f1de2b; intro one short line (fix/ui-rest); the image warning is unchanged |
| Context popover (Compact now, auto-compact window) | Selected preset both filled and check-marked; three two-line helper paragraphs plus an "In effect" line; Compact now 24 high 12 px; 12 inset with loose gaps | Fill only; one helper line each; button 26 / 14; spacing scale | Done daa59aea; Compact now button left as the composer work set it |
| Prompt cache popover | Segmented choice marks the selection with a check and no fill (the context popover fills) | One segmented control: fill only | Kept: a check alone is the standard (section 4) |
| Model picker | Insets 6 / 11 here (owner saw 10 / 33); rows 32 and 46 | Equal insets; rows of section 5 (in progress elsewhere) | Insets equal (feat/panel-int); row heights left to the pickers work |
| Slash menu, mentions | Insets 6 / 11; hints 12 / 26; filter field 36 high, square | Equal insets; Small role; filter as an input | Insets equal (feat/panel-int); hints and filter unchanged |
| Session menu, mode menu | Rows 30 high at line-height normal; radius 10 | 28 rows on 20; radius 8 | Session menu done 7a61ce2c; mode menu radius only |
| History popover | Rows 28 with 16.1 padding, insets 0 / 16, search 40 high, radius 10 | Row and inset rules; radius 8 | Done 7a61ce2c; search row kept at 41 |
| Todo, approvals popovers | Rows 22 high, inset 8, text at line-height normal | 28 rows; 12 inset | Task list done 7a61ce2c; approvals has no rows |
| Side question | Title 13 / 600; head padding 12 left, 6 right; field 28 high 13 px; Ask button 28 without a border | Section 3 and 4 values | Done 7a61ce2c |
| Bookmarks pane | Insets 9.5 / 13; rows 27 on a 32 pitch; scope toggle 24 high; buttons 24 high | Equal insets; 28 rows; segmented control and buttons of section 4 | Done 7a61ce2c, fix/ui-rest: toggle and buttons 26, the current scope marked by a check alone |
| Question and permission cards | Card radius 12; buttons 25 high radius 5; native 13 px radios; title at line-height normal; command box 12.5 / 16 | Radius 8; buttons 26 / 4; 16 px radios; code box of section 7 | Done daa59aea; keeps the composer's 12 corner |
| Selection toolbar | Buttons 22 high radius 5, surface radius 10 | Icon or text buttons of section 4; radius 8 | Corner done daa59aea; 22 px buttons kept in the 28 toolbar |
| Fenced code blocks | Line 19; header 32 to 33 high; icon buttons 25 radius 5 | Mono 12.25 / 18; header 28; 24 icon buttons | Done 19f1de2b, f1aaed7d |
| Rendered blocks (CSV, TSV, JSON, Mermaid, draw.io, Excalidraw) | No header or format label; an underlined "Show source" text link beside two icons; data cells 12.5 / 20; source view 12.5 / 16 | Header row and action group of section 7; Mono role in cells and source | Done f1aaed7d; the toggle is a quiet text action |
| Markdown tables | Copy and expand icons outside the table's right edge | Action group at the table's top-right corner | Buttons done f1aaed7d; kept beside the table |
| Tool rows (Edit, Write diffs) | Diff lines fill edge to edge with no box, radius or border; mono 12.5 / 16 | Code box of section 7 | Done f1aaed7d |
| Tool rows (Bash, Read output) | Box radius 5, padding 6 11, sans 13 / 20 around mono 12.5 / 16 | Code box of section 7 | Done f1aaed7d |
| Plan review tab | Code 12.25 / 19; message box mono 14 / normal; comment buttons 24 high; footer textarea radius 6 | Section 4 and 7 values | Done 19f1de2b, daa59aea |
| Preview and image viewer tabs | Toolbar buttons 24 high with 14 px text at line-height normal | Buttons of section 4 | Done daa59aea; since 2.5.3 one viewer tab with icon buttons in one row |
| Composer chips and footer | Text 12 / normal; chips radius 5, 6 apart, opaque fill, 10.5 / 6.5 above and below; footer 5 left, 6 right; Send radius 6 | Small role on 16; chips of section 4 (24 high to hold the thumbnail); equal insets; radius 4 | Done fix/ui-rest |

## 10. Implementation
Each rule above is declared once; a view adds the shared class and keeps only what differs (its layout, its own colours). Plan and status:
[ui-reuse-plan.md](ui-reuse-plan.md).

| Rule | Shared unit | Where |
|---|---|---|
| Scrollbar (section 4) | page-wide `::-webkit-scrollbar*` and `html { scrollbar-color: auto }` | "UI primitives" block at the top of `media/panel/panel.css`; the same block in `media/panel/diagram-viewer.css` for the viewer and plan review tabs |
| Title row (section 3) | `.ui-head`, `.ui-title` | panel.css UI primitives |
| Icon button, close (sections 3, 4) | `.ui-icon-button`; `closeButton({ label, cls })` and `glyph(name, cls)` | panel.css; `src/webview/glyph.js` |
| Text button (section 4) | `.ui-btn`, `.ui-btn-primary`; colours `ui-btn-bg`, `-fg`, `-hover`, `-border`, `ui-btn-primary-bg`, `-fg`, `-hover` | panel.css; `src/core/panel-tokens.js`. The viewer tabs keep the one `.dgv-button` of diagram-viewer.css |
| Footer (section 3) | `.ui-foot`; the command views put the primary button last themselves (`command-view.js`) | panel.css |
| Dialog width and side margins (section 3) | `.ui-dialog` | panel.css |
| Check box, radio (section 4) | every `input[type=checkbox]` and `input[type=radio]`; colours `ui-check-*` | panel.css, diagram-viewer.css |
| Section heading (section 6) | `.ui-section` | panel.css |
| One-line row (section 5) | `.ui-row` | panel.css |
| Click area of a row that opens and closes (section 5) | `.ui-hit`; `hitArea(act, ...children)` | panel.css; `src/webview/dom.js`. Page gate: `test/page/hit-area.test.js` |
| Numbers | `--familiar-ui-*` tokens; a surface token that means the same value names its `ui-*` token | `src/core/panel-tokens.js` and the other `*-tokens.js` |

Guard: `test/core/ui-reuse.test.js` (part of `npm run test:unit`) fails when a view declares its own scrollbar, Title role, close button,
glyph helper, mono size or line, a private copy of a `ui-*` number, its own button colour, a new segmented control or a row that opens and closes without `.ui-hit`.
`test/core/ui-reuse-baseline.json` lists what is left, each with its reason; a count may only go down.
