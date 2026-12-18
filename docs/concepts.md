# Concepts

Describes Familiar 0.1.0.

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

With `familiar.keepOnClose` on, closing a tab continues the session in Background. With `familiar.continueOnClose` on, an interrupted step goes on.

A session of a folder that is not open here is handled by `familiar.otherFolderOpen`: a terminal tab in this window, or the window of that folder.

## Groups

Groups only organise the Background section. Create, rename and delete them from the section title or the context menu. Deleting a group does not delete its sessions. Groups and archive marks live in VS Code global state, shared by every window of that machine.

## Archive

Archived is a quiet shelf. Archiving is manual, or automatic for background sessions without a running process after `familiar.archiveAfterDays` of inactivity (default 90; `0` = never). **Unarchive** returns a session to Background, Ungrouped.

## Trash and restore

**Delete Permanently…** refuses while the session's process runs anywhere: in Background, in a chat panel of this or another window, or in a terminal. Stop or close it first. It then shows its plan, and after you confirm it moves the transcript, the session folder, the background job folder, the session environment, and the `file-history/<session id>/` and `tasks/<session id>/` folders (when they exist) to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude`, or `CLAUDE_CONFIG_DIR`), with a `manifest.json`. **Restore Deleted Session…** (`familiar.restoreDeleted`) reads that manifest and puts the files back. The CLI's shared prompt history (`~/.claude/history.jsonl`) mixes all sessions and is not edited, so deleted prompts may still appear in the CLI's up-arrow history. Nothing is erased by Familiar; empty the trash folder yourself when you are sure.

## Search

Search matches sessions whose title or transcript contains all the words typed. It covers the saved conversations of the folders you have open plus the agent-view sessions of any folder. Transcript means your prompts and the assistant's replies, not tool output. The index is built in the background after start. It is capped by `familiar.searchIndexMaxMB`: the least recently used files leave memory and are read from disk again on the next search, so no session is dropped. A very long session keeps only its newest messages in the index (4 MiB per file).
