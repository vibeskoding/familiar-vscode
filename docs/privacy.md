# Privacy

Describes Familiar 2.5.3. Familiar has **no telemetry** and makes **no network calls of its own**.

## What Familiar reads

| Source | Used for |
|---|---|
| `~/.claude/projects/**.jsonl` (under `CLAUDE_CONFIG_DIR` if set) | Saved conversations: titles, last activity, search |
| `~/.claude/jobs/*/state.json` | State and summary of background sessions. Familiar reads the whole file but keeps only status fields |
| Output of `claude agents --json --all` | The list of background sessions |
| Output of `claude auth status`, and of a headless `claude -p` run asked for `/usage` (no model turn, no transcript) | Who is signed in and your plan limits, in the `/status` and `/usage` views |
| Process information: `/proc` on Linux, `/bin/ps` on macOS, PowerShell `Get-CimInstance Win32_Process` on Windows (all read-only) | Which process belongs to which window; checking a process id before Kill |
| VS Code tab information | Recognising Claude chat tabs by their public webview id |
| The screen of a running session, through `claude attach` | The reply being written, the permission mode, the dialog behind a card, a rewind made in the terminal, whether the input box is empty, and what plugins draw above the input box, which the **Plugin panel** shows and Familiar does not store (Linux and macOS) |

Familiar never uses, stores or sends credentials. A Claude Code state file may contain such a value; Familiar keeps only the status fields and discards the rest. It does not read or change the official Claude Code extension.

`claude auth status` also runs after each change of your login (the time of the sign-in file, or the sign-in variables in your user `settings.json`), once after installing, and on macOS, where no file shows a `/login`, when the window gets the focus, at most once a minute.

For that, a linked `settings.json` is followed to the file it names. After you removed a sign-in variable, Familiar reads in the record of a session's background job which kind of credential it was started with (a marker, no value), to say in its chat that it still uses the old login. It also sets each removed sign-in variable to an empty value in the settings files it passes to the sessions it starts; for that it looks which sign-in variables the managed settings and, in a folder inside your trusted workspace, its `.claude/settings.json` and `settings.local.json` set to a value (the value is only checked for being there: not kept, written or logged). Your own settings are not changed, and it stops and removes nothing for this.

Reading is automatic, on a timer (`familiar.pollSeconds`, `familiar.hiddenPollSeconds`), when Claude Code writes one of its files, and when you act. While no session works, `claude agents` runs once a minute and after such a write.

The e-mail and the organization of your login are shown in the `/status` view only. Familiar does not store them, log them or put them in Report Issue, and they are not part of the saved copy of a chat.

## What Familiar runs

| Program | Why |
|---|---|
| `claude` CLI (path from `familiar.claudePath`, else `~/.local/bin/claude`, else `claude` on PATH); on Windows an npm `claude.cmd` launcher is run through `node.exe` | Listing, stop, restart, rename, background start; `claude --version` when Familiar starts and when you change `familiar.claudePath` (from your home folder, also in Restricted Mode), to tell you once per version when it is not one Familiar was tested with; a headless `claude -p` for `/usage`, only when you open that view or press **Refresh**; `claude auth status` for `/status` and `/usage`, and at most once a minute without a click when the panel needs to know which login the stored limits belong to |
| Integrated terminals running `claude` | Attach, new sessions without the official extension, agent view |
| macOS: `/bin/ps`, read-only | Process lookup |
| Windows: `powershell.exe` with `Get-CimInstance Win32_Process`, read-only | Process lookup |

On Linux it reads `/proc` and starts no extra program. It runs no other program.

## What Familiar writes

