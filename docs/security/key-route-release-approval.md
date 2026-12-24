# Key route release approval, 2.0.0

Approved: 2026-12-24
Owner: ifundeasy
Commit: 0fdcf31301ce15a40593ee2160f0eac9d1d965e8
CLI range: 2.1.348 to 2.2.0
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
