# Concepts

How Familiar keeps every session findable, running and safe to clean up. Describes Familiar 2.5.3.

## Sessions

A session is one Claude Code conversation with an id. Its transcript is a `.jsonl` file under `~/.claude/projects/`. Familiar lists these natively as **saved conversations**.

- **Title:** the last custom title, else the AI-generated title, else the first prompt.
- **Last activity:** the modification time of the transcript file.
- **Rename:** **Rename Session** works in every state. While the session waits for your answer, the new name shows at once and is applied after you answer.
- **The session you are in:** the sidebar selects its row, as the Explorer selects the file you edit, and writes it in orange.
- **Fork:** **Fork** in the chat's **⋯** menu, or **Fork Session** in the sidebar's right-click menu, copies the conversation into a new session named `Fork of <title>`. The original is only read. Both work on the same files.

## Where a session can live

| Place | What it is | How you get there |
|---|---|---|
| Saved | A transcript with no process | Any conversation in Projects |
| Familiar panel | A tab that shows a session and sends what you type | Click a session; **New Session** |
| Claude Code panel | A session open in the Claude Code chat panel | Open it there |
| Background | A session of the agent view (`claude agents`) with or without a running process | **New Session**; with `familiar.officialPanel.enabled` on, closing a Claude Code chat tab or **Send to Background** |
| Archived | A background session set aside | **Archive**, or idle past `familiar.archiveAfterDays` |
| Trash | Deleted files under `trash/` in Claude Code's config folder (`~/.claude` by default) | **Delete Session…** |

## States and bullets