| Where | What | When |
|---|---|---|
| VS Code global state | Groups, archive marks, a list of sessions that could not be resolved, and for at most 60 s a pending Dismiss (session id, title, job ids, process id, deadline) | When you organise, archive or remove |
| VS Code workspace state `familiar.panelSeen` | For this window's chats: session id, name, folder, status and process id | While chats are open, so a chat closed right before a window reload still moves to Background |
| VS Code workspace state `familiar.rewound` | For a session rewound since its last message: session id, the ids of two of its records, process id | Until the next message, or until that process ends or leaves the session, so the rewound messages do not come back after a window reload |
| VS Code workspace state `familiar.startedJob.*` | The id of the background session started for a New session tab | From the start until the tab shows that session or is closed, so a slow start or a window reload does not start a second one |
| The session, through `claude attach` | What you type or pick in the Familiar panel, including `/model`, `/effort` and `/compact` (`familiar.autoCompact` sends `/compact` once without a click after a "Prompt is too long" error) | When you send |
| The storage of the Familiar panel's own page, in the Visual Studio Code profile of the machine you sit at (with Remote-SSH: your laptop, not the server) | A copy of the newest part of each chat you opened, as the panel shows it, so its text is drawn before the host has answered. An answer, a file or a command output in which Familiar recognises a credential (a token, a private key, an authorization or cookie header, an address with a password, a webhook, `NAME_PASSWORD=value`) or a sign-in file is left out. This is pattern matching and cannot recognise everything: a key that stands alone, with no known name or prefix, can be stored in a copy. The name of a copy does not say which session or machine it is of. The copies are not encrypted: they are as safe as the profile folder, as `~/.claude/projects` is | While a chat is open; 500 MiB in all, the longest unused go first. A copy goes when its session is deleted for good, and all of them with **Clear Saved Chats on This Device** (with no chat open, when you next open one; a chat that is open is saved again when it changes) |
| The same storage | A message you sent, with its text and the names of its files, until the session has it | From Enter until it is delivered, so a closed tab or a lost connection does not lose it; at most 30 days. A message in which Familiar recognises a credential is not stored. **Clear Saved Chats on This Device** leaves messages that are not sent yet, and says so |
| `auto-compact/queue/` in Familiar's global storage folder (one small file per message, named by hashes; no text) | That a message was about to be typed into a session, so that no window ever types it twice | When a message is sent; removed after 31 days |
| `attachments/` in Familiar's global storage folder | Files and pictures you paste or drop into the message box | Kept while their session exists; files of sessions that are gone are removed after 30 days |
| `plan-usage.json` in Familiar's global storage folder | The last plan limits (percent, reset time, extra usage), when they were read, and what tells one login from another: a salted hash of the login, the time of the sign-in file, and the names (never the values) of the sign-in variables that are set. No e-mail, organization or token. Beside it `plan-usage.json.salt` (the random salt) and `plan-usage.json.failed` (when and why the last question failed) | When the limits are read |
| Visual Studio Code global state | Bookmarks of the Familiar panel | When you bookmark a reply |
| `login-settings/` (one file per session folder) and the approval hook's settings files in Familiar's global storage folder | The names of the sign-in variables you removed, each with an empty value (no value of yours is ever written); a name leaves the files once your settings hold it again | After you removed a sign-in variable, when a session is started or woken |
| Visual Studio Code global state `familiar.loginNames` | The names (never the values) of the sign-in variables your user `settings.json` holds, when one was removed, and a salted hash that tells the login last seen from another. No e-mail, organization or token | When the settings or the login change |
| Visual Studio Code global state | Whether you hid the Plugin panel (yes or no, nothing of what it showed) | When you press its button |
| `hook/` in Familiar's global storage folder, a key in Visual Studio Code's secret storage, and `CLAUDE_CODE_PLUGIN_DIRS` in terminals the editor opens | The approval hook and its request and answer files | Sessions started from the Familiar panel; terminal sessions while `familiar.cards.terminalSessions` is on (on by default) |
| Your user-level Claude Code `settings.json` | With `familiar.cards.watchAll` on (off by default): one permission hook is added; a copy of the file is saved first and your own settings stay | **Familiar: Watch All Sessions**, the button in the approvals popover or the setting; removed by **Stop Watching All Sessions** |
| `pending/` in Familiar's global storage folder (one small file per request) | Short-lived requests for another window (open a session, start a chat); expired entries are ignored | When a session belongs to a folder opened in another window |
| `windows.json.d/` in Familiar's global storage folder (one small file per open VS Code window) | The window's extension-host process id, its start time, the poll interval and a timestamp; no session content | On every poll, so each window can tell which chats are open in another window; removed when the window closes |
| `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude`, or `CLAUDE_CONFIG_DIR`) | Moved files and a `manifest.json` | **Delete Session**. Includes the session's `file-history/<session id>/` and `tasks/<session id>/` folders when they exist. Also every removal of a background job (Dismiss, Remove All, Dismiss Background, Familiar's tidy-ups): the job's `tmp/` files, when there are any |
| The session's transcript in `~/.claude/projects/` | Two lines appended, the new title (`custom-title`, `agent-name`), as `/rename` writes them; nothing already there changes | **Rename Session** of a conversation that runs as no background job: saved, or open in a terminal or another window |
| A new session in `~/.claude/projects/`, written by the CLI | A copy of the conversation. The CLI runs without tools, hooks, MCP servers or the project's settings; the original is only read | **Fork**, **Fork Session** |
| Claude Code settings files, and `claude plugin` and `claude mcp` commands | What you change in a settings view (`/skills`, `/plugin`, `/sandbox`, `/permissions`, `/mcp`, `/config`) or in the context popover | Only on your click; see [command views](command-views.md) |
| `claude` CLI: `--resume <id> --bg -- "/cd <folder>"` | Moves a session to another folder; Claude Code does the move, Familiar does not edit or copy transcripts | **Change Directory**, Move to This Project, a drop on a folder |
| `<project>/.claude/settings.local.json` | With `familiar.move.addPreviousFolder` on (off by default): after a move, the previous folder is added to `permissions.additionalDirectories`; nothing else in the file changes | A move |
| `familiar-locks-<user id>/<session id>` in the operating system's temp folder | One small file per session: process id, time and a random token | While a background start is being made; removed when it settles. A file older than 60 seconds is ignored and replaced |
| Claude Code's sessions, through the CLI | Rename, stop, restart, remove, background start | When you ask, and without a click through settings you can turn off: `familiar.keepOnClose` (background start on tab close), `familiar.autoHandoff` (stop and remove the background session when a chat tab opens for it), and recovery after a reload. If a background start makes an empty copy of the session instead of continuing it, Familiar removes that copy, and only that one |

