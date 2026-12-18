# FAQ

Describes Familiar 0.1.0.

**Is Familiar from Anthropic?**
No. It is independent and unofficial. See the disclaimer in the [index](index.md).

**Does it cost anything?** No. Free and MIT-licensed.

**Does it send my data anywhere?** Familiar sends nothing and has no telemetry. It starts the `claude` CLI, which talks to Anthropic or your configured provider under your own account. See [Privacy](privacy.md).

**Do I need the official Claude Code VS Code extension?** No. Without it, sessions open in a terminal.

**What does the Claude Code CLI need?** Background sessions: `claude agents` and `claude --bg`.

**Why did my session leave the chat panel when I clicked it in Background?** The panel cannot open a running session, so Familiar stops the background process and reopens it in the panel under the same id.

**I closed a tab and the session is still running. Is that a bug?** No, that is the point. Turn it off with `familiar.keepOnClose`.

**How do I stop a session from continuing a step after I close the tab?** Set `familiar.continueOnClose` to `false`, or use **Stop**.

**Does Delete Permanently really delete?** It refuses while the session runs (stop it first), then moves files to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude` by default). Use **Restore Deleted Session…** to undo it.

**Can I use it over Remote-SSH or WSL?** Yes. It runs where the workspace is, so the CLI and `~/.claude` must be on that machine.

**Does it work in virtual workspaces?** No.

**Why is a bullet orange or purple?** The session's folder is not open in this window (orange), or contains this window's folder (purple).

**Why is search missing a session?** Search covers the saved conversations of your open folders plus agent-view sessions, and matches titles, your prompts and the assistant's replies, not tool output. See also [search memory](troubleshooting.md#search-uses-too-much-memory).

**Where do I report a bug or ask a question?** [SUPPORT.md](../SUPPORT.md).
