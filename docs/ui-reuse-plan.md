# Reuse audit: duplicated code in Familiar for Visual Studio Code (2.0.1 preparation)

## Status of part A (2026-12-25)

Done on branch `refactor/reuse` in six task commits and one fix: 474a5559 (A1 tokens), 48fc65d8 (A2 scrollbars), 75a388f2 (A3 title row and
close) with its fix cd2a2564, 88d3d3b3 (A4 buttons, footer, section, rows), fa1ec708 (A5 host readers and window checks), and the commit that
adds this file (A6 guard and docs). The shared units are listed in [ui-standard.md section 10](ui-standard.md#10-implementation); the guard
is `test/core/ui-reuse.test.js` with `test/core/ui-reuse-baseline.json`.

| Deviation from the brief below | Reason |
|---|---|
| `glyph()` and `closeButton()` live in `src/webview/glyph.js`, not in `dom.js` | dom.js is bundled by the image viewer, which needs no icon: the icon table would have grown it from 5 KB to about 25 KB |
| Not converted: the queued-message editor (`src/webview/queue.js`, `.qi-*`); `.agt-title` and `.agt-close` keep their declarations for it | queue code was being changed in another branch at the same time; it moves with part B |
| Not converted: `.agt-btn`, `.dgs-btn` / `.dgs-rec` (used by queue.js and Manage Directory), `.dgs-new`, `.bm-row`, `.todo-item`, `.agt-footer` | each has its own fill, edge, height or divider today; merging them changes their look, so they wait for part B with B-13 |
| Not converted: the full-view and file-notice closes (25 px action pitch) and the digest close (28 px, inside the header) | `closeButton()` would make them 24 px, a visible change outside the four accepted ones |
| `plainLocalFolder()` lives in `src/core/windows.js` (exported), not in a new `src/core/local-folder.js` | every core module must be listed in `src/core/index.js`, a key-route file; notice-owner.js imports it from windows.js |
| `dgs-*`, `cmp-button-*`, `rpt-button-*` colour tokens deleted, their rules read `ui-btn-*` | the values were the same; no alias kept |
| Every scrollbar follows the hover and active slider colours; Report Issue buttons gain the theme's hover | the page-wide rule and `.ui-btn` carry the standard's `scrollbarSlider.*` and button hover; before, 4 of 11 scrollers and no Report Issue button had them |
| In Visual Studio Code (not in the page harness), scrollers that never reset `scrollbar-color` (transcript, tables, code, Bookmarks, History, task list, cards) and the viewer tabs now draw the 5 px bar instead of the webview's classic bar | the webview default sets `scrollbar-color` on `html` in a cascade layer (microsoft/vscode `src/vs/workbench/contrib/webview/browser/pre/index.html`, read 2026-12-25); the root reset of F1 undoes it page-wide, as the standard asks |

The scratch scripts named in section 6 (`rule-lines.js`, `mono-scan.js`) and the before and after screenshots stay outside the repository.

- Date: 2026-12-25 01:48 +07:00. Author: tech-lead (read-only audit; no product code changed).
- Tree: `.cache/20261222_worktrees/panel-int`, branch `feat/panel-int`, pinned at **b5748a67** (HEAD moved from e15b893b to b5748a67
  during the audit with 32c92ec2, "Finish the UI standard"; every `file:line` below is at b5748a67: `git show b5748a67:<file>`).
- Scope: `src/webview`, `media/panel/*.css`, `src/vscode`, `src/core`, weighted to `git diff v2.0.0..b5748a67` (94 commits; CSS +938 / -298).
- Owner rule: "make sure it is reusable, I do not want code written twice". Standard: `docs/ui-standard.md` ("no surface keeps a private
  copy of a number").
- Key route: `tools/release/key-route-approval.js` `KEY_ROUTE_FILES` (113 JS files, the local `require` closure of 9 entries). CSS files
  are not in it. Each item says whether it touches a file of that list (**KR**); a KR change voids the owner's approval commit and needs a
  new security review.

## 1. Result

| | Count |
|---|---|
| Duplications found | **23** (10 in A, 13 in B) |
| A: before 2.0.1 | 6 tasks, about **1,000 to 1,300 changed lines**, about **550 lines removed net of the shared units** (estimate, +-30 %), 0 KR files |
| B: after 2.0.1 | 13 items, about 450 more lines; 5 of them touch KR files |
| Guard | one static unit test with a ratchet baseline (task A6) |

The tokens are already shared (`--familiar-ui-*`, panel-tokens.js:29-63). What is written many times is the **rule** that uses them:
the same title row, close button, text button, scrollbar, footer, section heading and list row are declared once per view, each under its
own class and often its own alias token. Fresh evidence that it keeps happening: 32c92ec2 (landed during this audit) gave Bookmarks its own
segmented control (`panel.css:682-745`) and its own secondary-button colours (`bm-button-bg/fg/hover`, panel-tokens.js:466-468), a third
copy of `rpt-button-*` (panel-tokens.js:461-462) and `dgs-secondary-*` (digest-tokens.js:29-31).

## 2. Ranked list

Rank = lines saved x number of copies x drift seen (copies that already disagree), divided by risk. "Saved" is an estimate from the
measured rule sizes (scratch `rule-lines.js` and `mono-scan.js` in this folder, run against b5748a67).

### A. Before 2.0.1 (low risk, mostly new since v2.0.0, no KR file)

| # | Duplication | Every copy (b5748a67) | Shared unit | Saved | Drift already seen | Risk | KR |
|---|---|---|---|---|---|---|---|
| A-R1 | Thin scrollbar (5 px, radius 3, no buttons, no track): **11 surfaces, 37 rules, 177 lines** | agents.css:203,213,219 (`.agt-scroll`, `.agt-box`), agents.css:935,939 (`.dgs-scroll`), panel.css:954,962,969,977 (pane, bm, history), panel.css:1082,1086 (todo), panel.css:1817,1825,1835,1841 (rpt, dirs), sq.css:126,130,134, cards.css:124-156,188,192, composer.css:629,633, transcript.css:77-106 (`.tx-scroller`, `.table-scroll`), transcript.css:108-125 (`.code-body`); plus `scrollbar-color: auto` x9 and `scrollbar-gutter: stable both-edges` x8 | One page-wide rule in a "UI primitives" block at the top of panel.css (`*::-webkit-scrollbar`, `-thumb`, `-thumb:hover`, `-button`, `-track`, `-corner`), the same block in diagram-viewer.css for the tabs; keep only real overrides (`.tx-scroller` track margin transcript.css:77, `.crd-list` rest-hide cards.css:148) | ~135 | Thumb radius 5 instead of 3 in 4 copies (panel.css:1087, transcript.css:95, transcript.css:119, composer.css:634); hover colour in 4 of 11; dark thumb `#767676` (agt-scroll-thumb, panel-tokens.js FIXED) vs `#737373` (scrollbar-thumb) | Low: a class rule always beats `*::` (specificity 0,0,1). See failure path F1 | No |
| A-R2 | Dialog title row (head, Title role, 24 px close): **7 dialogs, 40 rules, 272 lines**; close button built in JS **9 times**; the glyph span helper **4 local helpers + 6 inline** | CSS: agents.css:74,86,134-179 (`.agt-head/-title/-close`), agents.css:874,882,901 (`.dgs-pop-*`), agents.css:1413,1448,1489 (`.cv-*`), panel.css:1204,1213,1220 (`.dirs-*`), panel.css:1674,1687,1694-1713 (`.rpt-*`), sq.css:49,59,76 (`.sq-*`), panel.css:1038,1046 (`.todo-pop-*`; title `font-weight: 600` literal at panel.css:1047). JS close: agents.js:91, command-view.js:50-51, rewind-dialog.js:20-21, report-dialog.js:188-189, queue.js:150-151, digest.js:111, sidequestion.js:60-61, renderers/full-view.js:12-13, file-links.js:220-221. Glyph: agents.js:72, todo.js:10, copy-feedback.js:14, render.js:53, command-view.js:30 (variant) | CSS: `.ui-head`, `.ui-title`, `.ui-icon-button` in the primitives block. JS: `glyph(name, cls)` and `closeButton({ label, cls })` exported from the existing `src/webview/dom.js` | ~150 | `.icon-button` is defined twice and resolved by load order (panel.css:263 scoped to the header with a comment explaining the clash, transcript.css:1040 at the 25 px action pitch); sq close uses `.sq-icon`, Report Issue `.rpt-close`, others `.agt-close` | Low: geometry is token-equal today; ui-standard.test.js and header-geometry.test.js measure it | No |
| A-R3 | Text button 26 high, primary and secondary: **8 copies, ~230 lines** (cards excluded) and their colour tokens: **5 primary sets, 3 secondary sets** | agents.css:704,716,720 (`.agt-btn`), agents.css:906,920 (`.dgs-new`), agents.css:1198-1228 (`.dgs-btn`, `.dgs-rec`; also used by Manage Directory, panel-html.js:110-130), panel.css:868-896 (`.bm-show`, `.bm-show-all`), panel.css:1899-1922 (`.rpt-btn`, `.rpt-primary`), sq.css:346-364 (`.sq-ask`), diagram-viewer.css:44-102 and plan-review.css:209-243 (`.dgv-button`, two diverging copies). Tokens: digest-tokens.js:26-31, panel-tokens.js:461-468, sq-tokens.js:68-70, composer-tokens.js:140-142, card-tokens.js:58-60 | `.ui-btn`, `.ui-btn-primary` in the primitives block; tokens `ui-btn-bg/-fg/-hover` and `ui-btn-primary-bg/-fg/-hover` in panel-tokens.js; one `.dgv-button` in diagram-viewer.css, loaded by the plan review (`panel-plan.js:120` `extraStyleUris`) | ~160 | `.dgv-button` copies differ (`:active`, `aria-pressed`, `line-height` only in one; `:disabled`, `:focus-visible` only in the other); secondary foreground has a fallback in rpt/bm, none in dgs | Low | No |
| A-R4 | Dialog footer (8 above, 12 sides and bottom, right-aligned, 8 apart): **4 copies, 38 lines** | agents.css:691 (`.agt-footer`), agents.css:1951 (`.cv-foot`), panel.css:1275 (`.dirs-actions`), panel.css:1681 (`.rpt-actions`) | `.ui-foot` | ~25 | `.dirs-actions` pads 12 on top (standard: 8) | Low | No |
| A-R5 | Section heading (Section role, 12 above, 4 below): **3 copies, 45 lines** | agents.css:532 (`.agt-sec-title`), agents.css:946 (`.dgs-section`), agents.css:1555 (`.cv-heading`) | `.ui-section` | ~25 | `.agt-sec-title` line 20 (agt-line) instead of Small 16 | Low | No |
| A-R6 | One-line list row (28 = body line + 4 + 4, padding 0 6, radius 4): **7 copies, ~80 lines** | panel.css:575 (`.history-option`), panel.css:768 (`.bm-row`), panel.css:1060 (`.todo-item`), panel.css:1121 (`.smn-item`), panel.css:1236 (`.dirs-row`), agents.css:258 (`.agt-row`), agents.css:1600 (`.cv-row`) | `.ui-row` (box, height, padding, radius, line); views keep layout (flex, gap) | ~40 | `.agt-row` uses `agt-row-height: 28px` literal (agents-tokens.js:39), so it does not follow `familiar.chatLineHeight` as the others do; `cmp-row-height` 32 (composer-tokens.js:71) | Low (excluding `.agt-row`, see B) | No |
| A-R7 | Surface tokens that hold a literal copy of a UI-standard value: **26 tokens** | 12 px Small: `bm-small-size` panel-tokens.js:123, `tx-small-size` :146, `cmp-small-size` composer-tokens.js:31, `crd-small-size` card-tokens.js:36, `sq-small-size` sq-tokens.js:29, `ses-small-size` session-tokens.js:14; 14 / 600 Title: `header-title-size` / `-weight` panel-tokens.js:73-74; 16 px icon: `header-icon-size` :104, `crd-icon-size` card-tokens.js:39, `sq-icon-size` sq-tokens.js:21; 4 px control radius: `header-pill-radius` :77, `bm-row-radius` :130, `tx-chip-radius` :228, `tx-mention-radius` :230, `cmp-btn-radius` composer-tokens.js:48, `ses-button-radius` session-tokens.js:26; 8 px surface radius: `tx-code-radius` :213, `crd-bar-radius` card-tokens.js:20, `ses-slot-radius` session-tokens.js:22, `agt-trace-prompt-radius` agents-tokens.js:76; scrollbar: `agt-scroll-width` agents-tokens.js:80, `crd-scrollbar-width/-radius` card-tokens.js:42-43, `cmp-scrollbar` composer-tokens.js:98, `sq-scrollbar-width/-radius` sq-tokens.js:50-51 | Each points at its `ui-*` token (`var(--familiar-ui-small-size)` and so on); the 6 scrollbar tokens and their FIXED entries are deleted once A-R1 lands | 0 lines, 26 fewer sources of a number | The point of the standard; a later change to `ui-small-size` today misses 6 surfaces | Very low: same computed values | No |
| A-R8 | Host setting reader `vscode.workspace.getConfiguration('familiar')` written inline although `editor.js:15` exports `cfg`: **6 sites** and **3 change listeners** in one constructor | panel.js:86, :158, :264 (x2), :280, :281; panel-context.js:11; listeners panel.js:338, :343, :345 | `cfg()` from editor.js (already used by extension.js, handoff.js, diagnostics.js, switches.js, moving.js); one `onDidChangeConfiguration` in panel.js that dispatches on `affectsConfiguration` | ~8 | none | Very low | No (input.js:187 is the KR copy, left for B) |
| A-R9 | Window registry validation re-implements shared checks: session id regex and folder check | windows.js:37 `SESSION_ID` = ids.js:7 (`ids.isSessionId`); windows.js:36,42 folder rule (C0 controls only) vs notice-owner.js:18-19,110-118 (`safeFolder`: C0, C1, U+2028/2029, network, unsafe, normalised) | `ids.isSessionId` (read only, ids.js is KR but is not edited); a new `src/core/local-folder.js` `plainLocalFolder(folder)` (the synchronous half of `safeFolder`), used by windows.js `extrasOf` and notice-owner.js `safeFolder` | ~5 | Two different control-character sets for the same value | Low: heartbeats only get stricter; a folder the new rule refuses was already refused at use time by `safeFolder` (failure path F3) | No |
| A-R10 | Guard against new copies | (none today: test/core/panel-tokens.test.js:72 and test/core/agents.test.js:308-320 only check literal px and unknown tokens) | `test/core/ui-reuse.test.js` + `test/core/ui-reuse-baseline.json` (section 4) | n/a | | Very low | No |

A total: about **550 lines** removed beyond the shared units (estimate), 0 KR files, every task below 400 changed lines.

### B. After 2.0.1, with the reason

| # | Duplication | Every copy (b5748a67) | Shared unit | Saved | Why not before 2.0.1 | KR |
|---|---|---|---|---|---|---|
| B-1 | Segmented control: **4 copies, 28 rules, 180 lines**, 3 ARIA models | agents.css:1854-1893 (`.cv-seg`, `aria-pressed`, **filled** when selected: violates standard section 4), panel.css:682-745 (`.bm-seg`, `role=radiogroup`, `aria-checked`, check mark; new in 32c92ec2), composer.css:856-905 (`.cmp-ttl-choices`, listbox `aria-selected`), composer.css:1369-1430 (`.cmp-win-choices`) | `segmented({ options, value, onChange })` in src/webview + `.ui-seg` | ~120 | Not CSS only: one ARIA model and one keyboard model must be chosen (radiogroup recommended), the composer pop's key driving changes, and /usage-/config views change look (fill to check). Needs an a11y review | No |
| B-2 | Anchored popover controller (open, close, `aria-expanded`, outside pointerdown, focusout, Esc, focus return, `placePopover`): **7 copies** | todo.js:72-138, digest.js:152-472, media/panel/history.js:169-262, session-menu.js:65-81, media/panel/composer.js:703, media/panel/cards.js:712-733 and :803-835 | `createPopover({ button, pop, onOpen, focusFirst })` in src/webview | ~100 | cards.js is KR (2 copies); the copies differ on purpose in places (session-menu listens in capture phase, :81; others bubble), so a merge changes focus behaviour that 10+ page tests pin | Yes (cards.js) |
| B-3 | Modal focus trap and backdrop rule copied in agents.js | agents.js:134-170 vs modal.js:12-77 (the copy is admitted in modal.js:2-3, present at v2.0.0) | `createModal` with an `onKey` hook for the row keys | ~35 | Pre-existing; the agents dialog mixes the trap with roving rows in one handler | No |
| B-4 | User settings writer: `writeOnce` duplicates `rewriteOnce` (link check, bounded read, mode, error map, mkdir, backup, replace); `backupOnce` duplicates `firstCopy`; compact-window.js `changed` repeats the parse-guard of `writeOnce` | claude-settings.js:226-260 vs :286-320; :124 vs :277; compact-window.js:159-181 vs claude-settings.js:240-250 | `write` = `rewrite` with a `change` that splices one key | ~45 | Pre-existing (v2.0.0); writes the user's `~/.claude/settings.json`; needs its own concurrency and backup test pass | No |
| B-5 | Cross-window claim files (hashed name, mkdir 700, write 600 `wx`, release) | notice-owner.js:42-103 (new), auto-compact-claims.js:13-58, pending.js:17-18 claim suffix | `createClaimDir(dir, { ttlMs })` with a bounded `lstat` read | ~40 | Concurrency code across windows; finding (Low): auto-compact-claims.js:54 reads claim files with `readFile` and no size or type bound, which notice-owner.js:91-93 does bound | No |
| B-6 | Element helper `h()` and `icon()` copied in the classic scripts | media/panel/cards.js:38-45, media/panel/composer.js:125-148 (and dom.js:6-28 with a different API) | one classic `shared.h` on the page, or bundle these scripts | ~25 | cards.js is KR; the scripts are not bundled, so sharing needs a build change | Yes |
| B-7 | Roving arrow, Home, End index math: **10 copies** | digest-row.js:409, agents.js:168-171, todo.js:100-103, command-view.js:206, composer.js:698, copy-menu.js:6, plan-review.js:269, bookmarks.js:326, session-menu.js:105 | pure `nextIndex(key, at, count, { wrap })` in src/webview | ~40 | Pre-existing; touches every keyboard path; wrap and clamp differ by design and must be kept per call | No |
| B-8 | Mono role written as three declarations in **23 rules**, in 3 variants | plain (17 rules, e.g. transcript.css:866, agents.css:655, panel.css:1782), `min(code, editor)` cap only in diagram-viewer.css:145,205 and renderers/data/style.css:8; composer.css:188 uses inline size with a literal `0.85em` fallback and a 16 px line (standard: 12.25 / 18); transcript.css:880 inline code sets its own line height (standard: never) | one `ui-mono-font` shorthand token, or keep three declarations and let the A6 guard hold them | ~30 | `font:` also resets weight and variant (a regression in bold contexts); the two standard deviations are behaviour changes. The A6 guard stops new drift now | No |
| B-9 | Host copy to clipboard + confirmation: **13 `clipboard.writeText` sites, 3 confirmation channels** | panel-menu.js:105 (`menu.copied`), panel-status.js:226 (`composer.notice`), panel-composer.js:1505 (`note`), extension.js:105,1076,1081,1085, report.js:247, diagnostics.js:108, panel-sq.js:111, panel-plan.js:42, panel-preview.js:108, panel-transcript.js:77 | `copyAndConfirm(entry, text, key)` in src/vscode | ~15 | Needs a UX decision on one confirmation channel (ux-writing owner) | No |
| B-10 | Per-surface "Close" strings: **9 keys** | panel-copy.js:60,69,239, composer-copy.js:176,271, render-copy.js:10, agents-copy.js:14, sq-copy.js:14, digest-copy.js:10, report-copy.js:5 | keep per-surface labels (they differ: "Close Agents", "Close bookmarks"); unify only the 5 plain "Close" | ~5 | Low value; the copy tables are KR | Yes |
| B-11 | `cards.keyAnswers` read with its own `getConfiguration` | input.js:187 | `cfg()` | ~1 | KR | Yes |
| B-12 | Session id regex copy | terminal-waiting.js:18 vs ids.js:7 | `ids.isSessionId` | ~2 | KR | Yes |
| B-13 | Card buttons and `.agt-row` onto the shared button and row | cards.css:415-529 (`.crd-btn`, `.crd-primary`), agents.css:258 | `.ui-btn`, `.ui-row` (CSS selector list, no cards.js change) | ~50 | The approval cards are the surface where a visual regression costs most; `.agt-row` would start following the line-height setting (a behaviour change). Do with B-2 | No (CSS only) |

Also after 2.0.1 (structure, not a duplication count): one `media/panel/ui.css` linked by all four page kinds (chat panel, Report Issue tab,
plan review, preview and image tabs) instead of the A primitives living at the top of panel.css and diagram-viewer.css. It needs changes to
panel-html.js, report-html.js, the three tab builders, and the page harness (test/page/browser.js:184-188, test/page/full-page.js:22-25).

## 3. Brief for A (one epic: "UI reuse before 2.0.1")

### Goal, scope, acceptance

- Goal: every rule of `docs/ui-standard.md` sections 3 to 5 that A covers is declared once, and a unit test fails when a view declares its own.
- In: the files named per task below. Out: every `KEY_ROUTE_FILES` file (check below), `media/panel/cards.js`, the copy tables, B items,
  any visual change other than the three listed under "allowed changes".
- Allowed visible changes (all toward the standard): scrollbar thumb radius 3 in the 4 copies that use 5 (A-R1); the Agents dark thumb
  `#767676` becomes the panel's `#737373` (A-R1); `.dirs-actions` top padding 12 becomes 8 (A-R4); `.agt-sec-title` line 20 becomes 16 (A-R5).
  Anything else that moves in a page test is a defect of the task.
- Acceptance (epic):
  1. `git diff --name-only <A base>..<A head> -- $(node -e "console.log(require('./tools/release/key-route-approval').KEY_ROUTE_FILES.join(' '))")` prints nothing.
  2. The A6 guard passes and fails on each of its seeded negatives (section 4).
  3. End-of-unit run green (below); peak CPU and RAM reported.
  4. `docs/ui-standard.md` gains a short "Implementation" section naming the shared classes, tokens and helpers.

### Order

```mermaid
flowchart LR
  T1[A1 tokens] --> T2[A2 primitives and scrollbars]
  T2 --> T3[A3 title row and close]
  T2 --> T4[A4 buttons footer section rows]
  T1 --> T5[A5 host readers and window checks]
  T3 --> T6[A6 guard and docs]
  T4 --> T6
  T5 --> T6
```

A3 and A4 both edit agents.css and panel.css: run them one after the other (or in two worktrees with A4 rebased on A3), not in parallel on one tree.

| Task | Items | Files | Change | Est. changed lines |
|---|---|---|---|---|
| A1 | A-R7, A-R3 tokens | src/core/panel-tokens.js, agents-tokens.js, card-tokens.js, composer-tokens.js, sq-tokens.js, session-tokens.js, digest-tokens.js, command-tokens.js | 26 literal tokens become `var(--familiar-ui-*)`; add `ui-btn-bg/-fg/-hover`, `ui-btn-primary-bg/-fg/-hover` (secondary fg keeps the `--vscode-foreground` fallback); the old `dgs-*`, `rpt-*`, `bm-button-*`, `sq-button-*`, `cmp-button-*` colour tokens become aliases of them (deleted in A4 once unused). `crd-*` stay (KR-adjacent surface, B-13) | ~80 |
| A2 | A-R1, A-R3 (`.dgv-button`) | media/panel/panel.css (new "UI primitives" block at the top), agents.css, sq.css, cards.css (CSS only), composer.css, transcript.css, diagram-viewer.css, plan-review.css, src/vscode/panel-plan.js:120 | Page-wide scrollbar rule; delete the 11 copies but the two overrides; `scrollbar-color: auto` once (see F1); one `.dgv-button` in diagram-viewer.css and the plan review loads it; delete the 6 scrollbar tokens and the FIXED `agt-scroll-thumb` | ~250 |
| A3 | A-R2 | src/webview/dom.js (+ `glyph`, `closeButton`), agents.js, command-view.js, rewind-dialog.js, report-dialog.js, queue.js, digest.js, sidequestion.js, renderers/full-view.js, file-links.js, todo.js, copy-feedback.js, render.js, src/core/panel-html.js (dirs head, pane close), media/panel/panel.css, agents.css, sq.css, transcript.css (`.icon-button` clash) | `.ui-head`, `.ui-title`, `.ui-icon-button` in the primitives block; builders add the classes and use the helpers; per-view rules keep only what differs (agents back button and detail title, cv tile, sq divider). Keep the old class names on the elements: tests and other rules select them | ~320 |
| A4 | A-R3, A-R4, A-R5, A-R6 | media/panel/panel.css, agents.css, sq.css, diagram-viewer.css, plan-review.css; builders: src/webview/agents.js, digest.js, digest-row.js, report-dialog.js, bookmarks.js, sidequestion.js, queue.js, command-view.js, rewind-dialog.js, todo.js, session-menu.js, plan-review.js, preview.js, image-viewer.js, media/panel/history.js, src/core/panel-html.js | `.ui-btn`, `.ui-btn-primary`, `.ui-foot`, `.ui-section`, `.ui-row`; remove the copies; remove the alias colour tokens no longer used | ~380 |
| A5 | A-R8, A-R9 | src/vscode/panel.js, panel-context.js, src/core/windows.js, notice-owner.js, new src/core/local-folder.js | `cfg()` from editor.js; one configuration listener; `ids.isSessionId`; `plainLocalFolder` shared by both registries. O(length of the folder) per check, unchanged | ~70 (+ ~60 test lines) |
| A6 | A-R10 + docs | new test/core/ui-reuse.test.js, test/core/ui-reuse-baseline.json, docs/ui-standard.md | The guard of section 4; baseline taken after A2 to A5; "Implementation" section in the standard | ~200 |

Patterns to follow: tokens only through `--familiar-*` (test/core/panel-tokens.test.js:59-72 and test/core/agents.test.js:308-320 still
apply to every sheet); ratchet baseline as `test/vscode/menu-baseline.json`; `dom.js` `h` and `markup` for every new helper; no new runtime
dependency.

### Failure paths traced

- **F1 (A2, scrollbars).** The webview's default stylesheet sets `scrollbar-color` on the page, which disables `::-webkit-scrollbar`
  (Chromium 121+; comment in composer.css near its `scrollbar-color: auto`). `scrollbar-color` inherits, so one `:root, body { scrollbar-color: auto; }`
  may be enough, but where the default puts it is **[UNVERIFIED]**. Check first in the page harness (one scroller, 10 minutes). If the root
  rule does not restore the thin bars, give the scrollers one `.ui-scroll` class (`scrollbar-color: auto; scrollbar-gutter: stable both-edges`)
  instead of nine copies. Either way ui-standard.test.js measures 5 px bars on every listed scroller.
- **F2 (A3 and A4, class names).** Page tests select the old classes (`.rpt-close`, `.cv-head .cv-close`, `.agt-btn`, `.bm-seg`...). Adding
  the `ui-*` class next to the old one keeps them working; removing an old class is out of scope. A per-view rule that set a value the shared
  rule also sets must be deleted, not left to win by order; otherwise the guard (G2) fails.
- **F3 (A5, folder check).** A window whose first folder is a network share or holds C1 controls now publishes no `folder` in its heartbeat.
  The only reader, `NeedsNotice` through `safeFolder`, already refused such a folder, so "Go to Window" behaves the same; covered by a new
  case in test/core/windows.test.js (true and false positives: local absolute, UNC, `\u0085`, `\u2028`, 1,024 and 1,025 characters, relative).
- **F4 (A1, token alias).** An alias to a token that follows the line setting changes behaviour at a non-default `familiar.chatLineHeight`.
  A1 aliases only static values (px, weight); `agt-row-height` and `cmp-row-height` stay (B-13).

### Static checks (every task)

No linter or formatter is configured (no eslint or prettier config in the repository; `package.json` scripts: build, test, test:unit,
test:page, test:e2e, package, preflight). Per task: `node --check` on each changed `.js`, then `nice -n 10 npm run build`.

### End-of-unit run (after A6, once)

Check the load first (1-minute load below 16, `MemAvailable` above 20 %). Page tests run one file at a time (`--test-concurrency=1`).

1. Unit (changed units): `nice -n 10 node --test test/core/panel-tokens.test.js test/core/agents.test.js test/core/card-html.test.js
   test/core/panel-html.test.js test/core/digest-webview.test.js test/core/windows.test.js test/core/ui-reuse.test.js
   test/vscode/needs-notice.test.js test/vscode/panel.test.js test/vscode/panel-plan.test.js test/vscode/background-panel.test.js`
2. Page (the primitives block sits in panel.css, which every chat-panel page loads, so all chat-panel page files are affected):
   `FAMILIAR_REQUIRE_BROWSER=1 nice -n 10 npm run test:page` (it already covers ui-standard, header-geometry, popover-insets, agents-page,
   command-view, report-dialog, bottom-edge, cards, history-page, menus, session-menu, todo, bookmarks-page, sq-page, queue-items, digest-ui,
   plan-review-page, preview-page, image-viewer-page, a11y, typography, notices, notice-lines). Report peak CPU and RAM.
3. End to end: skipped; A changes no user flow (no host command, protocol message or session handling).
4. Key-route check of acceptance 1, and `npm run preflight` (development mode) shows no new problem.

### Rollback

One commit per task (A1 to A6), no data or schema; `git revert <sha>` in reverse order (A6 first). A5 heartbeats are backward compatible
both ways (older windows ignore nothing new; newer windows read older heartbeats with the same fields).

## 4. Guard that stops new duplication (task A6)

`test/core/ui-reuse.test.js`, static (no browser, part of `npm run test:unit`), reads every `media/panel/*.css`,
`src/webview/renderers/**/*.css`, `src/webview/**/*.js`, `media/panel/composer.js`, `media/panel/history.js`, and the token tables. Counts
that A cannot bring to zero go in `test/core/ui-reuse-baseline.json`; a count may only go down (the test prints how to lower the baseline).

| Check | Fails when | Allowed (with reason in the baseline) |
|---|---|---|
| G1 Scrollbar | a `::-webkit-scrollbar` rule appears outside the primitives blocks of panel.css and diagram-viewer.css | `.tx-scroller` track margin, `.crd-list` rest-hide |
| G2 Title role | a rule outside `.ui-title` sets `font-size: var(--familiar-ui-title-size)` or a title weight (600, 700, `bold`, `var(--familiar-ui-title-weight)`) on a selector ending in `-title` or `-head` | markdown headings (`.md h1` to `h6`), table heads |
| G3 Icon button and close | JS outside dom.js builds a button holding `svg('close')` or `icon('close')`; CSS outside the primitives sets `width` and `height` to `var(--familiar-ui-icon-button)` | media/panel/cards.js (KR, B-2), composer chip remove (composer.js:178, B) |
| G4 Glyph span | JS outside dom.js writes `h('span', { class: 'glyph', 'aria-hidden': 'true' })` or defines a local `icon`/`glyph` helper | cards.js, composer.js (B-6) |
| G5 Mono role | a rule that sets `font-family: var(--familiar-font-mono)` sets a size other than `--familiar-tx-code-size`, `--familiar-tx-inline-code-size` or `min(var(--familiar-tx-code-size), var(--familiar-editor-font-size))`, or a line height other than `--familiar-tx-code-line` | composer.css:188 and transcript.css:880 until B-8 |
| G6 Private copy of a standard number | a token whose name does not start with `ui-` holds a literal equal to a `ui-*` value, for keys ending in `-size`, `-line`, `-weight`, `-radius`, `-height`, `-width` | the 12 px corner of bubbles and approval cards (standard section 3), `agt-row-height`, `cmp-row-height` (B-13) |
| G7 Button colours | `var(--vscode-button-(secondary)?(Background|Foreground|HoverBackground))` appears outside the `ui-btn-*` tokens | `cmp-switch-on`, `cmp-slider-fill`, `cmp-dot-fill` (not buttons), `crd-*` (B-13) |
| G8 Segmented control | a new selector matching `-seg\b`, `-segs\b`, `-choices\b` appears beyond the baseline | the 4 copies of B-1 until it lands |

Seeded negatives in the test itself (true and false positives): a fixture sheet with `.x-title { font-weight: 600 }` must fail G2, with
`.md h2 { font-weight: 600 }` must pass; `.x::-webkit-scrollbar {}` fails G1; a token `'x-small-size': '12px'` fails G6 and
`'x-small-size': 'var(--familiar-ui-small-size)'` passes; a mono rule with `font-size: 13px` fails G5; an empty sheet passes all.

## 5. Open items

| Item | Options | Recommendation |
|---|---|---|
| Where the shared primitives live in 2.0.1 | (1) top of panel.css + diagram-viewer.css, no loader change; (2) new media/panel/ui.css linked by all pages now (6 builders + harness); (3) selector lists only, no new classes | **(1)**: smallest diff and no page-builder or harness change before a release; (2) follows in B |
| Three visible changes in A (thumb radius 3, dark thumb `#737373` in Agents, Manage Directory footer 8, Agents section line 16) | accept as standard fixes; keep the old values as allowlisted exceptions | **Accept**: each is the standard's own value; owner set the standard on 2026-12-25 |
| Copy of this plan in the repository | keep in `.cache/` only; add as `docs/` plan file in A6 | **Add to docs/** in A6 (owner feedback: plans live in the repo's docs/, not only `.cache`); A6 already edits docs/ui-standard.md |
| B-1 segmented control model | radiogroup + check (as Bookmarks); listbox; toggle buttons | **radiogroup + check**: matches the standard and the newest copy; needs ux-decisions/a11y sign-off |

## 6. Evidence

- `git log --oneline v2.0.0..HEAD | wc -l` = 94; `git diff --numstat v2.0.0..HEAD -- media/panel/*.css` = +938 / -298.
- HEAD moved during the audit: e15b893b to b5748a67 (merge of 32c92ec2); all citations re-read with `git show b5748a67:<file>`.
- Key-route membership: `node -e "require('./tools/release/key-route-approval').KEY_ROUTE_FILES"` (113 files); every A file checked against
  it (none present); KR files among the findings: media/panel/cards.js, src/vscode/input.js, src/core/ids.js, src/core/path-scan.js,
  src/core/terminal-waiting.js, the copy tables (agents-copy, panel-copy, composer-copy, render-copy, sq-copy, digest-copy, card-copy).
- Rule sizes: `node .cache/20261225_reuse-audit/rule-lines.js b5748a67` (scrollbar 37 rules / 177 lines; title row 40 / 272; buttons 50 / 291;
  footer 6 / 38; section 6 / 45; segmented 28 / 180). Mono rules: `node .cache/20261225_reuse-audit/mono-scan.js .` (23 rules).
- Stylesheet loading: src/vscode/panel.js:746-755 (chat panel), src/vscode/report.js:144 (Report Issue tab reuses panel.css),
  src/vscode/panel-plan.js:120 and src/core/diagram-viewer.js:49-52 (plan review, preview and image tabs).
