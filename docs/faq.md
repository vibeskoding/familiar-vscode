# FAQ

Quick answers for Familiar 2.5.3.

**What do I get that the official extension does not give me?** One sidebar for the sessions of every folder and window, search inside transcripts, groups, archive and a restorable trash, plus a chat panel that opens any of them in the window you are in.

**Is Familiar from Anthropic?**
No. It is independent and unofficial. See the disclaimer in the [index](index.md).

**Does it cost anything?** No. Free and MIT-licensed.

**Does it send my data anywhere?** Familiar sends nothing and has no telemetry. It starts the `claude` CLI, which talks to Anthropic or your configured provider under your own account. See [Privacy](privacy.md).

**Do I need the official Claude Code extension?** No. Familiar opens sessions in its own panel. The Claude Code panel is used only when you turn on `familiar.officialPanel.enabled` (off by default).

**What does the Claude Code CLI need?** For chats that keep running, background sessions (agent view): `claude agents` and `claude --bg`, CLI 2.1.139 or newer.

**What if agent view is off?** Projects, Search, bookmarks and transcripts still work, and **Open in Terminal** continues a chat. The **Background** section says what turns it off. See [when agent view is off](guide.md#when-agent-view-is-off).

**How do I stop a turn?** Press **Esc** in the chat tab. An open popover closes first. On an idle session, **Esc** twice within 0.8 s opens **/rewind** when the box is empty, and clears the draft otherwise.

**How do I change the permission mode?** Use the mode button under the message box, or **Shift+Tab** in the box. The switch happens at once. Familiar asks first only where it can end in Bypass: a switch to **Bypass**, **Approve, bypass permissions** on a plan, and, where it cannot read the session's screen (always on Windows), every step. No answer within 60 seconds means no. See [permission mode](guide.md#permission-mode).

**Can I try something else without losing the conversation?** Yes. Choose **Fork** in the chat's **⋯** menu, or **Fork Session** in the sidebar's right-click menu. The copy opens in a new tab and the original is only read. Fork needs a saved conversation, a trusted workspace and the session's folder open in this window.

**How do I get from a chat to its terminal?** Press **Ctrl+Shift+T** (**Cmd+Shift+T** on a Mac), or choose **Open in Terminal** in the **⋯** menu. The chat stays open. Turn `familiar.attachInTerminal.enabled` off to remove it and give the key back to Visual Studio Code.

**Can I approve requests from the panel?** Yes, on Linux and macOS. Sessions started from the panel, sessions started in a terminal of this editor and requests a session is already waiting on show cards; both settings for the last two are on by default. On Windows, answer in the session's terminal. See [approvals](guide.md#approvals-in-the-familiar-panel).

**Why does no approval or plan card appear?** The most common reasons:

- **The mode does not ask.** **Edit freely**, **Auto** and **Bypass** let some or all tools run without a question.
- **A permission rule already allows it.** Type `/permissions` in the chat to see your allow rules.
- **A hook of yours answered first.** A `PreToolUse` or `PermissionRequest` hook can allow or deny a request before you are asked, also the approval of a plan. Then there is no card to show. The mode menu then says **A hook on this computer answers requests for you**.
- **The session is not watched.** Click the shield button in the panel header.

To find your own hook, see [No approval or plan card](troubleshooting.md#no-approval-or-plan-card).

**Can I turn auto-compact off, or change when it starts?** The context popover sets the auto-compact window and says whether auto-compact is on. See [context and auto-compact](guide.md#context-and-auto-compact).

**How do I copy a link or a file path?** Point at it or Tab to it and use its copy button, or right-click it.

**Can I make the chat less or more dense?** Set `familiar.chatLineHeight` (1.2 to 1.8, default 1.4).

**If I close a Familiar tab, does the session stop?** No. It keeps running. Use **Stop** to end it.

**How many chats can be open?** As many as you like.

**How do I open a session of another folder?** Click it: it opens in a Familiar panel tab of this window, whatever its folder, with no question and no new window. Its tab names the folder when it is outside the folders open here. **Move to This Project** and **Change Directory** (and dragging session rows onto a folder) are separate commands that only move a session, using Claude Code's own `/cd`, which keeps the session id.

**Why does a banner say the chat is open in the Claude Code panel?** That panel already runs the session, and a second process on one conversation would fork it, so Familiar only reads it. **Continue here** (a tab of this window) closes that tab and continues the session in the background; for another window, close the chat there.

**Where did Send to Background go?** It is off by default: turn on `familiar.officialPanel.enabled` for Send to Background, Retry in Chat Panel and the hand-off to the Claude Code panel.

**A session vanished from Background. Is it lost?** No. If you used **Dismiss Background**, press **Restore** in its notification within 60 s; later the conversation is still in Projects. Claude Code can also resume a background session in its chat panel by itself: the row then stays in Background as a chat-panel row and is listed under **Chat Panel** in Projects.

**I closed a Claude Code chat tab. Does the session keep working?** Only with `familiar.officialPanel.enabled` on. Then `familiar.keepOnClose` continues it in Background, and `familiar.continueOnClose` continues an interrupted step.

**Does Delete really delete?** It moves files to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude` by default); **Restore Deleted Session…** brings them back. A session that runs only as a background job is stopped in the same question (**Stop and Delete**); one open in a chat panel or a terminal is refused.

**Why do I see no plan limits?** Plan limits come with a subscription login (claude.ai). With an API key, a gateway token or a cloud provider there are none, and the view says so. A Claude Code older than 2.1.273 does not report them: update it.

**Why does Usage take a few seconds?** Claude Code reads your local transcripts to answer `/usage`. Familiar shows the last answer at once meanwhile.

**I switched from a gateway token back to my subscription. Why does a session still use the token?** Claude Code keeps a token you removed from the settings in the sessions that already run. A running session keeps the token, also when it is stopped and continued, and Claude Code's background service can hand it to sessions it starts afterwards. In a chat that says **This session still uses the old login**, press **Continue in a copy** (a **Fork**): the copy, and every other new session Familiar starts, uses the login you have now, because Familiar sets each removed sign-in variable to an empty value for it (not one that managed settings or a trusted folder's settings set to a value, or that Visual Studio Code was started with). For sessions you start in a terminal, run `claude daemon stop --any --keep-workers` once. Familiar does not stop or remove anything itself.

**Can I use it over Remote-SSH or WSL?** Yes. It runs where the workspace is, so the CLI and `~/.claude` must be on that machine.

**Does it work in virtual workspaces?** No.

**What do the bullet colours and shapes mean?** The colour is the status and the shape says where the session's folder lies and whether it was forked: see [session status icons](status-icons.md).

**Why is search missing a session?** Search covers the saved conversations of your open folders plus agent-view sessions, and matches titles, your prompts and the assistant's replies, not tool output. See also [search memory](troubleshooting.md#search-uses-too-much-memory).

**Where do I report a bug or ask a question?** [SUPPORT.md](../SUPPORT.md).
