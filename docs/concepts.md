# Concepts

Describes Familiar 0.1.1.

## Sessions

A session is one Claude Code conversation with an id. Its transcript is a `.jsonl` file under `~/.claude/projects/`. Familiar lists these natively as **saved conversations**.

- **Title:** the last custom title, else the AI-generated title, else the first prompt.
- **Last activity:** the modification time of the transcript file.

## Where a session can live

| Place | What it is | How you get there |
|---|---|---|
| Saved | A transcript with no process | Any conversation in Projects |
| Chat panel | A session open in the Claude Code chat panel | Click a session |
| Background | A session of the agent view (`claude agents`) with or without a running process | Close a chat tab; **Send to Background**; **New Session** via the CLI |
| Archived | A background session set aside | **Archive**, or idle past `familiar.archiveAfterDays` |
| Trash | Deleted files under `trash/` in Claude Code's config folder (`~/.claude` by default) | **Delete Permanently…** |

## States and bullets

Colour is the state; the shape says whether a process exists. See the [bullet legend](../README.md#bullet-legend). A session whose folder is not open in this window is bright orange; one whose folder contains this window's folder is purple.

## Chat panel versus background

The chat panel is tied to a VS Code window: when the tab closes, the process would normally end. A background session is hosted by Claude Code's supervisor, so it survives. The panel cannot open a session that is running in the background, so opening one stops its background process first and reopens it under the same id (`familiar.autoHandoff` does the same when a chat tab opens for a background session; a working session asks first).

With `familiar.keepOnClose` on, closing a tab continues the session in Background. With `familiar.continueOnClose` on, an interrupted step goes on. Before it starts the background process, Familiar takes a lock for the session in the operating system's temp folder (`familiar-locks/<session id>`), so a second extension host that reacts to the same close does not start a second copy. A lock older than 60 seconds is treated as left behind and replaced. A background job that the listing shows as working or blocked counts as running even when it reports no process id.

Claude Code can also move a session from Background into a chat panel on its own. Familiar then shows a notice once, because the row leaves Background; the session is under **Open in Chat** in Projects.

A session of a folder that is not open here is handled by `familiar.otherFolderOpen`: a terminal tab in this window, the window of that folder, or **Move to This Folder** (`move`).

## Move to This Folder

The chat panel only resumes a session whose project folder is the folder open in its window. **Move to This Folder** (right-click a session of another folder, or `familiar.otherFolderOpen` = `move`) brings the session over:

1. It refuses while the session is open in a chat panel (here or in another window) or runs in a terminal. A running background session is stopped first, after you confirm.
2. It streams the transcript, line by line, into the project folder of this window's folder (`projects/<folder path with every non-alphanumeric character as "-">/<session id>.jsonl`), changing only the top-level `cwd` of each record: the old folder, or a subfolder of it, becomes this folder; any other value, and any line that is not JSON, stays as it was. A copy of the session's side folder (sub-agent and tool-result files) follows. The file keeps its modification time, so the session keeps its place by last activity.
3. It never replaces anything: when this folder already has that session, nothing changes. Only after the new copy is complete does the original move to Familiar's trash (**Restore Deleted Session…** brings it back), and the agent-view row, if any, is removed.
4. It opens the session in the chat panel under the same id; a terminal tab takes over when the panel refuses it.

With several folders open, it asks which one to move into.

## Groups

Groups only organise the Background section. Create, rename and delete them from the section title or the context menu. Deleting a group does not delete its sessions. Groups and archive marks live in VS Code global state, shared by every window of that machine.

## Archive

Archived is a quiet shelf. Archiving is manual, or automatic for background sessions without a running process after `familiar.archiveAfterDays` of inactivity (default 14; `0` = never). **Unarchive** returns a session to Background, Ungrouped.

## Trash and restore

**Delete Permanently…** refuses while the session's process runs anywhere: in Background, in a chat panel of this or another window, or in a terminal. Stop or close it first. It then shows its plan, and after you confirm it moves the transcript, the session folder, the background job folder, the session environment, and the `file-history/<session id>/` and `tasks/<session id>/` folders (when they exist) to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude`, or `CLAUDE_CONFIG_DIR`), with a `manifest.json`. **Restore Deleted Session…** (`familiar.restoreDeleted`) reads that manifest and puts the files back. The CLI's shared prompt history (`~/.claude/history.jsonl`) mixes all sessions and is not edited, so deleted prompts may still appear in the CLI's up-arrow history. Nothing is erased by Familiar; empty the trash folder yourself when you are sure.

## Search

Search matches sessions whose title or transcript contains all the words typed. It covers the saved conversations of the folders you have open plus the agent-view sessions of any folder. Transcript means your prompts and the assistant's replies, not tool output. The index is built in the background after start. It is capped by `familiar.searchIndexMaxMB`: the least recently used files leave memory and are read from disk again on the next search, so no session is dropped. A very long session keeps only its newest messages in the index (4 MiB per file).
