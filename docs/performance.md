# Performance

How fast Familiar for Visual Studio Code lists, refreshes and searches a large Claude Code history, how that is measured, and the thresholds proposed for release readiness. The numbers are measured; the thresholds are **proposed, awaiting owner approval**.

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
| `viewModel` | `buildProjectTree`, `folderGroups` | `ProjectsProvider.roots`, Background grouping |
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

## Results on Linux (10,000 transcripts, 2.1 GiB)

Five runs of `run.js`: three right after generating the tree, two after dropping the page cache of the tree (`sync`, then `posix_fadvise(DONTNEED)` on every file; that the pages were dropped was not checked, and the numbers hardly differ, so the work is CPU-bound). Four runs used a tree from an earlier revision of the generator, the fifth the tree the committed generator makes (279 bytes of custom-title records differ). Each run also appended a record to 25 transcripts. The values below are the range of the five runs.

| Metric | Measured | Notes |
|---|---|---|
| Cold listing (`ProjectsSource.list`, nothing cached) | **2,585 to 3,203 ms** | 10,000 rows; 0.26 to 0.32 ms per transcript; longest block 5 to 19 ms |
| Cold agent listing (200 jobs) | 22 to 35 ms | |
| Pending-task scan (30 running jobs) | 25 to 47 ms | |
| Project tree and folder groups for 10,000 sessions | 109 to 119 ms | |
| Warm refresh (nothing changed) | **171 to 287 ms** | median of 3 per run: 179, 179, 231, 231, 245 ms; **longest block 74 to 133 ms** |
| Warm refresh after 25 transcripts grew | 163 to 189 ms | |
| Warm agent refresh | 6 to 17 ms | |
| Search index build (64 MB budget) | 3,655 to 4,327 ms | holds 5,645 of 10,000 files |
| Search, common word `function` | **5,123 to 5,819 ms** | 9,068 to 9,070 sessions found; a repeat takes 3,570 to 4,023 ms |
| Search, rare word `quokkaflux` | 3,358 to 3,716 ms | 6 sessions found (as generated) |
| Longest event-loop block | **375 to 419 ms** | during the search phases: 354 to 419 ms in every search |
| Peak heap | **224 to 236 MB** | the heap kept after GC is 77 MB (the index budget plus the caches) |
| Peak resident memory | 574 to 619 MB | |

The same machine with the 2,000-transcript / 417 MB tree (`bench.yml` size): cold listing 647 ms, warm refresh 46 to 58 ms, search common 149 ms and rare 70 ms, longest block 82 ms, peak heap 64 MB. That tree fits in the 64 MB index, so it hides the search findings below; with `--index-mb 8` (the smallest the setting allows) it reproduces them: search common 1,300 ms, 3,296 files read again per search, longest block 116 to 132 ms, peak heap 121 MB.

## Proposed thresholds (proposed, awaiting owner approval)

Measured on the default tree at default settings, per run, on a machine like the one above.

| Metric | Proposed threshold | Measured (10,000 transcripts) | Verdict today |
|---|---|---|---|
| Longest event-loop block | at most 100 ms | 375 to 419 ms in search; 74 to 133 ms in a warm refresh | **exceeds** |
| Peak heap at default settings | at most 256 MB | 224 to 236 MB (77 MB after GC) | within, margin 8% |
| Cold listing | at most 5 s for 10,000 transcripts (0.5 ms per transcript) | 2.6 to 3.2 s | within, margin 1.6 to 1.9 times |

Why 5 s for the cold listing: the measured time is 0.26 to 0.32 ms per transcript, and the listing runs in the background while the view shows a "Loading sessions…" row, so the user waits but is not blocked. The margin of 1.6 to 1.9 times is for slower file systems (Windows with a virus scanner, a network home folder) and slower CI runners; a tighter limit would fail on noise, a looser one would not notice a doubling. The real population is smaller: `projects.js` records 2,530 real transcripts, which scales to about 0.8 s here. At 2,000 transcripts the same rate gives 1 s.

Secondary thresholds for the same report, also proposed: warm refresh at most 500 ms (measured 171 to 287 ms); search for a common word at most 3 s at 10,000 transcripts (measured 5.5 s, 1.6 s with the fix below).

## Findings

Both exceed the longest-block threshold. Profiles (`node:inspector`, 200 microsecond sampling) and the fix experiments below were made on a scratch copy of `src/core/`; no product code was changed. Timings are from the same machine and tree.

### 1. Search blocks the event loop for about 400 ms and reads every transcript again on each search

`Searching.run` (`src/vscode/searching.js:59` and `:64`) calls `index.build(list)` and then `Promise.all(list.map(... index.messages(file)))`.

| Cause | Evidence | Effect |
|---|---|---|
| The gather starts 10,000 `fs.stat` calls and loads at once; their completions run back to back in one loop turn | longest gap between 1 ms timer ticks in the gather: 437 and 472 ms | block of about 440 ms |
| `searchEntries` runs synchronously over all 9,068 matching sessions (`splitSentences`, `normalize`, `cleanDisplay` per hit) | match step 298 to 331 ms; the gap after it 313 ms | block of about 310 ms for a common word |
| The index holds 64 MB, 5,474 of 10,000 files; `build` reads every file in turn (LRU, so a pass over more files than fit hits nothing), then the gather reads the evicted ones again | 10,000 to 14,355 files read per search; `indexedMessage` is 2,031 of 5,641 ms of CPU (JSON.parse of tool-result lines) | 3.5 to 5.8 s per search, 2 GB read and parsed each time |

