---
title: SPK-P5 render budget report
date: 2026-12-22
status: complete, rebuilt from surviving data (original agent died before writing it)
---

# SPK-P5: render budget for the Familiar chat panel

Measured 2026-12-22 02:17 to 02:37 +07:00 (2026-12-21 19:17 to 19:37Z) in a real VS Code 1.151.1 webview, headless
(`--ozone-platform=headless --disable-gpu`), CPU i9-9900K (8 cores, 16 threads), `nice -n 10`.
Synthetic transcripts (seeded generator, `tools/gen-transcript.js`): `t10k` = 9,998 turns, 30.6 MB; `t30k` = 29,998 turns, 89.4 MB.
Nothing was re-run for this report except the bundle-size script (`tools/sizes.js`, esbuild only, no browser) and `npm view` for the
publish dates. No browser or VS Code process was started by this report.

## 1. Verdict

| # | Budget line | Verdict | Key numbers |
|---|---|---|---|
| 1 | 10,000-turn transcript opens to the last screen in <= 1 s | **PASS** | Median **277 ms**, max **440 ms** (8 opens, batch 2); max **650 ms** over all 15 cold opens, incl. the worst-loaded run. 30k turns: 352 to 530 ms. Headroom >= 350 ms. |
| 2 | Scrolls at 60 fps, no long task over 50 ms | **PASS, provisional** (headless cannot settle the frame-rate half; headed confirmation required, section 3) | Main thread idle 91 to 94 % at reading speed; `sync()` p50 **0.2 ms**, p99 **1.7 to 3.6 ms**, max **12.1 ms**. Long tasks > 50 ms at reading speed: **0 in 3 of 4 runs**, 1 (50 ms) in the run started at load 10.3. Frame p95 33.4 ms is a vsync-pacing pattern also present with no app code (section 3). |
| 3 | Live-tail append <= 16 ms per turn | **PASS** | Webview handler per turn p50 **0.5 to 0.7 ms**, p95 **1.1 to 2.1 ms**, max **7.5 ms** (batch 2; 12.8 ms in loaded batch 1). All main-thread work per turn (incl. style, layout, highlight): **2.5 to 3.8 ms** (batch 2). Burst of 20 turns per write: <= **0.37 ms** per turn. |
| 4 | Webview JS heap <= 150 MB | **PASS** | **3.1 MB** after open; **4.9 to 5.1 MB** after scrolling every item, expanding the largest result, and 300 appends (10k and 30k). 30x margin. Process RSS is a different number, see risk R4. |

Interpretation of line 3: "cost per turn" is read as main-thread time in the webview (what can drop a frame). The host side
(file scan, JSON parse, post) is off the UI thread: p99 per append message **6 to 26 ms**, max **27 ms**; it is not part of the
16 ms figure but is end-to-end latency (add about 8 ms watcher debounce).

## 2. Evidence per budget line

### 2.1 Line 1: open

`createToPainted` = from `createWebviewPanel` to two animation frames after every visible item is filled (no placeholder). It
includes webview boot, the host index scan and the first payload window. It excludes VS Code window start and extension activation.

| Run set | Data | Opens (ms) | Notes |
|---|---|---|---|
| batch 2, `b2open1..5` | 10k | 194, 313, 285, 440, 269 | load before 6.5 to 7.7 |
| batch 2, `b2full1..3` | 10k | 237, 308, 235 | |
| batch 1, `open1..5`, `full1`, `full2` | 10k | 260, 390, 271, 357, 650, 473, 283 | 650 ms: load 10.7 at start |
| `b2reopen` (same panel, reopened 6x) | 10k | first 322; reopens 166, 175, 182, 192, 186 | |
| `b2full30k`, `full30k`, `b2wc30k` | 30k | 352, 413, 530 | `b2wc30k` is the `will-change` variant |

Breakdown (10k, batch 2): host index **115 to 150 ms** (scan of 30.6 MB, about 265 MB/s), webview `ready` after **131 to 300 ms**,
init message to painted **57 to 73 ms**, webview `init` sync **37 to 48 ms**. 30k: index **264 to 295 ms**.
Long tasks during open: none (10k) except one 71 to 73 ms in `full1`/`b2full1` (at +131/+136 ms after load, probably webview script
evaluation) and 52 to 58 ms in 30k. Heap after open 3.1 MB, 413 DOM nodes.

