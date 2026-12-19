# Changelog

All notable changes to Familiar are documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2026-12-19

### Added

- **Move to This Folder** (`familiar.moveHere`, in the session context menu and the Command Palette) for a session whose folder is not exactly a folder of this window. It copies the transcript into this folder's project with the top-level `cwd` of each record updated (the old folder or a subfolder becomes this folder; every other byte stays), copies the session's side folder, moves the original to Familiar's trash (restorable with **Restore Deleted Session…**), removes the agent-view row and opens the session in this window's chat panel under the same id. It refuses while the session is open in a chat panel of any window and asks before it stops a running background session. With several folders open it asks which one.
- `move` as a third value of `familiar.otherFolderOpen`: a click on another folder's session moves it here, after a one-time confirmation that names both folders. The default stays `currentWindow`.
- A notice, once per transition, when Claude Code itself moves a session from Background into a chat panel (`"<name>" moved from Background to the chat panel of this window`, or `another window`), so the row leaving Background is explained. Familiar's own hand-offs are not announced.
- 35 commands and 11 settings in total.

### Fixed

- Two copies of the extension reacting to the same chat-tab close could start the same conversation twice in the background. Starting a background session now takes a per-session lock shared by all processes (`familiar-locks/<session id>` in the operating system's temp folder, replaced after 60 seconds), released when the start settles.
- A background job that the listing shows as working or blocked, but without a process id, now counts as running, so it is not started a second time.

### Changed

- The default archive age is now 14 days: a background session without a running process that was idle longer moves to Archived. Set `familiar.archiveAfterDays` to `90` to keep the old behaviour; `0` still means never.
- The message of **Open in Chat Panel (retry)** for a session of another folder points to **Move to This Folder**.

## [0.1.0] - 2026-12-19

First public release. Familiar evolved from a private prototype.

### Added

- Activity-bar sidebar with four sections: **Projects** (with an **Open in Chat** group), **Background**, **Search** and **Archived**.
- Saved conversations listed natively from Claude Code's local transcripts. A title is the last custom title, else the AI title, else the first prompt; last activity is the transcript file time.
- Bullet colours for state and a full dot or ring for process state, with two theme colours, `familiar.otherFolder` and `familiar.failed`.
- Background sessions that survive closing a chat tab (`familiar.keepOnClose`, `familiar.continueOnClose`, `familiar.autoHandoff`).
- Groups for background sessions, archive and unarchive, and automatic archiving (`familiar.archiveAfterDays`).
- Full-text search over titles and transcripts, with up to 5 matching sentences per session.
- **Delete Permanently…** refuses while the session's process runs anywhere, shows its plan, then moves the conversation's files (transcript, session folder, job folder, session environment, file history, tasks) to `trash/familiar-<UTC stamp>/` in Claude Code's config folder with a `manifest.json`.
- **Restore Deleted Session…** (`familiar.restoreDeleted`) brings a deleted session back.
- `familiar.searchIndexMaxMB` (default 64, 8 to 1024) caps the memory of the search index.
- A friendly message when the `claude` CLI is missing.
- A getting-started walkthrough.
- 34 commands and 11 settings in total.

### Changed

- Saved conversations no longer need an external tool; they are read directly.
- Memory is bounded, and nothing runs while the views are hidden except a cheap badge poll (`familiar.hiddenPollSeconds`).
- **Kill** first checks that the process id still belongs to the session.

### Security

- No telemetry and no network calls of its own.
- Restricted Mode: listing, search and opening in the chat panel work; commands that start a terminal or run the CLI in the workspace folder are disabled.
- Virtual workspaces are not supported.

[Unreleased]: https://github.com/vibeskoding/familiar-vscode/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/vibeskoding/familiar-vscode/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/vibeskoding/familiar-vscode/releases/tag/v0.1.0
