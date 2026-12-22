# Layout contract: reference chat panel (contract E0, document 2 of 7, version 0.5)

**Version 0.5 (2026-12-22), checksum: recompute.** Section 16 adds 12 rows from one full-window capture of the reference (S21, OBS-PNL-021) compared with two captures of our own panel (D-006, D-007): LC-240 to LC-247 (geometry gaps G-03, 04, 05, 07, 09, 12, 13, 15, 18) and LC-250 to LC-253 (text roles, colour roles, motion status and icon shapes, for the owner directive OD-11: colour, font, position, size, interaction, animation and icons are matched first). Two rows are edited in place, each marked "0.5": LC-048 (reply action row: 26, not 18.5) and LC-142 (an absent agent figure is omitted). Total layout rows 191. **No colour is sampled and no motion is measured in 0.5**: both stay marked unmeasured until the sampling and recording requests return.

**Version 0.3 (2026-12-22), checksum: recompute.** Section 15 adds 64 rows: 38 for our own 0.3 designs (LC-160 to LC-198), 20 measured on the new owner screenshots S19 and S20 (LC-200 to LC-219) and 6 for the code-size rule of owner decision OD-7 (LC-230 to LC-235). Six rows of sections 3 to 8 carry an in-place note (LC-040, 044, 052, 056, 067, 084). Total 179 layout rows.

Version 0.2 (2026-12-22) adds S16, S17 and S18 (section 14), corrects table padding (LC-039, an error of 0.1), resolves the paragraph gap (LC-031) and the column width (LC-002). Rows marked "our design" are specified by us where no capture exists and are re-checked in the E9 side-by-side walk.

Behaviour-only document, written without reference source code, DOM, CSS or DevTools output, and without our implementation code. Reference: Claude Code extension for Visual Studio Code, version 2.1.353 on the command-menu screenshots (OBS-PNL-010), new-look design, owner's VS Code on Ubuntu, 2026-12-19 to 2026-12-21. All values are CSS px unless stated.

## 1. Scale factor and method

