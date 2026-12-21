# Familiar accessibility review: Projects, Background, Archived and Search results

- Reviewer: QA engineer agent (`w2-ux`). Date: 2026-12-21. Work package WP16 (gap G17, criterion C11); WP14 (UX S2) is covered in section "View titles".
- Standard: WCAG 2.2 level AA.
- Built from: branch `feat/title-overflow-a11y`, base `main` at `7700060`.
- Tested in: VS Code 1.151.1 (the version pinned in `test/e2e/version.js`) and 1.94.0 (the floor), Linux, Chromium headless (1.151.1) or under Xvfb (1.94.0), software rendering, through the end-to-end harness and DevTools (`docs/testing-e2e.md`). Synthetic sessions only.
- **No screen reader was run.** NVDA, JAWS, VoiceOver and Orca were not available to the agent. Everything below about screen readers is DOM and ARIA evidence (the `role` and `aria-label` that VS Code draws from `accessibilityInformation`), not what a screen reader speaks. That is a gap, listed under "Not tested".
- Expected values come from WCAG 2.2, the manifest and the earlier UX review (`2026-12-19-ux-0.1.1.md`, templates A11Y-1..4), not from what the views print.

## Verdict

**C11: met for the four views on the evidence above, with 0 open High and 0 open Medium findings.** Six Medium findings (F1..F6) were found and fixed in this branch, each with a failing-then-passing test. Nine Low findings stay open with an owner. A human screen-reader pass on a release candidate is still needed to call the screen-reader criteria "pass"; until then they read "DOM evidence only".

## Method

| Area | What was done |
|---|---|
| Keyboard only | Focus a view with its `familiar.<view>.focus` command, move with Home and ArrowDown, open the row menu with Shift+F10, close it with Escape; read which element holds the focus; read the toolbar buttons' `tabindex` and `role`. Every inline action was checked against the manifest for a context-menu twin |
| Screen-reader labels | Read `role`, `aria-label`, `aria-level`, `aria-expanded`, `aria-setsize` and `aria-posinset` of every row of the four views over DevTools; compared the name with the visible label (2.5.3) and with the state words in the text (1.4.1) |
| High contrast and themes | Set Default Dark Modern, Default Light Modern, Default High Contrast and Default High Contrast Light; read the computed colour of every state bullet and the sidebar background; computed the WCAG contrast ratio with the bullet's alpha blended over the background |
| 200% zoom | Set `window.zoomLevel` to 3.8 (1.2^3.8 = 2.0; `devicePixelRatio` read back 1.999); read the truncation of rows. The harness sidebar is at VS Code's minimum width, 170 px, which is the narrow case |
| Titles | Hovered each view title and read the buttons drawn, their sizes and whether they lie inside the header, on the base commit and on this branch |
| Not done | Screen reader, a real 320 px reflow, text-spacing override, forced-colors on Windows |

## Findings

Severity: High blocks a task; Medium fails an A or AA criterion or causes real friction; Low is polish or a limit that has another way round.

### Fixed in this branch

