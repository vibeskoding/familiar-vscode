<img src="media/icon.png" alt="Familiar icon: a black cat with green eyes in front of an orange moon" width="96" height="96">

# Familiar for Visual Studio Code

**A companion to the Claude Code extension for Visual Studio Code: every session in one sidebar, with its own chat panel, and sessions that keep working in the background.**

Familiar is mainly a mobile app, [in development](https://github.com/vibeskoding/familiar-mobile). This extension is its VS Code side: it works next to the official Claude Code extension and does not replace it.

[![Marketplace version](https://vsmarketplacebadges.dev/version-short/vibeskoding.familiar.svg)](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar)
[![Marketplace installs](https://vsmarketplacebadges.dev/installs-short/vibeskoding.familiar.svg)](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar)
[![Open VSX](https://img.shields.io/open-vsx/v/vibeskoding/familiar?label=Open%20VSX)](https://open-vsx.org/extension/vibeskoding/familiar)
[![License: MIT](https://img.shields.io/github/license/vibeskoding/familiar-vscode)](LICENSE)
[![Sponsor](https://img.shields.io/github/sponsors/ifundeasy?label=Sponsor)](https://github.com/sponsors/ifundeasy)

![Familiar: a black cat with green eyes in front of a moon, and the line "Summon AI agents that never leave. Close the tab, they keep working."](docs/assets/social-preview.png)

## Why Familiar

The official Claude Code extension gives you a chat panel. Familiar fills the gaps around it:

| Without Familiar | With Familiar |
|---|---|
| Closing a chat tab stops its session, even in the middle of a task. | With `familiar.officialPanel.enabled` on, the session moves to **Background** and keeps working, including the step that was interrupted. |
| Background agents live in a terminal (`claude agents`), out of sight. | They are in the sidebar with a colour per state, and you get a notice when one needs your input. |
| The chat panel lists and resumes only the sessions of the folder open in this window. | Every session of every folder and window in one place, grouped by project, and you can move a session to another folder. |
| Old conversations pile up. | Search inside every transcript, archive, group, and delete with a trash you can restore from. |
| Stopping or cleaning up sessions means terminal commands. | **Stop**, **Kill** and **Delete** buttons on every session and every folder. |

![Hover a running session to Stop, Kill or Delete it from the row.](docs/assets/screenshots/inline-actions.png)

![Projects: the saved conversations of a folder, with how each one ended, and the sessions still running.](docs/assets/screenshots/projects.png)

## The Familiar chat panel

New in 2.0: a click on a session opens it in a Familiar tab, whatever its folder.

- Read the transcript and send messages, with a send queue, Stop, attached files and pictures.
- Pick the model and effort, search the history, bookmark replies, follow the task list and the changes count.
- Approval requests of sessions started from the panel show as cards. For terminal sessions and already waiting requests, cards are off by default: the shield button in the panel header offers to turn them on ([guide](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md#approvals-in-the-familiar-panel)).

Familiar writes into a session only what you type or pick. A session that is open in the Claude Code panel opens to read, and is not opened a second time.

## Getting started

1. Install Familiar from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar) or [Open VSX](https://open-vsx.org/extension/vibeskoding/familiar).
2. Click the **Familiar** icon in the Activity Bar.
3. In **Projects**, click **New Session**, or click a saved conversation to open it in the Familiar panel, a tab of this window, whatever its folder.
4. Click a session in **Background** to open it the same way. A session that runs in the Claude Code panel is not opened a second time: close it there first.
5. Point at a session row to see its buttons: **Stop** and **Kill** for a running session, and **Delete**. Delete asks first and moves the conversation to a trash that **Restore Deleted Session…** can recover.

## What you need

| | Needed? | Why |
|---|---|---|
| VS Code 1.94 or newer, on Linux, macOS or Windows | Yes | Also works over Remote-SSH and WSL: install it where your project and Claude Code are. |
| [Claude Code](https://code.claude.com/docs/en/setup) CLI (`claude`), installed and signed in | Yes | Familiar uses it to list, start, stop and resume sessions. Check in a terminal: `claude agents` opens the agent view. |
| The official Claude Code extension for VS Code | No | Familiar opens sessions in its own panel. Its chat panel is used only when you turn on `familiar.officialPanel.enabled`. |

Nothing else: no account, no server, no extra runtime.

## Supported platforms

| Platform | Status |
|---|---|
| Linux | Verified end to end by a human |
| macOS, Windows | Verified by CI (unit tests, end-to-end tests with a fake `claude`, and a check with the real CLI), not yet by a human |

Tested with Claude Code CLI 2.1.348 and 2.1.353. Other versions may show less detail: Familiar degrades and never refuses to run.

**Testers welcome on macOS and Windows.** If you use Familiar there, a short checklist is in the [platform test report](https://github.com/vibeskoding/familiar-vscode/issues/new?template=platform-test-report.yml).

## Settings

Open **Familiar: Settings**, or search for `familiar` in Settings. The most useful:

| Setting | Default | What it does |
|---|---|---|
| `familiar.attachInTerminal.enabled` | `true` | Offer **Open in Terminal** |
| `familiar.cards.terminalSessions` | `false` | Answer approval requests of terminal sessions in the Familiar panel |
| `familiar.cards.keyAnswers` | `false` | Answer a waiting request from its card with one fixed key |
| `familiar.officialPanel.enabled` | `false` | Offer the hand-off to the Claude Code panel: Retry in Chat Panel, Send to Background, and the automatic moves when a Claude Code chat tab closes or opens |
| `familiar.keepOnClose` | `true` | With the hand-off on: closing a Claude Code chat tab continues the session in Background |
| `familiar.continueOnClose` | `true` | With the hand-off on: continue a step that the closing tab interrupted |
| `familiar.notify` | `true` | Show a notice when a background session waits for your input |
| `familiar.archiveAfterDays` | `14` | Days idle before a session moves to Archived (`0` = never) |
| `familiar.claudePath` | empty | Path of the `claude` CLI, if it is not found automatically |

All settings: [guide](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md#settings).

## Privacy and what Familiar runs

| | |
|---|---|
| **What it reads** | Claude Code's session files on your machine (`~/.claude`, or `CLAUDE_CONFIG_DIR`): transcripts for titles and search, job state for the list. Automatically, while VS Code runs. |
| **What it keeps** | Titles and the search index in memory only; its own groups, archive marks, bookmarks, pending actions and the files you attach in Visual Studio Code's local storage. |
| **What it sends** | Nothing. No telemetry and no network calls of its own. |
| **Personal data** | Transcripts can contain personal data. Familiar does not copy or share it. |
| **What it runs** | Your installed `claude` CLI (to list, stop, restart, rename and start sessions, in terminals to attach, and to send what you type in the Familiar panel), plus a read-only process listing (`/proc`, `ps`, or PowerShell `Get-CimInstance`) to tell which window owns which chat. |

The `claude` CLI sends session content to Anthropic or your configured provider under your own account. With `familiar.officialPanel.enabled` and `familiar.continueOnClose` on, it may do so in the background after a Claude Code chat tab closes. Details: [privacy](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/privacy.md) and [what Familiar runs](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md#what-familiar-runs).

## Learn more

- [Guide](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md): every view, button, command, setting and limit
- [Getting started](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/getting-started.md): a 10-minute tutorial
- [FAQ](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/faq.md), [troubleshooting](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/troubleshooting.md) and [known issues](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/known-issues.md)
- [Changelog](CHANGELOG.md)

## Support, licence and sponsor

- Questions: the Q&A tab of the Marketplace page. Bugs and ideas: [GitHub issues](https://github.com/vibeskoding/familiar-vscode/issues). What is supported: [SUPPORT.md](SUPPORT.md). Security reports: [SECURITY.md](SECURITY.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md), under the [Code of Conduct](CODE_OF_CONDUCT.md).
- Licence: [MIT](LICENSE), copyright Vibeskoding.
- Familiar is free and stays free. Sponsoring is optional and goes to its solo maintainer: [GitHub Sponsors](https://github.com/sponsors/ifundeasy) or [Saweria](https://saweria.co/ifundeasy) (QRIS and e-wallets, for supporters in Indonesia).

## Disclaimer

Familiar is an independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic PBC.
