# Familiar for VS Code

**A companion to the Claude Code extension: every session in one sidebar, and a chat tab you close keeps working in the background.**

Familiar is mainly a mobile app, [in development](https://github.com/vibeskoding/familiar-mobile). This extension is its VS Code side: it works next to the official Claude Code extension and does not replace it.

[![Marketplace version](https://img.shields.io/visual-studio-marketplace/v/vibeskoding.familiar)](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar)
[![Marketplace installs](https://img.shields.io/visual-studio-marketplace/i/vibeskoding.familiar)](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar)
[![Open VSX](https://img.shields.io/open-vsx/v/vibeskoding/familiar?label=Open%20VSX)](https://open-vsx.org/extension/vibeskoding/familiar)
[![License: MIT](https://img.shields.io/github/license/vibeskoding/familiar-vscode)](LICENSE)

![Familiar: a black cat with green eyes in front of a moon, and the line "Summon AI agents that never leave. Close the tab, they keep working."](docs/assets/social-preview.png)

## What it does

- **Keeps work going.** Close a chat tab and the session does not stop. It moves to **Background** and carries on, even a step that was interrupted.
- **One place for every session.** Saved conversations, running agents and archived work, grouped by project, each with a colour for its state.
- **Find anything.** Search session titles and transcripts, with the matching sentences shown under each result.
- **Pick up where you stopped.** Click a session to reopen it in the chat panel or a terminal.
- **Stay in control.** Stop or kill a running session, archive old ones, and delete with a trash you can restore from.

## Getting started

1. Install Familiar from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar) or [Open VSX](https://open-vsx.org/extension/vibeskoding/familiar).
2. Click the **Familiar** icon in the Activity Bar.
3. In **Projects**, click **New Session**, or click a saved conversation to open it.
4. Close the chat tab. The session appears in **Background** and keeps working. Click it to bring it back.
5. Point at a session row to see its buttons: **Stop** and **Kill** for a running session, and **Delete**. Delete asks first and moves the conversation to a trash that **Restore Deleted Session…** can recover.

## Requirements

- VS Code 1.94 or newer.
- The Claude Code CLI, installed and signed in, with background sessions. Check in a terminal: `claude agents` opens the agent view.
- Optional: the official Claude Code extension for VS Code. Without it, sessions open in a terminal.

## Settings

Open **Familiar: Settings**, or search for `familiar` in Settings. The most useful:

| Setting | Default | What it does |
|---|---|---|
| `familiar.keepOnClose` | `true` | Closing a chat tab continues the session in Background |
| `familiar.continueOnClose` | `true` | Continue a step that the closing tab interrupted |
| `familiar.notify` | `true` | Show a notice when a background session waits for your input |
| `familiar.archiveAfterDays` | `14` | Days idle before a session moves to Archived (`0` = never) |
| `familiar.claudePath` | empty | Path of the `claude` CLI, if it is not found automatically |

All settings: [guide](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md#settings).

## Privacy and what Familiar runs

| | |
|---|---|
| **What it reads** | Claude Code's session files on your machine (`~/.claude`, or `CLAUDE_CONFIG_DIR`): transcripts for titles and search, job state for the list. Automatically, while VS Code runs. |
| **What it keeps** | Titles and the search index in memory only; its own groups, archive marks and pending actions in VS Code's local storage. |
| **What it sends** | Nothing. No telemetry and no network calls of its own. |
| **Personal data** | Transcripts can contain personal data. Familiar does not copy or share it. |
| **What it runs** | Your installed `claude` CLI (to list, stop, restart, rename and start sessions, and in terminals to attach), plus a read-only process listing (`/proc`, `ps`, or PowerShell `Get-CimInstance`) to tell which window owns which chat. |

The `claude` CLI sends session content to Anthropic or your configured provider under your own account. With `familiar.continueOnClose` on, it may do so in the background after a chat tab closes. Details: [privacy](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/privacy.md) and [what Familiar runs](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md#what-familiar-runs).

## Learn more

- [Guide](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md): every view, button, command, setting and limit
- [Getting started](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/getting-started.md): a 10-minute tutorial
- [FAQ](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/faq.md) and [troubleshooting](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/troubleshooting.md)
- [Changelog](CHANGELOG.md)

## Support, licence and sponsor

- Questions: the Q&A tab of the Marketplace page. Bugs and ideas: [GitHub issues](https://github.com/vibeskoding/familiar-vscode/issues). Security reports: [SECURITY.md](SECURITY.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md), under the [Code of Conduct](CODE_OF_CONDUCT.md).
- Licence: [MIT](LICENSE), copyright Vibeskoding.
- Familiar is free and stays free. Sponsoring is optional and goes to its solo maintainer: [GitHub Sponsors](https://github.com/sponsors/ifundeasy) or [Saweria](https://saweria.co/ifundeasy) (QRIS and e-wallets, for supporters in Indonesia).

## Disclaimer

Familiar is an independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic PBC.
