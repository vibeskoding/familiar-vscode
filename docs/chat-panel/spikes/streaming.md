# Spike: smooth (token-by-token) streaming for background sessions the panel only observes

Run 2026-12-22 18:59 to 19:14 +07:00 (11:59 to 12:14Z), Claude Code CLI 2.1.348, `--model haiku`, Linux (Ubuntu), Node 24.23, tmux 3.x, Python 3.
Answers the owner's requirement (2026-12-22): "Why must it be different? If Claude can do it, Familiar must be able to. Per batch makes the UI
transition suddenly; that is not smooth." Builds on [`../../chat-panel-latency.md`](../../chat-panel-latency.md) (the CLI writes one assistant record per
finished block) and `src/core/attach-ready.js` (the attach client's journal file).

## 1. Verdict

| Question | Answer |
|---|---|
| Is there a file or API that carries a background job's reply while it streams? | **No.** Of 22 files and sockets sampled every 100 ms during a 9 s haiku reply, none grew with the reply text. The reply exists only inside the job's pty host (a process holding the terminal) until the turn ends. |
| Is there any way to see the text before the block is finished, without writing to the session? | **Yes, one: the screen stream of `claude attach <id>`**, read from a child process, then run through a terminal emulator. It is **small and incremental** (18 to 44 KB for a whole turn, O(new bytes)), costs about **10 ms of CPU per second** while streaming, and rebuilt the reply **exactly** (1,236 of 1,236 and 2,346 of 2,346 characters equal to the transcript text, plain paragraphs). |
| Is it token by token? | **No, and it cannot be.** The CLI's own screen reveals text **one wrapped row at a time** (about 95 to 120 characters, every 0.2 to 0.5 s; 4 to 5 updates per second at 100 to 120 columns, 2 to 3 updates for a whole paragraph at 500 columns). I saw the same row-by-row growth in a plain interactive `claude` in tmux (pane +190 characters per step at 200 columns). True token deltas (144 `text_delta` events in 3 s) exist only for `claude -p --output-format stream-json --include-partial-messages`, which a `--bg` job refuses (section 3.4). |
| Does it need `node-pty`? | **No.** `claude attach` works over plain pipes (no tty): `child_process.spawn('claude', ['attach', id])` gives the full screen stream. It then renders at a fixed 120 columns x 30 rows. A pty (Python or `script`) is optional and only buys a taller screen. |
| Needs a runtime dependency? | A terminal emulator to rebuild text from cursor moves. `@xterm/headless` 6.0.0 (MIT, 182 KB minified, 0 dependencies) works; it is bundled into `dist/extension.js`, so the rule "the bundle ships only our code" needs an owner exception (section 6), or an in-house subset parser (fragile). |

**Recommendation (one):** build the attach-stream preview as a progressive enhancement over the finished-block path, in two phases: **(1) ship the smooth reveal of finished blocks now** (item 6, about 0.5 day, already with `ui-scroll`), **(2) then the row-level live preview** from the attach stream with `@xterm/headless` (about 8 working days, range 6 to 10), version-gated and fail-closed to phase 1. Tell the owner plainly that the result is row-level (about 5 updates per second), which is what the CLI's own terminal shows, not per token.

## 2. Method and safety record

| Item | State |
|---|---|
| Isolation | Temporary `HOME` `.cache/20261222_streaming/home`, work folder `.cache/20261222_streaming/cwd` (trusted through the temporary `~/.claude.json`), login from the environment (never printed). The owner's `~/.claude` and sessions were not read or written. The owner's daemons (socket folders `64456160`, `f9dac3bd` under `/tmp/cc-daemon-1000/`) were left untouched. |
| Sessions | 5 haiku `famspike-*` jobs: `famspike-a` (6aa6ab5d), `-b` (dfe0cd31), `-c` (468de551), `-e` (4ae09ed9, failed at start by design, section 3.4), and `-p` runs. Heavy runs under `nice -n 10`; 1-minute load was 11 to 14 on 16 cores during the runs, so CPU numbers are upper bounds. |
| Not done | The official extension's code and folders were not opened. The daemon's control socket and `control.key` were not read or spoken to (private protocol, secret). Nothing was written to a session except by `claude attach` as a normal client (prompts typed by the harness into our own spike jobs). No product code changed. |
| Not tested | Tool-call rows, thinking blocks, markdown tables, code blocks, bullet lists, a permission prompt on screen, a queued prompt, a resumed session, macOS, Windows, other CLI versions. Everything below is for text-only replies on 2.1.348 / Linux unless marked. |
| Cleanup | See section 8. |

Scratch (git-ignored): `.cache/20261222_streaming/` (`bin/probe.js`, `probe2.js`, `ptyraw.py`, `replay.js`, `compare.py`, `sample.js`, `test4.js`, `size.sh`, `multi.sh`; recorded raw streams `out/*.raw` with chunk timings `out/*.chunks.json`, usable as test fixtures; `dl/` holds the downloaded package tarballs).

## 3. Evidence per candidate

### 3.1 The daemon's own files (candidate 1)

Command: `node bin/sample.js 25 home/.claude /tmp/cc-daemon-1000/<hash>` (size of every file every 100 ms) while `claude --bg --model haiku --name famspike-b 'Write a 300 word story ...'` ran.

| File | Behaviour during the reply (ms: bytes) | Carries reply text? |
|---|---|---|
| `projects/<cwd>/<session>.jsonl` (transcript) | 1313: 218,371 (start) -> 8130: 300,950 (**one write, the finished block**) -> 9239: 301,444 | Only after the block ends |
| `jobs/<id>/state.json` | 1111: 809 -> 9138: 1,441 (two writes: start, done) | Only the one-line `detail` and `output.result`, at the end |
| `jobs/<id>/timeline.jsonl` | one line at 9138 (`state: done`, `text: <final reply summary>`) | At the end only |
| `daemon/roster.json` | 2,293 -> 4,434 -> 4,552 (a job was added) | No |
| `daemon.log`, `daemon.status.json`, `daemon.lock`, `sessions/*.json`, `gateway-routed/<id>` | static or one write at start | No |
| `/tmp/cc-daemon-1000/<hash>/rv/<id>.sock`, `spare/<id>.pty.sock` | unix sockets (size 0), held by the job's worker and by a `claude bg-pty-host` process | The terminal stream lives behind these, in memory |

Findings:
- **No growing file.** The reply is not on disk until the block is complete. This confirms the latency builder's transcript finding for every file the supervisor keeps.
- The terminal stream is only reachable through the pty-host sockets, a **private protocol** authenticated with `daemon/control.key`. Not documented, not used here, not recommended (version-fragile, and a key is a secret). `claude attach` is the supported client of those sockets.
- Docs, 2026-12-22 (https://code.claude.com/docs/en/agent-view): "The files under `~/.claude/jobs/<id>/` are not a stable interface"; "`claude agents --json` is the supported way to read session state from outside Claude Code"; for shell jobs "the captured output stays in memory and isn't written to disk".

### 3.2 `claude logs` (candidate 2)

- `claude logs --help`: `Usage: claude logs <id|name>` and "Print the background session's recent terminal output." **No option at all** (no follow, tail, since, offset). CLI reference (https://code.claude.com/docs/en/cli-reference, 2026-12-22): `claude logs <id|name>` "Print recent output from a background session"; the only follow command documented is `claude daemon logs`, which follows the **supervisor** log, not a session.
- It does show growing text (7,873 -> 10,349 characters over 8 s in the first probe), in the same row-sized steps as the screen, because it prints the screen text.
- Bytes per call, 64 to 68 calls per 24 s at a 300 ms spacing (`bin/probe.js`):

| Job state | Per call | Total for 24 s |
|---|---|---|
| fresh job, 1 to 2 turns | 2.8 to 24.2 KB | 1.1 to 1.5 MB |
| the same job after 9 turns | 45.9 to 87.9 KB | 5.4 MB |
| after 11 turns | 212.7 to 247.2 KB | 16.2 MB |

Each call spawns a CLI process and returns the whole recent screen history: **O(history) per poll, O(history x polls) per reply**, growing with the session. The latency builder saw 130 to 153 KB per call. **Rejected.**

### 3.3 Attach stream (candidate 3)

Raw stream: `claude attach <id>` output, chunk by chunk with timestamps (`bin/probe.js` through a Python pty, `bin/probe2.js` through plain pipes). A sample (500 columns, no tools):

```
t=813ms  \x1b[H\r\x1b[2C\x1b[57BWrite\x1b[9Ga\x1b[11G400\x1b[15Gword ...        (the typed prompt)
t=1998ms \x1b[H\r\x1b[32B...●\x1b[3G\x1b[1mRubah di Pinggir Ladang ...           (reply heading)
t=2990ms \x1b[H\r\x1b[2C\x1b[34BSetiap\x1b[10Gpagi,\x1b[16Gsebelum ...           (489 bytes: one paragraph row)
```

It is a diff redraw (cursor-addressing, alternate screen, SGR colours, a spinner), so text must be rebuilt by a terminal emulator.

**Does it need a pty? No.** `(sleep 3) | claude attach <id> | cat -v` printed the full TUI stream. With `stdin` = `/dev/null` it exits at once (214 bytes), so stdin must be an **open pipe that nothing is ever written to** (closing it detaches). Without a tty the client renders at a **fixed 120 x 30**; `COLUMNS`/`LINES` are ignored (max `ESC[nG` column 120 for both 500 and 100).

**Granularity** (reply characters added per render, replayed through the emulator):

| Setup | Updates | Size of each |
|---|---|---|
| pty 500 x 60 (the `fix/attach-brief` size) | 2 to 3 per paragraph | about 500 characters (a whole paragraph) |
| pty 100 x 60 | 14 in 3 s (about every 0.2 s) | 93 to 99 characters |
| pipes, 120 x 30 | 11 in 3 s (0.23 to 0.33 s) | 111 to 119 characters |
| interactive `claude` in tmux 200 wide (sampled 100 ms) | step every 0.4 to 0.5 s | about 190 characters (one row) |

**Reconstruction** (`bin/replay.js` feeds the recorded bytes to `@xterm/headless` 6.0.0, `bin/compare.py` compares with the transcript):

| Run | Preview vs transcript text |
|---|---|
| one paragraph, 120 x 30 | 1,236 / 1,236 characters, **exact** |
| 12 numbered paragraphs, pty 120 x 200 | 2,346 / 2,346, **exact** |
| 12 numbered paragraphs, pipes 120 x 30 | **head lost**: the first paragraphs and the `●` marker are gone (the alternate screen has no scrollback), only the last 25 rows remain |

So a reply taller than the screen loses its head unless we accumulate rows that scroll off (diff successive screens, O(rows) per tick) or use a taller pty (200 rows fit about 2,400 characters of rows at 120 wide; more with a bigger value).

**CPU and memory** (1-minute load 11 to 14, so inflated):

| Part | Cost |
|---|---|
| `@xterm/headless` replay, 18.7 / 42.2 / 44.8 KB turns | 76.6 / 70.5 / 66.8 ms total, about 0.4 ms per chunk after warm-up (the first chunk costs 10 ms), i.e. **under 15 ms per second** while streaming; extraction over 30 x 120 cells per tick |
| the `claude attach` process, 10 s idle and 10 s with a 150-word turn | 0.07 s and 0.07 s CPU (about 0.7% of one core), **89 MB resident each** |
| startup | first bytes 57 to 139 ms after spawn; the first screen is a 4 to 10 KB paint |

At 89 MB per attach, **attaching to every running session does not scale**: attach only to the session whose panel is open and working, at most 2 at once.

**Effect on the session's own size** (the pty of the job, read with `stty -F /dev/pts/N size`):

| Situation | Session size |
|---|---|
| a pipe attach (no pty) | 60 x 100 -> **30 x 120** (rows halved) |
| a pty helper 120 x 200 alone | 200 x 120 |
| a real client (tmux 100 x 30) plus our helper 120 x 200 | stays 30 x 100 (the smaller wins); after the tmux window grew to 140 x 40: 40 x 140 |
| size.sh runs of a pty helper 80, 120 and 500 columns against a session sitting at 100 | no change (not explained, **[UNVERIFIED]**; the harness sets the size right after `fork`, which may race the client) |

When the owner also has a real client attached, our helper's size does not matter (the smaller wins) and the stream shows the owner's window, so a tall reply loses its head there too: the accumulate-rows logic is needed, or the preview must stop (fail closed).

**Side effects of being an attach client**, in the transcript of `famspike-c` (93 records after about a dozen attaches): 4 each of `custom-title`, `agent-name`, `mode`, `permission-mode`, and 1 `system/away_summary`. Docs say attach shows "a short recap of what happened while you were away"; whether that is a model call is **[UNVERIFIED]**. The existing input path already attaches, so this is not new for sessions Familiar writes to, but a passive watch adds attaches to sessions the owner never typed into.

**Platforms.** Linux: verified. macOS: same code path, **[UNVERIFIED]**. Windows: there is no `script`; the pipe attach needs no pty, so `spawn('claude.exe', ['attach', id])` may work, **[UNVERIFIED]**: one hour on a Windows machine settles it. If Windows refuses a non-console attach, the fallback is the finished-block path, and `node-pty` (ConPTY) is the only other way (section 3.5).

### 3.4 A CLI mode that writes partial text into the transcript (candidate 4)

| Test | Result |
|---|---|
| `claude -p --output-format stream-json --include-partial-messages --verbose '3 paragraphs'` | stdout: 144 `text_delta` events from 1,208 to 4,268 ms (**true token streaming**). Transcript writes: at 168, 270, 998 and **4,297 ms** (assistant records only after each block finished; `stop_reason: end_turn`). Partial text never reaches the transcript. |
| `claude --bg --include-partial-messages --output-format stream-json '...'` | The job fails at start: `Error: --include-partial-messages requires --print and --output-format=stream-json.` (`state: failed`, `exit 1 before init`). Docs: `--bg` refuses `-p`. |

No flag found in `claude --help` (checked `partial`, `stream`, `verbose`, `debug`) changes what a `--bg` job writes. **Rejected.** (Resuming a bg session under `-p` would make a second writer to the session: out of bounds.)

### 3.5 `node-pty` and other native or WASM options (candidate 5; dependency evaluation)

Not needed, since the pipe attach works. Facts for the record (npm metadata and package listings, 2026-12-22; `npm pack` into `dl/`, nothing installed):

| Package | Licence | Latest, published | Size | Platforms in the package | Notes |
|---|---|---|---|---|---|
| `node-pty` | MIT | 1.1.0, 2026-12-01 | 64.4 MB unpacked, 286 files | prebuilds for **darwin x64/arm64 and win32 x64/arm64 only**; Linux compiles at install (needs a toolchain) | N-API (`node-addon-api`), so no per-Electron-ABI prebuild |
| `@homebridge/node-pty-prebuilt-multiarch` | MIT | 0.15.0, 2026-12-19 | 6.4 MB | prebuilds per platform; a fork | a third party fork |
| `@lydell/node-pty` | MIT | 1.2.0-beta.19, 2026-12-14 | 14.7 KB plus one package per platform (`linux-x64`, `linux-arm64`, `darwin-*`, `win32-*` as optional dependencies) | six targets | beta |
| `@replit/ruspty` | MIT | 3.9.2, 2026-12-21 | 1.7 MB | native Rust addon | alternative |

Cost if forced: a platform-specific VSIX per target (`vsce package --target ...`, six to eight targets instead of one), a build matrix that includes arm64 runners, per-target native files shipped, the "bundle ships only our code" rule broken more deeply than by a pure-JS emulator, and the release procedure and `tools/release/` gates changed. About **4 to 6 days plus a permanent maintenance cost per VS Code or Node bump**. Risks: Remote-SSH hosts on any Linux libc, a native crash taking the extension host down, supply-chain surface. **Do not add.** It would only buy a tall pty and ConPTY on Windows, which the pipe attach may already cover.

Terminal emulators for the rebuild step (dependency comparison):

| Candidate | Licence | Size | Maintenance | Fit |
|---|---|---|---|---|
| **`@xterm/headless` 6.0.0** | MIT | 182,672 B minified CJS (147 KB ESM), 0 dependencies, 7 files | published 2026-11-27, the engine behind the terminal of Visual Studio Code itself | Replayed the recorded streams exactly; has a scrollback and scroll-region support; **chosen** |
| `ghostty-web` 0.4.0 | MIT | 2.2 MB with WASM | 0.x, published 2026-12-22 | heavier, a WASM file to ship, unproven API: rejected |
| In-house subset parser (CSI `H C B G K J`, SGR skip, OSC skip, alternate screen) | ours | about 200 lines | ours | no dependency, but scroll regions, line insert/delete and wide characters are where it breaks; a wrong parse is a wrong preview. Viable only with the fixtures here as a test corpus; **second choice** |

Bundling: esbuild already bundles to `dist/extension.js`; xterm adds about 180 KB minified (VSIX growth not measured). `NOTICE.md` must carry its MIT notice. Pin `6.0.0` exactly.

## 4. Candidate table

| # | Source | What it gives | Latency | Cost per second | Fragility | Platforms | Risk | Days |
|---|---|---|---|---|---|---|---|---|
| 1 | Daemon files, sockets | Nothing while streaming (state, final text at the end); the stream sits behind a private authenticated socket | Block end | 0 | Private, documented as not stable | all | None usable | 0 (reject) |
| 2 | `claude logs` polling | Whole screen text, growing | 300 ms poll + one process spawn | 80 KB/s to 700 KB/s, O(history) per call, spawn each call | Public command, no follow option | all (CLI) | Quadratic, grows with the session | 1 (reject) |
| **3a** | **`claude attach` over pipes + `@xterm/headless`** | **Row-level preview (about 100 to 120 characters, 4 to 5 per second); text identical to the final record in plain-text replies** | **0.2 to 0.5 s per row; first row about 1 s after start** | **under 15 ms CPU of ours, attach 0.7% of a core, 89 MB resident** | **Screen layout is private: markers `❯`, `●`, `✻`, box rules, spinner; changes with CLI versions** | **Linux verified; macOS and Windows [UNVERIFIED]** | **Wrong parse on an unseen layout (tool rows, tables); session size changes; metadata records; head scrolls off** | **about 8 (6 to 10)** |
| 3b | Same with a pty helper (Python/`script`), 120 x 200 | Same, tall screen so the head stays | same | same plus a helper process | same plus helper not on Windows | Linux, macOS | helper missing on a minimal system | +1 over 3a |
| 4 | A CLI mode that writes partials | Does not exist for `--bg`; `-p` partials are stdout only | n/a | n/a | n/a | n/a | n/a | 0 (reject) |
| 5 | `node-pty` | A pty (what 3b gives) and ConPTY | same as 3b | same | native module per platform | needs per-target VSIX | breaks single VSIX and bundle rule | 4 to 6 (reject) |
| 6 | Smooth reveal of finished blocks | No new data; presentation only | block end plus at most 250 ms | negligible | none (our code) | all | none; honest if not faked | 0.5 |

## 5. Recommendation and phasing

**Recommendation: do 6 now, then 3a, with 3b only if the owner wants taller screens.** Reason: 3a is the only source that moves text before the block ends without writing to the session, at under 1% CPU, and every failure of it falls back to 6, which is already smooth.

```mermaid
flowchart TD
  A[Session shows working] --> B{Preview enabled and CLI version in tested list?}
  B -- no --> F[Finished-block path + smooth reveal]
  B -- yes --> C[Spawn claude attach over pipes, stdin open, never written]
  C --> D[xterm headless, rows of latest reply, 8 renders per second at most]
  D --> E{Parse checks pass?}
  E -- no --> F
  E -- yes --> G[Live preview row, plain text, eased]
  G --> H[Assistant record arrives]
  H --> I[Replace preview in place, compare, count mismatch]
  I --> J{Mismatch rate over limit?}
  J -- yes --> K[Kill switch for this CLI version]
  J -- no --> A
```

| Option | What | Trade-off | Effort |
|---|---|---|---|
| A (recommended) | 6 now, then 3a behind a setting, version-gated | Row-level, about 5 updates per second; a second client per watched working session | 0.5 + about 8 days |
| B | Only 6 (finished-block reveal) | Zero new risk; the text still arrives per block (seconds apart for long blocks) | 0.5 day |
| C | 3b (pty helper, 120 x 200) instead of pipes | Keeps heads of long replies without accumulating rows; needs Python/`script`; no Windows | A + 1 day |
| D | `node-pty` | Windows ConPTY; breaks the single VSIX | A + 4 to 6 days, rejected |

## 6. Rules for the build brief

1. **Version gate.** Enable the preview only for CLI versions with a recorded fixture set (start with `2.1.348`; the version comes from `claude --version` at start or `state.json`'s `cliVersion` read through `claude agents --json`). An unknown version means the finished-block path, silently, with one counter in the debug log. Re-run `tools/bench` style fixtures after every CLI bump.
2. **Fail closed.** Show a preview only if all hold: the screen has a `❯` row for the current prompt, then a `●` row, and the text after it contains only plain text rows up to the status row (`✻ ... for Ns`) or a box rule; no row between them is a tool, a question, a menu, or a diff; the `●` row is on screen (the head did not scroll off) or the accumulated rows start at it. Anything else, or a parser exception, clears the preview and leaves only the finished block. Never show a half-parsed preview.
3. **Finished record wins.** The transcript record replaces the preview in place (same node). Compare normalized text (collapse whitespace): final starts with the preview, or count a mismatch. A mismatch rate over 5% in the last 20 turns turns the preview off for that CLI version until restart. Preview text is **plain text** (set with `textContent`, no markdown, no HTML, no links), styled as in-progress, and the swap to rendered markdown is crossfaded.
4. **Rate limiting.** Coalesce emulator writes: one render per 125 ms at most (8 per second), regardless of chunk rate; cap the pending bytes at 256 KB (drop to fail-closed above it); cap emulator scrollback at 1,000 rows; at most 2 concurrent attach readers, only for sessions with an open panel and state working; start no reader for sessions in `blocked` or `done`.
5. **Never write into the session.** The reader's stdin is an open pipe that receives **no bytes**. Responses the emulator generates (terminal queries) are discarded: no `onData` forward. No keys, no resize through our reader beyond the spawn. Close the pipe to detach; send `SIGTERM` after 1 s and `SIGKILL` after 3 s if the process stays. Every reader has a hard lifetime (5 s after the state turns done, 10 min absolute, then respawn) and every timer and listener is disposed with the panel.
6. **Size and side effects.** Document that a pipe attach sets the session to 30 x 120 until another client attaches; do not attach while a real client is known to be attached (the agents list shows it) unless the preview is the only way. Do not use a pty helper on Windows.
7. **No secrets in logs.** Never log or persist the raw stream or the reconstructed text; the screen holds prompts, file contents and tool output. Debug logs carry counters only (bytes, renders, mismatches, version). Test fixtures use haiku replies from a temporary HOME only, never a real session. Never read `control.key` or touch the sockets under `/tmp/cc-daemon-*`.
8. **Bounded work.** Parse is O(bytes); extraction is O(rows x columns) = 3,600 cells per render at 30 x 120; row accumulation is O(rows) per render; memory is bounded by the scrollback and byte caps. No quadratic path in reply length.
9. **Tests (written with the code, run once at the end of the unit).** Replay the recorded `.raw` and `.chunks.json` fixtures from this spike through the extractor and assert exact text and monotonic growth; add fixtures for a tool call, a table, a bullet list, a code block, a permission prompt and a queued prompt (not covered here); an unknown version; a parser exception; a head that scrolled off; stdin never written (spy); the mismatch kill switch; reader limits and disposal.
10. **Dependency.** Pin `@xterm/headless` to exactly `6.0.0`, bundle it with esbuild, add its MIT notice to `NOTICE.md`, record the exception to "the bundle ships only our code" in a decision record, and keep a single adapter module (`src/core/screen-text.js`) so the in-house parser can replace it.

## 7. Item 6: smooth presentation of what we already have (for `ui-scroll`)

| Technique | Honest? | Cost | Recommendation |
|---|---|---|---|
| Reveal the arriving block with a short ease (opacity and a small clip, row by row) | Yes: the text is already complete; the animation only softens the arrival | CSS only, no host change | **Do it** |
| Duration scales with block length and is capped: `d = min(250 ms, 40 ms + 0.5 ms x characters)` (100 characters: 90 ms; 420 characters or more: 250 ms) | Yes, and it never delays real time by more than 250 ms | trivial | **Do it**; the cap is the "no delay" guarantee |
| Insert the block at its **final height** (no height animation) and animate only `opacity`/`clip-path`/`transform`, so nothing below it jumps; keep the scroll anchor on the block | Yes | small | **Do it** |
| Scroll follows with the same ease and the same duration; if the reader scrolled up, do not follow (the "new below" chip) | Yes | already in the panel | **Do it** |
| Honour `prefers-reduced-motion`: instant | Yes | trivial | **Do it** |
| A typewriter that replays the block character by character | **No**: it fakes streaming and delays the end of a long block | small | **Do not** |
| Hold the block back to batch with the next one | No: delays real time | small | **Do not** |

The same easing and cap serve a later live preview: each preview row is revealed with the same function, so phase 2 reuses phase 1's component, and the swap to the final record keeps the already revealed part and does not re-animate it.

## 8. Cleanup

| Item | Action |
|---|---|
| Jobs | `claude stop` then `claude rm` for 6aa6ab5d, dfe0cd31, 468de551, 4ae09ed9 (all four returned stopped and removed) in the temporary HOME |
| Daemon | `claude daemon stop --any` with the temporary HOME ended the transient daemon (pid 602881) and its spare pty hosts (pid 732803 was the last); `ps` shows no process of the temporary HOME, the socket folder `ecdc3071` is gone; the owner's daemon and socket folders were not touched |
| tmux | private servers `famspike-tui` and `famspike-multi` killed (`no server running`); the owner's default tmux server was only listed |
| Background commands | none left (`ptyraw.py`, `sample.js` absent in `ps`) |
| Files | scratch stays in `.cache/20261222_streaming/` (git-ignored); the downloaded tarballs are in `dl/` |

## 9. What the owner must decide

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D-1 | Accept row-level live text (about 5 updates per second, 100 to 120 characters each) instead of per token | (a) accept, it matches the CLI's own screen; (b) keep finished blocks with the smooth reveal only; (c) require per-token and drop background sessions from the panel's live mode (impossible today for `--bg`) | (a), after phase 1 ships |
| D-2 | Exception to "the bundle ships only our code" for `@xterm/headless` 6.0.0 (MIT, 182 KB) | (a) allow with notice and a decision record; (b) in-house parser (no dependency, more risk); (c) no preview | (a): proven emulator, pinned, one adapter file |
| D-3 | Side effects of a second attach client per watched working session | (a) accept (89 MB resident, 0.7% of a core, a session size change, a few metadata records); (b) only when no real client is attached; (c) opt-in setting, off by default | (c) opt-out first week, then on by default: one setting `familiar.livePreview` |
| D-4 | Platform scope | (a) Linux and macOS first, Windows after a one-hour attach test; (b) all three at once | (a) |
| D-5 | If Windows refuses a non-console attach | (a) finished-block path on Windows; (b) `node-pty` (4 to 6 days, per-target VSIX) | (a) |

## 10. Open items and unverified

- Tool rows, thinking, tables, code, bullets, permission prompts, queued prompts: layout on screen not seen; needs fixtures before the fail-closed checks can be written precisely.
- macOS and Windows behaviour of a pipe attach; other CLI versions.
- Whether `away_summary` costs a model call; the pty size anomaly in `size.sh`.
- The official extension's way of streaming was not examined (forbidden); no claim is made about it. The owner's premise "if Claude can do it" is answered only for the CLI's own terminal, which reveals rows, not tokens.
- VSIX size growth from the bundled emulator (expected about 60 KB compressed, **[UNVERIFIED]**).
- CPU numbers were taken at a 1-minute load of 11 to 14 (16 cores): upper bounds.

## 11. Sources (accessed 2026-12-22)

- https://code.claude.com/docs/en/agent-view (`claude logs`, state files "not a stable interface", `claude agents --json` the supported reader, output storage)
- https://code.claude.com/docs/en/cli-reference (`claude logs`, `claude daemon logs`, `--bg`, `--include-partial-messages` requires `--print` and `stream-json`)
- `npm view` and `npm pack` metadata for `@xterm/headless@6.0.0`, `node-pty@1.1.0`, `@homebridge/node-pty-prebuilt-multiarch@0.15.0`, `@lydell/node-pty@1.2.0-beta.19`, `ghostty-web@0.4.0`, `@replit/ruspty@3.9.2`