### 2.2 Line 2: scroll

Scenarios (driver `tools/run.js`, `Input.synthesizeScrollGesture`, mouse): `scrollRead` 3,000 px/s requested, `scrollFast` 40,000 px/s,
`scrollWholeDown` 100,000 px/s (every item visited), plus 40 random jumps (scrollbar drag). Batch 2, after `will-change` was removed:

| Run | scrollRead p95 / >20 ms / >34 ms / LT>50 | scrollFast >20 ms / LT>50 | scrollWholeDown >20 ms / LT>50 | idle >20 ms |
|---|---|---|---|---|
| b2full1 (10k) | 33.4 / 268 of 1375 (19.5 %) / 0 / 0 | 6 / 0 | 1 / 0 | 0 of 180 |
| b2full2 (10k) | 33.4 / 133 of 689 (19.3 %) / 0 / 0 | 24 / 0 | 9 / 0 | 0 of 180 |
| b2full3 (10k, load 10.3) | 33.4 / 272 of 1359 (20.0 %) / 4 (max 83 ms) / 1 (50 ms) | 78 / 1 | 52 / 1 | 1 of 179 |
| b2full30k (30k) | 33.4 / 282 of 1361 (20.7 %) / 0 / 0 | 39 / 0 | 34 / 1 (62 ms) | 0 of 180 |

Main-thread cost per scroll frame (scrollRead): `sync()` p50 0.2 ms, p99 1.7 to 3.6 ms, max 8.2 to 12.1 ms; main thread busy 6.0 to 8.6 %;
script 207 to 266 ms and layout 94 to 124 ms over 13.4 s. DOM stays bounded (13 to 21 rendered items, 162 to 399 elements).
`want` round trips during a 35k px read: 3; during 360k px: 44; placeholder frames: 3 (read), 41 to 45 (fast), 73 to 85 (whole-down at
100k px/s, a speed no user scrolls).
Random jumps to a filled and painted window: p50 **45 to 61 ms**, p95 **62 to 133 ms**, max 144 ms, 0 failed, 0 long tasks (one in b2full3).

### 2.3 Line 3: append

296 turns appended one per write every 60 ms (`appendPinned`, view stuck to the bottom), 99 while scrolled up (`appendReading`), 5 writes of
20 turns (`appendBurst`). Batch 2, three 10k runs and one 30k run:

| Metric | appendPinned | appendReading | appendBurst |
|---|---|---|---|
| handler per turn p50 / p95 / p99 / max (ms) | 0.6 / 1.4 to 2.0 / 2.0 to 4.8 / 2.4 to 7.5 | 0 / 0.1 / 0.1 to 0.3 / 0.1 to 0.3 | 0.16 to 0.27 / 0.25 to 0.38 / same / same |
| main thread total per turn (ms) | 2.9, 3.1, 3.8, 3.1 | 1.9, 4.5, 2.5, 1.9 | 1.4 to 1.9 |
| layout per turn (ms) | 0.31 to 0.46 | 0.06 to 0.17 | 0.11 to 0.17 |
| frames > 20 ms | 0, 2, 1, 0 of about 1,715 | 0 | 0 |
| long tasks > 50 ms | 0 | 0 | 0 |

Worst handler call for one message: 7.5 ms (pinned) and 7.5 ms (a 20-turn burst message), both under 16 ms.
Host side per message: p99 6.0 to 19.9 ms, max 8.8 to 27.4 ms (`appendPinned`).

### 2.4 Line 4: heap

| Moment | JS heap used (after GC) | Nodes |
|---|---|---|
| after open (10k and 30k) | 3.1 MB | 413 / 475 |
| after a pass over every item | 4.7 to 5.0 MB | 526 to 1,028 |
| after expanding the largest result (554 KB line, 10k; 573 KB, 30k) | 4.7 to 5.0 MB | |
| after 300 appends and final | 4.8 to 5.1 MB | |