| Item | Statement |
|---|---|
| Anchor image | **S13** (OBS-PNL-013), a full VS Code window of 1436 x 906 px, light theme. **Assumption: 1 image px = 1 CSS px** (device pixel ratio 1, zoom 100 %) |
| Why that assumption | Three checks agree within 8 %: the side bar is about 300 px wide (VS Code's default); the status bar is about 22 px high; body text lines sit 21 to 22 px apart (13 px font). One check disagrees: the activity bar icons are 44 px apart, which is 0.92 of the 48 px I would expect. **Overall uncertainty: +/- 8 %** on every S13 value |
| Dark crops S01 to S12 | Scale **1.2** against S13 (range 1.15 to 1.2). Derived from text line pitch 25 vs 21.5 (1.16), composer text-to-footer distance 42 vs 35 (1.20) and the shared left offsets of the add and commands buttons (19 and 47 px from the box edge in both). Values are image px divided by 1.2, rounded. Extra uncertainty +/- 4 % |
| Header crop S15 | Scale **1.8** (range 1.75 to 2.0) from the button pitch 54 vs 30 and the pill height 44 vs 22 |
| S16, S17, S18 (2112 x 1635, owner's screen, 2026-12-22) | Coordinates read on the 2000-wide display; scale **1.68 displayed px per CSS px** (1.77 original px per CSS px), +/- 3 %. Three anchors agree: body line pitch 36 vs 21.5; header button pitch 50.5 to 51 vs 30; footer items at the same CSS offsets as S06 and S13 within 3 px (add button 18.5, commands button 47.6, model text start 148 from the box left, clock centre 215 from the box right). This also supports the 1.2 factor of the dark crops |
| Docs images W-004, W-006, W-007 | Ratios to body text height only, scale about 1.6 to 1.9; marked "doc ratio", uncertainty +/- 15 % |
| Crops | The dark crops were cut at arbitrary left edges. **Absolute x positions inside a crop say nothing about the panel**; only distances between elements inside one crop are used |
| Reading accuracy | Coordinates were read by eye from rendered images: +/- 2 px. No pixel sampling was possible, so **colours are roles only** (section 8), never values |
| Confidence codes | Obs1 observed once; Obs2 two agreeing images; Der derived through a scale factor; Doc docs ratio; U unmeasured |

Non-panel chrome (title bar, tab strip, activity bar, status bar) belongs to VS Code and is out of scope.

## 2. Width matrix (300, 400, 600, 900 px)

The only panel width observed is about **1073 px** (S13, editor tab: from the side bar edge to the window edge; the transcript column centre sits within 6 px of the panel centre). The dark crops give no reliable panel width. Nothing was observed at 300, 400, 600 or 900: every `U` in the matrix below means **unmeasured, to be measured in the E9 side-by-side walk** (decision of 2026-12-22; the release does not wait for it).

| Element group | 300 | 400 | 600 | 900 |
|---|---|---|---|---|
| Header row and group | U | U | U | U |
| Transcript column | U | U | U | Hypothesis H-1: column stays 768 wide and centred, margins at least 66 each |
| User bubble | U | U | U | U |
| Tool timeline | U | U | U | U |
| Cards | U | U | U | U |
| Composer footer | U | U | U | U |
| Command menu | U | U | U | U |
| History popover | U | U | U | U |

H-1 rests on two images agreeing on a 768 px box (the S13 column and the S06 composer, the latter derived). Between the two there is no evidence on whether 768 is a cap or a share of the width. **31 of 32 cells are unmeasured; 1 is a hypothesis.** The resolving observation is OP-04 in feature-contracts, deferred to the E9 walk.

## 3. Frame and header (LC-001 to LC-024)

| ID | Element | Property | Value | Role (theme variable) | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-001 | Panel | Observed width | about 1073 | n/a | O013 | Obs1 |
| LC-002 | Transcript column | Width | **768 to 779, use 775** (S13 768, S06 composer 768, S17 779, S18 779): the column is capped near 775 | n/a | O013, O006, O017, O018 | Obs3 (three Der) |
| LC-003 | Transcript column | Position | Centred in the panel: offset 6 or less in S13; margins 201 and 211 in the 1190 wide panel of S18 | n/a | O013, O018 | Obs2 |
| LC-004 | Transcript column | Width below the cap | In a chat area about 833 wide (S17, Bookmarks pane open) the column is about 779 wide with margins about 22 left and 28 right: the column fills the area minus about 25 on each side and reaches the cap. Narrower areas: unmeasured, to be measured in E9 (hypothesis: same 25 margins) | n/a | O017 | Der |
| LC-005 | Column and composer | Vertical layout | Header on top; transcript scrolls; composer pinned at the bottom with about 17 below it | n/a | O013 | Obs1 |
| LC-006 | Panel scrollbar | Width and place | About 5 to 7 wide at the right panel edge (S13 7, S18 5) | `--vscode-scrollbarSlider-background` | O013, O018 | Obs2 |
| LC-010 | Header row | Height | 35 to 37 (S13 35, S17 37, S18 36); use 36 | n/a | O013, O017, O018 | Obs3 |
| LC-011 | Header row | Bottom divider | 1 px, full panel width | `--vscode-panel-border` | O013 | Obs1 |
| LC-012 | Header content | Alignment | Title left edge equals the column left edge; the right group's last glyph edge equals the column right edge within 6 (S13, S18: new chat glyph centre 7 inside the column edge). With the Bookmarks pane open the header spans the whole panel instead: LC-025 | n/a | O013, O018 | Obs2 |
| LC-013 | Title | Type | 13 px, weight 600, one line, vertically centred | `--vscode-foreground` | O013 | Obs1 |
| LC-014 | Title | Overflow | Unmeasured (UM-03) | n/a | none | U |
| LC-015 | Diff pill | Height | **21 to 22** (S13 22, S17 20 to 22, S18 21.5; the S15 value 24 to 26 is an outlier of its uncertain scale) | n/a | O013, O015, O017, O018 | Obs3 |
| LC-016 | Diff pill | Box | Horizontal padding 5 to 6; border 1; radius 4 to 5 | border `--vscode-editorWidget-border` | O013, O015 | Obs2 |
| LC-017 | Diff pill | Text | 12 px regular; the added and removed figures are separated by about 8; the removed figure starts with a true minus sign, wider than a hyphen | n/a | O013, O015 | Obs2 |
| LC-018 | Diff pill | Colours | Added figure in the "added" role, removed figure in the "removed" role, both without fill | `--vscode-gitDecoration-addedResourceForeground`, `--vscode-gitDecoration-deletedResourceForeground` (estimate, see section 8) | O013, O015 | Obs2 |
| LC-019 | Header group | Gap pill to first button | 6 | n/a | O013 | Obs1 |
| LC-020 | Header buttons | Order and pitch | Left to right: bookmark, history, new chat; centres **30 apart** (S15: 54 / 1.8; S17: 50.5 / 1.68; S18: 51 / 1.68) | n/a | O013, O015, O017, O018 | Obs4 |
| LC-021 | Header buttons | Hover box | Square 26 to 28, radius 4 to 5, neutral fill | `--vscode-toolbar-hoverBackground` | O015 | Obs1 |
| LC-022 | Header buttons | Glyph | 16 | `--vscode-icon-foreground` | O013, O015 | Obs2 |
| LC-023 | Header buttons | States | Hover fill seen on the bookmark in S15. Toggled-on (pane open, S17): LC-026. Keyboard focus, pressed and disabled: our design, a 1 px focus outline, a darker fill when pressed, 40 % dimmed when disabled; F2, our design, re-check in E9 | `--vscode-focusBorder` for focus | O015, O017 | Obs1 + our design |
| LC-024 | Side bar variant header | Layout | View title bar holds history, new chat, maximise, close; title row below holds the title at the left, the pill and the bookmark at the right | n/a | W-004, W-006, W-007 | Doc |

Pill number format (observed values only): 357, 77 and 654 appear in full; 6.7 thousand appears as "6.7k". Thresholds are unmeasured (UM-04). Docs image W-006 shows a pill with only an added figure when nothing was removed; W-004 shows no pill in a session without edits.

## 4. Transcript (LC-030 to LC-044)

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-030 | Body text | Size and rhythm | 13 px, line pitch 21 to 22 | `--vscode-foreground` | O013, O004 | Obs2 (Der) |
| LC-031 | Paragraphs | Gap between blocks | 9 between ordinary paragraphs (S17, S18, a third value 9.5); 14 before a stand-alone bold lead-in line (S13, S18); 4 between list items (S18). The 0.1 value 13 was the lead-in case only | n/a | O013, O017, O018 | Obs3 |
| LC-032 | Bullet list | Indent | Marker 15 and text 25 from the column left | n/a | O013 | Obs1 |
| LC-033 | User bubble, one line | Box | Right edge at the column right edge; width hugs the text; height 34 to 36 (S13 34, S17 36, S18 35; use 35); padding 12 x 7 to 8; radius 10 to 12; slash-command text in monospace 12 to 13; a one-letter answer is 33 wide (S17) | fill `--vscode-editorWidget-background` | O013, O017, O018 | Obs3 |
| LC-034 | User bubble, wrapped | Size | One wrapped bubble measured about 648 wide; the width cap rule is unmeasured | same | O005 | Der |
| LC-035 | Attachment chips | Box | Thumbnail about 25 x 18; chip height 23; gap to the text about 8; label 12 px | `--vscode-descriptionForeground` | O005 | Der |
| LC-036 | Message time | Place and type | Under the bubble, right-aligned, 9 below it, 10 to 11 px muted | `--vscode-descriptionForeground` | O005 | Der |
| LC-037 | Rewind icon | Place | Glyph 16, centre about 16 to the left of the bubble edge and about 19 below the bubble top | `--vscode-icon-foreground` (dimmed at rest, brighter on hover: unmeasured) | O005 | Der |
| LC-038 | Vertical spacing | Between blocks | User bubble to next assistant block 5 to 10 (S18 5, S13 10 before a table); assistant block to next user bubble 38 | n/a | O013, O018 | Obs2 |
| LC-039 | Table | Box | Full column width; 1 px outer border with radius 8 to 10 and 1 px row dividers; cell padding **4 to 5 vertical and 10 to 12 horizontal** (0.1 said 10 to 12 vertical: that was a misreading); a two-line row is 51 to 52 high, a one-line row about 30; header row bold, 28 high when one line and 48 when two, with a 1 px divider below; single-line headers sit on the bottom of a taller header row; monospace chips inside cells. **Component pass: padding, row heights, column widths and chips are replaced by LC-267 to LC-271 (S22) and LC-287 to LC-289 (S27: width follows the content up to the column, row 29.5 / 50.5, vertical padding about 4)** | `--vscode-editorWidget-border` | O013, O017, O018 | Obs3 |
| LC-040 | Inline code | Box | Chip height 17 inside a 21.5 line; horizontal padding 4; radius 3 to 4; monospace 12 to 12.5; filled. **0.3: the text size follows LC-230 (OD-7, DV-P7); box geometry unchanged** | `--vscode-textCodeBlock-background` | O013, O004, O017, O018 | Obs4 |
| LC-041 | Section divider | Box | Wavy rule (amplitude 3 to 4) over the column width with a centred 12 px muted label, 10 clear on each side of the label | `--vscode-editorWidget-border`, label `--vscode-descriptionForeground` | O013 | Obs1 |
| LC-042 | Idle notice | Box | Left aligned at the column left; info glyph 14 and 12 px muted text; its centre is 35 below the divider centre | `--vscode-descriptionForeground` | O013 | Obs1 |
| LC-043 | Last item to composer | Gap | Last notice centre to composer top about 45 | n/a | O013 | Obs1 |
| LC-044 | Code block in a message | Box | Our design (the docs confirm code blocks exist and follow the editor chat font settings; no capture): 1 px border, radius 8, filled, padding 12, monospace 12 with line pitch 18 (**0.3: size and pitch follow LC-230 and LC-231**), copy icon at the top right on hover, language label at the top left in 10 px muted, horizontal scroll, no line numbers in messages (they appear in tool previews, W-006). F2, our design, re-check in E9 | `--vscode-editorWidget-border`, `--vscode-textCodeBlock-background` | W-003, W-006 | Doc + our design |

## 5. Tool timeline and working line (LC-050 to LC-060)

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-050 | Group header | Height | 28 (header centre to first row centre) | n/a | O001 | Der |
| LC-051 | Group header | Content | Status mark 8, text 13 px, chevron about 12 after the text with a gap of 6 | `--vscode-foreground` | O001, O003 | Der |
| LC-052 | Group header | Keyboard focus | 1 px outline, radius 7, about 5 outside the content horizontally, 30 high. **0.3: superseded by LC-200 (S19 measured: the outline lies on the column edges, 29 high, radius 5)** | `--vscode-focusBorder` | O003 | Der |
| LC-053 | Timeline | Rule and dots | 1 px rule; nested status dots 8; nested dot centre 16 to 17 right of the header mark centre | done `--vscode-charts-green`, running ring (activity role, section 8), failed `--vscode-errorForeground` | O001, O005 | Der |
| LC-054 | Tool row | Rhythm | Pitch 31; dot to tool name 13; tool name to description 6; tool name muted, description foreground | `--vscode-descriptionForeground` | O001, O003 | Der |
| LC-055 | Tool row | Right side | Result size or duration in muted 12 px, then a 12 px chevron, right-aligned to the group's right edge | `--vscode-descriptionForeground` | O001 | Der |
| LC-056 | Expanded input block | Box | Left edge on the tool-name text start; 1 px border; radius 5; padding 12; label row 12 px muted; body 13 px line 21; footer strip about 30 high with a 1 px top divider and monospace 12 px text. **0.3: padding measured on S19 is 11 horizontal and 6 vertical (LC-206); monospace size follows LC-230** | `--vscode-editorWidget-border`, `--vscode-editorWidget-background` | O001 | Der |
| LC-057 | Agent row | Content | Same pitch; label left, muted right side "tokens, tools, time" 12 px | `--vscode-descriptionForeground` | O001, O005 | Der |
| LC-058 | Collapse link | Place | Muted 13 px with a chevron, left edge on the header text start | `--vscode-textLink-foreground` or muted (not distinguishable) | O001, O004 | Der |
| LC-059 | Working line | Box | Three-dot mark 12 wide, 8 gap to a 13 px verb, 8 gap to a muted elapsed time; mark in the activity role | activity role | O001, O005 | Der |
| LC-060 | Stop hint (**withdrawn: deviation DV-C3, owner request 2026-12-22; the hint is not drawn, the Esc key and the Stop button remain**) | Box | Keycap about 26 x 17, 1 px border, radius 3, then the muted word "stop"; right-aligned at the column right edge | `--vscode-keybindingLabel-background`, `--vscode-keybindingLabel-border`, `--vscode-keybindingLabel-foreground` | O005 | Der |

## 6. Cards (LC-065 to LC-068, docs ratio only)

| ID | Element | Property | Value | Evidence | Conf |
|---|---|---|---|---|---|
| LC-065 | Permission card | Box | Inset about 15 from each panel edge; radius about 9; 1 px accent border; header 13 px weight 600 with the file name in monospace and a chevron at the right | W-007 | Doc |
| LC-066 | Permission card | Options | Four rows about 25 high; row number at the left; selected row filled with the primary-button role and radius 5; decline row shows an Esc hint at the right | W-007 | Doc |
| LC-067 | Permission card | Diff preview | Folder name and added count on one muted line; preview with plus-marked lines on an added-role tint, monospace 12 (**0.3: size follows LC-230**) | W-007 | Doc |
| LC-068 | Question card, plan review, error row | Box | Unmeasured (UM-09 to UM-11) | none | U |

## 7. Composer (LC-070 to LC-084)

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-070 | Box | Width and place | 768, same left and right edges as the transcript column | n/a | O013, O006 | Obs2 |
| LC-071 | Box | Height | 75 to 77 for one text line (S13 75, S18 77, S06 derived 70); 200 with an attachment chip and 3.5 text lines (S17). Growth cap: our design, 40 % of the panel height, then the text scrolls inside; F2, re-check in E9 | n/a | O013, O006, O017, O018 | Obs4 |
| LC-072 | Box | Border and fill | 1 px border, radius 7 to 8, input fill | `--vscode-input-background`, border `--vscode-input-border` | O013, O006 | Obs2 |
| LC-073 | Text row | Place | Left padding 12; text centre 22 below the box top; 13 px; placeholder muted | `--vscode-input-placeholderForeground` | O013, O006 | Obs2 |
| LC-074 | Footer row | Place | Height 26 (set by the send button); centre 13 to 18 above the box bottom (the two images differ) | n/a | O013, O006 | Obs2 |
| LC-075 | Add button | Place | Glyph 16, centre 19 from the box left edge | `--vscode-icon-foreground` | O013, O006 | Obs2 |
| LC-076 | Commands button | Place | Boxed glyph 14 to 16 square with radius 3, centre 47 from the box left edge | same | O013, O006 | Obs2 |
| LC-077 | Context ring | Place | Diameter 16 to 17, three quarters filled in the example, between the commands button and the agents chip | neutral `--vscode-descriptionForeground`, warn `--vscode-charts-orange`, critical `--vscode-errorForeground` | O011 | Der |
| LC-078 | Agents chip | Content | Animated mark and a count with a label, 12 px, in the activity role; gaps between footer chips 8 to 12 | activity role | O006, O011, O012 | Der |
| LC-079 | Model button | Content | 12 px; model name in foreground, effort in muted, 5 apart | `--vscode-foreground`, `--vscode-descriptionForeground` | O006, O013 | Obs2 |
| LC-080 | Right group | Order | Clock glyph 16 with optional muted minutes text, then mode (glyph 14 to 16 and a 12 px label), then send or stop | mode text uses the danger role in bypass | O006, O013 | Obs2 |
| LC-081 | Send and stop | Box | 26 x 26, radius 6, right inset 6, bottom inset 5 | n/a | O013, O006 | Obs2 |
| LC-082 | Stop | Fill | Solid in the mode accent (danger in bypass), white square glyph about 12 | `--vscode-errorForeground` in bypass | O006 | Der |
| LC-083 | Send | Fill | Disabled: pale tint, arrow-up glyph 14 (S13). Enabled (text typed, S17): solid fill in the mode accent (danger in bypass) with a white arrow-up, same 26 x 26 box. Hover: our design, 10 % brighter | `--vscode-button-background` for enabled (estimate) | O013, O017 | Obs2 |
| LC-084 | Box | Border by mode | Danger colour in bypass (S06, S13, S18); accent colour in auto (docs image); in S17 the border looks neutral although bypass is active (contradiction C-04, cause unknown). Our rule: danger in bypass, accent in auto, neutral in the other modes; F2, our design, re-check in E9. **0.3: superseded by LC-217: S19 and S20 show the same mode with a neutral border without focus and a danger border with focus, so the contradiction C-04 is explained by focus** | `--vscode-inputValidation-errorBorder`, `--vscode-focusBorder` | O006, O013, O017, O018, W-005 | Obs3 (one contradicting) |

## 8. Command menu (LC-090 to LC-100)

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-090 | Popover | Box | Width about 612, height about 447 at its cap, radius 8, 1 px border; position against the composer unmeasured (UM-17) | `--vscode-quickInput-background`, `--vscode-widget-border` | O007 | Der |
| LC-091 | Filter row | Box | Height 36; 13 px muted placeholder; 1 px divider below | `--vscode-input-placeholderForeground` | O007 | Der |
| LC-092 | Rows | Box | Height 28; label 13 px; left padding 12 | `--vscode-foreground` | O007 to O010 | Der |
| LC-093 | Hint column | Place | Hints start about 143 from the popover left edge, aligned in every row; 12 px muted | `--vscode-descriptionForeground` | O007, O008 | Der |
| LC-094 | Right controls | Place | Values, switches and slider end about 19 from the popover right edge | n/a | O007, O008 | Der |
| LC-095 | Sections | Box | Header 26 high, 12 px muted, left padding 12; separator 1 px inset 12; row centre to separator 20, separator to next header centre 17.5 | `--vscode-menu-separatorBackground` | O007, O008 | Der |
| LC-096 | Switch | Box | 32 x 18, thumb 14, fully rounded; on = primary role fill, off = outlined neutral | `--vscode-button-background` (on, estimate) | O007, O008 | Der |
| LC-097 | Effort slider | Box | Track 77 x 18 with five dots and a 16 round thumb | same | O007 | Der |
| LC-098 | Row states | Box | Hover: filled band inset about 6 each side, radius about 4. Keyboard focus: 1 px outline on the same band | `--vscode-list-hoverBackground`, `--vscode-focusBorder` | O007, O008, O009 | Der |
| LC-099 | Scrollbar | Box | About 5 wide in the right gutter; visible when the list scrolls | `--vscode-scrollbarSlider-background` | O010 | Der |
| LC-100 | Version line | Place | Right-aligned, 12 px muted, 9 below the last row, 19 inset | `--vscode-descriptionForeground` | O010 | Der |

## 9. History popover (LC-105 to LC-107, docs ratio)

The docs image shows the popover in a narrow side bar variant. The yellow outlines in it are annotations.

| ID | Element | Value | Evidence | Conf |
|---|---|---|---|---|
| LC-105 | Popover | Opens under the title row, about 92 % of the panel width (margin about 4 % each side), radius about 9, 1 px border, overlapping the transcript | W-004 | Doc |
| LC-106 | Search row | Height about 41; search glyph at the left; 1 px divider below | W-004 | Doc |
| LC-107 | Session rows | Height about 35; title left, relative time right in muted; the hovered or selected row has a neutral fill with radius about 5 | W-004 | Doc |

## 10. Reference Sessions view (LC-110 to LC-114, adjacent surface, scale 1)

| ID | Element | Value | Evidence | Conf |
|---|---|---|---|---|
| LC-110 | View | Width 300 | O013 | Obs1 |
| LC-111 | View header | Height 32; two 16 glyph actions at the right, about 27 apart | O013 | Obs1 |
| LC-112 | Toolbar row | Height 33; filter and search glyphs at the right, 26 apart | O013 | Obs1 |
| LC-113 | Stats block | Row pitch 22; labels muted at 17 inset from the left, values right-aligned at 17 inset; a 1 px divider above the block | O013 | Obs1 |
| LC-114 | Account row | Chevron and label at the left, details link at the right, one 22 px row at the bottom | O013 | Obs1 |

## 11. Colour roles (theme variables only, estimated by eye, not sampled)

| Role | Variable | Note |
|---|---|---|
| Panel background | `--vscode-editor-background` (editor tab). Side bar placement: `--vscode-sideBar-background` is **unobserved** | UM-28 |
| Activity accent (working mark, agents chip, running ring, stop fill outside bypass) | Reference uses a warm orange. Familiar uses `--vscode-progressBar-background` (deviation DV-P1) | Position and size stay 1:1 |
| Danger (bypass border, bypass mode text, stop fill in bypass) | `--vscode-errorForeground`, border `--vscode-inputValidation-errorBorder` | |
| Added and removed text | `--vscode-gitDecoration-addedResourceForeground`, `--vscode-gitDecoration-deletedResourceForeground` | `--vscode-charts-green` and `--vscode-charts-red` are the alternative; pick after a colour sample |
| Link | `--vscode-textLink-foreground` | |
| Inline code and code fill | `--vscode-textCodeBlock-background` | |
| User bubble, expanded input block fill | `--vscode-editorWidget-background` | |
| Borders | `--vscode-editorWidget-border`, `--vscode-widget-border`, `--vscode-panel-border` | |
| Menu fill and hover | `--vscode-quickInput-background`, `--vscode-list-hoverBackground` | |

## 12. Hover and focus states observed

| Element | State | Observation |
|---|---|---|
| Group header | Keyboard focus | 1 px focus outline, rounded, around the whole header row (O003) |
| Menu row | Hover | Filled band (O007, "workflows" row) |
| Menu row | Keyboard focus | 1 px outline band (O008, O009, O010) |
| Header bookmark | Hover or toggled | Neutral filled square (O015); cause unknown |
| Rewind icon | At rest | Present and muted (O005); hover appearance unmeasured |
| All other elements | Hover, focus, pressed, disabled | Unmeasured |

## 13. Unmeasured register (30 items, UM-01 to UM-30) and counts

UM-01 header button keyboard focus; UM-02 bookmark toggled-on look; UM-03 title overflow; UM-04 pill thresholds and 10k-plus rounding; UM-05 pill with zero added and some removed; UM-06 column margins below 800 px; UM-07 code block box; UM-08 table header row and exact cell padding; UM-09 question card; UM-10 plan review card; UM-11 error row; UM-12 send enabled and hover; UM-13 queue-plus-stop layout; UM-14 composer attachment chips; UM-15 text row growth cap and inner scroll; UM-16 footer overflow at narrow width; UM-17 menu position and height rule; UM-18 menu at narrow width; UM-19 empty state; UM-20 loading state; UM-21 offline state; UM-22 thinking row; UM-23 mode menu and model picker boxes; UM-24 at-mention menu box; UM-25 tool row hover and response action row box; UM-26 scroll-to-bottom button box; UM-27 side bar variant exact values (docs ratio only); UM-28 side bar placement colours and light versus dark differences; UM-29 rewind choices box; UM-30 Sessions view row height.

| Count | Value |
|---|---|
| Layout rows (LC) | **115** (0.1: 85 = 6 frame, 15 header, 15 transcript, 11 tool and working, 4 cards, 15 composer, 11 menu, 3 history, 5 Sessions view; 0.2 adds 30 in section 14: 3 header, 5 transcript, 2 tool rows, 3 composer, 7 Bookmarks pane, 4 Changes view, 5 tool-call presentation from S18, 1 add-folder button) |
| Rows at confidence U | 2 (LC-014 title overflow, LC-068 question card, plan card and error row; the other three of 0.1 are resolved or specified as our design) |
| Unmeasured register items | 30 in 0.1. Closed in 0.2 by S16, S17: UM-02, 08, 12, 14, 26 (5); specified as our design, re-check in E9: UM-01, 07, 11, 13, 15, 16, 19, 20, 21 (9). **16 remain**, all "to be measured in E9" |
| Width matrix cells unmeasured | 31 of 32 (1 hypothesis) |
| Rows derived through a scale factor | 0.1: 29 pure Der (LC-034 to 037, 050 to 060, 077, 078, 082, 090 to 100) plus 2 mixed (LC-002, LC-030). 0.2: every new row in section 14 except LC-150, plus LC-004 and the rewritten rows; the rest rests on S13 at the assumed scale 1 |

Every element with an inventory row has either an LC row or an UM entry. Elements in section 2 of the inventory that have no layout row are covered by UM items: SI-TRN-13, 17 to 23, SI-CRD-02 to 07, 09 to 11 (UM-09 to UM-11, UM-25, UM-26), SI-CMP-15, 19 (UM-13, UM-14), SI-MNU-11 to 14 (UM-23, UM-24, UM-29), SI-PLC (chrome of VS Code, out of scope), SI-SES-04, 05, 08, 09 (UM-30), SI-EMP (UM-19 to UM-21).

## 14. Rows added in 0.2 (S16, S17, S18 and the add-folder addition)

Scale as in section 1 (1.68 displayed px per CSS px, +/- 3 %). Values are CSS px.

### 14.1 Header with the Bookmarks pane open

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-025 | Header, pane open | Layout | The header spans the whole panel: title left edge 11 from the panel left, last glyph centre 28 from the panel right edge, bottom divider across the full width. Without the pane (S13, S18) the content aligns to the column (LC-012). Our rule: no pane means column-aligned; pane open means full width with 11 and 12 insets; F2, our design, re-check in E9 | n/a | O017, O018 | Obs1 + our design |
| LC-026 | Bookmark button, toggled on | Box | 28 x 28, radius 5, neutral fill brighter than the hover fill; glyph 16, solid white in the reference. Codicons have no solid bookmark (DV-P5): our toggled state is the outline glyph in the accent colour on the same fill | `--vscode-toolbar-activeBackground` | O017 | Der |
| LC-027 | Diff pill (S17, S18) | Box | 68 wide for the shape "+589 −77" and 76 wide for "+925 −5.5k"; height 20 to 22; padding 5; the figures abbreviate independently | as LC-015 to LC-018 | O017, O018 | Der |

### 14.2 Transcript items

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-045 | Long user message | Box | Clamped to two lines with an ellipsis; a chevron-down glyph 14 at the right end, 18 from the bubble's right edge, on the second line; bubble about 661 wide in an 833 area, 57 high; padding 11 horizontal, 7 vertical. **Component pass: S23 to S25 show this is the stuck (sticky) prompt; in its own place in the flow the same message is shown whole: see LC-263 to LC-266** | `--vscode-editorWidget-background` | O017 | Der |
| LC-046 | One-letter answer | Box | 33 wide, 36 high, padding 12 | same | O017 | Der |
| LC-047 | Blockquote | Box | Bar 2 to 3 wide at the column left edge; text indented 12 from the bar; text a little dimmer than body; 13 px | `--vscode-textBlockQuote-border` | O017 | Der |
| LC-048 | Response action row | Box | **0.5: its centre 26 below the last text line centre (S21, full window; the 18.5 of S17 was a misreading of a cropped capture); the first glyph's centre 6.5 to 8 from the column left, the second 25 after it; the hour of the time has no leading zero (FC-TRN-42).** Old text, kept for the rest of the row: its centre 18.5 below the last text line centre; copy then bookmark glyphs 14 to 16, centres 25 apart, the first glyph's left edge on the column left edge; the bookmark glyph is solid when the response is bookmarked; time at the column right edge on the same row, 12 px muted | `--vscode-icon-foreground`, `--vscode-descriptionForeground` | O017 | Der |
| LC-049 | Scroll-to-bottom button | Box | Circle 29 with a 1 px border and the panel fill, arrow-down glyph 16; centred horizontally on the column; its bottom edge 9 above the composer top; floats over the transcript | `--vscode-editorWidget-border` | O017 | Der |

### 14.3 Tool rows, general

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-061 | Group header suffix | Marks | After the sentence a middle dot and a count: "blocked" in the warning colour with a filled amber mark 7 across; "stopped" in muted with a hollow ring 7 across (1 px stroke); chevron after | `--vscode-editorWarning-foreground`, `--vscode-descriptionForeground` | O017 | Der |
| LC-062 | Group header mark | Position | Mark centre 7 from the column left; text starts 14 further right; the group sits directly in the column, no card | n/a | O017, O018 | Der |

### 14.4 Composer

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-085 | Attachment chip | Box | 92 x 24 for a thumbnail with a label and a cross; thumbnail 24 x 21, label 12 px, cross 12; radius 4 to 5; inset 12 from the left and 11.5 from the top | `--vscode-editorWidget-background` | O017 | Der |
| LC-086 | Multi-line text | Place | First text line centre 25 below the chip bottom; line pitch 21; left 12; blank lines kept | n/a | O017 | Der |
| LC-087 | Footer positions | Reproduced | From the box left: add centre 18.5 to 19, commands centre 47 to 48, agents mark centre 75, model text starts 147 to 148; from the box right: clock glyph centre 212 to 215; send or stop 26 x 26 with right inset 5.4 to 6 and bottom inset 5.4 to 6 | n/a | O006, O013, O017, O018 | Obs4 (agree within 3) |

### 14.5 Bookmarks pane (S17)

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-120 | Pane frame | Box | Width 362 (+/- 8) at the right of the panel, full height under the header, 1 px left border; the chat area keeps the rest (833) | `--vscode-panel-border` | O017 | Der |
| LC-121 | Pane header | Box | Height 30; bookmark glyph 16 centred 25 from the pane left; title 13 px weight 600 starting 39 from the pane left; close glyph 16 centred 28 from the pane right, on the same vertical line as the header's new chat glyph | `--vscode-foreground` | O017 | Der |
| LC-122 | List rows | Box | Pitch 32; each row box 27 high and 339 wide (inset 9.5 left, 13 right); text 13 px, one line with an ellipsis; relative time right-aligned, muted, 7 inside the row | `--vscode-descriptionForeground` | O017 | Der |
| LC-123 | Selected row | Box | 1 px focus-coloured border, radius 4 to 5, on the whole row box | `--vscode-focusBorder` | O017 | Der |
| LC-124 | Divider and actions | Box | 1 px divider 13 below the last row; under it a "show in chat" button 111 x 24 (1 px border, radius 4 to 5, 13 px text) at inset 17 from the left; a solid bookmark glyph 16 centred 28 from the right edge on the button's centre line | `--vscode-widget-border` | O017 | Der |
| LC-125 | Detail text | Box | Starts 17 from the pane left, about 325 wide, 13 px, line pitch 21, same paragraph, quote and table styles as the transcript (table columns wrap); scrolls on its own with a 5 wide scrollbar | n/a | O017 | Der |
| LC-126 | List region height | Rule | Three rows seen with no inner scroll; more rows: our design, up to 5 rows (160 high) then the list scrolls inside while the detail keeps the rest; F2, re-check in E9 | n/a | O017 | Obs1 + our design |

### 14.6 Changes view (S16, host editor)

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-130 | Tab | Look | One tab among the chat tabs, in italic (preview style), with a diff-document icon and a close cross when active; label is a fixed word, the session name and the file count in brackets | n/a | O016 | Obs1 |
| LC-131 | File section header | Box | Height 31; chevron-down glyph 14 at 8 from the left, file-type icon 16, file name 13 px, muted folder 12 px, status letter (A in the added role) after the folder, an action icon 17 from the right end; stays visible while its section scrolls | `--vscode-gitDecoration-addedResourceForeground` | O016 | Der |
| LC-132 | File list | Box | About 265 wide at the right of the diff with a 1 px left border; row pitch 22.4; row: icon 16, name 13 px, muted folder truncated with an ellipsis, status letter right-aligned 12 from the edge; selected row filled | `--vscode-list-activeSelectionBackground` | O016 | Der |
| LC-133 | Toolbar | Place | At the right end of the tab strip: refresh (dim when idle), previous change, next change, layout toggle, split, view-mode dropdown, more; provided by the host editor | n/a | O016 | Obs1 |

### 14.7 Tool-call presentation (S18, owner: must match; tolerance 2 px)

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-140 | Group header | Box | Header centre to first row centre 27.4 (S01 28); status ring 8 across with the centre 7 from the column left; text 13 px starts 20 from the column left; chevron-right glyph 12 placed 10 after the text | ring in the activity role, text `--vscode-foreground` | O018, O001 | Obs2 |
| LC-141 | Timeline rule | Line | 1 px muted vertical rule from under the header ring down the left side of the rows, on the ring's centre line (7 from the column left); faint | `--vscode-editorWidget-border` | O018, O001 | Obs2 |
| LC-142 | Agent row | Box | Row pitch 25.6 (S18), 27.5 (S01); running mark: a filled disc with a lighter halo, 12 across, centre 22.6 from the column left (16 right of the ring centre); title starts 36 from the column left (14 after the mark centre), 13 px, one line, cut with an ellipsis; at the right: tokens (k, one decimal), tools (singular for one), elapsed, joined by a middle dot with spaces, 12 px muted, the right edge on the column right edge, never cut; the title gives way to the meta. Tool rows keep the pitch 31 of LC-054. **0.5: a figure that is absent for a row is left out together with its dot (S21: one row showed tools and elapsed only); a zero or a placeholder is never drawn. Elapsed shows seconds alone below one minute and minutes with seconds above** | activity role for the mark; `--vscode-descriptionForeground` for the meta | O018, O001, O005 | Obs2 |
| LC-143 | Group spacing | Gaps | Last paragraph line centre to header centre 43.5; header centre to first row centre 27.4; last row centre to the working line centre 29.8 | n/a | O018 | Der |
| LC-144 | Working line | Box | Three-dot mark 12.5 wide with its left edge on the column left edge; 8 to the verb (13 px, foreground); 7 to the elapsed time (muted); the mark is animated, in the activity role | activity role | O018, O001, O005 | Obs3 |

### 14.8 Add-folder button (our addition, owner request OD-5)

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-150 | Add-folder button | Box and place | Same box as the other header buttons (26 to 28 square, glyph 16). **Component pass (Q-21 option C, built on fix/header 62a2061): order from the left: add-folder, diff pill, bookmark, history, new chat; the add-folder centre is 18 from the pill's left edge; bookmark, history and new chat keep the reference positions (pill right edge to the bookmark centre 18.3, pitch 30, last glyph centre 6.7 inside the column edge); with the pill hidden the add-folder keeps the 30 pitch to the bookmark.** Superseded text: add-folder between history and new chat, shifting three controls 30 left. Tooltip drawn by the host | `--vscode-icon-foreground` | OD-5 | Our design, F2, re-check in E9 |

## 15. Added in 0.3

Values are CSS px. Roles are theme variables of 0.2 section 11; no colour is sampled.

### 15.1 Scale of S19 and S20 (OBS-PNL-019, 020)

Both images are 2137 x 1575 original, shown at 2000 x 1474 (factor 1.07 back to original). The column spans 1296 displayed px (x 357 to 1653) and the cap of the column is 775 CSS px (LC-002), which gives **1.67 displayed px per CSS px**. Three independent anchors agree within 1 %: the header button pitch (50.5 displayed against 30 CSS: 1.68), the body line pitch (35 against 21: 1.67) and the user bubble height (60 against 35.7: 1.68). Used here: **1.68 displayed px per CSS px, +/- 3 %, reading accuracy +/- 1.5 displayed (about 1 CSS)**. This is the scale of S16 to S18 (LC section 1), so the values compare directly with LC-140 to LC-144. Row labels, file names and text content in the images are the owner's own session text and are not reproduced.

### 15.2 S19 and S20, measured (owner: must match, tolerance 2 px, except the code text size and pitch, DV-P7)

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-200 | Finished group header, in keyboard focus | Box | The outline lies on the column edges: 772 wide, **29 high** (48 displayed), 1 px, radius 5. Leading mark: filled disc 7 across (12 displayed), centre 7 from the column left. Sentence starts 20 from the column left, 13 px. After the sentence, 4 apart (one space), the added figure then the removed figure, 5 apart, then " · " and the blocked count in the warning role, then a chevron-down glyph 12, 6 after. This replaces LC-052 (derived from a docs image) | outline `--vscode-focusBorder`; figures `--vscode-gitDecoration-addedResourceForeground` and `--vscode-gitDecoration-deletedResourceForeground`; blocked count `--vscode-editorWarning-foreground` | O019 | Obs1 (Der) |
| LC-201 | Group, vertical rhythm | Gaps | Header centre to first row centre **31.0** (52 displayed) for a finished open group; 27.4 while running (LC-140). User bubble bottom to the header box top 19.6 (33 displayed) | n/a | O019, O018 | Obs2 |
| LC-202 | Timeline rule | Line | 1 px faint vertical rule on the header mark's centre line (7 from the column left), from the header box bottom to the last nested row | `--vscode-editorWidget-border` | O019 | Obs1 (agrees with LC-141) |
| LC-203 | Nested tool row | Box | Pitch 31.0 (459 to 511 displayed: 52). Status dot 8 across (13 displayed), centre **22.6** from the column left. Tool-kind label starts **36.3** from the column left (dot centre to label start 13.7), 13 px, muted. The description starts **7.5** after the label's end (12 to 13 displayed; LC-054 said 6), 13 px, foreground. Right meta 12 px muted; its text ends 9 before the chevron centre; the chevron centre is 4 inside the column right edge; glyph box 12, stroke about 6 wide and 10 high. Meta words seen: a line count ("2 lines"), a state word ("Queued") | label and meta `--vscode-descriptionForeground`; description `--vscode-foreground` | O019 | Obs1 (Der) |
| LC-204 | Status dot colours | Roles | Done: green role. Blocked or awaiting: warning role. Thinking: neutral muted. The group's own leading mark takes the warning role while any row in it is blocked; running keeps the activity role (LC-140) | `--vscode-charts-green`, `--vscode-editorWarning-foreground`, `--vscode-descriptionForeground` | O019 | Obs1 |
| LC-205 | Row with a path | Placement | A file row shows the file name as a link (link role) after the kind label and, in muted text, a line range in brackets. The full path is muted 13 px and sits on the row line, 9.5 after the link, when it fits before the meta (edit rows, S20; clear space of 57 before the meta); otherwise on its own line under the row, left edge on the label start, 20.8 below the row text centre (read rows). The row then takes 51.2 pitch (31.0 plus 20.2) instead of 31.0. Very long paths: unobserved, our design: cut in the middle with an ellipsis | link `--vscode-textLink-foreground` | O019, O020 | Obs2 (placement rule inferred) |
| LC-206 | Message body block (send-message row) | Box | Left edge on the label start (36.3), right edge on the column right edge (735 wide), 1 px border, radius 6, filled. Padding **11 horizontal, 6 vertical**. First line "To {recipient}" muted, then the message text, both 13 px, pitch 21; a 4-line body is 96 high. Box top 17.9 below its row's centre; box bottom to the next row centre 25. The meta of that row is a state word with a chevron-right (the body is a preview that is always shown) | `--vscode-editorWidget-border`, `--vscode-editorWidget-background` | O019 | Obs1 (Der) |
| LC-207 | Command block | Box | Same outer box as LC-206, two bands. Command band: prompt glyph "$" muted at 11 from the box left; command text starts 14.3 after it (two monospace characters); program names in bold weight; a wrapped line starts on the same text column with a continuation glyph under the prompt; padding 6.5 vertical, 11 horizontal. In the reference the command text is monospace 12 with line pitch 18 (two lines 48.8 high); ours follows LC-230 and LC-231 (DV-P7) | `--vscode-textCodeBlock-background` | O019 | Obs1 (Der) |
| LC-208 | Hook output band | Box | Under the command band inside the same box, a lighter band: padding 11 x 6.5; a bold label then the text, 13 px proportional, **line pitch 19** (32 displayed); a last muted line names the hook event. Band top is a 1 px change of fill, no rule | `--vscode-editorWidget-background` | O019 | Obs1 (Der) |
| LC-209 | Blocked badge | Box | Replaces the meta and chevron of a blocked row: a pill **58 wide, 15.5 high** (98 x 26 displayed), fully rounded, fill the warning role at about 20 % opacity, text 12 px in the warning role, horizontal padding 6.3, right edge on the column right edge, centred on the row's centre line | `--vscode-editorWarning-foreground` | O019 | Obs1 (Der) |
| LC-210 | Edit row | Content | Dot, label, file link, path on the row line (LC-205), and the meta: added figure and removed figure 12 px (5 apart; the removed one has the true minus), then chevron-down while the diff is open; a row with only additions shows only the added figure. Row centre to the snippet box top 17.3; box bottom to the next row centre 25.6 | roles as LC-200 | O020 | Obs1 (Der) |
| LC-211 | Row hover action | Box | On one edit row (hovered, assumed) an icon button sits left of the meta, its centre 51 from the column right edge, glyph 16 in a box about 22. It is the show-in-editor action. Only seen once | `--vscode-icon-foreground` | O020 | Obs1 |
| LC-212 | Diff snippet | Box | Left edge on the label start, right edge on the column right edge, 1 px border, radius 5, filled. Padding 5.5 top, 6.5 bottom. Row backgrounds run edge to edge inside the border. In the reference: monospace 14, **row pitch 21**, a wrapped changed line adds a line of 21. Ours follows LC-230 to LC-232 (DV-P7): the pitch is 16 | `--vscode-editorWidget-border`, `--vscode-textCodeBlock-background` | O020 | Obs1 (Der) |
| LC-213 | Diff gutter | Columns | Measured at 14 px (character advance 8.45, 0.60 em): line number starts 10.7 from the box left, left-aligned, muted, four characters wide (ends 43.5); the marker (minus or plus) is centred 56.5 from the box left; code text starts **69.6**, on the same column for context lines and a wrapped line is indented 2 characters further. Expressed in characters so it scales with the size of LC-230: padding 10.7, number field 4 characters, then 3.1 characters to the code start | `--vscode-editorLineNumber-foreground` | O020 | Obs1 (Der) |
| LC-214 | Diff row looks | Tints | Added line: green tint over the whole row; removed line: red tint; unchanged line: none. Inside a changed line the changed words have a stronger tint of the same hue (word-level highlight). A changed line wraps onto a second line; an unchanged line stays on one line and is cut with an ellipsis at the right edge. A removed line shows its old number and the marker minus; an added line its new number and plus. Syntax colours of the code text follow the editor theme (DV-M2) | `--vscode-diffEditor-insertedLineBackground`, `--vscode-diffEditor-removedLineBackground`, `--vscode-diffEditor-insertedTextBackground`, `--vscode-diffEditor-removedTextBackground` | O020 | Obs1 |
| LC-215 | Thinking row | Box | Neutral dot as LC-203, then the muted text "Thought for {time}" starting on the label start (36.3), 13 px; no kind label, no meta, no chevron | `--vscode-descriptionForeground` | O019 | Obs1 |
| LC-216 | Scroll-to-bottom button | Marker | Circle 27 (29 in LC-049, within reading error), centred on the column, 10 above the composer top. A new-content dot 7 across on its upper right edge, centre 10.7 right of and 10 above the circle's centre, in the activity role | activity role (`--vscode-progressBar-background`) | O019, O020 | Obs2 |
| LC-217 | Composer border in bypass | Rule | S19: border neutral, box without focus (placeholder shown, no caret). S20: danger-coloured border with a caret in the box. The mode label and the stop fill are danger-coloured in both. Rule: **in bypass the border is danger-coloured while the box has focus and neutral otherwise**; auto follows the same focus rule with the accent colour (our extension of the rule; unobserved); other modes are neutral. The captures differ only in focus as far as can be seen; hover cannot be excluded | `--vscode-inputValidation-errorBorder`, `--vscode-focusBorder` | O019, O020 | Obs2 |
| LC-218 | Agents chip, one agent | Label | "1 agent" (singular) with the animated mark; plural "{n} agents" | activity role | O019, O020 | Obs2 |
| LC-219 | Pill with thousands | Box | "+616 −26k": 71 wide, 22.6 high (119 x 38 displayed). A removed figure of tens of thousands shows whole thousands without a decimal, which matches the rule of FC-HDR-03 | as LC-015 to LC-018 | O019, O020 | Obs2 |

### 15.3 Code surfaces: size and pitch (owner decision OD-7, deviation DV-P7)

The owner finds the code-change snippets too large and wants them to look smaller than normal chat text by visual size, not by the font-size number (a monospace font at the same number looks larger). The reference draws diff snippets at 14 px (character advance 8.45, measured in S20), command blocks at 12 px (advance 7.17, measured in S19 over a 91-character command) and body text at 13 px: its code looks 11 % taller than body text in snippets, and 5 % shorter in command blocks. This section replaces those sizes in our product.

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-230 | Every code surface | Size rule | The rendered **x-height of code text is 0.85 to 0.90 of the x-height of body text** (target 0.875; the test accepts 0.83 to 0.92). Body text is the 13 px proportional text of LC-030. The contract fixes this ratio, not a font-size number: it must hold on the editor's monospace font whatever it is | n/a | OD-7, O019, O020 | Owner decision |
| LC-231 | Every code surface | Line pitch | Code line pitch is at most **0.80 of the body line pitch** (21): **16**, with 15 to 17 accepted. This applies to diff rows, command lines, code block lines, previews and the verbatim input block. Row heights equal the pitch; paddings stay as measured (11 horizontal, 6 vertical) | n/a | OD-7 | Owner decision |
| LC-232 | Surfaces covered | List | Diff snippets in tool rows (P2-141); command blocks (P2-138); write previews (P2-046); the expanded input block text (LC-056); code blocks in messages (LC-044); inline code chips (LC-040, same chip geometry); the permission card diff preview (LC-067); the verbatim input block (LC-179); the side question and bookmark detail text, which inherit the transcript styles. **Exempt**: the changes tab and any surface the host editor draws; the escape chips (fixed 10 px); proportional text in the hook band and message body | n/a | OD-7 | Owner decision |
| LC-233 | Starting calibration | Sizes | Starting points only, **[UNVERIFIED]** (font metrics from memory, not measured by me): about 11 px for monospace fonts with an x-height near 0.54 em (the common Linux and macOS defaults), about 12 px for fonts near 0.49 em (the common Windows default). A single number cannot hold the ratio on every platform or for a user-chosen font, which is why LC-230 fixes the ratio. How the ratio is held (sizing by x-height, or one size per detected font) is the build side's choice; the test of LC-234 decides | n/a | OD-7 | Our design |
| LC-234 | Test method | Measure | In a webview test: render the lowercase letter x once in a body paragraph and once in each surface of LC-232, with the editor's default monospace font and with three other monospace fonts whose x-heights differ (one small, one large); read the ink box height of each glyph from the rendered text metrics at device pixel ratios 1 and 2; the code to body ratio must be within 0.83 to 0.92 in every pairing. Read the heights of consecutive rows in a diff snippet and in a command block; each must be 15 to 17 and at most 0.80 of a body line pitch. A failing pairing fails the test; the table of LC-233 is never used as a test oracle | n/a | OD-7 | Our design |
| LC-235 | Gutter and wrap | Scale | Gutter widths are in characters (LC-213) so they follow the smaller size; a wrapped changed line keeps its 2-character indent; unchanged lines stay one line with an ellipsis | n/a | O020, OD-7 | Obs1 + our design |

### 15.4 Our own 0.3 designs (no reference capture; fidelity "ours")

Tokens are those of 0.2: rows 28, popover radius 8 with a 1 px border (LC-090), padding 11 to 12, text 13 and 12 px, header buttons 26 (LC-021), link role, danger and warning roles of section 11.

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-160 | Side question popup | Frame | Width the smaller of 520 and the panel width minus 32; at most 70 % of the panel height; radius 8; 1 px border; centred horizontally and vertically over the panel; no scrim; above the composer and the waiting bar; shadow in the widget shadow role | `--vscode-quickInput-background`, `--vscode-widget-border`, `--vscode-widget-shadow` | FC-SQ-08 | Ours |
| LC-161 | Popup title row | Box | Height 36; title 13 px weight 600 at 12 from the left; at the right the Clear and close buttons, 26 x 26, glyph 16, 4 apart, 6 from the right edge; 1 px divider below | `--vscode-foreground`, `--vscode-icon-foreground` | FC-SQ-07 | Ours |
| LC-162 | Popup body | Box | One scroller, padding 12, scrollbar as LC-006. Question 13 px weight 600; answer 13 px pitch 21 in the transcript's text styles, 6 below the question; 16 between exchanges. Earlier exchanges at 60 % opacity, each question a 28 high button with a list hover band, radius 4; the older-count line 12 px muted centred, 8 above the first earlier exchange | `--vscode-list-hoverBackground` | FC-SQ-03 | Ours |
| LC-163 | Answer note row | Box | 8 below the answer: the note 12 px muted at the left, the copy button 26 x 26 at the right on the same line | `--vscode-descriptionForeground` | FC-SQ-05 | Ours |
| LC-164 | Question field row | Box | Pinned at the popup bottom; height 44; 1 px divider above; padding 8; field 28 high, radius 4, 13 px, input fill and border, placeholder muted; Ask button 28 high, 52 wide, radius 4, primary fill, 8 from the field; disabled 40 % | `--vscode-input-background`, `--vscode-input-border`, `--vscode-button-background` | FC-SQ-04 | Ours |
| LC-165 | Asking state | Box | The three-dot mark of LC-144 (12 wide, activity role) at the body padding, then "Answering…" 12 px muted, 8 apart | activity role | FC-SQ-05 | Ours |
| LC-166 | Empty state | Box | One sentence 13 px muted; below it three example buttons 28 high, radius 4, 1 px border, padding 12, 6 apart, 13 px; activating one fills the field | `--vscode-widget-border` | FC-SQ-05 | Ours |
| LC-167 | Error and offline | Box | Error row as FC-CRD-08 (error glyph 14, sentence 13, Retry as a link, disabled look while unreachable). Offline or read-only: a reason line 12 px muted, 28 high, padding 12, above the field row, the field disabled at 40 % | `--vscode-errorForeground` | FC-SQ-05 | Ours |
| LC-168 | Clear undo bar | Box | 28 high inside the popup above the field row, filled, 12 px text, Undo as a link role 12 from the right; shown 8 seconds | `--vscode-editorWidget-background`, `--vscode-textLink-foreground` | FC-SQ-07 | Ours |
| LC-170 | Bookmarks scope toggle | Box | A 36 high row under the pane header; the control 24 high and 339 wide (inset 9.5 left, 13 right), two equal segments, 1 px border, radius 4, 12 px text; the chosen segment filled and in foreground colour, the other muted; keyboard focus outline 1 px. The list of LC-122 starts below it | `--vscode-widget-border`, `--vscode-toolbar-activeBackground` | FC-BMK-12 | Ours |
| LC-171 | All-sessions row | Box | Two lines: 13 px text with ellipsis, then 12 px muted "{title} · {time}" (the title shortens first); row box 44 high on a 48 pitch with the inset and selected border of LC-122 and LC-123; the list region stops at 4 rows (192 high) then scrolls | `--vscode-descriptionForeground`, `--vscode-focusBorder` | FC-BMK-12 | Ours |
| LC-172 | Gone rows | Look | Reply gone: first line muted, second line kept; session gone: both lines muted and the row is not a pointer target | muted role | FC-BMK-15 | Ours |
| LC-173 | Pane undo bar | Box | 28 high at the pane bottom, 1 px top divider, 12 px text, Undo as a link at 13 from the right; shown 8 seconds | as LC-168 | FC-BMK-14 | Ours |
| LC-174 | Empty with button | Box | Heading 13 px muted centred in the list region, the hint line under it, then the button "Show all sessions": 24 high, padding 10, 1 px border, radius 4, 12 below | `--vscode-widget-border` | FC-BMK-16 | Ours |
| LC-175 | Needs you bar | Box | The composer's width and edges (LC-070), height 32, 8 above the composer top, 1 px border and radius 8; warning dot 8 with its centre 16 from the left; "Needs you" 13 px weight 600 starting 32 from the left; Review button 24 high, padding 10, 1 px border, radius 4, 8 from the right; the scroll button (LC-049, LC-216) rises by 40 while the bar shows | `--vscode-editorWarning-foreground`, `--vscode-editorWidget-background` | FC-CRD-11 | Ours |
| LC-176 | Card, sending | Look | Choices at 60 % opacity and not focusable; at the right of the title row a 12 px loading glyph and "Sending…" 12 px muted | `--vscode-descriptionForeground` | FC-CRD-09 | Ours |
| LC-177 | Collapsed card line | Box | 28 high at the column width; icon 14 at 8 from the left; outcome 13 px foreground; subject 13 px muted cut with an ellipsis, 8 after; time 12 px muted at 10 from the right; hover band inset 6, radius 4; expanding shows the original card at 70 % opacity with its choices hidden | `--vscode-list-hoverBackground` | FC-CRD-09 | Ours |
| LC-178 | Card error and expired | Box | Not sent: an error row 28 high under the choices (error glyph 14, "Not sent" 13, Retry link 8 after). Expired: the collapsed line of LC-177 with the clock glyph; a terminal-only card adds Open terminal as a link at the right | `--vscode-errorForeground` | FC-CRD-09 | Ours |
| LC-179 | Verbatim input block | Box | Label 12 px muted, 6 above; block as LC-056 (1 px border, radius 5, filled, padding 11 x 6) holding the text in monospace by LC-230 and LC-231, at most 160 high then scrolling; escape chip: 14 high, padding 3, radius 3, monospace 10 px, badge fill; risk line 6 below the block, 12 px muted with a 12 warning glyph, hints joined by " · " | `--vscode-badge-background`, `--vscode-badge-foreground`, `--vscode-editorWarning-foreground` | FC-CRD-10 | Ours |
| LC-180 | Needs-terminal card | Box | The permission card frame (LC-065: inset 15, radius 9, 1 px accent border); terminal glyph 16 at 12 from the left, sentence 13 px, Open terminal button 24 high at the right | `--vscode-focusBorder` | FC-CRD-12 | Ours |
| LC-181 | Context popover | Box | 260 wide, padding 12, radius 8, 1 px border, opens above the ring with its right edge 12 right of the ring's centre; figure line 13 px, token line 12 px muted 2 below; bar 4 high, radius 2, 8 below (track neutral, fill neutral, warning from 80 %, danger from 95 %); button Compact now 24 high, padding 10, 1 px border, radius 4, 8 below; reason line 12 px muted 6 below it | `--vscode-quickInput-background`, `--vscode-charts-orange`, `--vscode-errorForeground` | FC-CMP-14 | Ours |
| LC-182 | Size counter strip (**withdrawn in the component pass: no message size limit, FC-CGP-06**) | Box | was: 20 high inside the composer box above the footer row (the box grows by 20 while it shows), text 12 px right-aligned at 12 from the right; muted; danger colour over the limit | `--vscode-descriptionForeground`, `--vscode-errorForeground` | FC-CMP-15 | Ours |
| LC-183 | Compaction divider | Box | A straight 1 px rule over the column with a centred 12 px muted label, 10 clear on each side, and a chevron 12 after the label; open: the summary 8 below in a block as LC-056 (13 px proportional, at most 240 high then scrolling) | `--vscode-editorWidget-border` | FC-TRN-23 | Ours |
| LC-184 | Unsupported and large rows | Box | 28 high at the column left: info glyph 14 and 13 px muted text, 8 apart; Open as a link at the right edge | `--vscode-descriptionForeground` | FC-TRN-24 | Ours |
| LC-185 | Table action line | Box | 24 high, 4 below the table, right-aligned to the column edge; 12 px link-role actions 12 apart; a 14 copy glyph 6 before Copy as Markdown | `--vscode-textLink-foreground` | FC-TRN-25 | Ours |
| LC-186 | Delivery line | Box | At the place of the message time (LC-036): 10 to 11 px muted; Sending with a 10 glyph; Not sent in the error role with a 12 error glyph and Retry as a link 8 after | `--vscode-errorForeground` | FC-TRN-21 | Ours |
| LC-187 | Message menu | Box | 200 wide, padding 4, rows 28, radius 8, 1 px border; icon 16 at 12 from the left, label 13 px at 36; Rewind to here opens a 264 wide submenu of three rows beside it; disabled rows at 40 % with the reason as tooltip | `--vscode-quickInput-background` | FC-TRN-20 | Ours |
| LC-188 | Client tag | Box | On the message time line after the time, " · from {client}", same size and colour | muted role | FC-TRN-22 | Ours |
| LC-189 | Deleted session | Box | With the transcript loaded: the composer slot (LC-070 width) holds a 56 high 1 px bordered box with the sentence 13 px at 12 from the left and Go to sessions as a 24 high button at the right. Without a transcript: centred in the column, a 24 glyph, the sentence 8 below, the button 12 below | muted role | FC-SES-08 | Ours |
| LC-190 | Live switch line | Box | The same slot and box as the read-only line; text 13 px; shown 4 seconds | n/a | FC-SES-07 | Ours |
| LC-191 | Agents popup (0.6: a centred dialog, not a pane; FC-AGT-01, DV-A9) | Box | Layer over the whole panel, dialog 480 wide at most (panel minus 32), at most 80 % high, head 40 with title, running count and close cross; rows, tree, section, detail and tally as below with the frame and header measures of the pane left out. Frame and header as LC-120 and LC-121 (362 wide, header 30, icon, title, close). Tree rows 28 on a 28 pitch, indent 16 per level, status mark 8, title 13 px cut, tally 12 px muted never cut; section header "Background tasks" 26 high, 12 px muted; command rows 28 with the command in monospace by LC-230, elapsed and state at the right; detail: labels 12 px muted, prompt block as LC-056 at most 120 high, tool call rows 24 pitch with a 14 kind glyph; buttons 24 high, 8 apart, 12 below, Stop agent in the danger role | `--vscode-panel-border`, `--vscode-errorForeground` | FC-AGT-01, 02 | Ours |
| LC-192 | Workflow runs pane | Box | Frame as LC-191. Run rows 44 high (name 13 px; state, phase and time 12 px muted). Stepper: a 1 px rule 7 from the left, marks 8, rows 28, name 13 px, state 12 px muted at the right; actions 24 high | as LC-191 | FC-AGT-04 | Ours |
| LC-193 | Version drift | Marks | Dot 6 across at the upper right of the commands button (or of the More options button), 2 inset; Support row 28 high with an info glyph 16; the opened text 12 px muted indented 28 with Open terminal as a 24 high button below | `--vscode-notificationsInfoIcon-foreground` | FC-MNU-10 | Ours |
| LC-194 | Trust lines | Box | The wait line in the style of the idle notice (LC-042); the explanation 12 px muted 4 below it; "Folder trusted" as a muted system row | `--vscode-descriptionForeground` | FC-CRD-13 | Ours |
| LC-195 | System rows | Box | Model change and "Also open on": left at the column left, an info glyph 14 and 12 px muted text, 10 above and below | `--vscode-descriptionForeground` | FC-TRN-27, FC-SES-09 | Ours |
| LC-196 | Added menu rows | Box | Compact conversation, Agents, Workflow runs, Side question: row 28, glyph 16 at 12, label 13 px, hint from 143, value at the right as LC-094 | per LC-092 to LC-094 | FC-MNU-08 | Ours |
| LC-197 | Export choices | Box | Two rows 28 high indented 28 under the Export session row, hover band as LC-098 | `--vscode-list-hoverBackground` | FC-MNU-09 | Ours |
| LC-198 | Workflow group header | Box | Same geometry as LC-200 and LC-140: mark, sentence 13 px, chevron; the workflow name in the normal weight | as LC-200 | FC-AGT-04 | Ours |

Counts of section 15: 38 own-design rows (LC-160 to 168: 9; LC-170 to 198: 29), 20 measured rows (LC-200 to 219), 6 size-rule rows (LC-230 to 235) = 64. Layout rows in total: 115 + 64 = **179**.

Clean-room statement of section 15: S19 and S20 were read by eye from the owner's own screenshots; no pixel was sampled and no source, DOM or style value was read. Reference sizes of the code text (14, 12) are derived from the character advance and an assumed advance of 0.60 em for a monospace font, which is an assumption **[UNVERIFIED]**; they are given only to show the direction of DV-P7.

## 16. Added in 0.5

Values are CSS px at the scale of section 1 (1.68 displayed px per CSS px, +/- 3 %, reading +/- 1.5 displayed). O021 is capture S21 (full window, dark, owner's session, 2026-12-22); D006 and D007 are our own panel captures of 13:04 and 13:10 on an older build. "Ours" values are what the older build drew; the build side verifies on its current build.

### 16.1 Geometry rows

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-240 | Transcript bottom | Clear space | Scrolled to the end, the clear space between the bottom edge of the last item and the composer top is **at least 45**; under a reply action row it is 53 (centre 61 above the composer top). Ours drew about 6 | n/a | O021, D006 | Obs1 (Der) |
| LC-241 | Column | One column | The header content, the transcript and the composer share **one left edge and one right edge**: width at most **767** (LC-275 replaces 775), centred in the panel (centre within 3 of the panel centre). Ours drew the transcript 7 left of the composer and the title, 782 wide, centre 6 left | n/a | O021, D006 | Obs1 (Der) |
| LC-242 | Table | Gap after | The first line of the paragraph after a table has its centre **22.6** below the table's bottom edge (about 12 clear); before a table the previous line centre is 20 above its top edge (9 clear, as LC-031). Ours drew 45 after | n/a | O021, D007 | Obs1 (Der) |
| LC-243 | Pinned prompt bar | Box | Our design (the bar of the pinned prompt setting, P2-037): one line at the top of the transcript, the transcript's text never shows through it or touches it: opaque panel fill, a 1 px divider at its lower edge, at least 6 clear before the text below; padding 12 horizontal; the text cut with an ellipsis. **Component pass: superseded by LC-263 to LC-266 (the reference's stuck prompt is the message bubble itself, not a bar); Q-20 settles to drop the separate bar** | `--vscode-editor-background`, `--vscode-panel-border` | D007 | Superseded |
| LC-244 | Composer box | Vertical rhythm, one line | Height **75 to 77**; bottom inset 17 above the panel bottom; text centre 22 below the box top; text centre to footer centre 35; footer centre 18 to 19 above the box bottom; border 1 px at every state. Ours drew height 68, bottom inset 6, text centre 19, text-to-footer 30, border about 2 | n/a | O021, D006 | Obs2 (Der) |
| LC-245 | Waiting strip | Box | Our design (the reason line of FC-SND-09): one line directly above the composer, its bottom edge 6 above the composer top, left edge 12 inside the box's left edge, text 12 px muted, a 12 info or warning glyph 6 before the text; height 16 to 18; never in the danger colour; the same reason is not also raised as a host notification while the panel is visible (FC-SND-10) | `--vscode-descriptionForeground`, `--vscode-editorWarning-foreground` | D007 | Our design, re-check in E9 |
| LC-246 | Header group | Closed list and geometry | Right group, left to right: **add-folder (ours, outermost left, LC-150)**, diff pill (or the dash), bookmark, history, new session; **no other button**. Centres 30 apart; the last glyph's centre 7 inside the column's right edge; the title's left edge on the column's left edge. **Title size 14, weight 600 (settled by LC-274: the same characters measure 1.093 times wider in the reference); column cap 767 (LC-275)** | `--vscode-foreground`, `--vscode-icon-foreground` | O021, D006, D007 | Obs1 (Der) |
| LC-247 | Scrollbar | Box | Thin vertical bar at the right panel edge: thumb 5 wide (5 to 7 in LC-006), rounded, **no arrow buttons at either end**. Ours drew arrow buttons and a 7 wide thumb | `--vscode-scrollbarSlider-background`, `--vscode-scrollbarSlider-hoverBackground` | O021, D006 | Obs1 (Der) |

### 16.2 Attribute rows (owner directive OD-11)

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-250 | Text roles | Family class, size, weight, line pitch | Body: UI sans, 13, 400, pitch 21.4; strong 600. Header title: UI sans, 13, 600. Meta, footer, notices, menu section headers, reply time: UI sans, 12, 400, muted. Time under a user bubble: 10 to 11 muted. Table cell 13 / 21.4, header cell 13 / 600. Composer text and placeholder: 13. Keycap: 12. Menu rows: 13. Code of every kind: the editor's monospace at the OD-7 ratio (LC-230, 231). The editor chat font settings win over the family class (W-003) | n/a | LC rows above, W-003 | Obs + Doc |
| LC-251 | Colour roles | Rule | A role uses the theme variable of section 11 when the sampled reference colour and ours, in the same theme, differ by at most 3 in CIEDE2000; otherwise the build side keeps one fixed token per theme (dark and light) in one token file. **Status 0.5: not sampled.** By eye in the dark theme: panel fill, body text, muted text, link, bubble fill, table border: same; inline code fill: close; composer border and send fill and mode label in bypass: the reference is softer and tinted, ours is brighter and solid (to sample). The activity colour (running ring, running disc, agents mark, working dots, new-content dot, stop fill outside bypass) and the brand spark are not matched: **TRADEMARK - owner decision**, stand-in `--vscode-progressBar-background`, no spark or asterisk shape, until the owner overrides the project trademark rule | per section 11 | O021, D006, D007 | Obs by eye; sample pending |
| LC-252 | Motion | Status | **No motion is measured.** Every animation (working dots, running ring and disc, chevron turn, group and row expand, hover fades, popover and pane open and close, scroll button fade, send hover, border on focus) carries the label "unmeasured" in code and tests. Interim rule: our own values; hover fades at most 150 ms; movement removed under the reduced-motion setting; nothing blocks input. Values replace this row when the recordings (REC-01 to 14) are analysed | n/a | none | Unmeasured |
| LC-253 | Icon shapes | Shape and size | Copy: two overlapping rounded sheets, 14 to 16. Bookmark: outline ribbon, solid when saved. History: anticlockwise arrow around a small clock face. New session and add: plus. Add-folder: a folder with a plus (our addition). Commands: a square with a diagonal slash, box 14. Clock: a round face with two hands, 16. Mode in bypass: a shield with a diagonal slash. Send: an arrow pointing up, 14, in a 26 square (never a paper plane). Stop: a filled square 12. Chevrons: thin angle, 12, stroke 1 to 1.5. Our own codicons of these shapes, or our own drawings; nothing is traced | `--vscode-icon-foreground` | O021, icon-map | Obs by eye |

Counts of section 16: 8 geometry rows + 4 attribute rows = 12; layout rows in total 179 + 12 = **191**.

## 17. Added in the 0.5 component pass (2026-12-22; owner directive OD-11)

Read from captures S05, S08 to S10, S17 to S21 against our renders of origin/feat/panel-int 76236bf; by eye, +/- 1.5 px; colours of ours not sampled.

| ID | Element | Property | Value | Role | Evidence | Conf |
|---|---|---|---|---|---|---|
| LC-260 | User bubble | Maximum width | **About 660** wide. A wrapped bubble measured 659 in a 775 column (S21) and 661 in an 833 column (S17), so the cap is a fixed width, not a share of the column; the right edge stays on the column right edge and the text wraps inside the cap. Ours (R:transcript-top-900) drew 659: no change | n/a | O021, O017 | Obs2 (Der) |
| LC-261 | Stop button | Fill and glyph | Same 26 x 26 box and radius 6 as send. Fill solid coral of the same hue as the bypass border; the square glyph is **dark (the panel colour), not white**, about 12. Corrects the glyph colour of LC-082 | `--vscode-errorForeground` stand-in until sampled; glyph `--vscode-editor-background` | O019, O020 | Obs2 by eye; colour pending sample |
| LC-262 | Scrolling list | Edge fade | In the command menu a row within about **20** of the top or bottom edge of the scroll area fades out progressively (three captures: top row under the filter, bottom row above the version line); rows farther from an edge are untouched; at the true start or end of the list nothing fades | n/a | O008, O009, O010 | Obs3 |
| LC-263 | Sticky prompt | Box | The stuck prompt is **the user's own message bubble held at the top of the transcript while its reply scrolls under it**; it is not a separate bar. Right edge on the column right edge; width hugs the text up to the 660 cap (656 measured on S23 and S25); height **56.4** for two lines (vertical padding 7, horizontal 12) and 35 for one line; radius about 12; no border, no divider, no icon except the chevron of LC-264; top edge **11.7 below the header divider** (S25: 21 px at 1.8; S17: 12). Fill is the bubble role (#232425 on S21; SR-31 pending for S23). **Ours (D-009, build 9889d05): left-aligned full column width 775, top offset 8.3** | `--vscode-editorWidget-background` | O023, O025, O017, D009 | Obs3 (Der) |
| LC-264 | Sticky prompt | Clamp | **Stuck state only:** a prompt longer than two lines is cut to two lines, an ellipsis right after the last visible word, a chevron-down 14 at the right end of line 2, centre 17.3 from the bubble's right edge. A prompt of one or two lines has no chevron (S23). The same prompt in its own place in the flow (S24) is shown whole, four lines measured, no chevron; **the line count above which an in-flow message starts collapsed is not observed (more than 4)**, so the owner's rule that a very long message starts collapsed with a two-line clamp, a chevron and click-to-expand is compatible; the threshold is our choice (Q-24). LC-045 describes the stuck state | n/a | O023, O024, O025 | Obs3 |
| LC-265 | Sticky prompt | Fade under the bubble | Reply text under the stuck bubble fades toward the bubble: nothing is drawn at the bubble's bottom edge, full strength about 30 below it; **sampled (SR-32, S23 and S25): linear ramp**; text is invisible from the bubble's bottom edge down to 3.9 below it, then rises about 0.033 of full strength per pixel (0.06 per CSS px) to full at **20.6 below the bubble's bottom edge**, a ramp 16.7 tall (a line centred 11 below reads about 0.4; a line centred 28 below is full, 0.93). No gap, no divider: the content runs under it. Ours draws no fade | n/a | O023, O025 | Obs2 by eye |
| LC-266 | Sticky prompt | Replacement, click, layers | What happens when the next prompt reaches it (replace, push out, overlap), a click on the bubble, and its order against the Bookmarks pane, the Needs-you bar and the scroll button: **not observed in any capture**; our design stays (layering: FC-CGP-05) | n/a | none | Unknown |
| LC-267 | Table | Column widths | **Correction (S27): the table is not always as wide as the column; see LC-287 for the width rule.** Width equals the column (767 on S22) when its cells need that much. Each column's width follows its content like an automatic table layout: never narrower than its longest unbreakable word, free width shared in proportion to each column's one-line text width. S22 (3 columns): **42, 465, 260** (sum 767) for a one-character index column, a long-sentence column and a shorter-sentence column; cells wrap to two or three lines; every column is left-aligned including the index digits. **Ours draws near-equal columns (201, 207, 142, 150) for cells of very different length** | n/a | O022, D-009 | Obs1 by eye |
| LC-268 | Table | Rows and cells | Header row **27.2** high for one line, weight 600, same fill as the body (no header fill), 1 px divider below; 1 px dividers between body rows; no vertical dividers; no divider under the last row (the outer border is there). Row heights: two lines **50**, three lines **71** (line pitch 21.2 plus about 6.8 vertical padding, 3.4 each); horizontal padding **10.6**; cells top-aligned; outer border 1 px, radius about 8 clipping the fill. **Replaces the padding and row heights of LC-039** (4 to 5 vertical, two-line 51 to 52, one-line 30). Ours: one-line body row 31, padding 4.8 | `--vscode-editorWidget-border` | O022, D-009 | Obs1 (Der) |
| LC-269 | Table and text | Inline code chip | Fill a step lighter than the surrounding fill, **no border**, radius about 4, 16 high, side padding about 3, text 7.6 wide per character; a chip at a line end breaks across lines and each part keeps its fill; bold lead-ins at 600. **Ours: 18.3 high with a 1 px border, side padding 6.7, text 6.4 wide per character** (D-009). **Deviation DV-C2, not a gap:** the owner decided on 2026-12-22 (his request that the block be more highlighted; confirmed by the orchestrator) that our inline chip is deliberately more highlighted than the reference (fill #3A3D42, a border, text #F2F2F2). LC-269 and the chip part of LC-286 are the reference values only; the build side keeps the owner's choice | per colour table (SR-29, SR-37 pending) | O022, D-009 | Obs1 |
| LC-270 | Table | Gaps | Previous paragraph's last line centre 20.6 above the table top; table bottom to next paragraph's first line centre 22.2 (LC-242: consistent) | n/a | O022 | Obs1 |
| LC-271 | Table | Wider than the column | Not observed (every S22 table fits); keep the contract's existing rule | n/a | none | Unknown |
| LC-272 | Sent bubble | Mention chip | A mention of a file in a sent message draws as an inline chip: link-colour text, a darker tinted fill (SR-34 pending), radius about 4, about 16.7 high, side padding about 4, wrapping across lines with each part keeping its fill; the "[Image #n]" token stays plain text. **Ours draws a mention as plain text** | `--vscode-textLink-foreground` | O024, D-009 | Obs1 by eye |
| LC-273 | Sent bubble | Leading blank lines, wrapper | **Ours (D-009): three leading blank lines (56 of height) and the raw paste wrapper tags print in the bubble: 286 high.** Target: first text line centre 17.7 below the bubble top (padding 7 plus half a line), no blank lines, no wrapper tags in the view (our design; whether the reference hides them is not observed) | n/a | D-009 | Obs1 |
| LC-274 | Header | Title size | The same characters measure **150** in the reference and **137.2** in ours (S22 against D-009, both 1.8 px per CSS px): ratio 1.093. **Target size 14**, weight 600; this settles Q-18 in favour of 14. Title left edge: reference 186 px, ours 180 px (ours 3.3 further left) | `--vscode-foreground` | O022, D-009 | Obs2 (Der) |
| LC-275 | Column | Cap | In the same window the reference column is 1381 px wide and ours 1395, same centre: ours is 1.01 times wider, so the cap is **767** (not 775), 3.9 less on each side. Replaces the cap of LC-241 | n/a | O022, D-009 | Obs2 (Der), +/- 1 |
| LC-276 | Header | Height and spacing | Header divider 124 px below the window top in the reference and 126 in ours (tab strip ends at 62 in both): header block **34.4** against ours 35.6. Pill right edge to the bookmark glyph centre 18.3 (reference) against 20.6 (ours); last glyph centre inside the column edge 6.7 against 7.8 | n/a | O022, D-009 | Obs2 |
| LC-277 | Waiting strip | Ours against LC-245 | D-009: text about 11 px, no glyph before it, its bottom edge about 14 above the composer top, text left edge 12.8 from the column left. LC-245 asks for 12 px, a 12 glyph, bottom edge 6 above. The reference draws no such strip (our design) | n/a | D-009 | Obs1 |
| LC-278 | Working line, group row | Ours against LC-143, 144, 060 | Row centre to working line centre 28.9 (29.8), (the keycap of LC-060 is withdrawn, DV-C3), group row dot centre 6.1 and text start 20 from the column left: **match**. The mark draws grey (target: the activity stand-in) | activity role | D-009 | Obs1 |
| LC-279 | Mermaid box | Box | Full column width (767); fill a step lighter than the panel (SR-41 pending); 1 px border, radius about 8. Height follows the diagram: top padding **30** (the action band is in it, LC-280), bottom padding **20.6**; the diagram is centred in the box (its centre 3 left of the box centre) **at its own size, never stretched** (200 wide in a 767 box); first box measured 354 high; gap between two boxes **13.3**; previous paragraph's line centre 20.6 above the box top. Maximum height: not observed (the second box is cut by the window) | `--vscode-editorWidget-background`, `--vscode-editorWidget-border` | O026 | Obs1 |
| LC-280 | Mermaid box | Actions | Three controls at the top right, centres **14.4 below the box top**: "Show source" as underlined text, 12 px, muted (#989899 by the muted role, SR-48 pending), right edge 62.8 from the box right edge; an expand glyph (two arrows pointing to opposite corners), box about 13, centre 42.8 from the right edge; a copy glyph (two overlapping rounded sheets), box about 13, centre 16.7 from the right edge. Pitch expand to copy 26; gap text to expand glyph 13.9. Hover, focus and pressed looks: **not observed** | `--vscode-descriptionForeground`, `--vscode-icon-foreground` | O026 | Obs1 by eye |
| LC-281 | Mermaid flowchart | Nodes | Rounded rectangle, radius about 4.4, fill a step lighter than the box, 1 px lighter border (SR-42 pending); text UI sans about 14 (7 per character), light grey; padding about 20.6 each side of a 84.4 wide text; height 35.6 for one line; decision node a diamond 70 x 69 with the same fill and border. Spacing: node to node 36.7, 55 when an edge label sits between, side by side 28 | theme variables, LC-283 | O026 | Obs1 |
| LC-282 | Mermaid | Edges, labels, sequence | Edges grey, about 1 px, small filled arrowhead about 6 long in the edge colour; smooth curves where two edges join; edge label 14 in the node text colour on the box fill (no visible label box). Sequence diagram: actor boxes the same look as nodes (64 x 36), lifelines solid about 1.1 px grey, message line solid with a larger filled arrowhead, return message dashed with an arrowhead pointing back, label 14 centred above its line (dash length: SR-47 pending) | theme variables, LC-283 | O026 | Obs1 |
| LC-283 | Mermaid | Theme variables, dark | Mapping to set (values after SR-41 to 49): primaryColor and mainBkg = node fill; primaryBorderColor = node border; primaryTextColor and textColor = node and label text; lineColor = edges and arrowheads; background and edgeLabelBackground = box fill; actorBkg, actorBorder, actorTextColor = actor boxes; actorLineColor = lifelines; signalColor and signalTextColor = message line and its label; noteBkg, noteBorderColor, noteTextColor: **no note in the capture, unmeasured**; fontFamily the chat's UI sans, fontSize 14 | per SR-41 to 49 | O026 | Obs1; values pending |
| LC-284 | Mermaid box | What the actions do | The owner says the expand glyph opens the diagram in a separate panel; the still shows only the glyph, so the panel kind, its size, title, zoom or pan controls, close control and keys are **unknown**. What copy puts on the clipboard (source or picture) and any feedback: **unknown**. What "Show source" reveals, where, and whether it toggles back: **unknown** | n/a | none | Unknown |

| LC-285 | Mermaid | Sampled dark values (S26, 2026 Dark; spec-sampler SR-41 to 49, `reviews/colour-samples-2.md`) | Box fill **#1C1D1E**, border **#323334** 1 px, radius about 7. Node and actor fill **#2A2B2C**, border **#7E7E7F** about 1 to 1.5, radius about 3.5 to 4; diamond the same. Text, edge labels, node text **#BFBFBF**. Edges, arrowheads, lifelines **#7E7E7F** (edge about 1.5, lifeline about 2). Message line and its arrowhead and label **#BFBFBF**, about 1.7; return line **#BFBFBF** dashed, about 3 dash and 3 gap, same weight. Label background: the box fill (no label box). Actions: "Show source" text **#989899**, its underline **#79797A** about 1.1 thick, 2.8 below the bottom of the text; expand and copy glyphs **#989899**, stroke 1.2 to 1.5. Variables: primaryColor/mainBkg/actorBkg #2A2B2C; primaryBorderColor/actorBorder/lineColor/actorLineColor #7E7E7F; primaryTextColor/textColor/actorTextColor/edge labels #BFBFBF; signalColor/signalTextColor #BFBFBF; background/edgeLabelBackground #1C1D1E | fixed tokens (no 2026 Dark token within 3 for #7E7E7F and #79797A) | O026 | Obs1, sampled |
| LC-286 | Table, bubbles, chips | Sampled dark values (S22 to S25, D-009) | **Table**: fill #1C1D1E for header and rows; outer border #323334 1 px; header divider #3A3B3C; row dividers #333334; no vertical dividers; cell text #C9C9C9, header text #D6D6D6 (ours #BFBFBF; no fill; borders #252626, dE 4.2 to 6.8). **Chip in text and cells**: fill #28292A, text #C9C9C9, no border (ours #3A3D42, #F2F2F2, border #52575E). **Bubble** fill #232425, no border (ours #202122, dE 0.9), stuck bubble text #D6D6D6, its chevron #BFBFBF. **Mention chip** fill #27343A, text #73CAF3 (fixed), no border (ours: plain #D6D6D6 text). **Diff pill**: added text #86C69D (ours #73C991, dE 4.1), border #252526 (ours #2A2B2C, dE 2.0); header divider #252526 (ours #2A2B2C). Working dots (ours) #848586 / #5B5C5E / #353637; muted text #989899 matches | fixed tokens where the variable is more than 3 away | O022 to O025, D-009 | Obs, sampled |

| LC-287 | Table | Width rule (capture S27, second table capture) | **The table box is as wide as its content needs, up to the column**: width = the smaller of the sum of its columns' one-line widths and the column width. S27 table 1 (widest cells fit on one line) measured **598** in a 768 column (78 %); table 2 (longer cells) filled the 768 column; S22 filled it too. A table is never wider than the column (a wider one scrolls inside its own box, the existing rule). When the table shrinks, each column is exactly its longest cell on one line plus the cell padding (table 1: 253 and 345); when it fills the column, the free width is shared in proportion to each column's one-line width and a column can wrap its cells (table 2: **137 and 631**; the first column wraps a chip plus a word onto two lines while the second column keeps long text on one line). Ours (fix/tables, S22-shaped fixture): fills the column in every case, **to be re-measured on the 6a469b7 render** | n/a | O027 | Obs1 by eye |
| LC-288 | Table | Row heights and padding, revised (S27, agrees with S22 within 1) | Header row **28.3** (27.2 on S22); one-line body row **29.5** (29 to 30); two-line body row **50.5** (S22: 50); three-line 71. So body vertical padding is about **4** (header about 3.4), horizontal padding 10.6; this replaces the 3.4 body padding of LC-268 (one-line 28.2, two-line 49.6 would read 1.3 low). 1 px row dividers, no vertical divider, no divider under the last row, header fill equal to body fill (by eye). **Outer radius 7** (sampled: the border becomes straight 13 px from every corner on all eight corners of both tables, S27 SR-50 and SR-54; the owner's reading of about 12 and my 9 to 11 by eye were too high; S22 and the Mermaid box agree at about 7). Chip radius about 3 (corner offset 5 to 6 px). Stuck bubble radius about 11 (offset 19 to 20 px) | `--vscode-editorWidget-border` | O027, O022 | Obs2 |
| LC-289 | Table | Emoji and chips in cells | Colour emoji from the system emoji font draw inline as text, about 15.5 wide (28 px at 1.8), left-aligned at the cell start with a gap of about 4.4 to the text; they do not change the row height (one-line row 29.5). Code chips in cells as LC-269, 16 high, side padding about 4; a chip plus a word may wrap onto two lines in a narrow first column. Sampled (S27): the check emoji is a 29 x 29 px box (16 x 16 CSS), the hourglass 19 x 29 px (10.5 x 16 CSS), both with the row's text baseline; chips 174 x 29 to 30 px in the first column (about 97 x 16 CSS) with radius about 3, fill #28292A, no border, text #C9C9C9 | per sampler | O027 | Obs1 by eye |
| LC-290 | Sticky bubble, composer (S27) | Confirms and adds | A one-line stuck bubble: 35.6 high, hugging width 69, right edge on the column edge, top 10.6 below the divider (target 11.7, within the reading error), the reply text under it fading as in LC-265. Composer with no running agents: no agents chip in the footer, the clock glyph with no minutes text, model "Opus 5.5 Medium" at the left, mode in bypass, send in its tinted look; box 75 high, 768 wide | n/a | O027 | Obs1 |

| LC-291 | Colours sampled on S27 (dark; spec-sampler SR-50 to 62, `reviews/colour-samples-3.md`) | Table, header, composer, scroll button | **Table**: edges #323334 1 px, header divider #3A3B3C, row dividers #333334, no vertical divider, header and body fill #1C1D1E; **cell text #BFBFBF (the foreground), header text #D6D6D6; this corrects LC-286, whose #C9C9C9 for cell text was the chip text** (chip text #C9C9C9, fill #28292A, no border). **Plain text, resolved by SR-63 (2026-12-22): plain text is #BFBFBF (the foreground) in four captures (S22, S23, S25, S27); bold lead-ins, header cells, bubble text and the title are #D6D6D6; S21 is the outlier (plain #D6D6D6, bold #E9E9E9, inline code text #DEDEDE: its whole text ladder reads one step brighter, cause unknown, perhaps another extension version or display setting). Adopt the later values; the "different" verdicts for body text, bold text and the title in `colour-samples.md` (rows 03, 08, 09 against S21) are superseded.** **Header**: pill border #252526 and fill = panel #121314, added #86C69D, removed **#E09D9C** (fixed token; ours #F48771), title **#D6D6D6** (ours #BFBFBF), bookmark, history and new glyphs #8C8C8C, divider #252526. **Scroll button**: fill #1D1E1F, border 1 px **#5B5B5D**, arrow #BFBFBF. **Composer** (bypass) as S21: border #F75C66, fill #1D1E1F, mode #FFB1B0, send fill #40282A with arrow #B64951 and no border, model #BFBFBF, effort and clock #989899 | fixed tokens where the variable is more than 3 away | O027 | Obs, sampled |

Counts of section 17: 32 rows (LC-260 to LC-291); layout rows in total 191 + 32 = **223**.

Clean-room statement of section 17: inputs are the owner's captures S05, S08 to S10, S17 to S21 and our renders of 2026-12-22 read by eye; strict tier, rung 4; no source, DOM, style sheet or DevTools output; nothing sampled or timed.

Clean-room statement of section 16: inputs are capture S21 and our two captures read by eye, the owner's words of OD-11 relayed by the orchestrator, and our own contract 0.4; strict tier, rung 4; no source, DOM, style sheet or DevTools output; nothing sampled and nothing timed; reference strings are not quoted.

Clean-room statement: inputs are the owner's screenshots O001 to O018 and the public docs images W-004, W-006, W-007 read on 2026-12-22; strict tier; no read exception; every value observed once unless marked Obs2; scale factors are assumptions stated in section 1.