Colour is the status; the shape says where the folder lies and whether the conversation was forked. See the [bullet legend](guide.md#bullet-legend). A conversation you stopped with Esc shows `interrupted`, not `failed`. Rewind in the chat panel (or a fork) copies the conversation into a new session id and leaves the original as a separate saved conversation: Familiar finds the link in the new transcript (`forkedFrom`) and shows the original in grey (archived) with `rewound`, never as failed; the newer one has the forked shape; an original you kept using after the fork is not marked.

## Permission modes

The mode button under the message box says how much a session may do without asking: **Ask first**, **Edit freely**, **Plan only**, **Auto** or **Bypass**. **Bypass** can be picked only in a session that was started with it. A switch happens at once; Familiar asks first only where it can end in Bypass. See [permission mode](guide.md#permission-mode).

## Sorting by status

**Sort Sessions…** by status puts them in this order: needs input, running, killed, done, idle, archived. Sessions with the same status are sorted by name.

## Chat panel versus background

The Familiar panel is a view onto a session: closing its tab does not stop the session. The rest of this section is about the Claude Code panel. Stopping, handing over and continuing sessions for that panel happens only with `familiar.officialPanel.enabled` on (off by default).

The Claude Code chat panel is tied to a VS Code window: when the tab closes, the process would normally end. A background session is hosted by Claude Code's supervisor, so it survives. The panel cannot open a session that is running in the background, so opening an idle one stops its background process first and reopens it under the same id (`familiar.autoHandoff` does the same when a chat tab opens for a background session). A session that is working, or still has background agents or shell commands running, is not stopped: stopping ends them and they are not restored. Familiar reads the end of the transcript (the last 4 MiB) to count those tasks, keeps the session alive, attaches it in a terminal and tells you; **Stop and open in panel** in the notification is the explicit way to stop it, and the panel then opens with a "continue" message pre-filled in its prompt box (the documented `prompt` parameter of the panel's open URL; it is never sent for you). Only tasks started by the session's current process count: stopping a process kills its tasks without a finish record, so Familiar ignores a task launched before the current process started (the process start time comes from the agent view, with 2 seconds of tolerance). A count that cannot be read counts as none for an idle session, and when the start time or a task's launch time is unknown the task still counts. A task of the current process that died alone, without a finish record, still counts, so such a session needs that explicit stop.

With `familiar.keepOnClose` on, closing a tab continues the session in Background. With `familiar.continueOnClose` on, an interrupted step goes on. Before it starts the background process, Familiar takes a lock for the session in the operating system's temp folder (`familiar-locks/<session id>`), so a second extension host that reacts to the same close does not start a second copy. A lock older than 60 seconds is treated as left behind and replaced. A background job that the listing shows as working or blocked counts as running even when it reports no process id.

Claude Code can also move a session from Background into a chat panel on its own. The row stays in Background as a chat-panel row (panel menu only: a second process on the same conversation would fork it) and the session is also under **Chat Panel** in Projects. Familiar shows a notice once only when the move stopped background agents or shell commands, since the row does not show that. When the chat tab closes, `familiar.keepOnClose` turns the same row into a background job.

**Dismiss** is a deferred removal: the row is hidden at once and `claude rm` runs after 60 s unless you press **Restore** in the notification. `claude rm` ends a running job, and it removes a worktree Claude created for the job when that is safe (it keeps it when there are uncommitted changes; [Claude Code docs, agent view](https://code.claude.com/docs/en/agent-view), read 2026-12-19). A job created afterwards could bring neither back, so nothing is removed before the window ends. Pending removals are kept in VS Code global state with their deadline, so a window reload loses none of them (only the window that made one offers Restore again). Using the session anywhere in Familiar meanwhile (a click, Open, Attach, a needs-input notice, a move, drop or batch move, Rename, Restart, Delete) cancels its removal in every window; use outside Familiar is only caught by a fresh check just before `claude rm` runs, which sees what `claude agents` lists: a chat panel on the session, or its job running as another live process (restarted or resumed), keeps it; a job whose process simply ended is still removed, and a `claude attach` or `claude --resume` in a terminal outside Familiar is not seen. One window runs the removal (the session's lock), from your home folder, and one that is overdue by more than 60 s at the next start is not run at all. Before every `claude rm` Familiar runs (Dismiss, Remove All, the panel's Dismiss Background, and its own tidy-ups after a hand-off or a move), it moves the job's scratch files (`jobs/<id>/tmp/`, which `claude rm` would erase) to Familiar's trash, where **Restore Deleted Session…** lists them as "<name> (scratch files of job <id>)" and puts them back in `jobs/<id>/tmp/`; an empty or missing `tmp/` makes no trash entry. If they cannot be moved, the job is not removed and the reason is shown; if `claude rm` then fails or keeps the job, they go back where they were.

A click opens a session of any folder in the Familiar panel. With `familiar.officialPanel.enabled` on, **Retry in Chat Panel** for a session of a folder that is not open here is handled by `familiar.otherFolderOpen`: by default (`ask`) nothing starts and one notification asks with three buttons, **Open Its Project** first (the primary one), **Move to This Project** and **Open in Terminal**; closing it, or no answer within 60 seconds, changes nothing; `currentWindow` opens a terminal tab in this window and offers the moves; `folderWindow` opens the window of that folder; `move` moves it into this window's folder and opens it. Familiar never opens a modal dialog: every question is a VS Code notification.

## Moving a session to a folder

The chat panel only resumes a session whose project folder is the folder open in its window. **Move to This Project** (right-click a session of another folder, or the Open question, or `familiar.otherFolderOpen` = `move`), **Change Directory** and drag and drop (drop session rows on a folder, or on a session row of that folder) bring a session to the folder you mean. The move is Claude Code's own `/cd` command, which keeps the conversation and the session id:

1. Familiar refuses while the session is open in a chat panel (here or in another window) or runs in a terminal. An idle running background session, including one the listing shows as blocked without a process id, is stopped first, after you confirm: a session whose process is still alive would be forked under a new id. A session that is working or has background tasks running is skipped and counted instead, and the folder must be an existing real directory (its real path, symlinks resolved, is what `/cd` gets; a path with line breaks, control or bidirectional characters is refused).
2. It runs `claude --resume <id> --bg -- "/cd <folder>"` in the session's folder and waits (at most 20 seconds) until Claude Code lists the session in the new folder.
3. A session that was not a background job goes back to being a saved conversation (Familiar removes the job `/cd` created). Familiar gives its own tidy-ups `claude rm` only a job whose state says it has no worktree of its own, because it cannot tell whether deleting that worktree is safe (`claude rm` removes a worktree Claude created for the job when that is safe): any other job, old or created by the move, stays in Background (stopped) and the move says so. A folder that waits for trust approval is left to you: attach to the session and approve.
4. A move only moves: the commands, a drop and a batch never open the session. Only **Move to This Project** chosen in the Open question, and `familiar.otherFolderOpen` = `move`, open the moved session in the chat panel.

A drop or a batch asks once, naming the count, the source folders and the target; skips what cannot move (open in a chat panel or a terminal) and says how many; moves at most four at a time; and refreshes once, after the moves have settled: the agents listing is read afresh and the Projects scan runs again, so the session shows under its new folder without a manual Refresh (a saved session stays saved, a running background session stays in Background). In `custom` grouping mode a drop on a group assigns the group instead of moving.

## Groups

Background and Archived group their sessions by **folder** (`familiar.background.groupBy` = `folder`, the default): the folder of this window first, then the other folders, ordered by the view's sort; the group without a folder, **Unknown folder**, is last. A session's project root is the deepest folder of this window that contains it, else the nearest ancestor with a `.git` entry, else the folder itself. A group shows its count and its parent folder (home as `~`, long paths shortened), and a session below the root shows its sub-folder first. **Rename Alias…** gives a folder (also in Projects) a label of your own; the path stays in the tooltip. Aliases live in VS Code global state, shared by every window.

Switch to your own groups with the button in the Background title (`custom`): create, rename and delete them from the title or the context menu, and move sessions with **Move to Group**. Deleting a group does not delete its sessions. Sessions in no group sit under **Ungrouped**; while you have no group at all, Background lists the sessions directly. If you made groups before this version, Familiar keeps showing them. Groups, aliases and archive marks live in VS Code global state, shared by every window of that machine.

On a folder group, **Stop All Sessions**, **Kill All Sessions…**, **Archive All Sessions**, **Unarchive All Sessions**, **Dismiss All**, **Delete All Sessions…**, **Move All to This Project** and **Move All to Folder…** apply to the sessions in the group they make sense for and skip the rest with a count. A Projects folder has the same actions except Unarchive All and Move All to This Project, for its sessions and those of the folders below it. A custom group of Background has Stop All, Kill All and Delete All. **Delete All** stops the running background jobs first, after one question that says how many. They never touch the folder on disk: Delete moves only the conversations and their job folders to the trash; it never runs `claude rm`. **Dismiss All** runs `claude rm` and keeps each job's `tmp/` files in the trash first. **Stop All** and **Move All** also skip a session that is working or has background tasks running; **Kill All** lists that work in its one confirmation.

## Archive

Archived is a quiet shelf. Archiving is manual, or automatic for background sessions without a running process after `familiar.archiveAfterDays` of inactivity (default 14; `0` = never). **Unarchive** returns a session to Background, Ungrouped.

## Trash and restore

**Delete Session…** refuses while the session's process runs in a chat panel of this or another window, or in a terminal: close it there first. A session that runs only as background jobs is stopped by the same question (**Stop and Delete**, the plan and what stopping ends are in it), then listed and planned again; if anything changed meanwhile it deletes nothing and says why. It shows its plan, and after you confirm it moves the transcript, the session folder, the background job folder, the session environment, and the `file-history/<session id>/` and `tasks/<session id>/` folders (when they exist) to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude`, or `CLAUDE_CONFIG_DIR`), with a `manifest.json`. **Restore Deleted Session…** (`familiar.restoreDeleted`) reads that manifest and puts the files back. The CLI's shared prompt history (`~/.claude/history.jsonl`) mixes all sessions and is not edited, so deleted prompts may still appear in the CLI's up-arrow history. Nothing is erased by Familiar; empty the trash folder yourself when you are sure.

## Search

Search matches sessions whose title or transcript contains all the words typed. It covers the saved conversations of the folders you have open plus the agent-view sessions of any folder. Transcript means your prompts and the assistant's replies, not tool output. The index is built in the background after start. It is capped by `familiar.searchIndexMaxMB`: the least recently used files leave memory and are read from disk again on the next search, so no session is dropped. A very long session keeps only its newest messages in the index (4 MiB per file).