Bounded by design: payload cache capped at 800 items, about 15 rendered items. Expanding the largest result took 27 to 43 ms with no long task.
Webview renderer process RSS (not the budget line): 129 MB empty, **294 to 298 MB** after a full pass on 10k, **423 MB** on 30k,
back to **145 to 167 MB** at close. The JS heap explains only 5 MB of it, so the rest is Blink DOM, layout and software-raster memory
that the allocator holds after the pass.

## 3. The scrollRead frame-time question

Observation: scrollRead frame p95 = p99 = **33.4 ms**, about **20 %** of frames over 20 ms (268/1375, 133/689, 272/1359, 282/1361).
Question: does it fail "60 fps", or is it a headless `requestAnimationFrame` artefact?

**Decision: not an app failure on the evidence we have; the frame-rate half of line 2 stays PASS (provisional) until a headed run
confirms it. The data excludes main-thread cost as the cause; it does not prove the whole 20 % is an artefact (see E6).**

| # | Evidence | Reading |
|---|---|---|
| E1 | Frames are exactly 1 or 2 vsync intervals (16.7 or 33.4 ms). p95 = p99 = max = 33.4. No frames at 20 to 33 ms; 0 frames > 34 ms in 3 of 4 runs. Mean 19.9 ms = 16.7 + 0.19 x 16.7, so about 1 frame in 5 skips one vsync. | A skipped vsync, not a slow frame. Slow JS gives a spread of durations, not a single quantised step. |
| E2 | Main thread is idle: busy 6.0 to 8.6 %, `sync()` p50 0.2 ms, p99 1.7 to 3.6 ms, max 12.1 ms (< 16.7). | The app's per-frame work always fits a frame; it cannot explain 20 % of frames missing one. |
| E3 | Inverse load relation: `scrollFast` moves 14x more pixels per frame, with 3 to 4x more main-thread work (busy 20 to 32 %), yet only 0.3 to 4.4 % of frames exceed 20 ms (6/1856, 24/1217, 78/1772 at load 10.3, 39/1820). | If the app drove it, heavier work would give more slow frames. |
| E4 | Idle control with the same sampler: 180 frames, mean 16.67 ms, 0 over 20 ms in 3 of 4 runs. | rAF runs at 60 Hz when no gesture is in flight. So the skips appear only under the synthetic gesture. |
| E5 | Control page `ctl-2026-12-21T1902` (3,000 plain rows, no virtualisation, no per-scroll JS, main thread busy 2.9 %): scrollRead p95 **33.3**, p99 33.4, **72 of 755 = 9.5 %** frames over 20 ms. | The same 33.4 ms pattern is produced with zero app code. This is the artefact baseline of the headless, software-composited, `nice 10` setup. |
| E6 (counter) | Our page shows about **2x** the control's rate (19.3 to 20.7 % vs 9.5 %), and its gesture covered only **34,555 of 40,000 px** in 13.4 s (2,580 px/s) vs the control's 40,000 px. About 14 % of gesture ticks were lost. | An app-attributable share is possible and not excluded: a virtualised list needs a main-thread commit per scroll tick (the compositor cannot scroll alone), and under software raster and CPU contention (load 6.4 to 10.3 on 16 threads, `nice 10`) a commit can miss its vsync. Unmeasured: compositor, raster and browser threads. **[UNVERIFIED hypothesis]** |
| E7 | Load matters: the single run started at load 10.3 (b2full3) has the only frames over 34 ms (4, max 83 ms) and the only long task at reading speed. Batch-1 `full1` (load 12.7) had p95 50 ms, 43 frames over 34 ms, 9 long tasks. | The environment, not only the app, moves the tail. |

Sampler defect found (does not change the verdict): `spike.sampleFrames` does not cancel a previous rAF chain when sampling is
re-enabled quickly, so in `b2full1`, `b2full3`, `b2full30k` (and `full1`, `full30k`) the scrollRead frame count is 2 to 3x too high
(frame times sum to 27.4 s over a 13.4 s gesture). `b2full2` has a single chain (689 frames, 13.7 s) and the same 19.3 % rate,
so the ratios hold; absolute counts must not be quoted.

### Headed confirmation (recommended for the E2E phase, E9)

