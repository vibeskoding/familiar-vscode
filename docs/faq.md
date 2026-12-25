# FAQ

Quick answers for Familiar 2.0.1.

**What do I get that the official extension does not give me?** One sidebar for the sessions of every folder and window, search inside transcripts, groups, archive and a restorable trash, plus a chat panel that opens any of them in the window you are in.

**Is Familiar from Anthropic?**
No. It is independent and unofficial. See the disclaimer in the [index](index.md).

**Does it cost anything?** No. Free and MIT-licensed.

**Does it send my data anywhere?** Familiar sends nothing and has no telemetry. It starts the `claude` CLI, which talks to Anthropic or your configured provider under your own account. See [Privacy](privacy.md).

**Do I need the official Claude Code extension?** No. Familiar opens sessions in its own panel. The Claude Code panel is used only when you turn on `familiar.officialPanel.enabled` (off by default).

**What does the Claude Code CLI need?** For chats that keep running, background sessions (agent view): `claude agents` and `claude --bg`, CLI 2.1.139 or newer.

**What if agent view is off?** Projects, Search, bookmarks and transcripts still work, and **Open in Terminal** continues a chat. The **Background** section says what turns it off. See [when agent view is off](guide.md#when-agent-view-is-off).

**How do I stop a turn?** Press **Esc** in the chat tab. An open popover closes first. On an idle session, **Esc** twice within 0.8 s opens **/rewind** when the box is empty, and clears the draft otherwise.

**Can I turn auto-compact off, or change when it starts?** The context popover sets the auto-compact window and says whether auto-compact is on. See [context and auto-compact](guide.md#context-and-auto-compact).

**How do I copy a link or a file path?** Point at it or Tab to it and use its copy button, or right-click it.

**Can I make the chat less or more dense?** Set `familiar.chatLineHeight` (1.2 to 1.8, default 1.4).

**If I close a Familiar tab, does the session stop?** No. It keeps running. Use **Stop** to end it.

**How do I open a session of another folder?** Click it: it opens in a Familiar panel tab of this window, whatever its folder, with no question and no new window. Its tab names the folder when it is outside the folders open here. **Move to This Project** and **Change Directory** (and dragging session rows onto a folder) are separate commands that only move a session, using Claude Code's own `/cd`, which keeps the session id.

**Can I approve requests from the panel?** Yes. Sessions started from the panel, sessions started in a terminal of this editor and requests a session is already waiting on show cards; both settings for the last two are on by default. See [approvals](guide.md#approvals-in-the-familiar-panel).

**Why does a banner say the chat is open in the Claude Code panel?** That panel already runs the session, and a second process on one conversation would fork it, so Familiar only reads it. **Continue here** (a tab of this window) closes that tab and continues the session in the background; for another window, close the chat there.

**Where did Send to Background go?** It is off by default: turn on `familiar.officialPanel.enabled` for Send to Background, Retry in Chat Panel and the hand-off to the Claude Code panel.

**A session vanished from Background. Is it lost?** No. If you used **Dismiss Background**, press **Restore** in its notification within 60 s; later the conversation is still in Projects. Claude Code can also resume a background session in its chat panel by itself: the row then stays in Background as a chat-panel row and is listed under **Chat Panel** in Projects.

**I closed a Claude Code chat tab. Does the session keep working?** Only with `familiar.officialPanel.enabled` on. Then `familiar.keepOnClose` continues it in Background, and `familiar.continueOnClose` continues an interrupted step.

**Does Delete really delete?** It moves files to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude` by default); **Restore Deleted Session…** brings them back. A session that runs only as a background job is stopped in the same question (**Stop and Delete**); one open in a chat panel or a terminal is refused.

**Can I use it over Remote-SSH or WSL?** Yes. It runs where the workspace is, so the CLI and `~/.claude` must be on that machine.

**Does it work in virtual workspaces?** No.

**What do the bullet colours and shapes mean?** The colour is the status and the shape says where the session's folder lies and whether it was forked: see the [bullet legend](guide.md#bullet-legend).

**Why is search missing a session?** Search covers the saved conversations of your open folders plus agent-view sessions, and matches titles, your prompts and the assistant's replies, not tool output. See also [search memory](troubleshooting.md#search-uses-too-much-memory).

**Where do I report a bug or ask a question?** [SUPPORT.md](../SUPPORT.md).
