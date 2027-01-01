# Spike: what a running session does when the login changes

Measured 2027-01-01, Claude Code 2.1.357, Linux. A scratch `HOME` and `CLAUDE_CONFIG_DIR` per case, a scratch supervisor, made-up tokens and a local
server in place of the API that records which credential arrives (a label, never a value). Nothing of the real config folder, sessions or supervisor was
touched. "Takes it" means the next request carries the new credential without a restart.

## A running session, without a restart

| Change | Headless (`-p`) session | Background session |
|---|---|---|
| Token in settings `env` changed | Takes it | Takes it |
| Token added over a stored login | Takes it | Takes it |
| Base URL changed | Takes it | Takes it |
| API key changed, or added over a login | Takes it | Takes it |
| `/login` with another account (credentials file rewritten) | Takes it | Takes it |
| `/logout` (file removed) | "Not logged in · Please run /login", `error: authentication_failed` | Same |
| Refused login, then fixed in settings or signed in again | Takes it | Takes it |
| Token, API key or the whole `env` block removed | **Keeps the old one** | **Keeps the old one** |
| Base URL removed (the login stays) | Keeps the old address | Keeps the old address: the login token goes to it |

The documentation says the same: removing a variable from the file does not unset it in a running session
(https://code.claude.com/docs/en/env-vars, read 2027-01-01). A new process takes what settings and the stored login say. An inherited environment variable
wins over a stored login when the settings name none.

## Background sessions: ways to get rid of a removed credential

A job keeps the gateway it was dispatched with (`providerEnv` of its record; `CLAUDE_BG_SESSION_CREDENTIAL` there is a marker, `env-token`, `env-key`,
`env-oauth`, `env-login` or `none`, not a secret), and the supervisor applies it again.

| Way | Old login gone | Kept | Lost or risk |
|---|---|---|---|
| `claude respawn <id>`, once or twice | No (token, API key, base URL) | Everything | The old credential or address stays in use |
| `claude respawn <id>` of a job that was dispatched with the stored login | Yes | Everything | Only a credential added and removed later; not one it was dispatched with |
| `stop`, then attach or `respawn` | No | | The message is not sent |
| New supervisor (`daemon stop --any --keep-workers`), then `respawn` | No | | The session exits: "No LLM gateway: session stopped" |
| `stop`, then `--resume <id> --bg` | No | Job, name | **The login token goes to the old gateway address** |
| `respawn` or `--resume` with another address exported by the caller | No | | Same: the login token goes to the old address |
| Caller exports address and token | Replaced by the exported ones | | They stay with the job afterwards |
| `--resume <id> --bg --settings '{"env":…}'` | Yes | Transcript | A new job id, `--settings` sticks to it, the old job stays |
| `stop`, `rm`, then `--resume <id> --bg` | **Yes** | Job id, session id, transcript; name and flags when passed again | `rm` removes the job record: its flags, its scratch folder (`tmp`) and a clean worktree of the session |

No public command clears the stored gateway (`claude respawn --help` offers only `<id>` and `--all`).

## What Familiar does with it

- A changed or added credential needs nothing: the session follows it.
- After a removal, a session is started again (`stop`, `rm`, `--resume --bg` with `--name` and the launch flags, its scratch files kept) right before its
  next message, only when it is idle, runs no background work, no other window or terminal has it, and its job is known to have no worktree
  (`bgIsolation: "none"`, the rule of `core/sources.js` `jobSharesFolder`).
- The flags come back as follows. `--model`, `--effort`, `--permission-mode`, `--add-dir`, `--agent` and the two skip-permissions flags are kept, with
  the model and mode of now. The mode of a running session is read from its screen (a Shift+Tab is in no record until the next prompt); without that
  reading it is not started again, whatever it started with. In any mode but Bypass, `--dangerously-skip-permissions` becomes
  `--allow-dangerously-skip-permissions`. Familiar's own `--settings` file is written anew. A job with any other flag (tool lists, MCP configuration,
  setting sources, a system prompt, someone else's `--settings`) is left alone, so no restriction is lost.
- Restricted Mode: nothing of the session is looked at, stopped or started.
- Any other such session is left as it is, with a line that says it still uses the old login and one button that continues the conversation in a copy.
- The name is put into the transcript (`custom-title`) before the job is removed. When the start after `rm` fails or times out, the conversation is listed
  as saved under its name, the message shows as not sent, and sending it again starts the session.
- A working or waiting session goes on, and is started again before the first message after that.

## Each step of a start again, and what happens without its answer

"Left" means: nothing is stopped or removed, the message goes to the session as it is; where a reason is named the chat says it.

| Step | Answer missing, old or wrong | Outcome |
|---|---|---|
| Workspace trust | not trusted, or not said | nothing is looked at |
| Removed variables (memento) | none noted, or the memento is lost | left |
| Listing of the session | fails, or has no background row of it | left |
| Job record | unreadable, no `providerEnv`, no `createdAt` | left |
| Status of the row | busy, waiting, working, or a value not known | left until the next message |
| Holder (another window) | held, or the listing fails | left: `elsewhere` |
| Background work | some, or cannot be counted | left: `background`, `unknown` |
| Worktree | any `bgIsolation` but `"none"`, or unreadable | left: `worktree` |
| Flags of the job | not a list, unknown flag, a value that cannot be read | left: `flags` |
| Screen mode | unreadable, not read in 15 s, not one of the five modes | left: `mode` |
| Process of the job | ended or started since the screen was read | left: `changed` |
| Mode of a job without a process | its records name none, or `acceptEdits`, `auto`, `bypassPermissions` | left: `mode` |
| Session lock | held by another window | the message stays, nothing stopped |
| Attached terminals | one attached, or they cannot be seen (Windows) | left: `elsewhere`, `unseen` |
| Second look under the lock | any of the above since the first | as above |
| Transcript | no records | left: `transcript` |
| Folder of the session | missing | left: `folder` |
| Familiar's settings file | cannot be written | left: `flags` |
| A turn or mode press since the screen was read | the last record or the press count differs | left: `changed` |
| Name into the transcript | cannot be written | left: `transcript` |
| `stop` | refused, or the process does not end in 10 s | nothing removed; the message stays |
| `rm` | refused | the stopped job stays; the message stays; the next send tries again |
| `--resume --bg` | fails or times out, or no process in 20 s | the conversation is saved under its name; the message stays; sending it again starts it |

Not closed: a turn or a switch made between the last check and `stop` (milliseconds, and only from a process that attached after the attach check). A
model id of the old provider is passed on as `--model`; where the new login does not know it, the start or the first reply says so.

## Decided: what counts as left over in Visual Studio Code's environment

What Familiar starts loses a login variable only when a session's shell passed it on (`CLAUDECODE` or `CLAUDE_CODE_SESSION_ID` is set), the user
settings do not set it now, and either those settings set some credential, provider or address now, or one of the passed-on ones was theirs before
(`core/login-env.js`). Then all of them go, headers, certificates and identifiers too, so that two logins are never mixed. Where the settings set none and
none was ever theirs, everything stays: it is one login, so nothing mixes, and it may be the user's own export. Until the settings are read, everything
passed on is left out. Claude Code sets `CLAUDECODE` in the shells, hooks, status line commands and stdio MCP servers it starts
(https://code.claude.com/docs/en/env-vars, read 2027-01-01).

- Not covered: a Visual Studio Code that a session opened in a way that sets no marker (an external editor opened by the CLI itself, not measured). It keeps
  the old variables until it is closed and opened again.
- The other way round: the same page says IDE extensions set `CLAUDECODE` in their integrated terminals. A Visual Studio Code started from one, by a user
  who exports a credential in that shell, would have that export left out.

## Not measured

- macOS (the login is in the Keychain: no file time changes) and Windows.
- Bedrock, Vertex, Foundry and the other provider variables, and custom headers: their removal is treated as that of an address.
- `apiKeyHelper` changes.
- How often a job of a real project says `bgIsolation: "none"`: the scratch jobs, in folders without git, had no `bgIsolation` key at all, and a job
  without it is left alone.
