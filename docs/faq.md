# FAQ

Describes Familiar 0.1.1.

**Is Familiar from Anthropic?**
No. It is independent and unofficial. See the disclaimer in the [index](index.md).

**Does it cost anything?** No. Free and MIT-licensed.

**Does it send my data anywhere?** Familiar sends nothing and has no telemetry. It starts the `claude` CLI, which talks to Anthropic or your configured provider under your own account. See [Privacy](privacy.md).

**Do I need the official Claude Code VS Code extension?** No. Without it, sessions open in a terminal.

**What does the Claude Code CLI need?** Background sessions: `claude agents` and `claude --bg`.

**Why did my session leave the chat panel when I clicked it in Background?** The panel cannot open a running session, so Familiar stops an idle background process and reopens it in the panel under the same id. A session that is working, still has background agents or commands running, or whose background work Familiar cannot read is never stopped by a click: it opens in a terminal, and "Stop and open in panel" is the explicit choice; the panel then opens with a "continue" message typed in its prompt box, and you press Enter to send it.

**How do I continue a session of another folder in this window's chat panel?** Click it and choose **Move to This Project** in the notification (the other buttons are **Open Its Project**, which opens the session in its own folder's window, and **Attach to Terminal**), or set `familiar.otherFolderOpen` to `move` so a click does it. Familiar uses Claude Code's own `/cd` command, which moves the conversation and keeps the session id, and then opens it in the panel. The **Move to This Project** and **Move to Folder…** commands, and dragging session rows onto a folder, only move: they do not open the session, and the lists refresh when the move is done.

**A session vanished from Background. Is it lost?** No. If you used Remove from Background, press **Restore** in its notification within 60 s; later the conversation is still in Projects. Claude Code can also resume a background session in a chat panel by itself: the row then stays in Background as a chat-panel row and is listed under **Chat Panel** in Projects.

**I closed a tab and the session is still running. Is that a bug?** No, that is the point. Turn it off with `familiar.keepOnClose`.

**How do I stop a session from continuing a step after I close the tab?** Set `familiar.continueOnClose` to `false`, or use **Stop**.

**Does Delete really delete?** A session that runs only as a background job is stopped in the same question (**Stop and Delete**); one open in a chat panel or a terminal is refused (close it there first). Then it moves files to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude` by default). Use **Restore Deleted Session…** to undo it.

**Can I use it over Remote-SSH or WSL?** Yes. It runs where the workspace is, so the CLI and `~/.claude` must be on that machine.

**Does it work in virtual workspaces?** No.

**Why is a bullet orange or purple?** In the Chat Panel group and in Search, the session's folder is not open in this window (orange), or contains this window's folder (purple). Background and Archived show the state colour only.

**Why is search missing a session?** Search covers the saved conversations of your open folders plus agent-view sessions, and matches titles, your prompts and the assistant's replies, not tool output. See also [search memory](troubleshooting.md#search-uses-too-much-memory).

**Where do I report a bug or ask a question?** [SUPPORT.md](../SUPPORT.md).
