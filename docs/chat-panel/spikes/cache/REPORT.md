# Prompt-cache clock: spike report

Date: 2026-12-22 (local +07:00; machine data in UTC). Claude Code 2.1.348, model `claude-haiku-5-5`, subscription auth.
Time box: half a day (used about 1.5 h). Status: answers 1 to 4 verified, except the items labelled **[UNVERIFIED]**.

## 1. Final definition

```
t_last   = timestamp of the latest qualifying assistant record in the MAIN transcript
ttl      = TTL of that record's cache entry: 300 s ("5m") or 3600 s ("1h")      (section 3)
elapsed  = max(0, now_host - t_last)                                            (clamp: clock skew)
remaining = ttl - elapsed
minutes_left = ceil(remaining / 60)        when remaining > 0
             = 0 ("cold")                  when remaining <= 0
```

Qualifying record = `type == "assistant"`, not `isSidechain`, not `isApiErrorMessage`, `message.model != "<synthetic>"`.
Cache tokens of a record = `cache_read_input_tokens + cache_creation.ephemeral_5m_input_tokens + cache_creation.ephemeral_1h_input_tokens`.
`now_host` is "now" on the clock of the machine that wrote the transcript (section 4.4).

| State | Condition | Show |
|---|---|---|
| hidden | no qualifying record yet; or the latest qualifying record has 0 cache tokens; or a `system` record with `subtype == "compact_boundary"` comes after it in file order (until the next qualifying record) | nothing |
| warm | `remaining > 0.2 * ttl` | `minutes_left` |
| cooling | `0 < remaining <= 0.2 * ttl` (60 s for 5m, 12 min for 1h) | `minutes_left`, emphasised |
| cold | `remaining <= 0` | "cold", 0 |

The 20% cooling threshold is a presentation choice (no evidence behind it); the other rules are evidence-based.

Changes against the proposed definition:

| Proposal | Final | Why (evidence) |
|---|---|---|
| "TTL is 5 min by default, 60 min when the session uses the 1-hour cache" | TTL is per record, taken from the latest record, never per session | 55 TTL switches between consecutive write records in 400 transcripts; a resumed session silently switched 5m to 1h in my test (4.2) |
| "last assistant message that reported cache usage" | same, but skip failed turns, sidechain records, and sum the split instead of the aggregate | 141 synthetic failed-turn records with all-zero usage; 60 records have `cache_creation_input_tokens: 0` while the split has tokens (4.3) |
| "hidden when the last turn shows no cache reads or writes" | kept; add: hidden after compaction until the next response | docs (clock) plus 6 of 6 sampled compactions rebuilt the cache (4.1) |
| clamp at 0 | kept; elapsed also clamped at 0 so minutes never exceed ttl | skew (4.4) |

## 2. Fields used

Transcript `~/.claude/projects/<encoded cwd>/<sessionId>.jsonl`, one JSON per line. All names verified on real records (400 newest files, 127,774 assistant records, 100% carry every field below).

| Field | Use |
|---|---|
| `type == "assistant"`, `isSidechain`, `isApiErrorMessage`, `message.model` | filter |
| `timestamp` | `t_last` (ISO 8601 UTC, ms, `Z`) |
| `message.usage.cache_read_input_tokens` | read tokens (no TTL split on reads) |
| `message.usage.cache_creation.ephemeral_5m_input_tokens`, `...ephemeral_1h_input_tokens` | write tokens per TTL: the TTL signal |
| `message.usage.cache_creation_input_tokens` | aggregate; do not trust alone (60 records with 0 while the split is non-zero); equals the split sum otherwise (174,455 of 174,515) |
| `promptCacheRequested` (`"5m"`, `"1h"`, absent) | TTL of read-only turns |
| `system` / `subtype: "compact_boundary"` | compaction marker |

Not needed: settings, env vars, `claude agents --json` (keys: `pid, id, cwd, kind, startedAt, sessionId, name, status, state`; no cache field). The CLI statusline exposes `prompt_cache.{warm, ttl, expires_at}` (v2.1.251+) but only to a statusline script inside the terminal UI, not to a companion.

## 3. TTL detection method

Per record, first match wins:

