# Troubleshooting

Describes Familiar 0.1.0. Items marked **[UNVERIFIED]** have not been checked on that platform.

## The `claude` CLI is not found

Familiar shows a message when it cannot start the CLI.

1. In a terminal on the machine that runs the workspace, run `claude --version`.
2. If that fails, install the Claude Code CLI.
3. If it works, but VS Code does not find it, set `familiar.claudePath` to its full path. Empty means `~/.local/bin/claude` if it exists, else `claude` on PATH. The setting has machine scope.
4. Run **Familiar: Refresh**.

## Nothing under Background

Run `claude agents` in a terminal. If it fails or shows nothing, the CLI has no background sessions or does not support them. Familiar needs `claude agents` and `claude --bg`.

## The chat panel refuses a session

The panel only resumes sessions of the folder open in its window, and cannot open a running session.

- Run **Familiar: Open in Chat Panel (retry)** from the session's context menu.
- Or use **Attach to Terminal**.
- For a session of another folder, set `familiar.otherFolderOpen` to `folderWindow` to open that folder's window.

## Remote-SSH and WSL

Familiar runs where the workspace is. The CLI, its login and `~/.claude` must exist on that machine (the remote host or the WSL distribution), not on your local one. Install and sign in to Claude Code there. Sessions of the local machine are not shown in a remote window.

## Windows

- Set `familiar.claudePath` to the full path of the CLI if it is not on PATH. `where claude` in a terminal prints the path. **[UNVERIFIED]** on Windows.
- `~/.claude` is `%USERPROFILE%\.claude`, or `CLAUDE_CONFIG_DIR` if set. **[UNVERIFIED]**
- Process lookup for window ownership is limited on Windows, so some rows may show less detail. **[UNVERIFIED]**

## Restricted Mode

In an untrusted workspace, listing, search and opening in the chat panel work. Commands that start the CLI or a terminal are disabled, and `familiar.claudePath` is not applied from workspace settings. Trust the workspace (Manage Workspace Trust) to enable them.

## Search uses too much memory

Lower `familiar.searchIndexMaxMB` (default 64, range 8 to 1024) and reload the window. A lower cap may leave older sessions out of search results. **[UNVERIFIED]** how the cap treats sessions beyond it; confirm in the source before release.

## A row shows less detail than expected

Familiar reads `~/.claude/jobs/<id>/state.json`, which Claude Code does not document. If its shape changes, rows fall back. Report it with your Claude Code version.

## Still stuck

Open an issue with the bug template: https://github.com/vibeskoding/familiar-vscode/issues/new/choose. Remove private text from anything you paste.
