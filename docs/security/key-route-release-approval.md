# Key route release approval, 2.5.3

Approved: 2027-01-01
Owner: ifundeasy
Commit: 2d9f422c
CLI range: 2.1.348 to 2.2.0

Recorded by Claude Code for the owner's release request of 2027-01-01 ("rilis", and "Hanya ada 1 rilis ya di hari ini", about version 2.5.3 with every
requested item in it), given with the owner's own settings at confirmation "yolo" and agent decision "auto". The owner did not type this file, was not
asked about it and did not re-read the key-route changes. The terms and accepted risks are those of 2.1.0 (owner's answer "A" of 2026-12-25), the two
residuals new in 2.2.0, the F-6 renewal, the Fork note and the notes new in 2.5.3 below, all but the first accepted by Claude Code on that basis and not
by the owner. This record covers 2.5.3 only.
What changed on the key route since 2.5.2: the mode is switched by reading the session's screen before and after every Shift+Tab; where the screen cannot
be read (always on Windows) a question comes before every step; a switch whose way passes a looser mode is refused while a turn, an agent or a background
command runs; a switch that stops half-way steps out of the looser mode or warns. A message of the same window waits for the switch. The plan's file is
read again before every approval. The screen is read past the CLI's list of agents and past the rows a plugin of the CLI draws above the input box.
Each draw of a command view numbers its actions anew, so a late click runs what the user saw or nothing.
Review by two separate reviewers, 2027-01-01: security NO-GO on the first form (two regressions of existing guards, none High or Critical: on Windows a
mode step without a question could reach Bypass), both fixed, then GO at f93eaac6, 453a1c0c, 42610bc0, d9537161 (plugin panel), 09eb0909 (viewer),
d0a86f80 (login of new sessions), 185acff0 (plugin rows that are set in)
and 2d9f422c (plugin panel keys and clicks; NO-GO on their first form, one Medium, fixed); code review GO for the same parts.

Notes new in 2.5.3:
- Sign in types /login into the session's terminal, only on a click; Familiar sees no credential.
- Retry sends the last refused message once, only on a click, under the login the session uses then, which may be another account or provider.
- In a VS Code started from a session's shell, an exported token is left out when the settings name an address; the guide says what to do.
- After a sign-in variable was removed from the user's settings, sessions Familiar starts get its name as an empty value in their --settings file, unless
  managed settings, the environment or the folder's own settings hold it. A folder counts when it is open in a trusted window, another one only with a
  token or key of its own (its address only with a token that is sent there), none in Restricted Mode. Names only. Waking a job outside Familiar can
  still use the old login: the CLI's background service keeps it. Familiar never stops or restarts that service.
- Low (CWE-636): a folder whose settings file names the variable but is refused by the CLI counts as holding it, and so does one with an API key the user
  declines in the CLI; the old login can then be used there, as in 2.5.2.
- HTML pages of a reply or a file are untrusted and shown without scripts or remote content, in a sandboxed frame; measured in Chrome and looked at in
  VS Code 1.151.1. Stepping through a chat or a folder draws HTML and SVG without a further click, behind the same walls; a restored preview tab or a
  changed file is drawn again without a click. A folder's list can include files holding credentials.
- Text drawn by a plugin of the CLI is untrusted and shown in the plugin panel; a plug icon stands before drawn buttons. Familiar makes one
  extra read-only attach per turn end or tab opening.
- The button at the composer writes Ctrl+X Ctrl+A (the CLI's own keys), once, only while the look right before it finds the CLI's hidden row with those
  keys on it above the input box. Keys a row names are never written. On a permission dialog these keys do nothing (CLI 2.1.357).
- A click on a plugin's drawn button writes one mouse click on its cell. A click that lands on a permission dialog would choose the option there (real CLI),
  so it is written only in a session listed as idle, with no running turn on the screen looked at last, one press at a time, and only while the panel still
  says what the page showed. Left open: a dialog that someone opens in another terminal within about 100 ms. A taken-over chat page can press a plugin's buttons.
- Low (CWE-367): a plugin's panel that changed only in a clock outside a question, or in the figures of a progress bar, still takes the press that was
  meant for the one before.
- Low (CWE-451): a grey row of a reply that ends in a mark like the CLI's at the right edge, with no status row under it, can show a part of the reply
  in the plugin panel. No key route reads those rows, and no rewind is concluded above them.
- Low (CWE-451, as in 2.5.2): a reply that imitates a CLI screen above a question, plan or trust dialog can be read as the rewind screen
  (cli-screens.js); Familiar then shows the wrong view, and no key grants anything.
- A taken-over chat page can loosen a session up to Auto, or approve a plan into Auto, without a question of Visual Studio Code. Bypass always asks.
- A switch may pass through Bypass while the session is idle. If the screen is lost at that moment the session can stay in Bypass with only a warning,
  and later messages are not held back.
- Another client of the same session (a terminal, the phone) can write while the mode is being switched.
- An unchanged plan file can still change between Familiar's last read and the CLI's own read.
- A file named like a sign-in file (credentials, keys) waits for a click only when the viewer steps through a folder. One the chat itself wrote or linked
  is drawn when stepped onto, on this computer only.

B5 dialog signatures: accepted for CLI 2.1.348 and 2.1.357, including the diff-pane cut (a key needs the pane's border on every row beside it).
real-CLI contract test: CLI 2.1.348 and 2.1.357, all ten cases pass on the code of 2.5.3, each version in one run (record committed). In the
rehearsals before it, 2.1.357 missed the subagent case in two of ten tries, both under heavy load; six tries after them and the final run passed.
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
