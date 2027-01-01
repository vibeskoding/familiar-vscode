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
- After a removal, Familiar only says so: a background session whose job started before the removal, and used what was removed, shows **This session
  still uses the old login** with **Continue in a copy**, once per session and login change, when the change is noticed and when a message goes to it.
  The line stays until it is answered or closed. The message goes to the session as it is. `core/login-held.js` decides from the job record (`createdAt`, the marker in `providerEnv`) and the names
  removed from the settings; no value is read.
- Right before the first background session it starts after a removal, it restarts the background service once (below).
- A turn refused for the login offers **Sign in**, and after each write of the settings or the sign-in file **Retry** (that message once more), not where the session keeps a removed login.
- Restricted Mode: nothing is listed or read for this.

## A copy, and new sessions, after a removal (live, 2027-01-01)

Familiar's own code for the line and for Fork, then `--resume <copy> --bg`, against a scratch config folder and fake gateways. The background service
was started while the token was in the settings.

| What was taken out or changed | Copy, first message | With `claude daemon stop --any --keep-workers` first |
|---|---|---|
| The token; the gateway address stays | **Still the removed token** (a new background session too) | The stored login |
| The token; the address changed to another gateway | The stored login at the new gateway | The same |
| The token and the address | **The stored login, sent to the removed gateway** (one run) | Nothing reaches the removed gateway |

The copy's job record says `CLAUDE_BG_SESSION_CREDENTIAL: none`, so Familiar cannot tell. A pre-warmed process of the background service
(`--bg-spare`) carried the token variable after the removal; the service process did not. A headless `-p` run used the stored login.

## Restarting the background service (measured, 2027-01-01)

`claude daemon stop --any [--keep-workers]` is documented (https://code.claude.com/docs/en/agent-view#the-supervisor-process and
https://code.claude.com/docs/en/cli-reference, read 2027-01-01): the sessions stop unless a new supervisor connects within about a minute (macOS and
Linux), and the next `claude agents` or `claude --bg` starts one. Scratch config folder, CLI 2.1.357, Linux, the token removed and the address kept:

| Question | Result |
|---|---|
| New background sessions after the removal, without a restart | All three in a row used the removed token, also from processes pre-warmed after the change |
| The same, token and address removed | The first sent the stored login to the removed gateway; the second and third did not reach it |
| A turn running at the stop (`--keep-workers`, then `--bg` within seconds) | Finished; its reply is in the transcript |
| A terminal attached at the stop | Stays, says "Reconnecting", takes input again |
| `agents --json --all` after the stop | Lists every session with the same ids; it does **not** start a service |
| An idle session still on the removed token | Takes messages with that token; after `claude respawn`, the stored login |
| The next `--bg` | 3.1 to 3.8 s, on the stored login |
| Two stops at once, and one with no service | Exit 0 each ("stopped" or "no daemon running") |
| No `--bg` for 80 s after the stop | Every session `failed`, its process gone. `daemon status`, `agents --json`, `logs`, `stop` and a refused `--bg` start none |
| `claude respawn <id>` of a running idle session, no service | Starts one; the session stays |

So Familiar restarts the service only right before a `--bg` of its own (`vscode/login-refresh.js`), once per removal, never at the click on **Continue
in a copy**: the copy is saved without a background start, and a stop alone would end the running sessions a minute later. If that start is refused,
one idle session is restarted to bring the service back; without an idle one the message names `claude agents`. Not measured: macOS, Windows, and a
session whose gateway was only exported in a shell (the documentation says a restarted service must be started from a shell that exports it).

## Decision (2027-01-01): Familiar never stops or removes a session for a login change

An automatic start again (`stop`, `rm`, `--resume --bg` before the next message of an idle session) was built and left out of 2.5.3. Code review
refused it, and it had never run end to end against a real CLI:

| Finding | Effect |
|---|---|
| The start after `rm` can fail | The job's launch flags, restrictions included, are gone with the record: the next continuation runs without them |
| A second window sees the job removed | It takes that for a dismiss and closes its tab of the session |
| The session changed folder with `/cd` | It is resumed in the folder of the listing row, not the one it works in |
| A self-paced `/loop` | It is not counted as background work, so the session counts as idle and the loop ends |

Weaker than a wrong or lost session: a session that keeps the old login fails visibly or goes on as before, and a copy loses nothing. The way back to
an automatic start is a public CLI command that clears the stored gateway of a job, which does not exist (above).

## Decided: what counts as left over in Visual Studio Code's environment

What Familiar starts loses a login variable only when a session's shell passed it on (`CLAUDECODE` or `CLAUDE_CODE_SESSION_ID` is set), the user
settings do not set it now, and either those settings set a secret (a token, a key or a bearer token) or an address now, or one of the passed-on credential,
provider or address variables was theirs before (`core/login-env.js`). Then all of them go, headers, certificates and identifiers too, so that two
logins are never mixed. Otherwise everything stays: a provider flag in the settings is the usual companion of a token the user's own shell
exports, and it sends nothing to another host. An address is not treated that way, although it can be such a companion too: nothing tells an exported token from
a left-over one, and a wrong guess would send a token to another host (security review, 2027-01-01). Until the settings are read, everything passed on is left out. Claude Code sets `CLAUDECODE` in the shells, hooks, status line commands and
stdio MCP servers it starts (https://code.claude.com/docs/en/env-vars, read 2027-01-01).

A linked `settings.json` (dotfiles) is followed, and the folder it leads to is watched. A file that cannot be read keeps the names and the filter as
they were; the file times are still compared.

- Not covered: a Visual Studio Code that a session opened in a way that sets no marker (an external editor opened by the CLI itself, not measured). It keeps
  the old variables until it is closed and opened again.
- The price: an exported token for an address in the settings is left out too, in a Visual Studio Code that a session's shell started. The token then belongs
  in the settings, or Visual Studio Code is started outside a session.
- Not covered: a link that is pointed at another folder while Visual Studio Code runs is read at once, but edits of the new target are seen only after
  the window is reloaded.
- The other way round: the same page says IDE extensions set `CLAUDECODE` in their integrated terminals. A Visual Studio Code started from one, by a user
  who exports a credential in that shell, would have that export left out.

## Not measured

- macOS (the login is in the Keychain: no file time changes) and Windows.
- Bedrock, Vertex, Foundry and the other provider variables, and custom headers: their removal is treated as that of an address.
- `apiKeyHelper` changes.
- Where the third row of the copy table sends a request that does not reach the removed gateway: the default address was unreachable in the try.
