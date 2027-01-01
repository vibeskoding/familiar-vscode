# Familiar guide

The detailed reference for Familiar 2.5.3: every view, bullet, command, setting and limit. For a short introduction and the install steps, read the [README](../README.md); for a 10-minute walk-through, read [Getting started](getting-started.md).

> In folklore, a familiar is a spirit bound to its master that keeps working while the master sleeps.

Familiar puts every Claude Code session in one sidebar, with its own chat panel. Close a Familiar tab and the session keeps going. Come back later, find it by searching, and pick up where you left off.

- **Sessions that outlive the tab.** Closing a Familiar tab does not stop its session.
- **Chat with any of them.** One click opens a session in the window you are in, whatever its folder.
- **One place for all of it.** Saved conversations, running agents and archived work, grouped by project, with a colour for each state.
- **Find anything.** Search the titles and transcripts of your sessions, with matching sentences shown under each result.

Familiar is free, MIT-licensed, has no telemetry and makes no network calls of its own.

## Quick start

1. Install the Claude Code CLI and check that background sessions work: `claude agents` opens the agent view.
2. Install Familiar from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=vibeskoding.familiar) (or [Open VSX](https://open-vsx.org/extension/vibeskoding/familiar)). It needs Visual Studio Code 1.94 or newer.
3. Click the **Familiar** icon in the activity bar.
4. In **Projects**, click **New Session**, or click a saved conversation to open it in the Familiar panel: a tab of this window, whatever the session's folder (this project, a folder below it, or a folder outside every open folder; no other window opens and nothing is asked).
5. Click a session in **Background** to open it the same way.

The official Claude Code VS Code extension is optional. Familiar opens sessions in its own panel. **Open Claude TUI** is on by default (`familiar.attachInTerminal.enabled`). One older feature is off by default, behind its own setting: the hand-off to the Claude Code panel (`familiar.officialPanel.enabled`: Retry in Chat Panel, Send to Background, and the automatic moves when a Claude Code chat tab closes or opens). While a setting is off, its commands are hidden from the Command Palette and the menus, and anything that still runs one is refused with a note.

A session with a tab in the Familiar panel keeps its state colour; its tooltip says `Familiar panel: open in this window` and a screen reader hears "open in Familiar panel". The tab of a session whose folder is not inside a folder open here ends in that folder's name.

The session you are in is the selected row in every section that shows it, as the Explorer selects the file you edit. "In" means the active editor tab: a Familiar chat, a Claude Code chat whose title only one session has, or a terminal in the editor area that runs a session and whose title no other open terminal has. The list scrolls to the row when it is out of sight; the sidebar takes no focus. Familiar opens no closed folder or section for it: a closed folder that holds the session is selected in its place, and the selection moves to the row when you open the folder. What you select yourself stays until you go to another session. The row is really selected: rows you add with Ctrl+click (Cmd+click on macOS) join it, so a drag then moves the session you are in too. Ctrl+click its row to leave it out. Visual Studio Code lets an extension select a row but not clear a selection, so the last selected row stays while another kind of editor (a file, a diff) is active, and in a section that does not list the session you are in.

## Feature tour

### Projects and Chat Panel

**Projects** lists every saved conversation under the folders you have open, like the Explorer. A conversation's title is its last custom title, else its AI-generated title, else its first prompt. Its "last active" time is the time of its transcript file. Click a conversation to open it in the Familiar panel. Sub-folders come first, in order of name, then the folder's own sessions; the sort order (**Sort Sessions…**) applies to sessions only.

The **Chat Panel** group at the top of Projects (Familiar's mark, in orange) shows sessions that are open in the Claude Code panel right now, in any VS Code window on this machine. Click one: Familiar opens it in its own panel to read, with a banner above the composer; no second process is attached to it, because that would fork the conversation (see **Held by the Claude Code panel** under Open). A saved conversation shows a **Delete** button when the mouse is over its row, and a parent folder shows **Delete All Sessions…** (see **Inline buttons** under Background); the Chat Panel group and its rows have none. A parent row shows `· <count>`; its path is in the tooltip.


### Model, effort and the command menu

The model button in the chat panel's footer shows the model of the session (for example `Sonnet 5.6 High`) and opens a two-step picker: the model families first, then the versions of the family you choose. The rows, their descriptions, prices and effort levels come from the installed Claude Code CLI, which Familiar asks in the background (the CLI's own control protocol, no model turn, no session file) once per CLI version and then at most every 30 minutes while a panel is open. A new model, a new version or one the CLI or your account no longer offers shows up without a Familiar update. A version appears only when the CLI confirmed that your account can use it; the check mark follows the session, also when you change the model in a terminal. If the model of the session is not offered by the CLI (any more), it stays as the checked row under its own id. A model that fails (for example "not available on any account") leaves the model as it was and shows the CLI's own message.

Everything you click types one visible command into the session, such as `/model claude-sonnet-5-6` or `/effort high`; Familiar never types anything you did not choose. The effort slider offers exactly the levels the CLI reports for the current model (none: no slider). Ultracode, Fast mode and the "Switch models when a message is flagged" row appear only when the CLI offers them. The slash menu lists the CLI's own commands with their descriptions. If the CLI cannot be asked, Familiar falls back to a built-in list (`src/core/models.js`, a seed that is only used then) and shows nothing wrong.

The CLI is started for this in a private folder of the extension (`cli-discovery` in its global storage), with its customizations off (`--safe-mode`, user settings only, no MCP servers, no tools), so a file planted in a shared folder cannot run. The folder stays empty and is refused, not repaired, if it is open to others or holds a `.claude` folder, `CLAUDE.md` or `.mcp.json`.

### Permission mode

The mode button in the chat panel's footer shows the session's permission mode. Its menu lists **Ask first**, **Edit freely**, **Plan only**, **Auto** and **Bypass**; Bypass can be picked only in a session that was started with it. **Shift+Tab** in the message box takes the next step of Claude Code's own cycle.

A switch happens at once. Familiar asks first only where the switch can end in Bypass: a switch to Bypass, **Approve, bypass permissions** on a plan, and, where it cannot read the session's screen (always on Windows), every step, because the session may be further along than the button says and the next mode may be Bypass. The question is a VS Code notification; no answer within 60 seconds means no.

On Linux and macOS any mode can be picked, and Familiar reads the session's screen before and after each Shift+Tab it presses; when the screen says no mode, it presses nothing and asks you to try again. Opening the menu reads the screen once, so the button follows a mode you changed in the terminal. While a turn runs, or agents or background commands still run, a switch that would pass through a looser mode is refused and says which; pick it again when they have ended. A message you send from the same window during a switch is written after it. If a switch stops half-way in a looser mode than both the one it started from and the one you picked, Familiar steps out of it; when it cannot, it warns you to pick a mode again, and a message that waited behind the switch comes back as **Not sent** with Retry.

In Ask first, Edit freely and Auto you expect to be asked. A permission hook of your own can answer every request instead, and then no card appears; the menu says so with **A hook on this computer answers requests for you**.

On Windows the mode changes one step at a time, and the footer reads "Mode unknown" until your next message shows it. In a session that is not running, or that is open elsewhere, the other modes are off and say why.

### Background

**Background** lists every session of the agent view (`claude agents`) and every session that is open in a chat panel, grouped by folder, like Projects: the folder of this window first, then the others by name (the sort order moves sessions, never folders) (a project's root is the folder of this window that contains the session, else the nearest folder with a `.git`, else the session's own folder). In a window with one folder, the sessions of that folder have no folder row: they come first, at the top of Background (and Archived), and their batch actions are under **This Project's Sessions** in the section's `…` menu. A group shows `· <count>`; its path is in the tooltip; a session inside a sub-folder shows that sub-folder first. Give a folder your own label with **Rename Alias…**; its path stays in the tooltip. The button in the section title switches to your own groups (`familiar.background.groupBy` = `custom`, with *Ungrouped* last for the sessions in none; while you have no group, the sessions are listed directly); people who already had groups keep them. Click a session to open it in the Familiar panel; a running session is never stopped or restarted by a click. With `familiar.officialPanel.enabled` on, Retry in Chat Panel hands a session to the Claude Code panel: the panel cannot open a running background session, so an idle one is stopped first and reopened under the same id; a session that is working, still has background agents or shell commands running, or whose background work Familiar cannot read, is never stopped: it stays alive (attached in a terminal when `familiar.attachInTerminal.enabled` is on), and **Stop and open in panel** in the notification is the explicit way to stop it. After that stop the panel opens with a "continue" message already typed in its prompt box (it says Familiar stopped the session so it could open in the panel): press Enter to let the interrupted step go on, or edit or clear it first. Familiar never sends it.

A session open in the Claude Code panel, in this window or another, stays listed here with the bullet of its own status, in its folder group (the tooltip says it is open in the Claude Code panel). A click opens it in the Familiar panel to read, with a banner above the composer. Its context menu is the panel menu only (Open, Send to Background when the hand-off is on, Rename, Copy…): never Attach, Stop, Kill, Remove, Move, Delete or Archive, and it has no inline buttons, because stopping, killing or deleting a conversation that is open in a chat tab would break it or fork it, and the batch actions of a folder skip it. Such a session is never archived. When its chat tab closes, the same row continues as a background job. A chat-panel process that holds no conversation yet (no transcript: for example one the Claude Code extension starts when a window opens, with no tab) is not a chat, so it is listed neither here nor under **Chat Panel**; it appears once a message is sent.

**Inline buttons.** Move the mouse over a session row in Projects, Background, Archived or Search to see its buttons, in this order: **Stop**, **Kill**, **Delete**. A running background job (also a running archived one) has all three; a stopped job, a saved conversation and an archived session have **Delete** only (there is no process to stop); Archived keeps **Unarchive** in front. Parent rows (a folder group, a Projects folder, a custom group) have **Delete All Sessions…**, and **Stop All Sessions** and **Kill All Sessions…** while a session below them runs. The same commands are in the right-click menu, so the keyboard reaches them too. Stop and Kill act at once; Delete asks once, and moves the conversation to Familiar's trash, where **Restore Deleted Session…** finds it. A chat-panel row, the Chat Panel group and the matched sentences under a search result have no inline buttons.

With `familiar.officialPanel.enabled` on, closing a Claude Code chat tab sends its session here (and a tab opened for a background session takes it over: `familiar.autoHandoff`). Turn the first off with `familiar.keepOnClose`; with the hand-off setting off, Familiar does neither. Only one process starts the background session after a close, even when two copies of the extension react to the same close.

If Claude Code itself takes a session from Background into a chat panel (for example when you resume it from Claude Code's own session list), the row stays here as a chat-panel row and the session is also listed under **Chat Panel**. Only when that ended background agents or shell commands does Familiar show a notice, `"<name>" is now open in the chat panel of this window; 2 background tasks it was running were stopped`, because that loss is not visible in the row.

**Dismiss** acts at once, without a question, like Stop, Kill and Restart: the row leaves Background and a notification says `Removed "<title>" from Background.` with a **Restore** button. Nothing is deleted yet. `claude rm` (which ends a running job; it also removes a worktree Claude created for the job when that is safe, and keeps it when it has uncommitted changes, per the [Claude Code docs](https://code.claude.com/docs/en/agent-view), read 2026-12-19) runs for the session's jobs only when 60 s pass without a Restore; **Restore** within those 60 s shows the row again, untouched, and a click after that only says the time has passed. A removal that is waiting survives **Developer: Reload Window**: it keeps its remaining time and only the window that made it offers Restore again. Using the session anywhere in Familiar in the meantime (a click, Open, Attach, a needs-input notice, a move or drop, Rename, Restart, Delete) cancels the removal, in every window. Just before `claude rm` runs, Familiar checks the session again: if the agents listing shows it open in a chat panel (any window), or its job running as another live process than the one you removed (restarted or resumed), nothing is removed and the status bar says so; a job whose process simply ended is still removed. That check sees only what `claude agents` lists: a `claude attach` or `claude --resume` in a terminal outside Familiar does not cancel the removal. A removal that is overdue by more than 60 s when VS Code starts again is not run: the row is shown again and a notice says so. `claude rm` runs from your home folder. **Remove All** on a folder still asks once. Before every `claude rm` Familiar runs (Dismiss, Remove All, the panel's Dismiss Background, and its own tidy-ups after a hand-off or a move), it moves the job's scratch files (`jobs/<id>/tmp/`, which `claude rm` would erase) to Familiar's trash, where **Restore Deleted Session…** lists them as "<name> (scratch files of job <id>)" and puts them back in `jobs/<id>/tmp/`; an empty or missing `tmp/` makes no trash entry. If they cannot be moved, the job is not removed and the reason is shown; if `claude rm` then fails or keeps the job, they go back where they were.

Every folder, Chat Panel and group of Projects, Background and Archived starts collapsed, also after **Reload Window** (search results start expanded, as before); **Expand All** and **Collapse All** work as before. The Projects, Background and Archived sections themselves are not collapsed by Familiar: the VS Code extension API has no call for that, so they keep the layout you left.

### Sessions of another folder

The Familiar panel opens a session of any folder in this window: a click, **Open** or a notification button on a session of another folder, or of a folder below the open one, opens its tab at once, with no question and no new window. Only the Claude Code panel resumes just the sessions of the folder open in its window: with `familiar.officialPanel.enabled` on, **Retry in Chat Panel** on a session of another folder follows `familiar.otherFolderOpen`: by default one notification asks, with the buttons **Open Its Project** (opens the session's folder in its own window), **Move to This Project** (moves it into this window's folder with `/cd` and opens it in the chat panel) and, while `familiar.attachInTerminal.enabled` is on, **Open Claude TUI**; `currentWindow` opens it in a terminal tab (it asks instead while Open Claude TUI is off) and offers the moves, `folderWindow` opens its folder's window, `move` moves it here at once and opens it (it asks once, naming both folders). Closing the notification, or no answer within 60 seconds, changes nothing. **Change Directory** moves a session to any folder you pick (this window's folders, the folders of your other sessions, or Browse…). The move commands, the batch moves and drag and drop only move: they never open the session, and Projects and Background refresh when the move is done, so the row shows under its new folder without a manual Refresh. A saved session stays saved and a running background session stays in Background. You can **drag** session rows onto a folder in Projects, Background or Archived, or onto a session row of that folder.

The move is Claude Code's own `/cd` command: Familiar stops the session's process, runs `claude --resume <id> --bg -- "/cd <folder>"` in the session's folder, and Claude Code moves the conversation and keeps its session id. A move never edits a transcript. It refuses while the session is open in a chat panel, here or in another window (close it there first), asks once before it stops an idle running background session, skips (and counts) a session that is working, has background tasks running or whose background work Familiar cannot read, and skips and counts what cannot move. The target folder must be an existing real directory; its real path is what `/cd` gets. If Claude Code asks you to approve the new folder, Familiar says so: attach to the session and approve. A new job that is blocked for any other reason, or without saying why, is left as it is and the move reports it: attach to it to see what it needs.

On a folder group, **Stop All**, **Kill All**, **Archive All**, **Unarchive All**, **Remove All**, **Delete All Sessions…**, **Move All to This Project** and **Move All to Folder…** act on the group's sessions that they apply to; a folder in Projects has the same actions except Unarchive All and Move All to This Project, for its sessions and those of the folders below it. A custom group of Background has **Stop All**, **Kill All** and **Delete All Sessions…** (it has no folder, so no move). They skip the rest with a count, ask once for the destructive ones (in a notification), and refresh once. They act on sessions only: **Delete All Sessions…** moves the conversations to Familiar's trash and never deletes the folder or its files. Stop All also skips sessions that are working, have background tasks running or whose background work Familiar cannot read; Kill All names that work in its confirmation. Stop, Kill, Restart and Dismiss of a single session act at once, without a question. **Delete All Sessions…** also stops the running background jobs of the group first: its one question says how many are stopped first (button **Stop and Delete**) and names the ones that are working or have background tasks, whose work stopping ends; sessions open in a chat panel, a terminal or another window are skipped and counted.

A session whose folder was renamed or deleted cannot be resumed there; opening it offers **Move to This Project** or **Change Directory**, and the move recreates the old folder empty for `/cd` and removes it again. With `familiar.move.addPreviousFolder` on, a move also adds the previous folder to `permissions.additionalDirectories` in the target's `.claude/settings.local.json`, so the session keeps access to its files.

Familiar never opens a modal (operating-system) dialog: every question, including the confirmation of Delete, Remove, Move and the batch actions, is a VS Code notification with one action button. Closing it means no, and so does no answer within 60 seconds: a later click from the bell only says the question expired.

### Archived

**Archived** holds background sessions that you archived by hand, plus sessions with no running process that have been idle longer than `familiar.archiveAfterDays` (default 14; `0` = never). **Unarchive** puts a session back in Background, Ungrouped.

### Search

Click the search icon in a section title, or run **Familiar: Search Sessions…**. A session matches when its title or transcript contains **all** the words you typed. Search covers the saved conversations of the folders you have open plus every session of the agent view (any folder); a saved conversation of a folder that is neither open nor in the agent view is not searched. The transcript means your prompts and the assistant's replies, not tool output. Up to 5 matching sentences appear under each result; click a result to open the session. While a search is active the other sections step aside. They come back as they were after **Clear Search**.


## Bullet legend

The full matrix of states and shapes, with the colour values, is in [session status icons](status-icons.md).

The **colour** is the status:

| Colour | Status | Meaning |
|---|---|---|
| Purple | Idle | A saved conversation, one whose last turn you stopped yourself (Esc, shown as `interrupted`), or a running process with nothing pending |
| Orange, full dot | Running | Claude is working. The dot is the same for every session, whatever its folder |
| Yellow | Needs input | A permission, question or plan waits for you |
| Green | Done | The last turn completed |
| Red | Killed | Stopped, killed or failed |
| Grey | Archived | An archived session, or a conversation that a newer one replaced (rewound, forked, or continued after compaction) |

The **shape** is where the session's folder lies, seen from this window, and whether the conversation was forked:

| Shape | Folder | Forked |
|---|---|---|
| Solid disc | A folder open in this window | No |
| Disc cut by a diagonal gap | A folder open in this window | Yes |
| Ring with its lower left half filled | Below an open folder | No |
| The same, with a break in the empty part | Below an open folder | Yes |
| Hollow ring | Anywhere else, also a parent of an open folder | No |
| Ring with two breaks | Anywhere else | Yes |

The tooltip of a row names the status, the location, the session it was forked from, and whether it is open in the Claude Code panel. Blue appears only on the tab of a Familiar chat panel: the dot on its icon while that session needs input. The colours of the chat panel and the message box are explained in the [colour legend](colour-legend.md).

## Actions

Right-click a session, or open the Command Palette and type **Familiar**. Familiar adds 76 commands. The ones you will use most:

| Action | What it does |
|---|---|
| Open | Opens the session in the Familiar panel, whatever its folder. **Held by the Claude Code panel:** the transcript follows live and nothing is started. For a tab of this window the banner offers **Continue here** (closes that tab, after a question while a turn runs, and continues the session in the background) and **Show tab**, and Send does Continue here before it delivers the message. For another window, or a chat whose tab cannot be identified, it says to close the chat there |
| Bookmarks | Opens a list of the replies you bookmarked in every session, newest first, from the `…` menu of Projects or the Command Palette. Type to filter it; choosing a row opens that session in Familiar's panel and scrolls to the reply; the button at the end of a row removes the bookmark, with **Undo** for 8 seconds |
| Retry in Chat Panel | Only with `familiar.officialPanel.enabled` on, and shown only after the Claude Code panel refused a session: tries that panel again |
| Move to This Project | For a session of another folder: moves it into this window's folder with Claude Code's `/cd`; it does not open it (choose it in the Open question to move and open in one step) |
| Change Directory | Moves a session to a folder you pick with Claude Code's `/cd`; dragging session rows onto a folder does the same |
| Add Directory, Manage Directory | On a session with a running process: add a working directory (`/add-dir`), or see the primary and added directories. Removing one is done in the CLI's own `/permissions` screen in a terminal |
| Rename Alias…, Reset Alias | Give a folder group a label of your own, or take it away |
| Open Claude TUI, Open Claude TUI of This Session | Opens the session in a terminal tab (turn `familiar.attachInTerminal.enabled` off to remove it). In a Familiar chat, Ctrl+Shift+T (Cmd+Shift+T on a Mac) does it for the session of that chat |
| Open Terminal | A new terminal with your own default profile, in the folder the session works in now (its worktree, or where it changed to). Nothing is typed into it and the session is not touched. Not in Restricted Mode; a folder that is gone gets a notice and no terminal |
| Send to Background | Only with `familiar.officialPanel.enabled` on: moves a session from a Claude Code chat tab to Background |
| New Session (This Project), New Session in Folder… | Opens a new chat tab in the Familiar panel of this window, for this project or any folder you pick. With `familiar.officialPanel.enabled` on they keep the older behaviour: this project starts in the Claude Code panel (a terminal without that extension), and another folder opens in its own window (a terminal in this window without the extension) |
| Rename Session | Works in every state. A background job that is running (idle or working) gets `/rename` typed into it, nothing is stopped; a stopped job is woken with `/rename`; a saved conversation, or one open in a terminal or in another window's chat, gets the title appended to its transcript (a terminal shows it after it opens the session again). While a permission prompt, question or dialog waits, the new name is shown at once and applied after you answer, also after a window reload; a job that was stopped meanwhile is not started for it. In this window's Claude Code tab it opens that panel's own rename (when two chat tabs have the same title, Familiar asks for the name itself) |
| Fork Session | Makes a copy of the conversation as a new session and opens it in a chat tab; the original is only read. The same as **Fork** in the chat's `⋯` menu, see [The session menu](#the-session-menu-of-the-familiar-panel) |
| Move to Group, Remove from Group, New Group…, Rename Group…, Delete Group | Organise Background sessions |
| Archive, Unarchive | Move a session to or from Archived |
| Stop, Kill, Restart | Stop, force-stop (first checks that the process still belongs to the session), or restart on the current CLI version; each acts at once, without a question. Stop and Kill are also inline buttons on a running session row |
| Dismiss Background | Acts at once: hides the row and offers **Restore** for 60 s; then `claude rm` removes the agent-view row (the conversation stays in Projects; the job's `tmp/` files move to Familiar's trash first) |
| Show Recent Output | Shows the latest output of a background session |
| Copy Title, Copy Directory, Copy Session ID | Copy a session's title, its folder (or a folder row's real path), or its id |
| Delete Session | Shows what will move, then moves the conversation to the trash. A session that runs only as a background job is stopped first, in the same question (**Stop and Delete**); one open in a chat panel, a terminal or another window is refused |
| Restore Deleted Session… | Brings a deleted conversation back |
| Open Agent View in Claude TUI | Runs `claude agents` in a terminal |
| Sort Sessions… | Changes the sort order. By status: needs input, running, killed, done, idle, archived, and by name within one status; or the reverse |
| Copy Diagnostics | Copies what a bug report needs (versions, system, settings, counts; no titles, paths or ids) to the clipboard; see [privacy](privacy.md#what-copy-diagnostics-copies) |
| Clear Saved Chats on This Device | Empties the copies of chats that Familiar keeps on the machine you sit at, so that a chat you reopen is drawn before the host has answered; see [privacy](privacy.md#what-familiar-writes). The conversations stay, and so do messages that were not sent yet |

### Approvals in the Familiar panel

A session you start from the Familiar panel gets an approval hook for that one session, so its requests show as cards in its tab; your own settings files are not changed, and the CLI's dialog stays in charge when no answer arrives. Answering other sessions from the panel is on by default too. The shield button in the panel header says whether Familiar watches the session's requests and offers to turn on a setting you turned off:

- **Terminal sessions** (`familiar.cards.terminalSessions`): Familiar adds one environment variable, `CLAUDE_CODE_PLUGIN_DIRS`, to the terminals it opens (terminals already open need a restart) and says so in one notice, once. The terminal dialog stays in charge when no answer arrives.
- **Waiting sessions** (`familiar.cards.keyAnswers`): a click on a card writes one fixed key into the session, after Familiar read the session again and confirmed that the same request is still open.

Both are user settings only; a workspace cannot set them.

Cards need Linux or macOS. A `PreToolUse` or `PermissionRequest` hook of your own can answer a request, also the approval of a plan, before anyone is asked; then no card shows. Check `/hooks`; see [troubleshooting](troubleshooting.md#no-approval-or-plan-card).

### Reviewing a plan

A plan that waits for you is a card in the chat, drawn as Markdown; nothing is carried out before you answer. It comes in **Plan only**, and in every other mode when Claude goes into planning by itself. **Show more** opens a long one in place; **Open in a tab** opens the review tab, where you can select text and comment on it. Both offer the same answers.

| You want to | Do |
|---|---|
| Approve | **Approve, ask before edits**, or the button beside it: **Approve, use auto mode**, **Approve, edit freely** or **Approve, bypass permissions**, by what the session offers. The button sets the mode the session goes on in. Only Bypass asks once more |
| Have it changed | Write in **What should change?** and press **Enter** or **Send feedback** (**Shift+Enter** is a new line). Comments from the tab go along |
| Keep planning without saying why | **Keep planning**, with the field empty |
| Change it yourself | **Edit plan** opens the plan's file beside the chat. Save, and the card shows the new text with **Edited by you**; approving continues with that text |

Familiar approves only the text on screen. It reads the plan file again before every approval; if the file changed meanwhile, the card shows the new text and asks again. **Edit plan** is offered for a plan file in Claude Code's own `plans` folder; a file elsewhere (the `plansDirectory` setting) is still read before an approval. A plan file that is a link or not an ordinary Markdown file cannot be approved from the card.

Afterwards the plan stays in the chat, with what happened to it: approved and into which mode, sent back with your text, or **Approved by a hook on this computer, you were not asked**, when a hook of yours answered before Familiar could show the card. **Not presented, you were not asked** marks a call Claude Code refused itself, which happens when a plan is presented outside plan mode. Plan cards need the approval hook of a session started in the panel or, with the settings above, in a terminal; they are not available on Windows.

### The session menu of the Familiar panel

The **⋯** button at the end of the panel header opens the session's menu: **Open Claude TUI**, **Open Terminal** (a plain terminal of your default profile in the session's folder; for a new chat, the folder it starts in), **Rename Session**, **Fork** (see below), **Dismiss Background** (asks first; runs `claude rm <id>`, which keeps the conversation and deletes the job's worktree only when Claude Code finds that safe; the job's `tmp/` files move to Familiar's trash first), **Change Directory**, **Add Directory**, **Manage Directory**, **Wide Chat**, **Full Width**, **Copy Title**, **Copy Session ID**, **Copy Directory** and **Delete Session** (the same question as in the sidebar). An item that cannot work now is dimmed and says why.

**Fork** (also **Fork Session** in the right-click menu of a session in the sidebar) makes a copy of the conversation as a new session, named `Fork of <title>`, and opens it in a chat tab of its own. It takes a few seconds and starts no turn; the copy waits for your message. Projects lists it at once. The original is only read: it goes on as before, whether it is stopped, running here, or open in a terminal or another window. A copy of a session that is working holds what is saved up to that moment. The copy keeps the permission mode and the folder of the original, so both work on the same files; when the original runs in a worktree of its own, dismissing the original can delete the worktree under the copy. Fork needs a saved conversation, a trusted workspace and the session's folder open in this window. To make the copy, Claude Code runs without tools, hooks, MCP servers and the project's settings; they are back from your first message on. When it fails or takes longer than 120 s, the notice says so, and that a copy may be in your sessions all the same.

### Queue, agents and compaction

- **Queue.** Each queued message has **Send now**, **Edit** and **Remove from queue** (with **Undo**).
- **Agents window.** It lists the main agent, sub-agents and background commands. Open it from the Agents row of the command menu. An agent's detail shows its time, tokens, tool calls, type, model and mode, then its Report and Prompt, with **Open transcript** and, while it runs, **Stop in Claude TUI**.
- **Esc.** It closes an open popover first, then stops the running turn, from anywhere in the tab. A turn the panel cannot stop says why. On an idle session, press **Esc** twice within 0.8 s: with an empty box it opens **/rewind**, otherwise it clears the draft (Ctrl+Z or Up brings it back).
- **Auto-compact.** After a "Prompt is too long" error the CLI did not handle, Familiar sends `/compact` once and queues the message again (`familiar.autoCompact`).
- **Enter** sends at once, also while a turn runs. The **Queue** button holds a message.
- **Keys.** Ctrl+K (Cmd+K on a Mac) opens the command menu and Ctrl+F (Cmd+F) the chat's History. Ctrl+Enter (Cmd+Enter) sends the message at once, or the first queued one when the box is empty. Shift+Enter adds a line.
- **Rewind in the terminal.** A conversation you restore in the terminal (Esc twice or `/rewind`) leaves the chat, History, the decision list and the saved copy within about a second, for a background session on Linux or macOS with a tested CLI version. Elsewhere it shows with your next message. The changes count keeps the edits, because your files stay as they are.
- **Open Claude TUI.** Ctrl+Shift+T (Cmd+Shift+T on a Mac) opens the session of the chat you are in in a terminal, on the session's own screen with the keyboard there; the chat tab stays open, and pressing it again shows the same terminal. It works for a session of any folder, also one that is not open in this window. A notice says why when it cannot: a new chat that has not started, a session open elsewhere, a folder or a saved conversation that is gone, an untrusted window. With `familiar.attachInTerminal.enabled` off, outside a Familiar chat, and inside a terminal, the key keeps its usual job in Visual Studio Code, Reopen Closed Editor.
- **History** searches the messages of this chat and jumps to the one you pick. Up and Down arrow in the message box recall what you sent.
- **Links.** Ctrl+click (Cmd+click on a Mac) opens a path or URL, also inside code blocks; with `editor.multiCursorModifier` set to Ctrl/Cmd, use Alt (Option) instead. A plain click only selects.
- **Copy link.** Point at or Tab to a web address or file path and a small copy button appears at its end; it copies the real address, or the absolute path with its line, without opening it. Ctrl+C (Cmd+C on a Mac) on a focused link does the same. Right-click adds **Copy Link**, or **Copy Path** and **Copy Relative Path**. This also works in the plan review and preview tabs.
- **Plugin lines.** A line a plugin logs shows in the chat as one quiet line named by the plugin on hover; of one plugin's lines in a row only the latest shows.
- **Formats.** Mermaid, draw.io, Excalidraw, math, tables and images are drawn. A picture inside the session's folder shows at once and one elsewhere loads when you click; a remote image stays its alt text, and an `svg` block starts at its source. Graphviz and scripts are shown as source and never run.
- **Viewer.** A click on a picture, or full view of a drawn block, opens the viewer tab beside the chat. **Previous** and **Next** (or Left and Right) step through everything of the whole chat that can be shown, in order: your pictures, pictures tools returned, drawn blocks, and pictures and drawable files that were written or linked. **Show in chat** goes to the message. One file is listed once, at its newest mention; what arrives meanwhile raises the count. A file outside the project waits for **Show**; a file that is gone is passed over. Opened with **Open Preview** in the editor title (drawings, HTML and picture files), it steps through the folder by name; there, a link that leads out of the folder and a file whose name says it holds credentials wait for **Show** too. Zoom starts at fit for each entry; the percentage button shows actual size. Escape closes a tab opened from a chat. What subagents drew or wrote in their own transcripts is not in the list, and a viewer tab that Visual Studio Code restores after a reload shows its content without **Previous** and **Next** until something is opened from the chat again.
- **HTML.** An `html` block starts at its source; **Show preview** draws it as a page, and full view (or **Open Preview** in the editor title of an `.html` file) opens it in the viewer tab. Nothing in it runs and nothing is loaded from the network or from other files: scripts, remote pictures, style sheets, fonts and frames are left out, and links go nowhere. The phone and monitor buttons in the viewer tab switch between a mobile (412 px) and a desktop (1280 px) layout and keeps a zoom you chose. Zoom such a page with the tool bar, or with the keys while the focus is beside the page: the wheel, dragging and the keys over or inside the page belong to the page itself. A file or block that changes is drawn again from its top. A shown page in a reply is marked **HTML page**. There is no limit on size; a page that takes the browser longer than a few seconds to read (such as tens of thousands of nested elements) is shown as source, with the reason.
- **Report Issue** (Command Palette or a view's `…` menu) prepares a GitHub issue that you read and submit. Credentials, email and IP addresses, and user, host and home folder names are removed from the text; images are not redacted, so black out private areas before you attach them. Turn it off with `familiar.reportIssue.enabled`.

### Plugin panel

What plugins of Claude Code draw above the terminal's input box shows in a tray behind the message box. There is no title and no frame of its own: only what the plugin drew.

- **What you see.** A table with states (done, running, waiting, failed) has a mark for each row, a summary on one line (the share done and a bar, with a segment for each step where they add up to the share) and no column names or row numbers: point at a value to read its name, at a step to read its number. Check lists are tiles, a table of words has equal columns, and a bar of block characters is a progress bar. A few words show as icons (prev, pause, next, branch, ahead and so on): the word is the icon's tooltip. A block Familiar does not recognise, or one that says something by colour or style alone (a ● in green or red, struck-through text), is shown as the terminal draws it, with its colours, scrolling sideways. Every word is there, as text or as a tooltip.
- **Show and hide.** The button at the top right corner of the message box is there while a plugin draws something. It hides and shows the tray, for every chat. A panel you hid in the terminal has the button too: a click shows the panel there and here, also while a turn runs, so you never need the terminal for it. Hidden, it is a ring of the share done, if the plugin says one. While a request waits for your answer the tray is away; the button still shows it.
- **When.** While the session works and the tab is visible, once more when the turn ends, and once when you open or show the tab of a session at rest (at most once a minute). It goes when the screen shows none. Shown with the button, it is read again at once.
- **Buttons** of a plugin work here: a click presses the button in the session and the tray shows what the plugin made of it. If the panel says something else by then, nothing is pressed and the tray shows the new one. A plug before them says they are a plugin's, not Familiar's. While the session works or a request waits for your answer nothing is pressed, and Familiar says so: a press could answer a question that opens at that moment. Typing into a text field a plugin draws is not possible here yet.
- It needs a screen Familiar can read (Linux and macOS, tested CLI versions) and follows `familiar.streaming.enabled`. Nothing of it is stored.

### Context and auto-compact

The context popover, opened from the context ring, says what 100% of the ring is (your auto-compact window or the model's context) and has **Compact now**.

- **Auto-compact window.** How full the context gets before the CLI compacts by itself. Choose Auto, 200k, 400k, 600k, 1M or your own size (at least 100k). It is saved for the session's model in your user settings, as `/autocompact` does, so the terminal uses it too. A higher scope (environment variable, managed or project settings) wins, and the popover says so. A running session takes the new size with **Apply to this session**.
- **On or off.** The popover says when auto-compact is off and what turns it off. **Turn On** or **Turn Off** is offered only when your user settings decide it; it writes `autoCompactEnabled` there on your click, after a backup.

### When agent view is off

Panel chats run as Claude Code background sessions (agent view). If it is off, **Background** shows a short card with what turns it off. **Turn On Agent View** appears only for your own user settings file, when Familiar can edit it safely. **Keep It Off** is remembered in every window; **Familiar: Set Up Agent View** brings the card back. Meanwhile New Session and Open Claude TUI use Claude TUI in a terminal, and a saved session's chat tab offers **Continue in Claude TUI**. The [README](../README.md#agent-view-background-sessions) lists what still works.

### Settings views of the Familiar panel

Typed alone in the Familiar panel, `/skills`, `/plugin`, `/sandbox`, `/permissions`, `/mcp`, `/config` and `/hooks` open a view of their own instead of the CLI's terminal screen; all but `/hooks` let you change what that screen changes. Nothing is written until you click, and a change that lets code run, widens what runs without a question or takes a check away (turning a plugin or server on or a plugin off, an allow rule, no sandbox) first shows exactly what changes and in which file or command. Approving a project MCP server and turning on sandbox auto-allow happen only in the CLI's own dialog: **Approve** opens the CLI in a new terminal in the folder, which asks you to approve the server, and **Auto-allow** opens `/sandbox` in the session's terminal, where you pick the mode. Changes are offered only in a trusted workspace for a folder inside it; elsewhere the views are read only.

| Command | What you can change | How |
|---|---|---|
| `/skills` | Who sees a personal or project skill: On, Name only, User only, Off | `skillOverrides` in the local settings file |
| `/plugin` | Turn a plugin on or off, uninstall it, install one found by a search of your marketplaces, add or remove a marketplace, reload plugins | `claude plugin ...` (a marketplace that runs an install command is left to the terminal) |
| `/sandbox` | Regular permissions or no sandbox; strict mode. **Auto-allow** opens `/sandbox` in the terminal | `sandbox.*` in the local settings file |
| `/permissions` | Add an allow, ask or deny rule to user, project or local settings; remove one | `permissions.*` in that file |
| `/mcp` | Turn a server on or off, reconnect it, reject a project server, remove it, add an HTTP server. **Approve** opens the CLI in a new terminal in the folder: approve when asked, then `/exit` | `/mcp enable\|disable\|reconnect` typed into the session, the local settings file, `claude mcp remove` and `claude mcp add` |
| `/config` | The CLI's `/config` options with their fixed values | `/config key=value` typed into the session |
| `/hooks` | Nothing: it shows each hook's event, matcher and type by settings file, with **Open** to see or change what it runs there | Your editor |

What stays in the terminal and why: [command-views.md](command-views.md). Secrets (server environment values and headers, tokens in a marketplace address or a rule) are never shown, and characters you cannot see are shown as `<U+XXXX>`. The local settings file is where the CLI keeps it: `.claude/settings.local.json` at the root of the git repository.

### Plan limits and account

- **Usage** (`/usage`, or **Usage** in the command menu) shows each limit of your plan with a meter, the percent used and when it resets, in your local time, extra usage when your plan has it, and the session's own figures. The last answer shows at once with its age and is then read again. The row in the menu shows the last known figure of the limit that applies now.
- **Status** (`/status`) shows who you are signed in as: e-mail, organization, plan, how (subscription login, API key, gateway token with its host, cloud provider) and when the login ends if Claude Code says so.
- Familiar asks Claude Code for both; it reads no token and starts no model turn. Limits are read only while you open the view or press **Refresh**, at most once a minute, never on a timer; one reading can take about 10 seconds.
- Limits need a subscription login (claude.ai) (not an API key, gateway or cloud provider) and Claude Code 2.1.273 or later. Otherwise the view says which of these it is.

### When you change your login

- Familiar notices it when Claude Code's stored login or your user settings change, and reads the model list, the plan limits and the account again; an open **Usage** or **Status** view is drawn again. It reads no token: only the times of the files, the names of the login variables in the settings `env` block, and what `claude auth status` says. On a Mac, where the login is in the Keychain, it looks when you come back to the window, at most once a minute.
- A running session takes a new or changed token, API key, address or account at its next request. It keeps a token, key or address you **removed** from the settings.
- The chat of such a session says **This session still uses the old login**, once after the change or with your next message, which still goes to it, and stays until you press its button or close it. Press **Continue in a copy**: the copy uses the login you have now.
- Claude Code's background service can hand a removed login to the sessions it starts. Familiar prevents that for the sessions it starts or wakes: its own settings files set each removed sign-in variable to an empty value, which Claude Code takes for not set, until you put the variable back. It leaves a variable alone that your organization's managed settings or a trusted session folder's settings set to a value, or that Visual Studio Code was started with. If it cannot write such a file, it says that the session may still use the old login. For sessions you start in a terminal, run `claude daemon stop --any --keep-workers` once. Familiar stops, restarts and removes nothing for this.
- A turn refused for the login offers **Sign in** (`/login` in the session's terminal). When your settings or sign-in change after that, **Retry** sends that message once more.
- What Familiar starts never mixes two logins: when Visual Studio Code was started from a session's shell, the login variables that shell passed on are left out where your settings hold a token, key or address of their own, or held one of those variables before. A token your own shell exports beside only a provider setting stays. To use an exported token with an address in the settings, put the token in the settings too, or start Visual Studio Code outside a session.

### More in the Familiar panel

- **Attach.** Files and pictures; the file open in the editor and your selection show as chips.
- **Choose.** Model and effort from the message box; the task list and the changes count in the header.
- **Wider chat.** **Wide Chat** in the chat's `⋯` menu widens the messages, tables, code, cards and message box from a column of at most 720 px to at most 1080 px; **Full Width** uses the whole panel. One of them is checked at a time, and pressing it again goes back to normal. The choice belongs to the session and is remembered; a session without one follows `familiar.chatWidth`. The line you are reading stays in view.
- **Tables.** A short value (a date, an amount, an id, a short name) stays on one line and longer text wraps. A table that does not fit scrolls sideways in its own box, fading out at the side that has more: use the scrollbar, Shift and the mouse wheel, or Tab to the table and the arrow keys.
- **Code in your messages.** Text between backticks and blocks between ` ``` ` or `~~~` lines show as code, as in a reply. Nothing else you type is formatted, and Copy gives exactly what you typed.
- **Act on text.** Select it for **Copy**, **Quote** or **Side question**. Bookmark replies to find them later.
- **Follow along.** The transcript updates as the session writes, file paths are clickable, and the tab shows a badge when the session needs you. A plan from a session started in the panel arrives as a card: see [Reviewing a plan](#reviewing-a-plan).

### The changes count in the Familiar panel

The panel header shows `+n −m` for the edits the session itself made: the lines its Edit, MultiEdit and Write calls added and removed, counted from the session's transcript. Nothing is read from your folders and no `git` runs, so it works in any folder, with or without a repository, and needs no workspace trust.

- **Counting.** A Write adds every line of its content. An Edit or MultiEdit removes the lines of the text it replaced and adds the lines of the new text, leaving out the lines both share at the start and at the end. The figures are summed per file and over the files, so an edit that is later undone still counts. A call that failed counts nothing.
- **Shown when there are edits.** A session without edits shows no count; the red figure shows only when something was removed.
- **Click.** The count opens Visual Studio Code's multi-file changes view of the session's edits, one tab per session: clicking again closes it and opens it again with the current files. Both sides of each file are rebuilt from the transcript; a file the session created has no left side.
- **Updates.** The count follows the transcript: it is read again soon after new records arrive, and every 5 seconds while the tab is visible.

### Delete and restore

**Delete Session** refuses while the session's process runs in a chat panel of this or another window, or in a terminal: close it there first. A session that runs only as background jobs Familiar can stop needs no separate Stop: one question, **Stop and delete "<title>"?** with the plan (and, when the session is working or has background tasks, what stopping ends), has one button, **Stop and Delete**. Nothing is stopped before you press it. A session Familiar is opening or moving at that moment, or that another window is starting, is refused; Familiar holds the session's start lock until the files have moved, so a background start in another window waits (opening the chat in another window does not take that lock yet). Then Familiar cancels a waiting Dismiss, stops the job and waits until it has ended, lists the sessions again (a listing that began after the stop) and plans again; if the session still runs, a new job of it appeared, or the plan holds a file or folder you were not shown, it stops there, says why and deletes nothing (the job stays stopped). Otherwise it moves the files as below. Delete shows its plan and, after you confirm, moves the transcript, its session folder, the background job folder, the session environment, and its `file-history` and `tasks` folders (when they exist) to `trash/familiar-<UTC stamp>/` inside Claude Code's config folder (`~/.claude`, or `CLAUDE_CONFIG_DIR` if set), together with a `manifest.json`. **Restore Deleted Session…** (`familiar.restoreDeleted`) brings a deleted session back, including those folders. Familiar does not edit the CLI's shared prompt history (`~/.claude/history.jsonl`), so deleted prompts may still appear in the CLI's up-arrow history.

## Settings

Open them with **Familiar: Settings**, or search for `familiar` in Settings.

| Setting | Default | Range / values | What it does |
|---|---|---|---|
| `familiar.archiveAfterDays` | `14` | 0 or more; `0` = never | Days without activity before a background session without a running process moves to Archived |
| `familiar.attachInTerminal.enabled` | `true` | true / false | Offers **Open Claude TUI**; off, the command, its menu entries and every other way to start it are hidden or refused |
| `familiar.officialPanel.enabled` | `false` | true / false | Offers the hand-off to the Claude Code panel (Retry in Chat Panel, Send to Background, the stop-and-continue flow and its pre-filled prompt, and the actions on a chat tab opening or closing); off, they are hidden or refused and Open never attaches a session that panel holds |
| `familiar.keepOnClose` | `true` | true / false | With the hand-off on: closing a Claude Code chat tab continues its session in Background under the same id |
| `familiar.continueOnClose` | `true` | true / false | With the hand-off on: if the assistant was working when the tab closed, continue the interrupted step: Familiar sends one short prompt that says it comes from Familiar and asks to continue where it left off |
| `familiar.autoHandoff` | `true` | true / false | With the hand-off on: when a Claude Code chat tab opens for a background session, stop the background process and let the panel take over (a session that is working, has background tasks running or whose background work Familiar cannot read is kept alive and attached in a terminal instead) |
| `familiar.notify` | `true` | true / false | Show a notice when a background session starts waiting for input. It appears once per wait, in one window (the one you are in, else the one with the session's tab), never while that tab is in front of you. Its button is **Open**, or **Go to Window** when another window has the tab |
| `familiar.pollSeconds` | `5` | 2 or more | Seconds between refreshes while a Familiar view or a chat tab is open. While no session works, `claude agents` runs once a minute and whenever a file of Claude Code changes. |
| `familiar.hiddenPollSeconds` | `30` | 10 or more | Seconds between refreshes otherwise (keeps the badge and notices current) |
| `familiar.claudePath` | empty | path; machine scope | Path of the `claude` CLI. Empty: `~/.local/bin/claude` if it exists, else `claude` on PATH |
| `familiar.otherFolderOpen` | `ask` | `ask`, `currentWindow`, `folderWindow`, `move` | With the hand-off on: what Retry in Chat Panel does for a session of a folder that is not open here: one notification with Open Its Project, Move to This Project and Open Claude TUI, a terminal tab of this window (with the move offer), the window of its folder, or a move into this window's folder that also opens it |
| `familiar.move.addPreviousFolder` | `false` | true / false; user settings only | After a move, add the previous folder to `permissions.additionalDirectories` in the target's `.claude/settings.local.json` (applies to every session of that project) |
| `familiar.background.groupBy` | `folder` | `folder`, `custom` | How Background (and Archived) group their sessions: by folder, or in your own groups |
| `familiar.sortBy` | `nameAsc` | `nameAsc`, `nameDesc`, `timeDesc`, `timeAsc`, `statusAsc`, `statusDesc` | Sort order in every section |
| `familiar.reportIssue.enabled` | `true` | true / false; machine scope | Keeps a short local list of problems and offers **Report Issue**. Off records nothing, deletes the list and hides every report button and command |
| `familiar.digest.enabled` | `true` | true / false | Shows the decision digest in the panel: answer buttons under a reply that ends with a `familiar-digest` block, and the Decisions chip and list; off, such a block is an ordinary code block and the chip is hidden |
| `familiar.streaming.enabled` | `true` | true / false; machine scope | Shows the reply being written in the panel, line by line, while the session works and the panel is visible (Linux and macOS, tested CLI versions), shows the plugin panel from it, and reads the live token count of the working line from the same screen (any version). It only reads the session's screen through one more `claude attach` (about 89 MB, at most two at once), at the size your terminal already has. A line is as long as that terminal is wide, a table is drawn as a table while it grows, and a finished block replaces the preview |
| `familiar.digest.answerMode` | `send` | `send`, `draft`; machine scope | What a click on a digest answer does: `send` sends it at once as your own message with the text shown under the button, `draft` puts the text in the message box. Shift+Click does the other one for that click |
| `familiar.cards.keyAnswers` | `true` | true / false; machine scope | A card answers a request the session is waiting on (no hook request) with one fixed key: allow once only for a one-line shell command, a file read or a web fetch whose request the session names exactly; every other request can only be denied. No key at all, not even Deny, is sent unless the session's screen, read at that moment, shows the dialog of that very request: a shell command, file read, web fetch, new file, plan or single question as drawn by CLI 2.1.348 or 2.1.357 on Linux or macOS. Anything else (another CLI version, Windows, another tool, a line too long for the screen) shows Open terminal. With sub-agents, a key is offered only while exactly one call of the whole session has no result; otherwise the card shows what is open, has no button and offers Open terminal. |
| `familiar.cards.terminalSessions` | `true` | true / false; machine scope | Approval requests of Claude Code sessions started in a terminal of this editor are answered in the panel; one notice says so, once. **Familiar: Stop Approval Cards in Terminals** turns it off |
| `familiar.cards.watchAll` | `false` | true / false; machine scope | Watch all sessions: adds a hook to your user-level Claude Code settings (all projects on this computer; with Remote-SSH, the remote one), so a permission request of any session can be answered in the panel while the session is open there. A copy of the file is saved first, your own hooks stay, project settings are not touched. **Watch all sessions** in the approvals popover adds it at once and says which file changed, with **Undo** and **Show file**; **Familiar: Watch All Sessions** (which other extensions and tasks can run too) and turning this setting on ask first. **Familiar: Stop Watching All Sessions** or turning the setting off removes exactly that hook. The hook does nothing when no Familiar window shows the request within 2 seconds, and after Familiar is uninstalled. Familiar refuses when the editor runs from an AppImage mount, a temporary folder, or a place another user can write. Running sessions normally pick a change up at once; restart one that does not. Not on Windows |
| `familiar.composer.attachOpenFile` | `true` | true / false | Shows the open file as a chip above the message box and names it in the message when you send; the cross leaves it out of that message |
| `familiar.composer.attachSelection` | `true` | true / false | The same for the text selected in the editor: the chip shows the number of lines and the message names that range |
| `familiar.autoCompact` | `true` | `true`, `false` | After a "Prompt is too long" error the CLI did not handle, compact once and queue the failed message again |
| `familiar.contextRing.threshold` | `0` | 0 to 100 | Share of the context window, in percent, from which the context ring shows in the session box |
| `familiar.searchIndexMaxMB` | `64` | 8 to 1024 | Caps the memory the search index may use |
| `familiar.chatWidth` | `normal` | `normal` / `wide` / `full`; user settings only | The width of a session that has no choice of its own: a column of at most 720 px, at most 1080 px, or the whole panel. **Wide Chat** and **Full Width** in a chat's menu choose per session |
| `familiar.chatLineHeight` | `1.4` | 1.2 to 1.8 | Line height of the chat panel's text as a multiple of its font size; the gaps between paragraphs, list items, tool rows, messages and turns follow it, font sizes stay. Open panels follow at once |

## Privacy and data

| Question | Answer |
|---|---|
| When does Familiar access data? | While VS Code runs, on a timer (every `familiar.pollSeconds` while a view or chat tab is open, else every `familiar.hiddenPollSeconds`), and when you act. Reading is automatic. Changes to Claude Code's sessions happen when you ask (rename, archive, stop, move, delete, restore) and, only with `familiar.officialPanel.enabled` on (off by default), without a click: `familiar.keepOnClose` runs `claude --bg` when a chat tab closes, `familiar.autoHandoff` stops and removes the background session when a chat tab opens for it, and after a window reload Familiar recovers chats that closed just before it. |
| What data? | Claude Code's local files on the workspace machine: `~/.claude/projects/**.jsonl` (transcripts, for titles and search) and `~/.claude/jobs/*/state.json` (state), under `~/.claude` or `CLAUDE_CONFIG_DIR` if set. Familiar never uses, stores or sends credentials. From job state files it keeps only status fields. |
| How is it used and stored? | Titles and the search index are kept in memory only, capped by `familiar.searchIndexMaxMB`. Familiar stores its own state locally: groups and archive marks in VS Code global state (and, for at most 60 s, a pending Dismiss: session id, title, job ids, process id, deadline), small request files (`pending/`) and one heartbeat file per window (`windows.json.d/`, process id and timestamps only) in its global storage folder, and in workspace state `familiar.panelSeen` (session id, name, folder, status and process id of this window's chats, to recover them after a reload) and `familiar.removedHere` (session id and deadline of the removals this window made, so only it offers Restore after a reload). Folder aliases are stored in the same global state. Deleted sessions, and the scratch files of removed background jobs, move to the `trash` folder of Claude Code's config folder. Moving a session is Claude Code's own `/cd`: Familiar copies and rewrites nothing. While a background start is made, a small lock file per session (process id, time, a random token) lives in `familiar-locks-<user id>/` in the operating system's temp folder and is removed when the start settles. |
| Where is it sent? | Nowhere by Familiar. No telemetry and no network calls of its own. |
| Personal data? | Transcripts can contain personal data. Familiar does not copy, anonymise or share it; it stays on your machine. |

**One thing to know.** Familiar starts your locally installed `claude` CLI. The CLI sends session content to Anthropic (or the provider you configured) under your own account and terms. With `familiar.officialPanel.enabled` (off by default) and `familiar.continueOnClose` on, Familiar automatically tells a background session to continue when its chat tab closes mid-step, so the CLI may transmit data in the background without a click from you. Turn the setting off to prevent that.

Your use of Claude Code is governed by Anthropic's terms; you install it and sign in to it yourself.

Details: [privacy.md](privacy.md).

## What Familiar runs

Familiar launches these programs and no others:

| Program | Why |
|---|---|
| `claude` CLI (path from `familiar.claudePath`, else `~/.local/bin/claude`, else `claude` on PATH). On Windows an npm `claude.cmd` launcher is run through `node.exe` | Listing, stop, restart, rename, background start |
| Integrated terminals running `claude` | Attach, new sessions without the official extension, agent view |
| Linux: reads `/proc` (no program started) | Which process belongs to which window |
| macOS: `/bin/ps`, read-only | Same |
| Windows: `powershell.exe` with `Get-CimInstance Win32_Process`, read-only | Same |

## Requirements and limitations

- VS Code 1.94 or newer; Linux, macOS and Windows.
- Claude Code CLI with background sessions (`claude agents`, `claude --bg`).
- Works locally and over Remote-SSH and WSL: Familiar runs where the workspace is.
- **Restricted Mode** (untrusted workspace): listing, search and opening in the chat panel work. Familiar still runs the `claude` CLI with your home folder as working folder, never the workspace folder, for the listing, the version check at startup (`claude --version`), Stop, Kill, Dismiss and Delete. Disabled: New Session, New Session in Folder, Open Claude TUI (when on), Send to Background (when on), Rename, Restart, Show Recent Output, Open Agent View, `familiar.keepOnClose`, and requests from other windows.
- **Virtual workspaces** are not supported.
- The Claude Code panel resumes only sessions of the folder open in its window; the Familiar panel opens any folder. See `familiar.otherFolderOpen` and **Move to This Project** for the Claude Code panel.
- Familiar reads `~/.claude/jobs/<id>/state.json`, which Claude Code does not document. If its shape changes, rows fall back to less detail.

## Troubleshooting

| Symptom | Try |
|---|---|
| "Claude Code CLI not found. Install Claude Code or set familiar.claudePath." | Install the CLI, or set `familiar.claudePath` |
| A banner says the chat is open in the Claude Code panel | The Claude Code panel holds the session; use **Continue here**, or close the chat there. When the tab cannot be found, reload that window |
| Claude Code panel refuses a session | Turn on `familiar.officialPanel.enabled`, then run **Retry in Chat Panel**; or turn on `familiar.attachInTerminal.enabled` and use **Open Claude TUI**; for a session of another folder use **Move to This Project** |
| A session left Background | Look for it in Background (a chat-panel row) or under **Chat Panel** in Projects: Claude Code may have resumed it in a chat panel. After **Dismiss**, **Restore** in its notification works for 60 s |
| Nothing under Background | Check that `claude agents` works in a terminal |
| Search uses too much memory | Lower `familiar.searchIndexMaxMB` |

More: [troubleshooting](troubleshooting.md) and [FAQ](faq.md). Ask questions in the Q&A tab of the Marketplace page. Report bugs in [GitHub issues](https://github.com/vibeskoding/familiar-vscode/issues).

## Roadmap

Familiar is two things: the main Familiar app for mobile, [in development](https://github.com/vibeskoding/familiar-mobile), and this extension, its companion for VS Code next to the Claude Code extension. There is no separate core library or web app. Nothing here is released or promised.

## Disclaimer

Familiar is an independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic PBC.