1. Both 5m and 1h write tokens > 0: `5m` (conservative; never observed in 127,774 records).
2. 1h write tokens > 0: `1h`.
3. 5m write tokens > 0: `5m`.
4. Read-only record (writes 0, reads > 0): `promptCacheRequested` if `5m` or `1h`; else the TTL of the nearest earlier qualifying record with writes; else `5m` (conservative default).

Coverage: 127,462 of 127,774 records (99.76%) have writes, so rule 2 or 3 decides almost always. Read-only agreement check: where both signals exist (36 + 19 records), `promptCacheRequested` equals the previous write TTL in 55 of 55.
Settings (`promptCacheTtl`), env (`CLAUDE_CODE_PROMPT_CACHE_TTL`, `ENABLE_PROMPT_CACHING_1H`, `FORCE_PROMPT_CACHING_5M`) and server-side choices all end up in the request, so the usage split already reflects them. A client that reads settings would be wrong when the plan limit is exceeded (docs: main conversation drops to 5m), on resume, or when managed settings override.

## 4. Evidence per question

### 4.1 Which fields carry cache usage (Q1)

Verified on real records (section 2). Sample 1h write record, numbers only: `input_tokens 2, cache_creation_input_tokens 63135, cache_read_input_tokens 0, cache_creation {ephemeral_1h_input_tokens 63135, ephemeral_5m_input_tokens 0}, service_tier standard`.
TTL mix in the 400 files: 64,704 records 1h-only, 62,758 5m-only, 0 both; 34 of 400 sessions contain both TTLs.
Docs: `cache_creation_input_tokens` equals the sum of the `cache_creation` object; reads have no per-TTL split.

### 4.2 Can the 1-hour TTL be detected per turn (Q2)

Yes, from the transcript alone (section 3). The docs agree: TTL is decided per request, in two buckets (main conversation vs everything else); 1h is requested only on a subscription within plan usage, otherwise 5m; overrides are `promptCacheTtl`/`CLAUDE_CODE_PROMPT_CACHE_TTL`, `subagentPromptCacheTtl`, `ENABLE_PROMPT_CACHING_1H`, `FORCE_PROMPT_CACHING_5M`. The docs themselves say to confirm the TTL by reading `usage.cache_creation`.
Live: sessions with default settings wrote `1h` (`pcr=1h`, `1h=36817`); sessions started with `--settings '{"promptCacheTtl":"5m"}'` (and `{"env":{"FORCE_PROMPT_CACHING_5M":"1"}}`) wrote `5m` (`pcr=5m`, `5m=50803`). A process env var passed to `claude --bg` did NOT take effect (session `famspike-cache-2` still wrote 1h); use `--settings` per session.
A resumed session did not inherit `--settings`: a session written with 5m resumed with `pcr=1h` (two runs). So TTL can change between two turns of one session.
Observed, cause not established: a request with a different TTL than the entry did not read it (resume with 1h after 5m at 4m35s and 4m42s: `read=14015` = only the shared system prefix, conversation part rewritten; first 5m turn after 1h sessions: `read=0`). Docs say a read of a 5m entry restarts it even when the request asks 1h; the observation (n=2) disagrees. Harmless for the clock: the next record carries the new TTL and restarts the clock.

### 4.3 Does an idle background session refresh the cache (Q3)

No. Four fresh sessions, tiny prompts, then idle with no input:

| Session | TTL | Idle observed | New records | File mtime |
|---|---|---|---|---|
| famspike-cache-1 | 1h | 9 m 48 s (19:54:22Z to 20:04:10Z) | 0 | unchanged |
| famspike-cache-2 | 1h | 9 m 48 s | 0 | unchanged |
| famspike-cache-3 | 5m | 7 m 18 s (19:56:52Z to 20:04:10Z) | 0 | unchanged |
| famspike-cache-4 | 5m | 7 m 18 s | 0 | unchanged |

`claude agents --json` showed `status: idle`, `state: done` throughout. Cache state after the gap (follow-up prompt):
- 1h, idle 9 m 57 s: `read=50706, write=8221` (warm; read = whole previous prefix).
- 5m, idle 7 m 27 s: `read=0, write=50842` (cold).
- 5m to 5m, 270.3 s between request starts: `read=50803, write=40` (warm).
- 5m to 5m, 315.3 s between request starts: `read=14015, write=36827` (cold; 14015 is the system prefix kept warm by other sessions).
Boundary lies between 270 s and 315 s, consistent with TTL = 300 s measured from request start.
Not observed **[UNVERIFIED]**: idle beyond 1 h. Docs say Claude Code can compact a long conversation idle on the 1h TTL (`idleCompaction`, v2.1.290+). In 210 `compact_boundary` records, `compactMetadata.trigger` is `auto` (208) or `manual` (2), never idle. If it happens it appears as a `compact_boundary`, which the definition already hides.

