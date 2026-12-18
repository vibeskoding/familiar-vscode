# Changelog

All notable changes to Familiar are documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/vibeskoding/familiar-vscode/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/vibeskoding/familiar-vscode/releases/tag/v0.1.0
