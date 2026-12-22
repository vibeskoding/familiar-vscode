# Chat panel latency: Send pressed to the conversation moving

Measured and changed 2026-12-22 (owner report: "it feels like it takes forever, it's thinking..."; rule: everything real time and non-blocking).
The bench is `tools/bench/latency.js`; its numbers are held loosely in `test/page/latency.test.js` (generous limits: a regression of seconds, or a stage that must be instant, fails).

## Stages

| Stage | What | Where it is measured |
|---|---|---|
| T0 | Send pressed (Enter in the box) | page, `performance.now()` |
| T1 | The optimistic bubble ("Sending") is in the DOM and the list is snapped to it | page |
| T2 | The working line (verb, dots) and the Stop button show, before the host or the CLI has said anything | page |
| T3 | The host has the message (`PanelInput.send` is called) | host; the post-message hop itself is **not measured** (needs a real VS Code) |
| T4 | `open`: the attach terminal exists. `write`: the bytes are written to the CLI (settle, two listings, draft check) | host |
| T5 | `rec`: the CLI wrote the user record into the transcript jsonl | host, a 2 ms stat loop independent of the tail |
| T6 | `posted`: the host sent `transcript.append` with it (watcher, 8 ms debounce, incremental read, payload). The page draws it within 1 to 2 frames | host, page |
| | `sent`: the delivery turned Sent. `pwork`: the host told the page the session works | host |
| T7 | `reply`: the first assistant record is in the jsonl; `rposted`: the host sent it | host |

Two rigs for the host half: **fake** (a fake CLI for the listing, a modelled attach: input within 150 ms of creation is lost, user record 100 ms after the paste, a 600 ms turn) and **real** (the real CLI 2.1.348 in a temporary HOME, a `famspike-*` haiku background job, a pty bridge `tools/bench/pty-bridge.py`; Linux and macOS). Run:

```
nice -n 10 node tools/bench/latency.js --page --runs 20
nice -n 10 node tools/bench/latency.js --host fake --runs 20
nice -n 10 node tools/bench/latency.js --host real --runs 20 --queued-runs 10   # the baseline: add --baseline
```

## Results (ms after T3 unless stated; p50 / p95; the 1-minute load is beside each run: a loaded machine inflates every time)

Real CLI, a message to an idle session, 20 runs. Before: load 7.8 (it reached 19 during the run). After: load 18 at the start, 4 to 6 after.

| Stage | Before | After |
|---|---|---|
| open (terminal exists) | 65 / 103 | 57 / 103 |
| **write (first byte to the CLI)** | **535 / 576** | **266 / 572** (19 of 20 runs 244 to 300; one run waited the 400 ms fallback) |
| rec (user record in the file) | 648 / 707 | 377 / 691 |
| posted (`transcript.append` sent) | 657 / 716 | 383 / 699 |
| **sent (delivery turns Sent)** | **742 / 802** | **394 / 707** |
| work (the CLI listing says working) | 613 / 726 | 348 / 687 |
| pwork (page told the session works) | 862 / 976 | 446 / 783 |
| reply (first assistant record, a one word answer; model time) | 3148 / 3899 | 3835 / 4834 |

Real CLI, a message sent while a turn runs (queued), 10 runs: write 545 / 624 to 246 / 282; done 756 / 786 to 363 / 401; pwork 927 / 987 to 410 / 450.

Fake CLI (20 runs, idle; before load 5.8, after load 3.8): write 476 / 744 to 224 / 242; rec 578 / 844 to 325 / 342; posted 587 / 858 to 334 / 350; sent 577 / 844 to 325 / 344; pwork 657 / 985 to 370 / 399.

Page (real headless Chrome, the built page, load 5.5, 20 runs after; 5 runs before at load 8.7):

| Stage | Before | After |
|---|---|---|
| T1 bubble drawn and snapped | same task (frame 0), 2.9 / 13.9 ms | same task (frame 0), 4.2 / 12.4 ms |
| T2 working line | **never** (5 of 5 runs: it waited for the host) | **same task (frame 0)**, 4.2 / 12.4 ms (20 of 20) |
| T2 Stop button (idle session) | **never** (5 of 5) | same task (frame 0) |
| a host `transcript.append` drawn | 31 ms (2 frames) | 15 to 31 ms (1 to 2 frames) |

## Where the time went, and what changed

