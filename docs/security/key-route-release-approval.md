# Key route release approval, 2.0.1

Approved: 2026-12-25
Owner: ifundeasy
Commit: 3b3d29d7a41978b44b90a9d0feeff0d60ef75fb7
CLI range: 2.1.348 to 2.2.0

Recorded by Claude Code on the owner's instruction of 2026-12-25 ("mandiri, ribet deh", answering the request to run the approval step and say "rilis").
The owner did not type this file and did not re-read the key-route changes: the release was delegated on the condition that the tests, the security
review, the real-CLI contract and CI are green. This instruction covers 2.0.1 only.
The commit was moved by Claude Code from 80a6a31d after CI found a Windows fault: of the key-route files only src/core/claude-settings.js changed
(the settings rename is tried again while the file is busy), with a security review GO for that change.

B5 dialog signatures: accepted for CLI 2.1.348 and 2.1.357, including the diff-pane cut (a key needs the pane's border on every row beside it).
real-CLI contract test: CLI 2.1.348 and 2.1.357, all cases pass on the release code (record committed)
dogfood: waived (D-9c)
Default-on familiar.cards.terminalSessions is accepted for this release.
Close screen (Esc only, on a verified CLI screen) is accepted as part of the key route.
Always allow is accepted as part of the key route: a hook card returns the CLI's permission_suggestions unchanged; a card read from the session presses the dialog's own remember row (closed list, digit 2-9) only when the screen shows that label at that digit.
Send and Continue here continue a stopped session with claude --resume <id> --bg (no flag when the CLI keeps a job record); an empty copy that launch made is removed with claude rm only when it is new, marked copied from that session, has no worktree and no transcript. L-17 (workspace trust, not folder trust) is a note.
R-6 residual, including the rewind keys (Up, Enter, digit), is accepted, expires 2027-03-22.
F-6 residual (incomplete Report Issue redaction, redact.js sha256 68cd3ca22e2bd8062a0435cc26a8089082325d54a0431ae844e8af0cc9f5a4b1) is accepted until the next minor release,
including L-15 (a combining mark inside a token can leave half of it visible) and
L-16 (redacting a long terminal-coloured text can stall the extension for a moment).

## Residual risks accepted for 2.0.1 (security review of 2026-12-25)

- R-a: when a dialog is answered somewhere else between Familiar's last screen read and its key, an Esc meant for one dialog can close another one (Esc never grants).
- R-b: a long one-line command that the CLI wraps at a run of two or more spaces can still match a two-line call, whose card offers Deny only.
- R-c: a dialog of an agent that is missing from a complete listing can match a listed agent of the same type.
- R-d: hook evidence for one tool_use id keeps the last record read, which matters only once the CLI sends tool_use ids in permission requests.
- SR-2: another process of the same user can still forge a window heartbeat, which can silence this window's needs-input notice or make Go to Window open an existing local folder.
- Among several open calls Familiar offers Deny and Open terminal only (no Allow) on CLI 2.1.357.
- The side-question tool block relies on the CLI accepting the --settings value; a future CLI that silently ignores it would fall back to the 2.0.0 prompt-only restriction.
- A link inside a workspace folder that points to another folder under the home folder is followed when agent view settings are read, so that folder's disableAgentView can change what the sidebar card shows.
- The "/" menu fingerprint gives up after 5 s, but a file system call that hangs on a stalled local mount keeps one worker thread of the extension host busy until the mount answers.
- A delete that takes longer than the watcher's 400 ms settle is recorded as a dismiss instead of a delete; the tab still closes.
- A future CLI version that keeps job rows in memory would leave a deleted session's stopped job listed.
- Dismiss, Remove and the tidy-ups after a move or a hand-off still run claude rm, which erases the job's folder, its tmp/ files included (docs/known-issues.md).
