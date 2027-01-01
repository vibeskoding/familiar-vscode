# Troubleshooting

Get back to work fast: find the symptom, follow the steps. Describes Familiar 2.5.3.

## The `claude` CLI is not found

Familiar shows "Claude Code CLI not found. Install Claude Code or set familiar.claudePath."

1. In a terminal on the machine that runs the workspace, run `claude --version`.
2. If that fails, install the Claude Code CLI.
3. If it works, but VS Code does not find it, set `familiar.claudePath` to its full path. Empty means `~/.local/bin/claude` if it exists, else `claude` on PATH. The setting has machine scope.
4. Run **Familiar: Refresh**.

## Nothing under Background

If the section shows a card that says agent view is off, follow the card: see [when agent view is off](guide.md#when-agent-view-is-off). If you chose **Keep It Off**, run **Familiar: Set Up Agent View**.

Otherwise, run `claude agents` in a terminal. If it fails or shows nothing, the CLI has no background sessions or does not support them. Familiar needs `claude agents` and `claude --bg`.

## No approval or plan card

A request ran, was refused or a plan went ahead, and no card showed. Check in this order:

1. **Mode.** The mode button under the message box. **Edit freely**, **Auto** and **Bypass** let some or all tools run without a question.
2. **Rules.** Type `/permissions` in the chat. An allow rule lets a request run without a question.
3. **Your hooks.** Type `/hooks` in the chat and look for the events `PreToolUse` and `PermissionRequest`. The matcher says which tools each covers; `ExitPlanMode` is the approval of a plan. **Open** shows what the hook runs. A hook that allows or denies answers before you are asked, so no card shows. The view lists hooks from settings files; also type `/hooks` in a terminal session to see the rest, such as hooks of plugins. Familiar's own hook (from **Watch all sessions**) does not answer by itself. The mode menu also says **A hook on this computer answers requests for you** once such a hook has allowed a request in the current mode.
4. **Watching.** Click the shield button in the panel header. It says whether this session is watched and why not.
5. **Platform.** On Windows, answer in the session's terminal. Cards for terminal sessions need Claude Code CLI 2.1.280 or later.

## Ctrl+Shift+T does not open a terminal

The key works in a Familiar chat tab, with focus outside the sidebar, panel and terminal. Check that `familiar.attachInTerminal.enabled` is on. A notice says why when Familiar cannot open it: a new chat that has not started, a session open somewhere else, or Restricted Mode.

## Fork is dimmed or fails

Fork needs a saved conversation (send a message first), a trusted workspace and the session's folder open in this window. If it fails or takes longer than 120 s, the notice says so; look in Projects for a `Fork of <title>` before you try again.

## Messages rewound in the terminal still show in the chat

Claude Code writes nothing down when you rewind, so Familiar reads it from the session's screen. That works for a background session on Linux or macOS with a verified CLI version. In a session that runs directly in a terminal, on Windows, or when the screen does not say clearly what was rewound, the messages leave the chat with your next message.

## Rewind, card buttons or the live reply are off

With a Claude Code CLI version that Familiar has not verified, a notice says once per version which features are off: Rewind, the card buttons that type into a waiting session, and the line-by-line reply (Linux and macOS). The CLI updates itself, so check `claude --version` against [SUPPORT.md](../SUPPORT.md#what-is-supported). Use **Open in Terminal** meanwhile.

## No "needs input" notice in this window

One notice appears per wait, in one window only: the window you are in, else the one with the session's tab. None appears while the session's tab is in front of you. Check that `familiar.notify` is on.

## Esc does not stop the turn

An open popover closes first: press **Esc** again. A turn the panel cannot stop (the session is open in another window or terminal, or does not run in the background) says so: stop it where it runs.

## The context popover's window has no effect

Auto-compact may be off, or a higher scope (environment variable, managed or project settings) may win; the popover says which. A running session takes a new size only with **Apply to this session**.

## The Claude Code panel refuses a session

That panel only resumes sessions of the folder open in its window, and cannot open a running session. The quickest way out is to click the session: the Familiar panel opens any folder.

To keep using the Claude Code panel:

- Turn on `familiar.officialPanel.enabled`, then run **Familiar: Retry in Chat Panel** from the session's context menu (it shows once that panel has refused the session).
- Or use **Open in Terminal**.
- For a session of another folder, use **Move to This Project**, or set `familiar.otherFolderOpen` to `folderWindow` to open that folder's window.

## "already runs" when I open a chat in the chat panel or a terminal

Open in Familiar's own panel never says this: a session held by a terminal or another program opens read-only. The notice comes from **Retry in Chat Panel** and **Open in Terminal**.

`"<name>" already runs (pid N) in a terminal or in a window Familiar cannot identify, so it is not opened a second time`: the chat has a live process that is not in this window's chat panel and not in a window Familiar recognises. A second process on the same conversation would fork it, so Familiar starts nothing.

- Focus the window or terminal that runs it (a `claude` in a terminal, or a Visual Studio Code window where Familiar is off, or is a different profile or product).
- Or stop it there first (exit the terminal session, or close the chat tab), then open it from Familiar. The row follows on the next refresh.
- The warning `Familiar cannot record that this window is running (ENOSTARTKEY)` means Familiar could not read its own process in the process list, not that the storage folder is unwritable: reload the window, and if it comes back, report it with **Familiar: Copy Diagnostics**.
- Familiar recognises another window only through a small heartbeat file that each window's Familiar writes (or an extension-host process that says `--type=extensionHost`, which Visual Studio Code 1.151.1 desktop does not have). If a warning says Familiar cannot record that this window is running, fix the permissions of Familiar's storage folder for this window; until then other windows cannot see this window's chats.

## A move refuses or fails

- "is open in a chat panel": close the chat tab of that session in this or the other window, then move it.
- "is running in a terminal": close the terminal session, then move it.
- A running background session asks before it is stopped; declining leaves it as it was. A session that is working or still has background tasks running is not stopped by a click, Move or Stop All: it stays alive (attached in a terminal) and is skipped and counted.
- "is waiting for you to approve the folder": Claude Code asks to trust the new folder. Use **Open in Terminal** and approve.
- "/cd failed": Claude Code refused (for example the target already has that session). Its message is shown; nothing was changed.
- "did not move within 20 s": Claude Code did not list the session in the new folder in time. Check `claude agents` in a terminal.

## A session left Background

Claude Code can stop a background session and resume it in a chat panel on its own. The row stays in Background as a chat-panel row, and the session is also under **Chat Panel** in Projects, in this window or in another one. If the move ended background agents or shell commands, Familiar says so once: `"<name>" is now open in the chat panel of this window; 2 background tasks it was running were stopped`.

## I removed a session from Background by mistake

Press **Restore** in the notification `Removed "<title>" from Background.`; it works for 60 s and nothing was deleted before then. After that the job is removed; the conversation is still in Projects (and `claude --resume`).

## Delete refuses

The session's process runs in a chat panel of this or another window, or in a terminal: close it there, then delete again. A session that runs only as a background job needs no separate Stop; the question's button is **Stop and Delete**.

## Remote-SSH and WSL

Familiar runs where the workspace is. The CLI, its login and `~/.claude` must exist on that machine (the remote host or the WSL distribution), not on your local one. Install and sign in to Claude Code there. Sessions of the local machine are not shown in a remote window.

## A transcript is not read

Familiar reads only regular transcript files, and does not follow a link for the transcript file itself: a `<session id>.jsonl` that is a symbolic link, a FIFO or a device is skipped (the session shows less detail, and Familiar will not stop it on the strength of that file). Symbolic links on the way, such as a symlinked `projects` folder or project folder, are fine.

## Windows

- Familiar looks for `claude.exe` first, then `claude.cmd`. An npm `claude.cmd` launcher is run through `node.exe`; a `.bat` launcher is refused. If the launcher cannot be run, install the native `claude.exe` or set `familiar.claudePath` to a `.exe`.
- If the CLI is not on PATH, set `familiar.claudePath` to its full path. `where claude` in a terminal prints it.
- Claude Code's folder is `%USERPROFILE%\.claude`, or `CLAUDE_CONFIG_DIR` if set.
- Familiar finds which process belongs to which window with Windows PowerShell (`Get-CimInstance Win32_Process`, read-only).
- The Windows code paths are covered by unit tests; no manual Windows run is recorded yet.

## Restricted Mode

In an untrusted workspace, listing, search and opening in the chat panel work. Familiar still runs the `claude` CLI, with your home folder as working folder, for the listing, the version check at startup (`claude --version`), Stop, Kill, Dismiss and Delete. Disabled: New Session, New Session in Folder, Open in Terminal, Send to Background, Rename, Restart, Show Recent Output, Open Agent View, `familiar.keepOnClose` and requests from other windows. `familiar.claudePath` is not applied from workspace settings. Trust the workspace (Manage Workspace Trust) to enable everything.

## Search uses too much memory

Lower `familiar.searchIndexMaxMB` (default 64, range 8 to 1024). It applies at once; you do not need to reload. Familiar then keeps fewer files in memory, least recently used first, and reads them from disk again when you search, so search is slower but no session is left out. A very long session keeps only its newest messages in the index (4 MiB per file).

## A row shows less detail than expected

Familiar reads `~/.claude/jobs/<id>/state.json`, which Claude Code does not document. If its shape changes, rows fall back. Report it with your Claude Code version.

## Report a problem

**Familiar: Report Issue** opens a dialog with the problems Familiar recorded on this machine (cause and effect only, the
last 7 days at most), your optional notes and screenshots, and a preview. **Open GitHub issue** opens the prefilled page;
you submit it yourself. A report too long for a link is put on your clipboard: paste it into the issue. Screenshots are
not uploaded by the link: Familiar saves them to a folder, and you drag them into the issue. In a remote window that folder
is on the remote machine, and the dialog shows its path. Set `familiar.reportIssue.enabled` to `false` to switch
recording and every report button off.

## Still stuck

Run **Familiar: Copy Diagnostics** (it works in Restricted Mode too), then open an issue with the bug template: https://github.com/vibeskoding/familiar-vscode/issues/new/choose, and paste the text where the form asks for it. Remove private text from anything else you paste.
