# Privacy

Describes Familiar 0.1.0. Familiar has **no telemetry** and makes **no network calls of its own**.

## What Familiar reads

| Source | Used for |
|---|---|
| `~/.claude/projects/**.jsonl` (under `CLAUDE_CONFIG_DIR` if set) | Saved conversations: titles, last activity, search |
| `~/.claude/jobs/*/state.json` | State and summary of background sessions |
| Output of `claude agents --json --all` | The list of background sessions |
| Process information (`/proc`, or `ps` where `/proc` is unavailable) | Which process belongs to which window; checking a pid before Kill |
| VS Code tab information | Recognising Claude chat tabs by their public webview id |

Familiar never reads or handles Claude credentials or tokens. It does not read or change the official Claude Code extension.

The reading is automatic, on a timer (`familiar.pollSeconds`, `familiar.hiddenPollSeconds`) and when you act.

## What Familiar writes

| Where | What | When |
|---|---|---|
| VS Code global state | Groups, archive marks, a list of sessions that could not be resolved | When you organise or archive |
| `pending.json` in Familiar's global storage folder | Short-lived requests for another window (open a session, start a chat); expired entries are ignored | When a session belongs to a folder opened in another window |
| `~/.claude/trash/familiar-<UTC stamp>/` | Moved files and a `manifest.json` | **Delete Permanently…** |
| Claude Code's files through the CLI | Rename, stop, restart, remove, background start | When you ask, or on tab close if `familiar.keepOnClose` is on |

Titles and the search index live in memory only (capped by `familiar.searchIndexMaxMB`) and are not written to disk.

## What the CLI does

Familiar starts your installed `claude` CLI. That CLI sends session content to Anthropic, or the provider you configured, under your account and Anthropic's terms. With `familiar.continueOnClose` on (default), Familiar tells a background session to continue when its tab closes mid-step. That is an automatic, background action by the CLI. Set it to `false` to stop that.

## What it never does

No analytics, crash reports, update checks or any other outbound request of its own. Transcripts and prompts are not copied, uploaded or shared.

## Remove its data

Uninstall the extension. VS Code clears its global state with it. Delete `~/.claude/trash/familiar-*` folders yourself when you no longer need them.
