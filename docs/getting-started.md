# Getting started

In about 10 minutes you will run a session from Familiar's chat panel, close its tab while it works, find it again, and delete and restore one safely. This tutorial describes Familiar 2.5.3.

## Before you begin

- Visual Studio Code 1.94 or newer.
- The Claude Code CLI, signed in, with background sessions. Check in a terminal: `claude agents` should open the agent view. If it is off, the **Background** section says why; see [when agent view is off](guide.md#when-agent-view-is-off).
- A folder open in Visual Studio Code.
- The official Claude Code extension is not needed.

## 1. Open the sidebar

Click the **Familiar** icon in the activity bar. You see **Projects**, **Background** and **Archived**. If the folder has no conversations yet, Projects offers **New Session** buttons.

## 2. Start a session

In **Projects**, click **New Session** (the toolbar button is called "New Session (This Project)"). A new tab of the Familiar panel opens.

Before you type, look at the mode button under the message box. Pick **Plan only** if you want to see a plan before anything changes; **Shift+Tab** steps through the modes.

Then give it a task that takes a minute, for example asking it to summarise the files in the folder.

## 3. Close the tab

Close the tab while it works. The session keeps running and stays listed under **Background** with a full orange dot.

## 4. Come back

Click the session in **Background**. It opens in the Familiar panel again; a running session is not stopped or restarted by a click. Its row in the sidebar is selected, so you can see where you are.

When a background session needs input, its dot turns yellow and one notice appears (`familiar.notify`), once per wait and in one window only: the window you are in, else the window that has the session's tab. **Open** shows the tab the session already has; when that tab is in another window, the notice says so and **Go to Window** asks that window to show it. No notice appears while the session's tab is in front of you.

## 5. Try another direction, or use the terminal

- Open the **⋯** menu of the chat and choose **Fork**. A copy of the conversation opens in a new tab, and the original is not changed.
- Press **Ctrl+Shift+T** (**Cmd+Shift+T** on a Mac) to open the session of this chat in a terminal. The chat stays open.

## 6. Search

Run **Familiar: Search Sessions…** from the Command Palette and type two words you used. Matching sessions appear with up to 5 sentences each. Click one to open it. Run **Familiar: Clear Search** to return.

## 7. Organise

In **Background**, switch to your own groups with the button in the section title, click the new-group icon and name a group. Right-click a session and choose **Move to Group**. Right-click and choose **Archive** to move a session to **Archived**; **Unarchive** brings it back.

## 8. Delete and restore

Right-click a saved conversation, choose **Delete Session** and read the plan. If the session runs as a background job, the question is **Stop and Delete** and Familiar stops it for you; one open in a chat panel or a terminal is refused, so close it there first. Confirm. The files move to `trash/familiar-<UTC stamp>/` in Claude Code's config folder (`~/.claude` by default). Then run **Familiar: Restore Deleted Session…** and pick it to bring it back.

## Next

[Concepts](concepts.md), [Troubleshooting](troubleshooting.md), [Settings](guide.md#settings).
