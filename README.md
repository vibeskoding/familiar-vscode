<img src="media/icon.png" alt="Familiar icon: a black cat with green eyes in front of an orange moon" width="96" height="96">

# Familiar for Visual Studio Code

**A chat panel and session sidebar for Claude Code. Open any session, chat with it, close the tab, and the work goes on.**

Familiar is a companion to the Claude Code extension for Visual Studio Code, with its own chat panel. It works next to the official extension and does not replace it. Familiar is mainly a mobile app, [in development](https://github.com/vibeskoding/familiar-mobile); this extension is its Visual Studio Code side.

[![Marketplace version](https://vsmarketplacebadges.dev/version-short/vibeskoding.familiar.svg)](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar)
[![Marketplace installs](https://vsmarketplacebadges.dev/installs-short/vibeskoding.familiar.svg)](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar)
[![Open VSX](https://img.shields.io/open-vsx/v/vibeskoding/familiar?label=Open%20VSX)](https://open-vsx.org/extension/vibeskoding/familiar)
[![License: MIT](https://img.shields.io/github/license/vibeskoding/familiar-vscode)](LICENSE)
[![Sponsor](https://img.shields.io/github/sponsors/ifundeasy?label=Sponsor)](https://github.com/sponsors/ifundeasy)

![Familiar: a black cat with green eyes in front of a moon, and the line "Summon AI agents that never leave. Close the tab, they keep working."](docs/assets/social-preview.png)

## Why Familiar has its own chat panel

Long-running work should not depend on which tab or window you are looking at. Sessions pile up across projects, and a comfortable chat should reach all of them without living in a terminal. So the panel only shows the session and sends what you type, while the session itself runs in the background.

- **Close without stopping.** A Familiar tab is a view: closing it interrupts nothing, so nothing has to be restarted or prompted to continue.
- **One window for every project.** Open any folder's session where you are.
- **Panel and terminal, same session.** Pick a session up in either place.
- **The CLI's own slash commands.** The command menu lists what your installed Claude Code offers.

## Why Familiar

| You want to | With Familiar |
|---|---|
| **Keep work running** | Close a Familiar tab and its session keeps running in the background. |
| **See what needs you** | A colour for every state, and a notice when a background session waits for your input. |
| **Reach any session** | Every folder and window in one place, grouped by project. Open any of them without opening another window. |
| **Find that conversation** | Search inside your transcripts, not just titles. |
| **Stay tidy, safely** | Group, archive and delete, with a trash you can restore from. **Stop** and **Kill** sit on the row. |

![The Familiar side bar lists sessions with a status icon each: done, working, needs input and stopped. Stop, Kill and Delete buttons sit on the row under the pointer.](docs/assets/screenshots/sidebar.png)

## New in 2.0: the Familiar chat panel

One click opens a session in its own tab, whatever its folder.

![The Familiar chat panel in a dark theme: a question, a reply with a flow diagram, a JavaScript code block and a table, and the message box.](docs/assets/screenshots/chat-panel.png)

- **Chat without waiting.** Send, queue the next message, or stop. Attach files and pictures; the open file and your selection are offered as chips.
- **Stay in control.** Pick the model and effort, watch the task list and the lines the session changed.
- **Decide faster.** Sessions started from the panel show approval requests as cards, and replies with a decision digest get answer buttons.
- **Review plans.** A plan from a session started in the panel arrives as a card: **Approve plan** or **Keep planning**.
- **Watch it live.** The transcript follows the session as it is written, and a tab shows a badge when the session needs you, in step with the sidebar.
- **Keep the good parts.** Bookmark replies, quote a selection, ask a side question, expand Mermaid diagrams.
- **Steer the queue.** Send now, edit or remove each queued message on its own.
- **Run the session from its header.** The **⋯** menu renames, moves, adds folders, copies and deletes; the Agents window shows sub-agents and background commands.
- **Ride out a full context.** After a "Prompt is too long" error the CLI did not handle, Familiar compacts once and queues your message again.
<!-- UNMERGED feat/panel-int: remove if not in the release -->
- **Type at full speed.** Enter sends at once, even while a turn runs; the **Queue** button holds a message for later.
- **Find it again.** Search this chat and jump to a message; Up arrow brings back what you sent before.
- **Read status at a glance.** In the sidebar, colour shows the status; shape shows where the folder is and whether the session was forked.
<!-- /UNMERGED feat/panel-int -->
<!-- UNMERGED feat/code-links: remove if not merged -->
- **Jump from code.** Ctrl+click (Cmd+click on a Mac) opens a path or URL, also inside coloured code blocks.
<!-- /UNMERGED feat/code-links -->
<!-- UNMERGED feat/render-registry and its format branches: remove if not merged -->
- **See more than text.** Mermaid, Graphviz, draw.io, Excalidraw, math, tables and images are drawn in the chat. HTML and scripts are shown as source, never run.
<!-- /UNMERGED feat/render-registry -->
<!-- UNMERGED feat/report-issue: remove if not merged -->
- **Report a problem.** **Report Issue** prepares a GitHub issue that you read and submit yourself; Familiar sends nothing.
<!-- /UNMERGED feat/report-issue -->

Familiar writes into a session only what you type or pick. A session that is open in the Claude Code panel opens to read, so the conversation is never forked.

Approval cards for sessions started in a terminal, and for requests that were already waiting, are **off by default**. The shield button in the panel header offers to turn them on ([guide](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md#approvals-in-the-familiar-panel)).

![An approval card in the chat panel asks to change totals.js and offers Allow once, Allow and edit freely for this session, Deny, and Deny and say what to do instead.](docs/assets/screenshots/approval-card.png)

![The same chat panel in a light theme.](docs/assets/screenshots/chat-panel-light.png)

## Get started in a minute

1. Install Familiar from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar) or [Open VSX](https://open-vsx.org/extension/vibeskoding/familiar).
2. Click the **Familiar** icon in the Activity Bar.
3. In **Projects**, click **New Session**, or click any saved conversation.

Point at a session row for **Stop**, **Kill** and **Delete**. Delete asks first, and **Restore Deleted Session…** brings the conversation back.

## What you need

| | Needed? | Why |
|---|---|---|
| Visual Studio Code 1.94 or newer, on Linux, macOS or Windows | Yes | Also works over Remote-SSH and WSL: install it where your project and Claude Code are. |
| [Claude Code](https://code.claude.com/docs/en/setup) CLI (`claude`), installed and signed in | Yes | Familiar uses it to list, start, stop and resume sessions. Check in a terminal: `claude agents` opens the agent view. |
| The official Claude Code extension | No | Familiar opens sessions in its own panel. |

Nothing else: no extra account, no server, no extra runtime.

## Supported platforms

| Platform | Status |
|---|---|
| Linux | Verified end to end by a human |
| macOS, Windows | Verified by CI (unit tests, end-to-end tests with a fake `claude`, and a check with the real CLI), not yet by a human |

Tested with Claude Code CLI 2.1.348 and 2.1.353. Other versions may show less detail: Familiar degrades and never refuses to run.

**Testers welcome on macOS and Windows.** A short checklist is in the [platform test report](https://github.com/vibeskoding/familiar-vscode/issues/new?template=platform-test-report.yml).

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

**No telemetry. No network calls of its own.**

| | |
|---|---|
| **What it reads** | Claude Code's session files on your machine (`~/.claude`, or `CLAUDE_CONFIG_DIR`): transcripts for titles and search, job state for the list. Automatically, while Visual Studio Code runs. |
| **What it keeps** | Titles and the search index in memory only; its own groups, archive marks, bookmarks, pending actions and the files you attach in Visual Studio Code's local storage. |
| **What it sends** | Nothing. No telemetry and no network calls of its own. |
| **Personal data** | Transcripts can contain personal data. Familiar does not copy or share it. |
| **What it runs** | Your installed `claude` CLI (to list, stop, restart, rename and start sessions, in terminals to attach, and to send what you type in the Familiar panel), plus a read-only process listing (`/proc`, `ps`, or PowerShell `Get-CimInstance`) to tell which window owns which chat. |

The `claude` CLI sends session content to Anthropic or your configured provider under your own account. With `familiar.officialPanel.enabled` and `familiar.continueOnClose` on, it may do so in the background after a Claude Code chat tab closes. Details: [privacy](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/privacy.md) and [what Familiar runs](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md#what-familiar-runs).

## Learn more

- [Getting started](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/getting-started.md): a 10-minute tutorial
- [Guide](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md): every view, command, setting and limit
- [FAQ](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/faq.md), [troubleshooting](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/troubleshooting.md) and [known issues](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/known-issues.md)
- [Changelog](CHANGELOG.md)

## Support, licence and sponsor

- Questions: the Q&A tab of the Marketplace page. Bugs and ideas: [GitHub issues](https://github.com/vibeskoding/familiar-vscode/issues). What is supported: [SUPPORT.md](SUPPORT.md). Security reports: [SECURITY.md](SECURITY.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md), under the [Code of Conduct](CODE_OF_CONDUCT.md).
- Licence: [MIT](LICENSE), copyright Vibeskoding.
- Familiar is free and stays free. Sponsoring is optional and goes to its solo maintainer: [GitHub Sponsors](https://github.com/sponsors/ifundeasy) or [Saweria](https://saweria.co/ifundeasy) (QRIS and e-wallets, for supporters in Indonesia).

## Disclaimer

Familiar is an independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic PBC.