| # | Sev | SC | Where | Issue | Fix | Test |
|---|---|---|---|---|---|---|
| F1 | Medium | 1.4.1 | `src/vscode/views.js` `SessionItem` (Projects, Background, Archived, Search) | A job or conversation that stopped without failing and a completed one are both rings, red and green, and neither says a word: "Old spike on caching" read `· 30d`, the same as a completed one. Only the colour told stopped from completed | The description starts with `stopped` for that state (`stateWordOf`); needs input, failed, interrupted and rewound already had a word | `test/vscode/accessibility.test.js` (stopped, completed, failed); `accessibility.e2e.js` "Rows" |
| F2 | Medium | 4.1.2, 1.3.1 | `views.js` `folderItem` (Projects) | A sub-folder of the open folder was announced `docs, other folder, 1 session...` (measured). It is inside this window's folder | The label says `inside this window's folder` (`group.inside`); a root still says `this window's folder` | `accessibility.test.js` (two tests, one with two roots); `accessibility.e2e.js` "Rows" |
| F3 | Medium | 1.1.1, 1.3.1 | `views.js` `SearchProvider` hit rows | Who spoke (you or the assistant) was an icon only (`account` or `comment`); the name was the bare sentence with a trailing space | Name `You: <sentence>` or `Assistant: <sentence>` | `accessibility.test.js`; `accessibility.e2e.js` "Rows" |
| F4 | Medium | 2.5.3 | `views.js` `SearchProvider` result rows | The row showed `· 3d · 1 match` but its name ended at `last active 3 days ago`: the visible match count was not in the name | The name ends with `, N matches`, `, 1 match` or `, matches the title` | same tests |
| F5 | Medium | 1.4.11 | `src/core/model.js` `STATES.waiting` | The needs-input bullet used `terminal.ansiBrightYellow`: 2.10:1 on white in Default Light Modern and in Default High Contrast Light (measured, `rgb(181, 186, 0)`). It is the product's main "look here" cue. The word `needs input` is in the text, so 1.4.1 held, but the bullet itself failed 3:1 | A first fix with the built-in `charts.yellow` (3.12:1 on white) failed on CI: Default Light Modern of VS Code 1.94.0 has a `#F8F8F8` sidebar and gives 2.93:1. Now a Familiar colour, `familiar.needsInput`, with a value per theme kind: 10.27:1 dark, 4.53:1 on `#F8F8F8` and 4.81:1 on white in light, 14.8:1 High Contrast, 6.24:1 High Contrast Light. It is a new public colour id (`test/fixtures/public-interface.json`, `docs/stability.md`) | `accessibility.e2e.js` "Colour and zoom" fails on the old colour (`Default Light Modern ... 2.10:1`) and passes on the new; `accessibility.test.js` computes every contributed colour against the sidebar of each theme kind on both VS Code builds; `test/core/model.test.js` |
| F6 | Medium | 1.4.10 (clipped controls) | `package.json` view/title (WP14, UX S2) | Background drew 7 icons in folder mode and 8 in custom mode (Projects 7, Search 5, Archived 3). In the 170 px sidebar 4 of 8 buttons (Background folder, Projects) and 5 of 9 (Background custom) lay outside the header and were clipped | At most 5 icons in every view and mode: Search, Sort, group toggle, Expand or Collapse All, New Group (custom); Projects keeps New Session, New Session in Folder, Search, Sort, Expand. Refresh, Open Agent View and Settings are in the `...` menu (groups `1_actions`, `2_settings`); Settings is in the `...` menu of all four views so it sits in one place | `accessibility.test.js` (count over every view, grouping mode, trust state and expansion state; exact icon lists); `accessibility.e2e.js` "View titles" |

Two smaller fixes in the same files, not rated: the Chat Panel group of Projects now has `accessibilityInformation` (`Chat Panel, group, N sessions open in a chat panel`; the DOM default without it was not measured); `New Session` and `New Session in Folder…` had the group order `@0a` and `@0b`, which VS Code reads with `Number()` and drops (the order is lost), now `@1` and `@2` (effect on the drawn order **[UNVERIFIED]**: it was already New Session first in the DOM).

Title buttons measured at the 170 px sidebar, buttons drawn while the header is hovered (`More Actions...` counts as one):

| View, mode | Base `7700060` drawn / clipped | This branch drawn / clipped |
|---|---|---|
| Background, folder | 8 / 4 | 5 / 1 (2 of 20 px) |
| Background, custom | 9 / 5 | 6 / 2 |
| Projects | 8 / 4 | 6 / 2 |

At VS Code's default sidebar width (300 px, **[UNVERIFIED]** here: the harness window opens at the minimum) all of them fit: 6 buttons at a 24 px pitch (144 px) plus the 21 px minimum title and the chevron.

### Open, Low