Titles and the search index live in memory only (capped by `familiar.searchIndexMaxMB`) and are not written to disk.

## What the CLI does

Familiar starts your installed `claude` CLI. That CLI sends session content to Anthropic, or the provider you configured, under your account and Anthropic's terms. With `familiar.continueOnClose` on (default), Familiar tells a background session to continue when its tab closes mid-step. That is an automatic, background action by the CLI. Set it to `false` to stop that.

## What Copy Diagnostics copies

**Familiar: Copy Diagnostics** puts one text on your clipboard and shows a notice. It writes no file and makes no network call; you decide where to paste it (the bug report form asks for it). Every line, exactly:

| Line | Holds |
|---|---|
| Familiar | Familiar's version |
| Visual Studio Code | The editor's version and its product name |
| Claude Code CLI | The version from the latest `claude --version` check (at startup, or after you change `familiar.claudePath`), and whether it is one Familiar was tested with; `unknown` when the check failed |
| CLI probe | `ok`, `failed (<code>)` (an error code such as `ENOENT`, `ETIMEDOUT`, `EXIT_1`, never a message), or `not finished` |
| Operating system | Platform, the release as major.minor only (for example `6.8`; no kernel suffix) and CPU architecture of the machine that runs the extension |
| Remote | `local`, or the kind of remote window (for example `ssh-remote`, `wsl`); no host name |
| Workspace trust | `trusted` or `restricted` |
| Official Claude Code extension | `installed` or `not installed` |
| Settings | Every `familiar.*` setting and its value (a number, true or false, or one of the setting's own listed values such as `folder`; any other text is shown as `other`); `familiar.claudePath` only as `set` or `unset`, never its path |
| Sessions by state | One count per state (`panel`, `waiting`, `working`, `done`, `stopped`, `saved`, `interrupted`, `rewound`) |
| Last CLI error class | The code of the last failed CLI call in this window (for example `ENOENT`), or `none` |
| Window heartbeat | `pending`, `ok`, `failed` or `no-start-key`, and how many seconds ago it last ran |

It holds no session title, folder path, session id, job id, process id, user name, host name, prompt or transcript text, and no message of the CLI.

## Report Issue

With `familiar.reportIssue.enabled` on (default), Familiar keeps a list of the problems it saw in VS Code global state: at
most 40 entries and 7 days, each a code from a fixed list with a time, a count, the last actions and, for an unexpected
error, function names and `file:line` of Familiar's own files. No message text, title, path or content. The last actions
are held in memory only. **Familiar: Report Issue** builds an issue from it, your notes, and versions, operating system,
kind of remote window, panel width, theme kind and changed `familiar.*` settings; credentials, email and IP addresses and
your home folder, user and host names are removed from the text. Redaction is pattern matching and cannot recognise everything, so you read the exact text and confirm it before the page opens. Images you add are not redacted: check them. They are
saved in Familiar's global storage under `reports/` (the newest 5) until you drag them into the issue. Nothing is sent: a
GitHub page opens in your browser and you submit it. Off records nothing and deletes the list and the saved files. The
format is in [report-format.md](report-format.md).

## What it never does

No analytics, crash reports, update checks or any other outbound request of its own. Transcripts and prompts are not uploaded or shared by Familiar. The copies it keeps on your own machine are listed under [What Familiar writes](#what-familiar-writes).

## Remove its data

Uninstalling does **not** clear Familiar's stored state: VS Code keeps an extension's `globalState` and global storage after uninstall (microsoft/vscode#119022, closed as not planned; read 2026-12-19). To clear it:

1. Close all VS Code windows.
2. Delete the folder `User/globalStorage/vibeskoding.familiar` (this holds the `pending/` and `windows.json.d/` folders).
3. The copies of chats and the messages that were not sent yet lie in the panel page's own storage (IndexedDB), on the machine you sit at. Before you uninstall, open one chat and run **Clear Saved Chats on This Device**: that deletes the copies. What is left, unsent messages included, is in the `WebStorage` folder beside `User`. Visual Studio Code keeps the storage of every extension's pages there in numbered folders and names no extension, so deleting it also resets what other extensions keep there.
4. Back up `User/globalStorage/state.vscdb`, then delete the rows of its `ItemTable` whose key is `vibeskoding.familiar` (groups, archive marks) with an SQLite tool. Check with a `SELECT` first.

`User` is `%APPDATA%\Code\User` on Windows, `~/Library/Application Support/Code/User` on macOS and `~/.config/Code/User` on Linux (VS Code settings documentation, https://code.visualstudio.com/docs/configure/settings, read 2026-12-19); VS Code Insiders uses `Code - Insiders` instead of `Code`. Workspace state is stored per workspace by VS Code.

Delete `trash/familiar-*` folders in Claude Code's config folder yourself when you no longer need them.

Delete does not edit the CLI's shared prompt history `~/.claude/history.jsonl`, because it mixes all sessions. Prompts of a deleted session may still appear in the CLI's up-arrow history until you edit that file yourself.
