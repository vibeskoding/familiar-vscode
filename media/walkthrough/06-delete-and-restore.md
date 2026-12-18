## Delete safely, restore any time

**Delete Permanently…** (right-click a session) refuses while the session's process runs anywhere: in Background, in a chat panel or in a terminal. Stop or close it first. Then it shows what it will move.

It does not erase anything. The transcript, its session folder, the background job folder, the session environment, and its file history and tasks move to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude` by default), with a `manifest.json`.

Prompts may still appear in the CLI's up-arrow history, which Familiar does not edit.

Changed your mind? Bring it back:

[Restore Deleted Session…](command:familiar.restoreDeleted)