Why: removes the three confounders (headless synthetic BeginFrame source, software raster, `nice` on a loaded host) and measures the
compositor, which headless data cannot.

| Item | Plan |
|---|---|
| Environment | Same VS Code 1.151.1 build, a real display, real vsync, GPU compositing as the user has it (`ccrew gpu probe` first), fresh ephemeral user-data dir (never the user's profile), load < 8 on 16 threads, not `nice`d down, 5 runs. |
| Input | Wheel events at 43 px per frame (about 2,600 px/s) for 30 s through `Input.dispatchMouseEvent` type `mouseWheel`, plus the same 40k px/s run as `scrollFast`. |
| Instruments | rAF deltas with a generation token (fixes the sampler defect); `PerformanceObserver` for `longtask`; a `Tracing` capture with the `devtools.timeline.frame` category to read dropped and partially presented frames and to see which thread missed the deadline [UNVERIFIED: category names for Electron's Chromium, check at run time]. |
| Baseline | Run the control page (`web/control.js`) in the same session and same conditions. |
| Pass criteria (proposal) | <= 3 % of frames over 20 ms, 0 frames over 50 ms, 0 long tasks over 50 ms, in >= 4 of 5 runs, and not worse than the control by more than 2 percentage points. |
| If it fails | Candidate causes ranked: per-tick DOM writes in `sync()` (batch row repositioning to threshold crossings), `contain`/`content-visibility` on rows, smaller overscan (1,200 px now), highlight slices (4 ms) moved to after scroll end. Each is a small change in `web/main.js`. |
| Cost | About 0.5 day; needs the owner's display session (a window opens on the desktop). Ask the orchestrator before starting. |

## 4. Recommended architecture

The panel renders; the extension host indexes and serves. This is the spike's design, kept.

```mermaid
flowchart LR
  F[Transcript jsonl] -->|stream scan| I[Host index]
  I -->|byte ranges| W[Window reader]
  F -->|tail from committed offset| I
  W -->|items window| V[Webview list]
  V -->|want range| W
  I -->|height estimates, appends| V
```

### 4.1 Extension host indexing

| Aspect | Design (as spiked in `ext/model.js`) |
|---|---|
| Scan | One streamed pass (`readLines` of the existing core util): classify each line from its first 1,500 chars with two regexes, no `JSON.parse`. Store per item: byte offset (Float64), byte length (Uint32), kind (Uint8), height estimate (Uint16) = **15 B per item** (30k items: 450 KB). |
| Payload | On demand: one contiguous `read` of the window's byte range, one `JSON.parse` per item, then cap long texts (text and thinking 20,000 chars, tool result preview 4,000; full result on demand up to 200,000). |
| Live tail | Watcher (8 ms debounce) plus 500 ms poll. Read from the committed offset to the last newline; a final line without a newline is not committed. Append path costs O(appended bytes). |
| Height estimate | From kind and byte length. Measured on render and corrected by the webview. Mean absolute relative error **0.497**; total height grew **+12.9 % (10k) and +12.4 % (30k)** after a full pass. |

Changes needed before production (not spiked): truncation or rewrite detection (size < committed offset, or a changed head hash)
which triggers `reset`; a sidecar index cache keyed by path, size, mtime and head/tail hash so a reopen skips the scan; a tail-first
open for very large files (read the last N lines backwards, show them, finish the index in the background); `want` windows capped at
about 60 items so a parse never holds the shared extension host more than a few ms (spiked window of 200 items took p95 10 to 25 ms,
max 36 ms at 10k and 82 ms at 30k); window parse moved to a `worker_threads` worker if the cap is not enough.

### 4.2 Message protocol

Spiked messages (JSON, host to webview, and back):

| Direction | Message | Payload |
|---|---|---|
| W to H | `ready` | none |
| H to W | `init` | `est` (height per item, all n), `items` (last 80) |
| W to H | `want` | `from`, `to` (missing run, +- 60 items prefetch) |
| H to W | `items` | window of payloads |
| H to W | `append` | `est` of new items, their payloads |
| W to H / H to W | `full` | one tool result block, uncapped to 200,000 chars |

Production protocol (to be fixed by the tech lead in E2; typed and versioned per plan section 6): add `v` on every message; an `epoch` number set
at `init`/`reset` and echoed by `want`/`items` so stale replies after a reopen or rewrite are dropped; a monotonic `seq` on `append`
so a gap triggers a resync; `est` sent as a transferable typed array instead of a JSON array; coalesce `want` per frame and let the
host cancel a superseded window; the webview never sends file paths, only item indexes (the host owns the path); strict CSP as
spiked (`default-src 'none'`, nonce on script and style).

### 4.3 Webview virtualisation

| Aspect | Design (as spiked in `web/main.js`, `web/fenwick.js`) |
|---|---|
| Positions | Fenwick tree over item heights: offset to index and index to offset in O(log n); height correction O(log n); append O(log n). |
| Window | Visible range plus 1,200 px overscan above and below (13 to 21 items in DOM, 162 to 399 elements). Rows layer moved with one `translateY`. |
| Payloads | LRU of 800 items; the first missing run in the window is requested; placeholders (`min-height` = estimate) shown until it arrives. |
| Frame budget | `sync()` fills visible items first, then overscan, stops at 8 ms and reschedules; heights measured in one batched read (one forced layout); scroll position corrected by the height delta above the viewport so the view does not jump. |
| Markdown and code | Rendered at fill time from the cached payload; code highlighted later in 4 ms idle slices; blocks of unknown language stay plain. |
| Stick to bottom | `stick` when within 8 px of the end; appends then re-sync, otherwise they only grow the spacer. |
| Do not | Put `will-change` on the rows layer (see R5). |

Accessibility and the real transcript are not covered by the spike: the virtual list needs `role="log"`/`list` semantics, keyboard
paging, find-in-page behaviour and screen-reader announcements for appended turns. Find-in-transcript cannot rely on the browser's
find for unmounted rows; it must go through the host index. These are E3 tasks.

## 5. Dependency comparison (bench1 to bench3)

Benchmark `out/bench1.json`: run inside the webview (same V8 as production), corpus of 1,500 assistant text blocks (1.05 M chars) and
1,038 code blocks (11,301 lines), 5 repetitions after a warm-up. `bench2.json` and `bench3.json` are **empty (0 bytes)**: those runs
did not finish, so the numbers below are one run. Timer resolution is 0.1 ms (p50 shows 0), so means are the usable figure.
Sizes: minified and gzipped, esbuild, each alone (`tools/sizes.js`, run 2026-12-22 02:43 +07:00). Publish dates:
`npm view <pkg> time.modified`, 2026-12-22 (this is the last registry modification, a proxy for upkeep, not a release count).

### 5.1 Markdown

| Option | Version, licence | Last modified | Min / gzip | Mean ms per block (max) | Notes |
|---|---|---|---|---|---|
| marked | 18.4.2, MIT, 0 deps | 2026-12-15 | 61.4 KB / 18.7 KB | 0.050 (3.0) | CommonMark and GFM; renderer overrides escape raw HTML and images, link allowlist. |
| markdown-it | 15.2.0, MIT, 6 deps | 2026-12-21 | 103.2 KB / 42.4 KB | 0.037 (3.4) | CommonMark; plugin ecosystem; 2.3x the gzip size of marked. |
| mini (own, `web/md-mini.js`) | ours, MIT | n/a | 2.3 KB / 1.0 KB | 0.011 (0.7) | Subset only: one-level lists, no nested lists, no setext headings, no reference links, no nested emphasis. We own every bug. |
| (not benchmarked) micromark | 4.0.3, MIT, 17 deps | 2026-09-26 | 53.9 KB / 15.8 KB | n/a | Listed for size only. |

All three are far below any budget (0.01 to 0.05 ms per block against a 16 ms frame; the worst block 3.4 ms). Speed does not decide.
The XSS check (`tools/xss.js`, `data/xss.jsonl`, all three renderers) ran, but its output was not saved (no result file), so it is
**not evidenced**; the renderers' escaping is by construction (raw HTML escaped, `safeHref` allows only http, https, mailto).

### 5.2 Highlighting

| Option | Version, licence | Last modified | Min / gzip (core + 6 languages) | Mean ms per block (p99, max) | Output HTML for 1,038 blocks |
|---|---|---|---|---|---|
| highlight.js | 11.13.0, BSD-3-Clause, 0 deps | 2026-12-15 | 45.1 KB / 14.7 KB | 0.135 (0.7, 2.4) | 1.32 MB |
| Prism | 1.30.0, MIT, 0 deps | 2026-09-08 | 24.1 KB / 9.5 KB | 0.082 (0.4, 3.8) | 2.21 MB (1.7x) |
| plain (escape only) | n/a | n/a | 0 | 0 (0.1) | 0.28 MB |

### 5.3 Choice

**marked 18.4.2 for Markdown and highlight.js 11.13.0 (core plus the six spiked languages, lazy, idle slices) for code.**

| Pick | Reason |
|---|---|
| marked | Complete CommonMark/GFM (Claude output uses nested lists, tables, links) at 61 KB with zero dependencies and maintained as of 2026-12-15; markdown-it is as fast but 1.7x larger with 6 dependencies, and the mini renderer is smaller but lacks nested lists and shifts every parsing and escaping bug onto us. Speed is irrelevant (<= 0.05 ms per block). |
| highlight.js | 0.135 ms per block is irrelevant; what matters is the output: 40 % less HTML than Prism (fewer spans, fewer DOM nodes in a virtualised list), maintained as of 2026-12-15, BSD-3-Clause is compatible with the MIT bundle (keep the notice). Prism is smaller and faster but its output is 1.7x heavier and its last change was 2026-09-08. |

Both need `dependency-evaluation` (full vulnerability and licence record) before they are added; this section is the comparison
input, not the approval. Recheck the versions at that time.

## 6. Complexity of the hot paths

n = items, B = bytes of the file, k = items in the DOM (13 to 21), w = items in a window, L = bytes of one line.

| Path | Time | Space | Measured |
|---|---|---|---|
| Host index scan (open) | O(B) streamed; per line O(min(L, 1500)) for the regexes plus O(L) for `byteLength` | O(n) at 15 B per item, plus O(max L) for the line buffer (largest seen 554 KB) | 115 to 150 ms for 30.6 MB; 264 to 295 ms for 89 MB |
| Host `window(from, to)` | O(bytes of the window) read plus w `JSON.parse` | O(bytes of the window) | p50 5 to 8 ms, p95 10 to 25 ms for about 200 items |
| Host append (tail) | O(appended bytes) plus O(appended items) | O(appended items) | p99 6 to 26 ms per message |
| `init` message | O(n) to build `est` and clone it | O(n) in the message (about 50 KB at 10k) | init sync 37 to 48 ms in the webview |
| Fenwick build | O(n) | 8 B per item | within the init sync above |
| Fenwick offset or index lookup, height correction, append | O(log n) | none | negligible |
| `sync()` per scroll frame | O(k log n) for positions, O(window scan) for missing payloads, O(k) for DOM and one forced layout | O(k) DOM nodes; arrays 6 B per item (`heights` 4, `measured` 1, `requested` 1) | p50 0.2 ms, p99 1.7 to 3.6 ms, max 12.1 ms |
| Payload cache (LRU on `Map`) | O(1) per get and put | bounded: 800 items | heap 5 MB |
| Markdown render | O(chars of the block), linear in practice | O(output HTML) | 0.05 ms per block |
| Highlight | O(chars of the code block) | O(output spans) | 0.135 ms per block, 4 ms slices |
| Expand one result | O(chars), cap 200,000 | O(chars) | 27 to 43 ms for 554 KB |

Nothing is quadratic in n, B or L. Total webview memory is O(n) for the small typed arrays and O(1) for payloads and DOM.

## 7. Risks

| # | Risk | Effect | Options | Recommendation |
|---|---|---|---|---|
| R1 | Frame pacing unverified outside headless (section 3), with an unexplained 2x versus the control and 14 % lost gesture ticks | Line 2 could fail on a real display | (a) headed run now, 0.5 day; (b) headed run in E9; (c) ship as is | **(b) plan it in E9, but run (a) before E3 hardens the list code if the owner's display is free**, because a fix would change `web/main.js` structure. |
| R2 | Open time scales with file bytes, not turns. Synthetic turns average about 3 KB; real transcripts with large tool outputs or inline images may be 10x larger. At about 265 MB/s, 1 s is reached near 250 to 300 MB (estimate, warm cache; a cold disk is slower) | Line 1 fails on the biggest real sessions | (a) sidecar index cache keyed by size, mtime, tail hash; (b) tail-first open, index in the background; (c) cap and tell the user | **(a) plus (b)**: reopen costs about 5 ms, first open shows the last screen in about 100 ms regardless of size. Verify with a real-transcript size survey (counts only, no content) before E3. |
| R3 | Shared extension host blocked by a large `want` window (up to 82 ms at 30k) | Other extensions stutter | window cap about 60 items; worker thread | Window cap first (one line), worker only if measured need. |
| R4 | Process RSS peaks at 294 to 298 MB (10k) and 423 MB (30k) after a full pass; JS heap is only 5 MB | If the owner meant total webview memory, line 4 would read differently (it drops to 145 to 167 MB at close) | (a) keep the JS-heap definition, report RSS beside it; (b) redefine the line as RSS <= X MB; (c) release memory when the panel is hidden (`retainContextWhenHidden: false` plus state restore) | **(a)**, and use (c) for hidden panels; the owner confirms the definition. |
| R5 | `will-change` on the rows layer degraded batch 1 (jump p50 878 ms at 30k, `full1` p95 50 ms with 9 long tasks) and was removed for batch 2; re-enabling it in `b2wc30k` (4 jumps, 48 to 83 ms) did not reproduce the 878 ms, so the root cause is **not proven**; load 12.7 at the start of `full1` is a confounder | A silent regression if someone adds it back | (a) forbid it by a code comment and a review rule; (b) bisect properly in the headed run | **(a)** now, (b) inside the headed run. |
| R6 | Height estimates are off by about 50 % per item; the total grows 12 to 13 % after reading everything | Scrollbar thumb size and position drift; anchor corrections on fast scroll | calibrate estimates per kind from real data; persist measured heights in the sidecar index | Calibrate from real transcripts in E3; persist heights with the sidecar (R2). |
| R7 | Highlight theme: highlight.js classes need a mapping to the user's VS Code theme (no syntax token variables in the webview) | Colours differ from the editor | map to `--vscode-*` base colours by theme kind (`vscode-dark`, `vscode-light`, high contrast) | Do this in E3; decide with the product designer. |
| R8 | Test coverage of the data: synthetic only; no images, no sidechain, no compaction, no non-ASCII stress; XSS output unsaved; bench run once | Numbers may not transfer | add a small anonymised real-shape corpus (conformance corpus of familiar-mobile) and rerun | Rerun the open and append scenarios on the conformance corpus in E9. |
| R9 | Sampler defect (section 3) and `bench2`/`bench3` empty | Some reported counts are inflated; micro-benchmark has one run | fix the driver (generation token), rerun bench | Fix when the headed run is built; no decision depends on them. |

Process note: batch 1 and batch 2 differ by the `will-change` removal; the results used for verdicts are batch 2 unless stated.
Machine load was 6.4 to 12.7 (1-minute average) at run start on 16 threads; the host was shared with other work, so tails are pessimistic.

## 8. Files and how to reproduce

| What | Path |
|---|---|
| Raw results | `spikes/render/out/*.json` (summaries: `out/summ.py`), `spikes/render/runs/*/result.json`, per-run host log `runs/*/ctl/host.log` |
| Synthetic data | `spikes/render/data/` (`t10k`, `t30k`, `append-src`, `xss`) |
| Spike code | `.cache/20261222_worktrees/panel-spike/spike/render/` (`ext/model.js`, `ext/extension.js`, `web/main.js`, `web/fenwick.js`, `tools/run.js`, `tools/batch1.sh`, `tools/batch2.sh`) |
| Rerun | `nice -n 10 timeout 700 node tools/run.js --data t10k --label x --scenarios open,idle,scroll,expand,append` (launches VS Code headless: display variables removed, `--ozone-platform=headless`, own process group, TTL 12 min). Check `uptime` first; at most 2 at a time. |

Never opened: the code of Anthropic's VS Code extension. The real `~/.claude` was not read; the data is synthetic.
