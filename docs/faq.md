# FAQ

Describes Familiar 0.1.1.

**Is Familiar from Anthropic?**
No. It is independent and unofficial. See the disclaimer in the [index](index.md).

**Does it cost anything?** No. Free and MIT-licensed.

**Does it send my data anywhere?** Familiar sends nothing and has no telemetry. It starts the `claude` CLI, which talks to Anthropic or your configured provider under your own account. See [Privacy](privacy.md).

**Do I need the official Claude Code VS Code extension?** No. Familiar opens sessions in its own panel. The Claude Code panel is used only when you turn on `familiar.officialPanel.enabled`; **Attach to Terminal** needs `familiar.attachInTerminal.enabled`. Both are off by default.

**What does the Claude Code CLI need?** Background sessions: `claude agents` and `claude --bg`.

**Why does a banner say the chat is open in the Claude Code panel?** That panel already runs the session, and a second process on one conversation would fork it, so Familiar only reads it. **Continue here** (a tab of this window) closes the tab and continues the session in the background; for another window, close the chat there.

**How do I open a session of another folder?** Click it: it opens in a Familiar panel tab of this window, whatever its folder, with no question and no new window. Its tab names the folder when it is outside the folders open here. **Move to This Project** and **Move to Folder…** (and dragging session rows onto a folder) are separate commands that only move a session, using Claude Code's own `/cd`, which keeps the session id.

**Where did Attach to Terminal and Send to Background go?** They are off by default: turn on `familiar.attachInTerminal.enabled` for Attach to Terminal, and `familiar.officialPanel.enabled` for Send to Background, Retry in Chat Panel and the hand-off to the Claude Code panel (including keeping a session in Background when its Claude Code chat tab closes).

**A session vanished from Background. Is it lost?** No. If you used Dismiss, press **Restore** in its notification within 60 s; later the conversation is still in Projects. Claude Code can also resume a background session in a chat panel by itself: the row then stays in Background as a chat-panel row and is listed under **Chat Panel** in Projects.

**I closed a Claude Code chat tab and the session is still running. Is that a bug?** No, that is the point (with `familiar.officialPanel.enabled` on). Turn it off with `familiar.keepOnClose`.

**How do I stop a session from continuing a step after I close a Claude Code chat tab?** Set `familiar.continueOnClose` to `false`, or use **Stop**.

**Does Delete really delete?** A session that runs only as a background job is stopped in the same question (**Stop and Delete**); one open in a chat panel or a terminal is refused (close it there first). Then it moves files to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude` by default). Use **Restore Deleted Session…** to undo it.

**Can I use it over Remote-SSH or WSL?** Yes. It runs where the workspace is, so the CLI and `~/.claude` must be on that machine.

**Does it work in virtual workspaces?** No.

**Why is a bullet orange or purple?** In the Chat Panel group and in Search, the session's folder is not open in this window (orange), or contains this window's folder (purple). Background and Archived show the state colour only.

**Why is search missing a session?** Search covers the saved conversations of your open folders plus agent-view sessions, and matches titles, your prompts and the assistant's replies, not tool output. See also [search memory](troubleshooting.md#search-uses-too-much-memory).

**Where do I report a bug or ask a question?** [SUPPORT.md](../SUPPORT.md).