| # | SC | Where | Issue | Options | Owner |
|---|---|---|---|---|---|
| L1 | 1.4.10 | Projects title at the 170 px minimum width | Still 2 of 6 buttons clipped, among them `...` (it can be reached with the keyboard; every command is also in the Command Palette). The title text is squeezed to about 21 px while the toolbar shows | A: leave, a narrow sidebar is the user's choice. B: move New Session in Folder to the `...` menu (5 buttons). C: show Search and Sort only. **Recommendation: A** (the palette and the menu cover it; B costs a frequently used button) | product designer |
| L2 | 1.4.11 | `STATES.rewound` (`disabledForeground`, alpha 0.5) | Effective contrast of the rewound bullet: 2.17:1 in Default Light Modern, 3.69:1 dark, 4.0:1 and 8.5:1 in the High Contrast themes. The word `rewound` is in the text, so it is not needed to understand the row | A: leave. B: `descriptionForeground`. **Recommendation: B** (one line, no new id) | `src/core/model.js` owner |
| L3 | 1.4.1 | Search results | A session of another folder shows an orange or purple bullet and no word; the tooltip and the screen-reader name say `folder not open in this window` | A: add `other folder` to the description in Search only. B: leave (the click asks what to do). **Recommendation: B** | product designer |
| L4 | 1.4.1 | Bullets of panel, saved and live completed sessions | Filled blue, filled foreground and filled green differ by colour only; the state is in the tooltip and the screen-reader name | A: leave. B: a word for `in chat panel`. **Recommendation: A** (grouping and the tooltip carry it; a word on every row costs room) | product designer |
| L5 | wording (no SC) | `model.accessibleLabel` | `last active 0 minutes ago` for a session under a minute old | `just now` | `src/core/model.js` owner |
| L6 | 2.4.6 | Folder group name | The name ends with the full absolute path (A11Y-2 of the UX review asks for it); long to listen to on every folder | A: keep. B: the path only in the tooltip. **Recommendation: A** until a screen-reader user reports it | product designer |
| L7 | 2.1.1 | Expand All and Collapse All | Hidden from the Command Palette (`when: false`): the buttons are the way; the keys of the tree (arrow keys) work on one node. Whether a key expands every node **[UNVERIFIED]** | A: leave. B: palette entries with distinct titles per view. **Recommendation: A** | product owner |
| L8 | testing | `...` menu of a view title | Does not open in the headless window (`aria-expanded` stays `false` after click, Enter and Space), so its entries are checked in the manifest test only | Check by hand once per release (checklist below) | QA |
| L9 | testing | macOS | The row menu and the keyboard path to it are not exercised in the page on macOS (native menu) | Check by hand once per release (checklist step 2) | QA |

## What passed (evidence)

| Area | Result | Evidence |
|---|---|---|
| Row role and name | Every row of Projects, Background, Archived and Search has `role="treeitem"` and a name that holds its visible label | `accessibility.e2e.js` "Rows", all rows asserted |
| State in words | needs input, failed, interrupted, rewound and stopped are in the visible text and in the name | same, per state |
| Names | Session: `Fix the login bug, working, process running, last active 0 minutes ago`. Group: `Ungrouped, group, 3 sessions`. Folder: `docs, inside this window's folder, 1 session: 1 done, <path>` | DOM dump |
| Row menu from the keyboard | Shift+F10 on the focused row opens `role="menu"` with Open, Attach, Show Recent Output, Move to Folder…, Rename…, Archive, Stop, Kill, Restart, Remove, Delete…, Copy Title, Copy Session ID, Copy Directory; Escape closes it, the focus stays in the list | DOM dump; `accessibility.e2e.js` "Keyboard" |
| Inline actions | Every inline action (Stop, Kill, Delete…, Unarchive, the group variants) has a context-menu entry; a focused row draws its inline buttons | `accessibility.test.js` (all inline entries); `accessibility.e2e.js` |
| Toolbar | One tab stop (`tabindex="0"` on the first button, `-1` on the others), every button `role="button"` with an `aria-label` | `accessibility.e2e.js` "Keyboard" |
| Keybindings | None contributed; nothing to conflict with. By the code, Enter runs the row's default action (Open) and an Archived row has none (`opens: false`; Unarchive is on its menu); the Enter key itself was not driven **[UNVERIFIED]** | `package.json` (no `keybindings`); `src/vscode/views.js` |
| Contrast, four themes | Every state bullet at least 3:1 after F5, except the rewound bullet (L2) | `accessibility.e2e.js` "Colour and zoom"; dump below |
| 200% zoom | Rows truncate with an ellipsis and keep the whole label in the name; the title has at most 5 icons | `accessibility.e2e.js` "Colour and zoom" |
| Colour ids | `familiar.failed` and `familiar.otherFolder` have `dark`, `light`, `highContrast` and `highContrastLight` values | `package.json` `contributes.colors` |

Bullet contrast against the sidebar after F5 (ratio, alpha blended), measured values:

