# Performance

How fast Familiar for Visual Studio Code lists, refreshes, searches and draws a large Claude Code history, how that is measured, and the thresholds for release readiness. The numbers are measured; the thresholds are **decided** (owner, 2026-12-21).

## What is measured

`tools/bench/` runs Familiar's real code from `src/core/` against a synthetic Claude config folder. It never reads the real `~/.claude`.

| Step | Tool | What it does |
|---|---|---|
| Build the data | `node tools/bench/generate.js --out <new folder>` | Writes `projects/<encoded folder>/<uuid>.jsonl` transcripts, `jobs/<id>/state.json` and `agents.json`, with the record shapes of `test/fixtures/claude-2.1.348/`. Seeded: the same seed and parameters give byte-identical files. |
| Measure | `nice -n 10 node tools/bench/run.js --dir <that folder>` | Runs the phases below and prints one JSON summary (progress goes to stderr). |

Default tree (10,000 transcripts, 2,208,054,377 bytes = 2.06 GiB; 2.1 GiB on disk):

| Part | Files | Size | Shape |
|---|---|---|---|
| Small | 9,690 | 229 MB in total | 2 to 64 KiB each |
| Medium | 300 (3%) | 468 MB | 256 KiB to 4 MiB |
| Big | 10 | 1,511 MB (largest 183 MB) | 50 to 200 MB each; a few lines over 1 MiB (tool output Familiar skips) |
| Titles | 2,038 AI titles (20%), 397 custom titles (4%) | | the rest fall back to the first prompt |
| Background tasks | 1,041 transcripts (10%) | | launch records and `<task-notification>` records; the 30 running jobs have tasks that never finished |
| Jobs | 200 background jobs (30 running), 986 project folders | | |
| Search words | common `function` (in 9,062 transcripts), rare `quokkaflux` (in 6) | | the rare word sits in the tail of each file, inside the index window |