| Cost found | Measured | Fix |
|---|---|---|
| **The working line waited for the views' agents poll.** The page's line comes from `entry.working`, which only `Panels.updateLive` set, from the data store refreshed every `familiar.pollSeconds` (default 5 s); the footer's Stop followed a read after the send resolved (862 ms after the press in the bench) and the footer's own timer runs every 20 s. The line also stayed up to 5 s after the reply. | the line never showed in the page bench; up to 5 s in the editor (from the code path, `src/vscode/panel.js`, not timed in a real editor) | (1) The page promises the state at the press (`composer.js` `expectWork`, `transcript.js` `setHope`): line and Stop in the same task, confirmed by the host's `working`, withdrawn when the message fails or is refused, or 2.5 s after it was seen with no word of work. A slash command or a `!` line promises nothing. (2) The host reads the live state at every growth of the transcript (`PanelComposer.onGrow`: one listing of about 40 ms, one read at a time, 200 ms between reads) and sets `entry.working`, which wins over the views snapshot for 6 s. |
| **Fixed settle of 400 ms** before the first byte | 400 of 535 ms | The attach client writes a file into `<config>/daemon/attach-journal/` at its first output; the channel waits for it plus 40 ms, but at least 150 ms after the terminal was created (`src/core/attach-ready.js`, `READY_FLOOR_MS`). 400 ms stays as the fallback (no folder, no file, watch failed). |
| Confirmation polled every 100 ms | `sent` 85 ms after the append was posted | `InputChannel.wake`: growth of the transcript ends the confirmation nap at once (`sent` 11 ms after `posted`). |
| Tail poll of 500 ms behind a silent watcher | not reproducible here (Linux inotify works) | The tail notices a watcher that never fires (two polls in a row that found growth no event announced) or that never opened, and polls every 100 ms until an event is heard again (`BLIND_POLL_MS`). |
| `onGrow` ran after the task list read | a few ms | moved before it, so a confirmation and the live read do not wait for it |

## What could not be improved, and why

- **Streaming text.** The CLI writes one assistant record per finished block. Measured with the real CLI: a 1,721 character answer is one record at the end of the turn, 5.97 s after the paste; the only records before it are the user prompt (+109 ms) and `api-request`. There are no deltas in the jsonl, so nothing in the host can grow a text block live; the panel draws each block once, when it arrives (1 to 2 frames). The working line, its elapsed time and the phase are what moves meanwhile. The attach terminal does carry the text as it is written: `claude logs <job>` printed it growing (sampled every 600 ms), but it is the raw terminal stream, replayed whole on every call (130 to 153 KB per call, growing), so polling it is O(n) per poll and scrapes a TUI. Options and the recommendation are in the report to the orchestrator.
- **The 150 ms floor** after creating the terminal is the longest loss the editor spike saw; it is not re-measured here (needs a real VS Code on each OS).
- **Two listings per send** (40 ms each): the second is the waiting-rule read right before the write and stays fresh; the first only needs the job id. Moving the second earlier would widen the window in which a permission prompt could appear, so it was not touched.
- **A pseudoterminal that we own** (to see the CLI's output in-process, as the readiness signal): not possible without a pty. A Node pseudoterminal gives the CLI pipes, not a TTY, and the TUI does not start; the only portable pty is `node-pty`, a native dependency per platform (not approved, not evaluated here). `onDidWriteTerminalData` is a proposed API.

## What must be checked in a real Visual Studio Code

1. Linux, macOS and Windows: send 20 messages to an idle background session; count pastes lost (the confirmation retry should not fire) with the attach signal; if any is lost, raise `READY_FLOOR_MS`.
2. Windows and macOS: the journal folder is only verified on Linux (CLI 2.1.348). **[UNVERIFIED]** that it exists at `<config>\daemon\attach-journal` on Windows and that `fs.watch` fires there. Without it the fallback is the old 400 ms.
3. Remote-SSH, WSL and a dev container: the extension host runs where the CLI and the files are, so the watcher and the journal are local to it. Check `familiar.pollSeconds` unchanged and that the tail does not go into the 100 ms poll (it should not).
4. The post-message hop (T3) and `createTerminal` time are not measured here; time them with the bench's page numbers beside the editor's.
5. The CLI's journal file is undocumented: a CLI that changes it falls back silently to 400 ms; re-run `tools/bench/latency.js --host real` after a CLI upgrade.
