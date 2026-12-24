## Delete safely, restore any time

Clean up without worry: **Delete Session…** moves files to a trash. It erases nothing.

Right-click a session. Delete shows what it will move and asks first. A session that runs as a background job is stopped by the same question (**Stop and Delete**); one open in a chat panel or a terminal is refused, so close it there first.

The transcript, its session folder, the background job folder, the session environment, and its file history and tasks move to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude` by default), with a `manifest.json`. Prompts may still appear in the CLI's up-arrow history, which Familiar does not edit.

Changed your mind? Bring it back:

[Restore Deleted Session…](command:familiar.restoreDeleted)
