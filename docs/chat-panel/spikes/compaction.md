# Spike: compaction records, the compacting screen and "Prompt is too long" (2026-12-22)

Method: one scratch session of my own (`famspike-compact-1`, haiku, CLI 2.1.348, folder `.cache/20261222_autocompact-spike/scratch`, stopped and removed afterwards) driven through `claude attach` in a pseudo-terminal; a read-only STRUCTURE scan (keys, type, subtype, numbers, the CLI's own short error string; never message text, no image block decoded) of 2,765 transcript files under `~/.claude/projects/`; public docs (URLs below, read 2026-12-22). Scripts: `.cache/20261222_autocompact-spike/{scan.py,scan2.py,spike2.py}`, outputs `spike2.log`.

## 1. Records the CLI writes

`/compact` (manual, my session, 57,447 tokens before): nothing is written when it starts; at its end, in this order:

| Record | Shape (verified) |
|---|---|
| Boundary | `type: "system"`, `subtype: "compact_boundary"`, `level: "info"`, `isSidechain: false`, `content` string, `parentUuid` null, `logicalParentUuid`, `timestamp`, `compactMetadata: { trigger: "manual" or "auto", preTokens, postTokens, durationMs, ... }` |
| Summary | `type: "user"`, `isCompactSummary: true`, `isVisibleInTranscriptOnly: true`, `message: { role: "user", content: <string, 2,837 chars here> }`, `turnPosition`; it follows the boundary (in 9 of 210 real boundaries it is the very next record, in 200 an `attachment` record comes first) |
| After | a `user` record with `isMeta: true` and two `user` records (the command and its output), then `attachment` records |

Across the 210 boundaries in the owner's transcripts: `compactMetadata` always has `trigger` (206 `auto`, 4 `manual`), `preTokens`, `postTokens`, `durationMs`, `preservedSegment`, `preservedMessages`, `cumulativeDroppedTokens`; the other keys (`preCompactDiscoveredTools`, `preCompactOrganizations`, `precomputed`, `runningTurnPrompt`, ...) vary. `postTokens` is always present, so the old divider's "after" figure is real. The summary text is the whole summary (a huge string): it must stay out of the bubble list.

## 2. The attach screen while compacting

Text on the attach screen (ANSI removed): `> /compact`, then a spinner line `Compacting conversation... (0s)` (glyphs cycle `* + ...`), a tip line, and the footer `esc to interrupt`. This is the CLI's own wording and the same as our `work.compacting` copy. The transcript has no record during the wait, so a page can only know "compacting" from what it did itself (it sent `/compact`) plus the live state saying the session works; an automatic compaction started by the CLI cannot be seen before its boundary appears **[UNVERIFIED for CLI-started compaction: not reproduced, it needs a window that fills]**.

## 3. The "Prompt is too long" error record (12 in the owner's files)

```
type: "assistant", isApiErrorMessage: true, error: "invalid_request", apiError, failedResponseHadNoToolCall,
message: { role: "assistant", model: "<synthetic>", stop_reason: "stop_sequence", usage: all zeros,
           content: [ { type: "text", text: "Prompt is too long" } ] }
```

The text is exactly `Prompt is too long` (docs: "In -p output and the transcript, the text stays Prompt is too long"). Longer forms start with `Prompt is too long ·` (`· automatic compaction failed: <error>`, `· this conversation is a single exchange and cannot be compacted ...`). It is followed by a `system` / `turn_duration` record.

What followed the 12 errors (next 60 records): 8 times a **manual** boundary (the user ran `/compact`; 0 to 3 user messages in between), 4 times no boundary. Never an `auto` boundary. The owner's `~/.claude/settings.json` has `autoCompactEnabled: false` (read-only; value only), which explains it.

## 4. Does the CLI compact or retry by itself?

Docs (https://code.claude.com/docs/en/errors#prompt-is-too-long, read 2026-12-22): with auto-compact on (the default), automatic compaction runs on this error ("When automatic compaction runs on this error, it normally summarizes your oldest exchanges and keeps the newest"); when it fails, the message becomes `Prompt is too long · automatic compaction failed: <cause>` and `/compact` fails on the same cause; with `autoCompactEnabled` false (`/config`, setting `autoCompactEnabled`, https://code.claude.com/docs/en/settings-reference.md) or `DISABLE_AUTO_COMPACT` the error stays and the user must run `/compact`. A one-exchange conversation cannot be compacted ("Not enough messages to compact.").

Consequences for Familiar:
1. The CLI retry exists only with auto-compact on. Familiar must watch for it: an `auto` boundary within about 2 s of the error, or the error text naming `automatic compaction failed` (the CLI already tried: do nothing, show the failure and offer the manual retry).
2. With auto-compact off (the owner's case) the plain error stays: Familiar sends `/compact` once.
3. A single-exchange conversation cannot be compacted: a compaction that answers `Not enough messages to compact.` is a failure, not a reason to loop.

## 5. Not verified

CLI-started compaction timing (no start record exists); whether a queued `/compact` typed while the agent works runs when the turn ends (assumed from the CLI queue; the send path is the same one every queued message uses); the exact wording the CLI prints when `/compact` fails.
