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

## Restarting the background service: measured, not built (CLI 2.1.357, 2027-01-01)

`claude daemon stop --any --keep-workers` is documented (https://code.claude.com/docs/en/agent-view#the-supervisor-process, read 2027-01-01). After a
stop, a turn that was running finished, and the next `--bg` started a service again in 3.1 to 3.8 s. With no `--bg` for 80 s, every session was `failed`.
Familiar therefore never runs it: a start that does not come (a crash, a refused start, a closed laptop) would take down every running session.

## An empty value in the session's own settings file (live, 2027-01-01)

`--settings <file>` with `{"env":{"<NAME>":""}}` for the removed names only, the service started while the token was in the user settings. Fake
gateways; CLI 2.1.357, the token case also on 2.1.348, with the same result.

| Case | Sign-in and address used |
|---|---|
| Token removed, address kept or changed: new background sessions, first and third | The stored login at the address of now; no empty token is sent |
| Token and address removed | Nothing reaches the removed gateway; the default address is used |
| API key removed | The stored login |
| A copy (`--resume <copy> --bg`), a saved session continued, the next message, a respawn of such a job | The login of now |
| The name is back in the user settings, the file unchanged | **The file's empty value still wins** |
| The same, the name taken out of the file | The user's value, also at a respawn: the file is read at each start of the process |
| A process that already runs | Keeps the removed token, whatever the file says |

Familiar's own code, the extension activated over a fake editor (2.1.357, token removed): **New Session** (`--bg --settings <approval hook file>`) and the
copy after **Fork** (`--resume <copy> --bg --name=… --settings <file of its folder>`) sent the stored login at their first message, while a plain `--bg`
beside them still sent the removed token.

Not measured: `CLAUDE_CODE_OAUTH_TOKEN`, provider flags, client certificates, macOS, Windows.

## What Familiar does with it

- A changed or added credential needs nothing: the session follows it.
- After a removal, Familiar's starts carry the removed names with empty values (`core/login-override.js`). The value wins over every file below it and
  over the environment, so a name stays out of the block when the managed settings, or the settings of the session's folder in a trusted workspace, set it to a text that is
  not empty (`null` or `""` in a cloned project must not bring the removed token back beside the project's address), or when the environment Familiar
  passes on carries it. A file that cannot be written stops no start; the user is told. A name goes in only where the folder is known: a background start, and before a `respawn` or an `attach` (a Send, Open
  Terminal) wakes a job, which reads the file it was started with again. A `--resume` of a session that has a job record, a `respawn` and an `attach` get no
  new argument: with one the CLI starts a copy instead of waking the job (table above). A change of the login only takes names out of the files.
- Not reached: a job woken outside Familiar keeps the block of its last start; a job that was started without a settings file of Familiar gets none.
- After a removal, Familiar only says so: a background session whose job started before the removal, and used what was removed, shows **This session
  still uses the old login** with **Continue in a copy**, once per session and login change, when the change is noticed and when a message goes to it.
  The line stays until it is answered or closed. The message goes to the session as it is. `core/login-held.js` decides from the job record (`createdAt`, the marker in `providerEnv`) and the names
  removed from the settings; no value is read.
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