### 4.4 Edge cases (Q4)

| Case | Finding | Rule |
|---|---|---|
| Compaction | 6 of 6 sampled boundaries: next response `read` 0 or about 18k (system layer) with `write` 43k to 65k: cache rebuilt. Docs: the clock icon shows no minutes right after compaction | hidden after `compact_boundary` until the next qualifying record |
| Subagent (sidechain) | Main transcript has 0 sidechain records of 127,774. Subagents live in `<sessionId>/subagents/agent-*.jsonl`, `isSidechain: true`, 84,916 of 84,919 are 5m. Docs: separate conversation, separate cache, parent cache unaffected, not counted in `prompt_cache` stats | do not read subagent files; ignore `isSidechain`. A fork reads the parent's cache (docs) and would refresh it without appearing in the main file: clock then under-reports warmth (safe direction) **[UNVERIFIED]** |
| Failed turn | 141 records `isApiErrorMessage: true`, `model "<synthetic>"` (`rate_limit`, `server_error`, `authentication_failed`, `model_not_found`); usage all 0 in every one checked. The earlier entry is untouched | skip them; do not hide. Note: the CLI's own `warm` goes false when the last response has no cache tokens, so this deviates from it deliberately |
| Aborted mid-stream | 20 records (`isAbortedMidStream`), 17 1h and 3 5m, carry usage | count like any record |
| Zero tokens, not an error | 74 records | hidden (matches your proposal and the CLI's `warm=false`) |
| Aggregate 0 but split set | 60 records | use the split sum |
| Resume | Resuming a background session that is idle creates a copy with a new `sessionId` and a new file, copying old records with their original timestamps, then appends. Clock source is still the last record, so a resume after the TTL is cold (observed above). TTL may change on resume (4.2) | latest record wins |
| Model, effort or fast-mode change | Docs: next request misses the cache but the clock does not reset | no special rule |
| Clock skew | Timestamps come from the CLI host clock (UTC, ms). Cache expiry is server-side. The record timestamp is later than the request start by p50 4.4 s, p90 11.9 s, p99 32.4 s (earliest record of a request, 17,810 requests; latest record: p50 6.1, p90 17.4, p99 47.9, max 183.8 s), so the clock shows a little more time than the cache has | use the host clock: local extension host = same machine; mobile = SSH offset `host_now - phone_now` measured once per connection (`date +%s%3N` over the open SSH channel, midpoint of the round trip). Future timestamps clamp to elapsed 0 |

Replay on real data (consecutive main-thread turns, no compaction between, prediction made from the previous record at the next request's start; hit = `read >= 50%` of the previous prefix; 400 newest files):

| TTL | Predicted | Hit | Miss |
|---|---|---|---|
| 1h | warm | 38,676 | 13 |
| 1h | cold | 5 | 209 |
| 5m | warm | 35,183 | 45 |
| 5m | cold | 161 | 1,006 |

"Warm" is right 99.92% of the time (73,859 of 73,917). "Cold" is right 88.0% (1,215 of 1,381); the wrong ones are caches that stayed alive longer than the clock says (parallel sessions in one folder share a prefix; fork refreshes), the safe direction.

## 5. Shared corpus and reference

| File | Content |
|---|---|
| `reference/corpus.json` | 28 cases: transcript records in real field shape, `now`, expected `{state, reason, ttl, minutes}`; versioned (`version: 1`) |
| `reference/cache_clock.py` | reference implementation of section 1 to 3 (one backward scan, O(n) time, O(1) space; read only the file tail and widen until a qualifying record is found) |
| `reference/test_cache_clock.py` | runs the corpus: `python3 -m unittest test_cache_clock` in `reference/` (passes, 28 of 28) |
| `reference/gen_corpus.py` | generator; expected values are hand-written, not computed |

Selected cases (all in the corpus; `t` = seconds since the record):

| Id | Input | Expected |
|---|---|---|
| c01 | 5m write, t = 0 | warm, 5 |
| c03 | 5m, t = 240 | cooling, 1 |
| c04 / c05 | 5m, t = 299.999 / 300 | cooling, 1 / cold, 0 |
| c06 | 5m, t = 447 (observed cold) | cold, 0 |
| c07 / c08 | 1h, t = 360 / 597 (observed warm) | warm, 54 / warm, 51 |
| c10 / c11 | 1h, t = 2820 / 3600 | warm, 13 / cold, 0 |
| c12 to c15 | read-only turns: `pcr` 1h; previous write 5m; previous write 1h; nothing known | 1h; 5m; 1h; 5m default |
| c16 / c17 | TTL switches 1h to 5m / 5m to 1h | latest wins |
| c18 | aggregate 0, split 1h = 915 | warm, 1h |
| c19 | 5m and 1h in one record | 5m |
| c20 / c21 | latest has 0 tokens / no records | hidden |
| c22 / c23 | failed synthetic turn after a good one / alone | warm, earlier entry / hidden |
| c24 | newer sidechain record | ignored |
| c25 / c26 | compaction after the last response / a response after it | hidden / warm, clock restarts |
| c27 | record 30 s in the future | warm, ttl minutes (5), no overflow |

Corpus note: cases use `ceil` for minutes; if a product rounds differently it must say so, and the shared corpus stays on `ceil` (a displayed 0 then means cold only).

## 6. Open items

| # | Item | Options | Recommendation |
|---|---|---|---|
| 1 | In-flight request: the cache refreshes at request start (docs), but the transcript has no assistant record until the response ends, so a long turn (p99 55 s, max 262 s) can show a falsely cold clock | (a) hide while `claude agents --json` `status` is `busy` or the transcript tail is a `user` or `api-request` record; (b) keep counting; (c) restart the clock at the `api-request` timestamp | (a): cheapest, never wrong; **[UNVERIFIED]** that busy maps to `status: busy` for background sessions (seen only on interactive ones) |
| 2 | Tighten `t_last` with the `api-request` record (request start, linked by `requestRef`) | use it when present, else the record timestamp | Keep the plain record timestamp: `api-request` is an undocumented internal record; error is under 12 s for 90% of turns |
| 3 | Cooling threshold and minute rounding | 20% and `ceil` as defined; or fixed 60 s | Keep 20% and `ceil`; a product owner can change presentation without touching the corpus states |
| 4 | Idle 1h compaction and fork refresh not observed | needs a 1 h idle run | Leave as is; both are covered by safe-direction rules |

## 7. Method, limits, cleanup

- Existing transcripts were read only for field names and numbers via scripts in `tools/` (`shapes.py`, `analyze.py`, `edge.py`, `ro.py`, `lag.py`, `replay.py`, `mismatch.py`, `trig.py`); no content copied.
- Live sessions: 14 of mine, all in `spikes/cache/scratch/`, haiku, tiny prompts: `famspike-cache-1` to `-8` (ids `4d44eb24, a23abc2f, b86251e1, 06400db5, e1b93a88, c073abb7, 99dfbabd, e29423ce`) plus 6 copies created by resuming them (`b0631d8f, f931ff8d, 688acacb, 73f60b45, 7f4116c3, dff03e0f`). All stopped and removed (`claude stop` then `claude rm`); `claude agents --json --all` lists none for that folder; 14 pids confirmed gone. Their transcripts were moved to `familiar-vscode/trash/20261222-031656+0700/`. Numbers-only evidence: `evidence/live-sessions.txt`.
- Limits: one model (haiku 5.5), subscription auth, one CLI version; API-key or cloud users default to 5m but use the same fields (docs).

## 8. Sources (accessed 2026-12-22)

- https://code.claude.com/docs/en/prompt-caching (TTL buckets, controls, VS Code clock, subagents, compaction, resume)
- https://code.claude.com/docs/en/statusline (`prompt_cache` fields)
- https://code.claude.com/docs/en/settings-reference (`promptCacheTtl`, `subagentPromptCacheTtl`)
- https://code.claude.com/docs/en/env-vars (cache env vars; the fetched page was truncated, values taken from the prompt-caching page)
- https://platform.claude.com/docs/en/build-with-claude/prompt-caching (default 5 min, 1 h option, refresh on use, usage fields, lifetime measured from request start)
