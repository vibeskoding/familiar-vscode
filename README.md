<img src="media/icon.png" alt="Familiar icon: a black cat with green eyes in front of an orange moon" width="96" height="96">

# Familiar for Visual Studio Code

**A chat panel and session sidebar for Claude Code. Close the tab, and the work goes on.**

[![Marketplace version](https://vsmarketplacebadges.dev/version-short/vibeskoding.familiar.svg)](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar)
[![Marketplace installs](https://vsmarketplacebadges.dev/installs-short/vibeskoding.familiar.svg)](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar)
[![Open VSX](https://img.shields.io/open-vsx/v/vibeskoding/familiar?label=Open%20VSX)](https://open-vsx.org/extension/vibeskoding/familiar)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Sponsor](https://img.shields.io/github/sponsors/ifundeasy?label=Sponsor)](https://github.com/sponsors/ifundeasy)

## Sound familiar?

| The pain | With Familiar |
|---|---|
| "I closed the tab and my work stopped." | Close a Familiar tab; the session keeps running. |
| "My sessions are spread over many projects and windows." | One sidebar lists them all. Open any of them right where you are. |
| "The terminal is heavy. I want a real chat." | A chat panel for every session, with as many tabs as you like. |
| "I have to go to the terminal just to approve something." | Approve from a card in the panel.\* |
| "How much may it do without asking?" | Pick **Ask first**, **Edit freely**, **Plan only**, **Auto** or **Bypass** (in a session started with it) in the chat. It asks only where a switch can end in Bypass. |
| "I want to check the plan first." | Review it in one card in the chat: read it drawn, approve it, edit it in the editor before you approve, or say what should change and send it back.\* |
| "I want to try another approach without losing this one." | **Fork** copies the conversation into a new session, from the chat or the sidebar. |
| "How much of my plan is left?" | **Usage** in the command menu shows each limit and when it resets; **Status** shows which account is signed in. |
| "My plugin shows its progress only in the terminal." | The **Plugin panel**, a tray behind the message box, shows what plugins draw there (Linux and macOS). |
| "My table scrolls, and half the panel is empty." | **Wide Chat** and **Full Width** in the chat's menu give each session the width its tables need. |
| "Sometimes I need the terminal." | **Ctrl+Shift+T** (**Cmd+Shift+T** on a Mac) opens the chat's session in Claude TUI; **Open Terminal** opens a plain terminal in its folder. The chat stays open. |
| "I can't type while it is busy." | Send or queue the next message. **Esc** stops the turn. |
| "Which one is waiting for me?" | A colour for every state, and one notice per wait when a session needs input. |
| "I fell behind and don't know what to decide." | The **Decisions** button lists open questions; answer with one click.\*\* |
| "Where was that conversation?" | Search inside every transcript, not just titles. |
| "What did that picture or page look like?" | Open it in one viewer tab, then **Previous** and **Next** step through everything in the chat that can be drawn. An HTML page has a phone and a desktop view. |

\* On Linux and macOS, sessions started from the panel or in a terminal of this editor, and requests already waiting, show cards out of the box. The shield button in the panel header says what is watched. A hook of your own can answer first; then [no card shows](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/faq.md).
\*\* For replies that carry a [decision digest](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md#settings).

## Try it in 3 steps

1. Install Familiar from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar) or [Open VSX](https://open-vsx.org/extension/vibeskoding/familiar).
2. Click the **Familiar** icon in the Activity Bar.
3. Click a conversation, or **New Session**.

You need Visual Studio Code 1.94 or newer and the [Claude Code](https://code.claude.com/docs/en/setup) CLI (`claude`), installed and signed in. Nothing else: no extra account, no server. It works next to the official Claude Code extension, which is optional.

## Keys in the chat

| Key (Mac) | What it does |
|---|---|
| **Ctrl+K** (**Cmd+K**) | Command menu |
| **Ctrl+F** (**Cmd+F**) | Chat history |
| **Ctrl+Shift+T** (**Cmd+Shift+T**) | This session in Claude TUI (`familiar.attachInTerminal.enabled` turns it off) |
| **Shift+Tab** | Next permission mode |
| **Esc** | Close a popup, or stop the turn |
| **Esc Esc** | Session at rest: clear the draft, or rewind if the box is empty |

## Agent view (background sessions)

Familiar runs each chat of its panel as a Claude Code background session, the kind Claude Code's agent view (`claude agents`) lists. That is what lets a chat keep running after its tab closes, several run at once, and you chat and approve requests from the panel.

Agent view can be off: `disableAgentView` in a Claude Code settings file (yours, or a workspace folder's `.claude/settings.json` or `settings.local.json`), the `CLAUDE_CODE_DISABLE_AGENT_VIEW` variable, managed settings from your organization, or a CLI older than 2.1.139. The **Background** section then says which, and who can change it.

| | |
|---|---|
| **Still works** | Projects, Search, bookmarks and every transcript. **Open Claude TUI** continues a chat as a normal `claude --resume` session; **New Session** opens in Claude TUI. |
| **Needs it** | Sending from the chat panel, approval cards, Stop, Restart, Dismiss, Show Recent Output, Rename and moving a session. Each says why in one line. |
| **Turn On Agent View** | Offered only when the switch is in your own `~/.claude/settings.json` and Familiar can edit it safely. On your click it writes `"disableAgentView": false` there and nothing else, after a backup (`settings.json.familiar-bak`). A file that is a link out of the Claude Code folder, or starts with a byte order mark, is opened for you instead. |
| **Keep It Off** | Remembered in every window: the card shrinks to one line. **Familiar: Set Up Agent View** brings the choice back. |

## See it

![The Familiar side bar lists sessions with a status icon each: done, working, needs input and stopped. Stop, Kill and Delete buttons sit on the row under the pointer.](docs/assets/screenshots/sidebar.png)

![The Familiar chat panel in a dark theme: a question, a reply with a flow diagram, a JavaScript code block and a table, and the message box.](docs/assets/screenshots/chat-panel.png)

![An approval card in the chat panel asks to change totals.js and offers Allow once, Allow and edit freely for this session, Deny, and Deny and say what to do instead.](docs/assets/screenshots/approval-card.png)

![A plan card in the chat panel shows a plan in three steps with Edit plan and Open in a tab, approves it asking before edits or in auto mode, and has a box for what should change.](docs/assets/screenshots/plan-card.png)

![The plugin panel behind the message box shows the progress a plugin draws in the terminal: 50%, a bar with a segment for each of four steps, and the steps with a mark, the time left and the end.](docs/assets/screenshots/plugin-panel.png)

![The viewer tab beside a chat shows an HTML page of a reply in its phone layout, with buttons for the previous and next item of the chat, zoom, the phone and desktop layout, the source and copy.](docs/assets/screenshots/viewer.png)

## Works where you do

Linux, macOS and Windows, also over Remote-SSH and WSL. Linux is verified end to end by a person; macOS and Windows are verified by CI, not yet by a person, so [testers are welcome](https://github.com/vibeskoding/familiar-vscode/issues/new?template=platform-test-report.yml). Familiar is mainly a mobile app, [in development](https://github.com/vibeskoding/familiar-mobile); this extension is its Visual Studio Code side.

## Privacy

| | |
|---|---|
| **What it reads** | Claude Code's session files on your machine, and the screen of a running session where it has to. |
| **What it sends** | Nothing. No telemetry and no network calls of its own. |
| **What it keeps** | On the machine you sit at, unencrypted: a copy of each chat you opened, so reopening it is lighter on a slow connection, and sent messages until the session has them. Recognised credentials are left out; a bare key with no known name or prefix is not recognised. **Familiar: Clear Saved Chats on This Device** empties the copies. |
| **What it runs** | Your installed `claude` CLI, which sends session content to Anthropic or your configured provider under your own account, and a read-only process listing. |

Familiar writes into a session only what you type or pick. Details: [privacy](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/privacy.md) and [what Familiar runs](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md#what-familiar-runs).

## Learn more

- [Getting started](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/getting-started.md) and the [guide](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md): every feature, command and [setting](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/guide.md#settings)
- [Session status icons](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/status-icons.md): what each bullet colour and shape means
- [FAQ](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/faq.md), [troubleshooting](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/troubleshooting.md), [known issues](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/known-issues.md) and [changelog](CHANGELOG.md)
- [Support](SUPPORT.md), [security](SECURITY.md), [contributing](CONTRIBUTING.md) and [Code of Conduct](CODE_OF_CONDUCT.md). Bugs and ideas: [GitHub issues](https://github.com/vibeskoding/familiar-vscode/issues)
- Also from the Familiar family: [Familiar Paste](https://github.com/vibeskoding/familiar-vscode-paste), one paste key for text and screenshots in the terminal ([Marketplace](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar-paste))

## Report a problem

Run **Familiar: Report Issue** (also in the chat panel's session menu, the sidebar title menu and next to errors). Familiar
opens a prefilled GitHub issue that you read and submit with your own account; nothing is sent by Familiar. Writing is
optional, and `familiar.reportIssue.enabled` turns the whole feature off.

Free and [MIT](LICENSE) licensed, copyright Vibeskoding. Sponsoring is optional: [GitHub Sponsors](https://github.com/sponsors/ifundeasy) or [Saweria](https://saweria.co/ifundeasy).

## Disclaimer

Familiar is an independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic PBC.
