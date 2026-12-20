# Getting started

This tutorial takes about 10 minutes. You will start a session, close its tab, watch it keep working, find it again and delete and restore one safely. It describes Familiar 0.1.1.

## Before you begin

- VS Code 1.94 or newer.
- The Claude Code CLI, signed in, with background sessions. Check in a terminal: `claude agents` should open the agent view.
- A folder open in VS Code.
- Optional: the official Claude Code VS Code extension. Without it, sessions open in a terminal.

## 1. Open the sidebar

Click the **Familiar** icon in the activity bar. You see **Projects**, **Background** and **Archived**. If the folder has no conversations yet, Projects offers **New Session** buttons.

## 2. Start a session

In **Projects**, click **New Session** (the toolbar button is called "New Session (This Project)"). The session opens in the chat panel. Give it a task that takes a minute, for example asking it to summarise the files in the folder.

## 3. Close the tab

Close the chat tab while it works. Within a few seconds (`familiar.pollSeconds`, default 5) the session appears under **Background** with a spinning blue bullet. It keeps working. With `familiar.continueOnClose` on (default), a step interrupted by closing the tab goes on.

## 4. Come back

Click the session in **Background**. Familiar stops the background process, reopens the session under the same id in the chat panel and removes its background row. If it needed input, a notice with an **Open** button appeared earlier (`familiar.notify`).

## 5. Search

Run **Familiar: Search Sessions…** from the Command Palette and type two words you used. Matching sessions appear with up to 5 sentences each. Click one to open it. Run **Familiar: Clear Search** to return.

## 6. Organise

In **Background**, click the new-group icon, name a group, then right-click a session and choose **Move to Group…**. Right-click and choose **Archive** to move a session to **Archived**; **Unarchive** brings it back.

## 7. Delete and restore

Right-click a saved conversation, choose **Delete Permanently…** and read the plan. If the session runs as a background job, the question is **Stop and Delete** and Familiar stops it for you; one open in a chat panel or a terminal is refused, so close it there first. Confirm. The files move to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude` by default). Then run **Familiar: Restore Deleted Session…** and pick it to bring it back.

## Next

[Concepts](concepts.md), [Troubleshooting](troubleshooting.md), [Settings](../README.md#settings).
