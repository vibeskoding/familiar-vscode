# Key route release approval, 2.5.0

Approved: 2026-12-30
Owner: ifundeasy
Commit: a619177a
CLI range: 2.1.348 to 2.2.0

Recorded by Claude Code for the owner's release request of 2026-12-30 ("Rilis aj", about version 2.5.0), with the owner's own settings at
confirmation "yolo" and agent decision "auto". The owner did not type this file, was not asked about it and did not re-read the key-route changes.
The terms and accepted risks are those of 2.1.0 (owner's answer "A" of 2026-12-25), the two residuals new in 2.2.0 below, the F-6 renewal below and
the Fork note below, all but the first accepted by Claude Code on that auto basis and not by the owner. This record covers 2.5.0 only.
What changed on the key route since 2.4.1: Fork copies a conversation with one `claude -p --resume <id> --fork-session` call whose only prompt is
`/rename`, with no tools, no hooks and no MCP servers of the folder, and only for a trusted folder of the window; forks are told apart from
continuations of a compacted chat; code in the user's own messages is drawn as code. No code that answers a dialog changed.
Security reviews by a separate reviewer, 2026-12-30: GO for the message code and GO for Fork (6d4ecc13), no High. Fork had one Medium (folder trust
and git configuration) and one Low (tools), both fixed in 01be2a4c. That commit had a code re-review with no Major finding, not a second security
review; a619177a fixes the one Minor finding of that re-review and was not reviewed.
The tests run for this release are those of the changed and related code only (owner, 2026-12-25).

B5 dialog signatures: accepted for CLI 2.1.348 and 2.1.357, including the diff-pane cut (a key needs the pane's border on every row beside it).
real-CLI contract test: CLI 2.1.348 and 2.1.357, all cases pass on the code of 2.5.0 (record committed).
dogfood: waived (D-9c)
Default-on familiar.cards.terminalSessions is accepted for this release.
Close screen (Esc only, on a verified CLI screen) is accepted as part of the key route.
Always allow is accepted as part of the key route: a hook card returns the CLI's permission_suggestions unchanged; a card read from the session presses the dialog's own remember row (closed list, digit 2-9) only when the screen shows that label at that digit.
Send and Continue here continue a stopped session with claude --resume <id> --bg (no flag when the CLI keeps a job record); an empty copy that launch made is removed with claude rm only when it is new, marked copied from that session, has no worktree and no transcript. L-17 (workspace trust, not folder trust) is a note.
R-6 residual, including the rewind keys (Up, Enter, digit), is accepted, expires 2027-03-22.
Sending right after a session's background job ended continues the session and writes the message once, to that session only (new in 2.1.0).
The command views type only what a click names (/mcp, /sandbox, /config key=value, /reload-plugins) through the same route; approving a project
MCP server and turning on sandbox auto-allow are confirmed in the CLI's own screen, never in the panel (owner, 2026-12-25).
F-6 residual (incomplete Report Issue redaction, redact.js sha256 f5312d2b7efe5efe13f77d59faf99fa41680dbeb2e1b846c3fab47da719c86ad) is renewed until
2.6.0. redact.js is unchanged since 2.2.0.
- Fork note (2.5.0): `claude -p` shows no trust dialog of its own, so Familiar's trusted-folder check is the gate. Hooks of managed settings still
  run. In the live test the CLI ran neither a git fsmonitor program nor a git filter of the folder; Familiar turns fsmonitor off for the call anyway.
- Redaction is pattern matching. These can stay visible: a secret in plain prose; a value with no name, no known shape and under 28 characters; the
  second half of a wrapped token of another kind; a token broken by a visible character, such as a full stop, a look-alike letter or a letter like o
  with a stroke; names of other servers and people; internal host names and URLs; paths of two parts or with spaces; and everything inside a
  screenshot. The user reads the exact text and confirms it before the page opens.
- L-16: redaction runs on the extension host and its time grows with the length of the text. A long pasted text with many terminal colours or
  accents can stall the window's extensions (measured 2026-12-25: 40,000 characters up to 0.4 s, 400,000 characters up to 3.8 s). The same applies
  to the CLI messages and settings values the command views show, which are not cut before they are redacted.
L-15 (a combining mark inside a token) is fixed in 2.1.0 and is no longer part of this residual.

## Residual risks new in 2.2.0

- The copy of a chat on the client, which is not encrypted, can hold a bare key that has no name and no known prefix: credentials are recognised by
  pattern.
- Another process of the same user can hide Familiar's approval card while the CLI's own dialog still asks.

## Residual risks carried from 2.0.1 into 2.1.0 (security reviews of 2026-12-25)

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

## Known limits new in 2.1.0 (recorded for information; not part of the owner's answer)

- Dismiss and Remove move a job's scratch files to Familiar's trash before claude rm; files a still-running job writes between the move and the stop
  are lost, as they were in 2.0.1.
- A sub-agent's background command with no end record is still counted as running, so a session is never stopped while it may still work.