| State | Dark Modern | Light Modern | High Contrast | High Contrast Light |
|---|---|---|---|---|
| Needs input (`familiar.needsInput`) | 10.27 | 4.81 (4.53 on `#F8F8F8`, VS Code 1.94) | 14.8 | 6.24 |
| Working, in chat panel (`charts.blue`) | 6.85 | 5.64 | 8.10 | 5.64 |
| Completed (`charts.green`) | 9.74 | 4.33 | 11.52 | 9.31 |
| Stopped or failed (`familiar.failed`) | 5.02 | 5.04 | 6.42 | 6.48 |
| Interrupted, saved (`foreground`) | 11.06 | 11.20 | 21.00 | 14.55 |
| Rewound (`disabledForeground`) | 3.69 | 2.17 | 8.53 | 4.00 |

## Conformance per criterion

| SC | Result |
|---|---|
| 1.1.1 Non-text content | Pass (F3: hit rows; the bullets are redundant with the name) |
| 1.3.1 Info and relationships | Pass on DOM evidence (`aria-level`, `aria-setsize`, `aria-posinset`, `aria-expanded` are drawn by VS Code); screen reader not tested |
| 1.4.1 Use of colour | Pass after F1; L3 and L4 open (Low) |
| 1.4.3 Contrast (text) | Not tested here: text colours are the theme's, Familiar sets none |
| 1.4.4 Resize text 200% | Pass on the truncation check; not tested with a real screen magnifier |
| 1.4.10 Reflow | Not tested at 320 px; partial at the 170 px sidebar (L1) |
| 1.4.11 Non-text contrast | Pass after F5; L2 open (Low) |
| 2.1.1 Keyboard | Pass: row menu, toolbar roving, palette for every title command except Expand or Collapse All (L7) |
| 2.1.2 No keyboard trap | Pass: Escape closes the row menu, the focus returns to the list |
| 2.4.3 Focus order, 2.4.7 Focus visible | Focus visible: the focused row has a 1 px solid outline (measured); order not tested beyond the list |
| 2.5.3 Label in name | Pass after F4 |
| 2.5.8 Target size | Not tested: title buttons are 20 px wide (VS Code's own size) |
| 4.1.2 Name, role, value | Pass after F2 on DOM evidence; screen reader not tested |
| 3.1.1, 3.2.x, 3.3.x, 2.2.x, 2.3.1 | Not applicable (no pages, forms or timed content in the four views) |

## Not tested

- A screen reader (NVDA, JAWS, VoiceOver, Orca): not available to the agent.
- A real 320 px reflow, the text-spacing override, Windows forced-colors mode and macOS Increase Contrast.
- The macOS and Windows builds. On macOS, and on Linux or Windows with a native title bar, context menus are native: they are not in the page. The suite sets `window.titleBarStyle` to `custom` so Linux and Windows draw HTML menus; on macOS the Shift+F10 menu is not opened by the test (a native menu left open cannot be closed from the page) and its entries are checked from the manifest (`accessibility.test.js`, "a running Background row's menu").
- A third-party colour theme.

## Checklist for the human pass (release candidate)

1. With NVDA (Windows) or VoiceOver (macOS), open the Familiar sidebar and press Down in Background: each row reads title, state, process, last active; a folder reads its relation and counts.
2. Press Shift+F10 (Windows) or Ctrl+Option+Shift+M (macOS, the context menu command) on a row: the menu reads and Escape returns to the row.
3. In the Background title, move to `...` with the arrow keys and press Enter: Refresh, Open Agent View in Terminal, Settings, Restore Deleted Session… are listed (L8).
4. Search for a word: a result reads `..., 1 match`; a hit reads `You:` or `Assistant:` first.
5. Repeat step 1 in a High Contrast theme and at 200% zoom.

## Commands run

| Command | Result |
|---|---|
| `node --test test/vscode/accessibility.test.js` | 14 pass; on the base commit 9 of the 12 fail (4 manifest tests and 5 label tests) |
| `FAMILIAR_E2E_ONLY=accessibility npm run test:e2e` (headless, `nice -n 10`) | 8 pass on 1.151.1 in 5 of 5 runs, and on 1.94.0 under a private Xvfb (`FAMILIAR_E2E_HEADED=1`) in 5 of 5 runs; on the base commit 6 of 8 fail; with only the old bullet colour restored the contrast test fails with `2.10:1` |