Fix experiments (scratch copy of `src/core/`, 3 searches each: common, rare, common; block and time are per search):

| Variant | Time per search | Longest block | Files read per search |
|---|---|---|---|
| Today | 5,653, 3,620, 3,667 ms | 391, 386, 393 ms | 14,355, 10,000, 10,000 |
| Chunked matching only (250 sessions, then yield to the loop) | 5,509, 3,722, 3,739 ms | 372 to 446 ms (the gather still blocks) | unchanged |
| Skip tool-result lines before `JSON.parse` | 4,534, 2,952, 3,273 ms | 341 to 369 ms | unchanged |
| Gather with 16 in flight (`mapLimit`), build pass kept | 7,279, 7,176, 7,082 ms | 13 to 318 ms | 20,000 |
| No build pass, unbounded gather | 1,642, 1,364, 1,680 ms | 398 to 438 ms | 4,355 to 4,526 |
| **Gather with 16 in flight, files already in the index first, no build pass, chunked matching** | **1,631, 1,511, 1,750 ms** | **2 to 20 ms** | **4,355 to 4,526** (the minimum: 10,000 files minus the 5,645 that fit) |

| Option | Trade-off | Effort |
|---|---|---|
| A. The bold variant: one pass in `Searching.run`, cached files first, 16 in flight, matching in chunks of 250 | Progress text moves from the build pass to the gather; `SearchIndex` needs a way to ask whether a file is held | About 30 changed lines in `searching.js` and `search.js`, plus tests (estimate) |
| B. Raise the default budget (`familiar.searchIndexMaxMB`) | Fixes nothing for the block; 10,000 transcripts need about 113 MB of index (64 MB holds 5,645 files; extrapolated, not measured), 50 MB more than now | One line, but the memory cost lands on every user |
| C. Do nothing for 1.0 and document it | The block and the delay stay for users with thousands of transcripts | None |

**Recommendation: A.** It cuts the longest block from about 390 ms to 20 ms and the search from 3.6 to 5.7 s to 1.5 to 1.8 s, with no new memory. It touches `searching.js`, `search.js` and `util.js` (other owners' modules), so it is a task for the tech lead to place. The heap did not drop in the experiment (230 to 269 MB sampled every 10 ms): its peak comes from garbage of the parsed lines, not from the fan-out.

### 2. A warm refresh blocks the event loop for 74 to 133 ms

`ProjectsSource.list` (`src/core/projects.js:209-212`) turns every cached entry into a row in `mapLimit(chosen, 16, ...)`. With nothing to wait for, all 10,000 rows (`toRow` with `cleanDisplay` and `firstLine`, and `model.isInside` with `path.relative` and `path.resolve`) are made in one stretch of microtasks. The longest stretch without an idle sample in the profile is 112 ms: `cleanDisplay` 18 ms, `path.relative` 15 ms, `firstLine` 12 ms, `path.resolve` 12 ms, GC 9 ms. The listing runs every 60 s while Projects or Search is visible.

| Variant (4 warm lists each) | Time | Longest block |
|---|---|---|
| Today | 167 to 179 ms | 72 to 80 ms |
| Rows made in chunks of 250, one `setImmediate` between chunks | 226 to 313 ms | 7 to 12 ms |

**Recommendation:** chunk the row pass (about 8 lines in `listNow`), accepting 50 to 100 ms more wall time for a block under 15 ms; the alternative, keeping the made row in the cache entry, saves the CPU as well but needs the roots in the cache key. Both are in `projects.js`, which no wave-2 agent owns.

## Limits of these numbers

- The data is synthetic: real transcripts differ in line sizes, text and tool output. The shapes come from the recorded fixtures; the sizes are chosen (many small files, a few very large) and not measured on a real history. The only real figure used is the 2,530 transcripts in `projects.js`.
- One machine, one run set, Linux only. A Node major, the file system and a virus scanner change the cold listing; the block and heap figures depend on GC timing (a 10 ms sampler saw a peak heap up to 331 MB in a profiling run of the same search; the 5 ms sampler of `run.js` saw 236 MB at most).
- The `claude agents` call and the process table are not measured: the real CLI takes its own time on every poll.
- The event-loop block is reported at 10 ms resolution, so it carries up to 10 ms of error.
- The OS page cache was not controlled (see above); the run does not need root.

## Run it again

```sh
node tools/bench/generate.js --out .cache/bench/tree        # 10,000 transcripts, about 2.1 GiB, 10 s
nice -n 10 node tools/bench/run.js --dir .cache/bench/tree --json-out .cache/bench/result.json
```

`.cache/` is git-ignored. Move an old tree to `trash/` before generating into the same name. The unit test `test/tools/bench.test.js` builds a 40-transcript tree and checks the generator (determinism, valid shapes, refusal of the real config folder) and the runner (every phase, the search counts).