With less than 20 GB free and no explicit size, `generate.js` uses 2,000 transcripts and 400 MB instead (`--transcripts`, `--total-mb`, `--seed`, `--jobs`, `--running`, `--big`, `--rare-hits` change it). It refuses a folder that is not empty and anything inside a Claude config folder (`<home>/.claude` for `$HOME` and for the account's home, and `CLAUDE_CONFIG_DIR`; real paths are compared, so links do not hide it, and case is ignored on macOS and Windows). `run.js` applies the same check to the folders its manifest names and refuses any that lie outside `--dir`, because it appends to transcripts with `--grow`.

Phases of `run.js`, in the order the extension reaches them (one process, as in the extension host):

| Phase | Code under test | Reached from |
|---|---|---|
| `projectsCold`, `projectsWarm1..3`, `projectsAfterGrow` | `ProjectsSource.list` | `scanProjects`, every 60 s while Projects or Search is visible |
| `agentsCold`, `agentsWarm1..3` | `AgentsSource.list` | `pollAgents` (the `claude agents` call is answered from `agents.json` and the process table is empty: the CLI and `ps` are not measured) |
| `pendingCold` | `PendingTracker.observe` | `pollAgents`: the last 4 MiB of each running job's transcript |
| `viewModel` | `buildProjectTree`, `folderGroups` | the model step of `ProjectsProvider`, Background grouping (the bench's own synchronous copy, not the view path) |
| `viewPollProjects{Roots,Idle,Expanded}`, `viewPollBackground{Roots,Idle,Expanded}` | `ProjectsProvider` and `BackgroundProvider` (`src/vscode/views.js`) on the fake `vscode` of the tests: `changed()` (build the root rows in time slices, compare with the last ones) and VS Code's `getChildren` | `pollAgents` and `scanProjects` after every change of the lists. One poll per phase: `Roots` with changed rows and only the roots fetched, `Idle` with equal rows (nothing is built), `Expanded` after every folder was fetched (Expand All) with a changed row |
| `indexBuild` | `SearchIndex.build` | search prebuild, 20 s after the first scan |
| `searchCommon`, `searchRare`, `searchCommonAgain` | `SearchIndex.build` + `messages` + `searchEntries` | `Searching.run` (`src/vscode/searching.js`, lines 50 to 70) |

Per phase: wall time; the longest event-loop block (`perf_hooks.monitorEventLoopDelay`, 10 ms resolution, a new histogram per phase; the reported block is the histogram maximum minus the 10 ms resolution, checked with a known 200 ms block that read 207.9 ms); the peak heap and resident memory (sampled every 5 ms, so a lower bound); the heap kept after a forced GC. `--index-mb` sets the search index budget (default 64, the extension's default of `familiar.searchIndexMaxMB`), `--grow N` appends one record to N transcripts before the last phase (the tree is changed by it; `--grow 0` leaves it alone).

## Machine

| Item | Value |
|---|---|
| CPU | Intel Core i9-9900K, 8 cores, 16 threads, up to 5.0 GHz |
| Memory | 64 GB (63,395,348 kB) |
| Disk | ADATA SX8200PNP NVMe SSD, ext4 (`relatime`), not rotational |
| OS, Node | Linux 7.0.0-48-generic, Node v24.23.0 |
| Load during the runs | 1-minute load average 2.2 to 5.9 on 16 threads (other agents were running); each run at `nice -n 10`, one at a time |
| Date | 2026-12-21 |

macOS and Windows are not measured yet: `.github/workflows/bench.yml` (manual dispatch only) runs a 2,000-transcript tree on all three operating systems and uploads the JSON. It has not been run.

## Results on Linux (10,000 transcripts, 2.1 GiB), before and after the fixes

Two sets of five runs of `run.js`, each as the range of its five runs; three runs right after generating the tree and two after dropping the page cache of the tree (`sync`, then `posix_fadvise(DONTNEED)` on every file; that the pages were dropped was not checked, and the numbers hardly differ, so the work is CPU-bound). Each run also appended a record to 25 transcripts.

- **Before:** the code of `main` 7700060 (search: `index.build`, then every file's messages at once, then one synchronous match; refresh: all rows in one pass). Four runs used a tree from an earlier revision of the generator, the fifth the tree the committed generator makes (279 bytes of custom-title records differ). Load average 2.2 to 5.9.
- **After:** branch `perf/search-refresh` (the fixes of the findings below), a fresh tree from the committed generator, load average 1.0 to 1.4.

| Metric | Before | After |
|---|---|---|
| Cold listing (`ProjectsSource.list`, nothing cached) | 2,585 to 3,203 ms | **2,463 to 2,775 ms** (0.25 to 0.28 ms per transcript; longest block 2 to 11 ms) |
| Cold agent listing (200 jobs) | 22 to 35 ms | 22 to 30 ms |
| Pending-task scan (30 running jobs) | 25 to 47 ms | 31 to 46 ms |
| Project tree and folder groups for 10,000 sessions | 109 to 119 ms | 109 to 126 ms |
| Warm refresh (nothing changed), median of 3 per run | 179, 179, 231, 231, 245 ms (all lists 171 to 287 ms) | **171 to 178 ms** (all lists 171 to 214 ms) |
| Longest block in a warm refresh | **74 to 133 ms** | **2 to 16 ms** |
| Warm refresh after 25 transcripts grew | 163 to 189 ms | 160 to 227 ms |
| Warm agent refresh | 6 to 17 ms | 5 to 7 ms |
| Search index build (64 MB budget; the background prebuild, unchanged) | 3,655 to 4,327 ms | 3,655 to 4,016 ms; holds 5,645 to 5,647 of 10,000 files |
| Search, common word `function` | **5,123 to 5,819 ms** (a repeat 3,570 to 4,023 ms) | **1,598 to 1,679 ms** (a repeat 1,608 to 1,737 ms) |
| Search, rare word `quokkaflux` | 3,358 to 3,716 ms | **1,384 to 1,454 ms** |
| Files read from disk per search | 10,000 to 14,355 | **4,353 to 4,526** (10,000 minus the 5,474 to 5,647 files the budget holds) |
| Longest event-loop block, any phase | **375 to 419 ms** (in every search: 354 to 419 ms) | **32 to 41 ms** (in a search; rare word 14 to 26 ms) |
| Peak heap | 224 to 236 MB | **188 to 196 MB** (77 MB after GC, both) |
| Peak resident memory | 574 to 619 MB | 412 to 425 MB |

Sessions found: 9,068 to 9,070 before and 9,072 after for the common word, 6 for the rare one; the counts differ between trees only because the text of a transcript holds its folder's path (a different folder name moves the start of the 16 MiB tail window of the largest files). On this very tree the old and the new search return the same results in the same order for `function`, `quokkaflux`, `function session` and a word that is not there (checked once with the earlier code against the new code, same index budget); `test/core/search-chunked.test.js` checks it for 11 queries, two index budgets and three chunk sizes.

The same machine with the 2,000-transcript / 417 MB tree (`bench.yml` size, before the fixes): cold listing 647 ms, warm refresh 46 to 58 ms, search common 149 ms and rare 70 ms, longest block 82 ms, peak heap 64 MB. That tree fits in the 64 MB index, so it hides the search findings; with `--index-mb 8` (the smallest the setting allows) it reproduced them: search common 1,300 ms, 3,296 files read again per search, longest block 116 to 132 ms, peak heap 121 MB. It was not measured again after the fixes.

## Thresholds (decided 2026-12-21 by the owner)

Measured on the default tree at default settings, per run, on a machine like the one above. The numbers below are the decided limits; nothing enforces them in CI yet (`bench.yml` is manual).

| Metric | Threshold (decided 2026-12-21) | Before | After | Verdict after |
|---|---|---|---|---|
| Longest event-loop block (core paths and the view path) | at most 100 ms | 375 to 419 ms in search; 74 to 133 ms in a warm refresh; 272 to 313 ms in a poll of Projects, 2,601 to 2,819 ms with every folder open | 32 to 41 ms in search; 2 to 16 ms in a warm refresh; 19 to 38 ms in a poll of Projects, 15 to 39 ms with every folder open | within, margin 2.5 times at the worst |
| Peak heap at default settings | at most 256 MB | 224 to 236 MB | 188 to 196 MB (77 MB after GC) | within, margin 23% |
| Cold listing | at most 5 s for 10,000 transcripts (0.5 ms per transcript) | 2.6 to 3.2 s | 2.4 to 2.8 s | within, margin 1.8 times |
| Warm refresh | at most 500 ms | 171 to 287 ms | 158 to 228 ms | within, margin 2.2 times |
| Search, common word | at most 3 s at 10,000 transcripts | 5.1 to 5.8 s | 1.6 to 2.1 s | within, margin 1.4 times |

Why 5 s for the cold listing: the measured time is 0.25 to 0.32 ms per transcript, and the listing runs in the background while the view shows a "Loading sessions…" row, so the user waits but is not blocked. The margin of 1.8 times is for slower file systems (Windows with a virus scanner, a network home folder) and slower CI runners; a tighter limit would fail on noise, a looser one would not notice a doubling. The real population is smaller: `projects.js` records 2,530 real transcripts, which scales to about 0.7 s here. At 2,000 transcripts the same rate gives 1 s.

## The view path of a poll (10,000 transcripts, 986 folders)

A poll changes the lists, and the views must say whether anything they show changed. Before, each change built every row VS Code asked for in one block, and (since the redraw check of 0.9.0) all rows, collapsed or not. Now `src/vscode/views.js` builds the rows in time slices of about 20 ms (`src/vscode/slices.js`: the builders are generators, `drain` runs them at once, `drainAsync` gives the event loop back between slices), once per change (the root rows are kept for one input key and shared by the redraw check and VS Code's fetch), hashes only what VS Code fetched (the rows below a node it never expanded are neither built nor hashed; when it expands a node, even one it holds from an older fire, the children are built then from the node of the latest build with that id, so they show the current data), and builds nothing when a poll brought equal rows (`src/vscode/stable-rows.js` keeps the previous list when the new rows are equal; the key also holds the settings, the store, the folders and the minute). Two core costs went with it: `buildProjectTree` looks a folder up once per distinct folder, and `wrapLines` skips the grapheme segmenter for plain ASCII (2.3 s of CPU in a profile of a full expansion).

Five runs of `run.js` each (machine load 1 to 3; one extra run replaced a run that another job disturbed: cold listing 10.8 s). Before: `main` with the redraw check at e183c25. After: this branch. One poll per phase; the block is the histogram maximum minus the 10 ms resolution.

| Poll (Projects: 10,000 rows, 250 top-level folders; Background: 200 jobs) | Before: total, longest block | After: total, longest block |
|---|---|---|
| Projects, changed rows, roots only | 280 to 320 ms, **272 to 313 ms** | 76 to 97 ms, **19 to 38 ms** |
| Projects, equal rows | 285 to 309 ms, 280 to 304 ms | **5 to 6 ms**, 0.3 to 4 ms |
| Projects, changed row, Expand All (986 folders fetched) | 2,605 to 2,827 ms, **2,601 to 2,819 ms** | 1,053 to 1,381 ms, **15 to 39 ms** (peak heap 108 to 132 MB) |
| Background, changed rows | 63 to 100 ms, 58 to 97 ms | 18 to 50 ms, **9 to 14 ms** |
| Background, equal rows | 62 to 96 ms, 52 to 86 ms | **0.2 to 0.5 ms**, 0.3 to 0.8 ms |
| Background, Expand All | 65 to 68 ms, 60 to 69 ms | 18 to 47 ms, 10 to 18 ms |

"Equal rows" before also built everything: the old check had no key. The total after is longer than the block because the work is spread over slices; the extension host answers other requests between them. The largest peak heap of any phase stayed at 188 to 192 MB. The numbers for Expand All cover one poll with every folder open: Familiar does that work only after the list changed, once per change.

## Findings and fixes

Before the fixes both findings exceeded the longest-block threshold. Profiles (`node:inspector`, 200 microsecond sampling) and the first fix experiments were made on a scratch copy of `src/core/`; the fixes below are the experiment's best variant, built into `src/` on `perf/search-refresh`.

### 1. Search blocked the event loop for about 400 ms and read every transcript again on each search

`Searching.run` called `index.build(list)` and then `Promise.all(list.map(... index.messages(file)))`.

| Cause | Evidence | Effect |
|---|---|---|
| The gather started 10,000 `fs.stat` calls and loads at once; their completions run back to back in one loop turn | longest gap between 1 ms timer ticks in the gather: 437 and 472 ms | block of about 440 ms |
| `searchEntries` ran synchronously over all 9,068 matching sessions (`splitSentences`, `normalize`, `cleanDisplay` per hit) | match step 298 to 331 ms; the gap after it 313 ms | block of about 310 ms for a common word |
| The index holds 64 MB, 5,474 to 5,645 of 10,000 files; `build` read every file in turn (LRU, so a pass over more files than fit hits nothing), then the gather read the evicted ones again | 10,000 to 14,355 files read per search; `indexedMessage` is 2,031 of 5,641 ms of CPU (JSON.parse of tool-result lines) | 3.5 to 5.8 s per search, 2 GB read and parsed each time |

Fix experiments (scratch copy of `src/core/`, 3 searches each: common, rare, common; block and time are per search):

| Variant | Time per search | Longest block | Files read per search |
|---|---|---|---|
| Before | 5,653, 3,620, 3,667 ms | 391, 386, 393 ms | 14,355, 10,000, 10,000 |
| Chunked matching only (250 sessions, then yield to the loop) | 5,509, 3,722, 3,739 ms | 372 to 446 ms (the gather still blocks) | unchanged |
| Skip tool-result lines before `JSON.parse` | 4,534, 2,952, 3,273 ms | 341 to 369 ms | unchanged |
| Gather with 16 in flight (`mapLimit`), build pass kept | 7,279, 7,176, 7,082 ms | 13 to 318 ms | 20,000 |
| No build pass, unbounded gather | 1,642, 1,364, 1,680 ms | 398 to 438 ms | 4,355 to 4,526 |
| **Gather with 16 in flight, files already in the index first, no build pass, chunked matching** | **1,631, 1,511, 1,750 ms** | **2 to 20 ms** | **4,355 to 4,526** |

**Fix (built):** `SearchIndex.gather(files, { isCancelled, onProgress })` reads at most 16 files at once, the files already held first, in one pass with no separate build; `searchEntriesChunked` matches 250 entries at a time with a `setImmediate` between chunks and checks cancellation between them; `Searching.run` uses both. Measured after: 1.6 s, block 32 to 41 ms, 4,353 files read. What is left of the 36 ms block is building the 10,000 entries (`labelOf`) and the 250-entry match steps (about 8 ms each).

### 2. A warm refresh blocked the event loop for 74 to 133 ms

`ProjectsSource.list` turned every cached entry into a row in `mapLimit(chosen, 16, ...)`. With nothing to wait for, all 10,000 rows (`toRow` with `cleanDisplay` and `firstLine`, and `model.isInside` with `path.relative` and `path.resolve`) were made in one stretch of microtasks. The longest stretch without an idle sample in the profile was 112 ms: `cleanDisplay` 18 ms, `path.relative` 15 ms, `firstLine` 12 ms, `path.resolve` 12 ms, GC 9 ms. The listing runs every 60 s while Projects or Search is visible.

**Fix (built):** `mapChunked` (`src/core/util.js`) makes the rows in chunks of 250 with a `setImmediate` between them; order and content are unchanged. Measured after: block 2 to 16 ms, the warm refresh time unchanged (171 to 178 ms), the cold listing not slower (2.5 to 2.8 s).

## Limits of these numbers

- The data is synthetic: real transcripts differ in line sizes, text and tool output. The shapes come from the recorded fixtures; the sizes are chosen (many small files, a few very large) and not measured on a real history. The only real figure used is the 2,530 transcripts in `projects.js`.
- One machine, Linux only. A Node major, the file system and a virus scanner change the cold listing; the block and heap figures depend on GC timing (a 10 ms sampler saw a peak heap up to 331 MB in a profiling run of the same search; the 5 ms sampler of `run.js` saw 236 MB at most).
- The `claude agents` call and the process table are not measured: the real CLI takes its own time on every poll.
- The event-loop block is reported at 10 ms resolution, so it carries up to 10 ms of error.
- The OS page cache was not controlled (see above); the run does not need root.

## Run it again

```sh
node tools/bench/generate.js --out .cache/bench/tree        # 10,000 transcripts, about 2.1 GiB, 10 s
nice -n 10 node tools/bench/run.js --dir .cache/bench/tree --json-out .cache/bench/result.json
```

`.cache/` is git-ignored. Move an old tree to `trash/` before generating into the same name. The unit test `test/tools/bench.test.js` builds a 40-transcript tree and checks the generator (determinism, valid shapes, refusal of the real config folder) and the runner (every phase, the search counts).

## The chat panel transcript (epic E3, 2026-12-22)

The transcript of the Familiar chat panel holds the budgets of the render spike (SPK-P5) in a test, `test/webview/budgets.test.js`: headless Chrome 159 on Linux (16 threads, `nice -n 10`, load about 5), the real index and windows, a seeded synthetic transcript of 10,000 records (26.6 MB, 5,000 entries after tool calls are grouped).

| Budget | Limit | Measured (2026-12-22) |
|---|---|---|
| Open to the last screen, every show of a tab (index scan, first window, page load, paint) | 1,000 ms | 199 to 227 ms (3 opens); the index scan alone 58 to 67 ms |
| Live append, main-thread work per turn (user message and reply) | 16 ms | 1.2 to 4.8 ms (script 0.4 to 1.2 ms); host side 1.4 ms median, 2.7 to 8.9 ms worst |
| Long tasks over 50 ms (open, a pass over the whole 917,000 px list in 81 screens, 150 appends) | 0 | 0 |
| JS heap after garbage collection | 150 MB | 3.8 MB; 228 elements in the DOM |

Design that holds it (render spike section 4): one pass over the file at open, 15 bytes of index per record, a window of at most 60 items read on demand, a Fenwick tree of heights in the page, 13 to 21 items in the DOM, a bounded payload cache (800 items). The page keeps nothing the user would miss: the scroll position (an anchor entry and an offset) goes to the host and to the saved page state, and a hidden tab's page is rebuilt from the host's index (decision D-1).

Not measured here: the files of more than about 250 MB (the render spike projects the open time past 1 s there; the sidecar index and the tail-first open of the spike report, risks R2, are not built), a headed run with a real compositor (risk R1), Windows and macOS (the test runs on every operating system of the CI matrix that has Chrome or Chromium; a machine without one skips it, with the reason).
