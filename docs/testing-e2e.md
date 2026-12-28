# End-to-end tests

The unit tests (`npm test`) run Familiar against a fake `vscode` module. The end-to-end tests (`npm run test:e2e`) run the
built extension in a **real VS Code window** (an Extension Development Host) and check what a user sees: the sidebar
sections and their rows, the command palette, settings, context keys, notices, the quick pick and the extension host log.
They catch UI regressions that the fake module cannot show, such as a `when` clause that hides a view or a setting that no
longer redraws. GitHub Actions runs them on Linux, macOS and Windows (see [CI](#ci)).

Nothing in these tests touches the real `~/.claude`, starts a real `claude` process or installs the official Claude Code
extension. The window runs with a fake home folder and a fake `claude` CLI, both built from synthetic data for every run.

## Run it

```sh
npm ci --ignore-scripts      # once; installs @vscode/test-electron 3.1.0 from the lockfile
nice -n 10 npm run test:e2e  # builds dist/extension.js, runs the suite in one window, then the reload check in a second one
```

| Item | Detail |
|---|---|
| Needs | Node 22 or newer, network on the first run (VS Code download, about 364 MB on Linux, kept in `.vscode-test/`, git-ignored) |
| Display | Linux locally: none (except VS Code 1.94.0, see [The floor](#the-floor-vs-code-194)), the window runs with Chromium's headless Ozone platform (`--ozone-platform=headless`), so `xvfb-run` is not needed. `FAMILIAR_E2E_HEADED=1` draws on the X display instead (CI uses it under `xvfb-run`). macOS and Windows draw a real window |
| VS Code build | Pinned in `test/e2e/version.js` (`1.151.1`); `FAMILIAR_E2E_VSCODE=<version or stable>` tries another one. The floor, `1.94.0`, needs an X server on Linux: see [The floor](#the-floor-vs-code-194) |
| Windows | `familiar.claudePath` points at an npm-style `claude.cmd` shim that runs the fake with `node`, the path Familiar takes for a real npm install. **Not run on Windows or macOS by the author**: those legs are first run in CI |
| One window at a time | The suite runs in one window; the reload check starts a second window after the first has ended |
| Duration | About 120 s in total on a warm machine (30 tests in 6 files, 68 s of tests, plus two window starts and the reload check; measured 2026-12-21) plus the first-run download |
| Result | Exit code 0 when every test passes. On a failure the run folder `.cache/e2e/run-*` is kept with `results.txt`, the VS Code logs, the calls the fake CLI received and a screenshot per failed test; on success it is removed |
| Subset | `FAMILIAR_E2E_ONLY=states node test/e2e/run.js` runs only the files whose name contains `states`; `FAMILIAR_E2E_ONLY=reload` runs only the reload check; `FAMILIAR_E2E_ONLY=dialog` runs only the dialog suite |
| Flake check | `FAMILIAR_E2E_REPEAT=10 FAMILIAR_E2E_ONLY=familiar node test/e2e/run.js` repeats the main journeys 10 times in one window; with `FAMILIAR_E2E_ONLY` set, `moving`, `inline-actions` and `remove-restore` repeat too (`FAMILIAR_E2E_ONLY=moving FAMILIAR_E2E_REPEAT=20`; `remove` takes about 35 s a round, so give it `FAMILIAR_E2E_SUITE_WATCHDOG_MS=1000000`). `npm run test:e2e` builds first; a direct `node test/e2e/run.js` does not |

If the download is slow (the built-in downloader took more than 15 minutes for 347 MB on one machine, while `curl` of the
same file ran at 1.4 MB/s), fetch the archive yourself and unpack it where the runner looks:

```sh
mkdir -p .vscode-test/vscode-linux-x64-1.151.1
curl -L -o .cache/vscode.tar.gz "https://update.code.visualstudio.com/1.151.1/linux-x64/stable"
tar -xzf .cache/vscode.tar.gz --strip-components=1 -C .vscode-test/vscode-linux-x64-1.151.1
touch .vscode-test/vscode-linux-x64-1.151.1/is-complete
```

A VS Code install of the same commit as the pinned build also works: `rsync -a --exclude=node-compile-cache /usr/share/code/ .vscode-test/vscode-linux-x64-1.151.1/`
(Linux package install; `code --version` prints the version and commit to compare), then `touch .vscode-test/vscode-linux-x64-1.151.1/is-complete`.
The runtime cache folder of an install in use can be unreadable, which is why it is left out.

## How it works

```mermaid
flowchart TD
  A[run.js builds the fake machine] --> B[VS Code starts with Familiar and the stand-in loaded]
  B --> C[suite runs in the extension host]
  C --> D[API calls: commands, settings]
  C --> E[DevTools reads and clicks the drawn workbench]
  D --> F[fake claude CLI and fake HOME]
  E --> F
  A --> G[second window, no test runner]
  G --> H[DevTools drives Reload Window from outside]
```

| Part | File | What it does |
|---|---|---|
| Launcher | `test/e2e/run.js` | Creates `.cache/e2e/run-*` with the fake machine, downloads the pinned VS Code, starts it with an isolated user-data folder, extensions folder and logs folder and a DevTools port on the loopback interface. Sets `HOME`, `USERPROFILE` and `CLAUDE_CONFIG_DIR` to the fake machine on every OS |
| Fake CLI | `test/e2e/fixtures/fake-claude.js` | Answers `agents --json --all`, `--resume <id> --bg [-- <prompt>]` (including the prompts `/rename <name>` and `/cd <folder>`), `stop`, `rm` and `attach` from a JSON state file; refuses anything else and refuses to run without `FAKE_CLAUDE_STATE`; logs every call to `FAKE_CLAUDE_LOG`. `/cd` does what Claude Code does: it moves the transcript to the new project folder and lists a new job there. `stop` ends the process of a row that a test marked `endsOnStop` |
| Chat panel stand-in | `test/e2e/fixtures/chat-panel-stub/` | A manifest-only extension with the public id `anthropic.claude-code` that records the `vscode://anthropic.claude-code/open?...` URIs it receives (`chat-panel-uris.txt`) and opens nothing. Familiar offers its chat panel routes only when that id exists, and a test reads the file to know whether a session was sent to the panel. It contains no code of the real extension |
| Fixture | `test/e2e/fixtures/data.js`, `build.js` | Two saved conversations and four that ended in a state (rewound original and its fork, interrupted, failed), five background sessions (two running, one stopped a day ago, two idle for 30 and 40 days), two project folders (`alpha` is the workspace, `beta` is not), job state files, and user settings that set `familiar.claudePath` to the fake CLI. `data.js` is the oracle of the tests |
| Reader | `test/e2e/lib/cdp.js`, `workbench.js` | A small Chrome DevTools Protocol client (Node's `fetch` and `WebSocket`, no dependency) that reads section titles, tree rows (text, screen reader label, open or closed), notices with their buttons and the quick input, clicks rows and presses keys |
| Session | `test/e2e/lib/session.js` | Activates the extension and resets every test to the same start: fixture state, the synthetic Claude folder restored with its modification times, default settings, no search, no notice, no terminal, no leftover process, and the default sidebar drawn |
| Tests | `test/e2e/suite/*.e2e.js` | Seven files, listed below. `suite/index.js` runs them with `node:test` inside the extension host |
| Reload check | `test/e2e/reload-check.js` | Reload Window ends the extension host that runs the suite and the window quits with it, so it is checked in a second window without a test runner, driven from the launcher over DevTools: Show Familiar, open a node in each section, Developer: Reload Window from the command palette, read the three sections |
| Dialog suite | `test/e2e/dialog-suite/`, `test/e2e/fixtures/dialog-runner/`, `runDialogSuite` in `run.js` | VS Code refuses every modal dialog in a window started with `--extensionTestsPath` (`skipDialogs()`: extension development and a tests location; log line "DialogService: refused to show dialog in tests", checked on 1.151.1 on 2026-12-22 by the effect: the host's question never appeared). The tests that need a real modal (the mode picker, FC-CMP-16) run in a third window without that flag: a manifest-only extension runs the same `suite/index.js` runner on startup and writes `dialog-done.json`; the dialog is read and answered over DevTools (`.monaco-dialog-box`, custom dialog style). A native OS dialog (macOS default style) cannot be read by any test |

Why DevTools: the extension API cannot read what another extension's tree view shows, and Familiar exposes no test hook for
rows, so rows are read from the rendered workbench. The selectors (`.part.sidebar .pane-header`, `.monaco-list-row`,
`.notifications-toasts .notification-toast`, `.quick-input-widget`) are VS Code internals, not API. That is why the VS Code
version is pinned; an upgrade is a deliberate change that may need selector fixes. Rows are clicked with the mouse; the buttons of a
notification are pressed in the page, because toasts stack and slide.

Test files end in `.e2e.js`, so `npm test` (`test/**/*.test.js`) never loads them. The only test hook in the product is
`FAMILIAR_RESTORE_WINDOW_MS`, which shortens the 60 s restore window of Dismiss and is honoured only when the
extension runs from a development or test host.

## Tests

Expected results come from the manifest (`package.json`), the agreed behaviour of each change and `fixtures/data.js`, never
from what the extension prints. Waits are conditions with a 20 s bound; there are no fixed sleeps except where an absence is the
thing to show (`waitPast`, with the timer it outwaits named) and no retries. A failed test saves a screenshot to the run folder.

### Main journeys (`familiar.e2e.js`, 10 tests)

| # | Test | Oracle | Negative or edge check |
|---|---|---|---|
| 1 | Activates and registers every contributed command | `contributes.commands` | Lists the missing ones |
| 2 | Command palette lists Familiar commands and hides those whose context key is off | `menus.commandPalette` `when` clauses | `Move to Group` absent until `familiar.grouping.custom` is on, present after the toggle; `Rename Alias` (`when: false`) never listed |
| 3 | Projects, Background and Archived render; Projects lists the saved conversations | Fixture titles | The `docs` subfolder is a collapsed node; a session of a folder this window does not have open is not in Projects |
| 4 | Background shows this window's sessions first, groups the other folders; the setting switches to custom groups | CHANGELOG 0.1.2 (a one-folder window has no row for its own folder) | The archived session is not in Background; custom mode shows one `Ungrouped` group of 3 |
| 5 | Sort picker sorts and keeps the choice | `familiar.sortBy` enum | Picks `Name Z to A` through the quick pick with the keyboard; the order of two rows flips and no row is lost |
| 6 | Search finds a word in a transcript | The fixture reply text | Only the matching session is listed; Projects gives way to Search; clearing restores Projects; an absent word lists nothing |
| 7 | Archive age setting | `familiar.archiveAfterDays` (default 14) | Default archives the 30 and 40 day sessions; `0` archives nothing; `0.5` also archives the one idle for a day; running sessions are never archived |
| 8 | A background session that disappears from the listing | The fake CLI state | The row leaves Background after a refresh and the others stay |
| 9 | Needs-input notice | The notice text in `extension.js` | A running session turns `waiting`: a notice with an Open button names it; with `familiar.notify` off the next change shows none |
| 10 | Extension host log | VS Code log files | No `[error]` entry (one named exception, see O1); every call to the fake CLI during the file was `agents --json --all` |

### Behaviours of the four changes

| File | Test | Needs | Negative or edge check |
|---|---|---|---|
| `open-flow.e2e.js` | One notification with three buttons in order: Open Its Project (the only primary one), Move to This Project, Open in Terminal | open-flow | Exactly one notification; clicking the row starts nothing |
| | Closing the notification does nothing | open-flow | No terminal, no `claude` call but the listing, no request for another window (`pending.json`), no chat panel URI |
| | Leaving it until the toast hides by itself does nothing | open-flow | Same checks |
| | Open in Terminal opens a terminal and the fake CLI receives `attach <job id>` | open-flow | That is the only call; no other window, no chat panel |
| `active-session.e2e.js` | The active session is the selected row in Projects and Background and follows a tab switch | e2, e8 | The sidebar takes no focus; a text editor changes nothing |
| | A closed folder is selected in place of the row in it, and the row when the user opens the folder; a closed section and another view container are not opened either | e2, e8 | The folder and the section stay closed over the polls |
| | A row or several rows the user selects stay until another session is active | e2, e8 | Checked over the polls |
| | A row that goes away and comes back is selected again | e2, e8 | |
| | A terminal tab selects the session attached in it | e2, e8 | A terminal of the panel area that becomes the active one does not move the selection |
| | A session row dragged to the editor area does nothing in its own window; the same data in another window opens the session | e2, e8 | No error tab, only the tab of the session |
| | A file that `workbench.editorAssociations` sends to the editor of session rows opens as text | e2, e8 | Exactly one tab, a text editor |
| `moving.e2e.js` | Move to This Project (palette, session picked in the quick pick) runs `/cd <folder of this window>` | open-flow | No terminal, no panel URI, no `attach`; the row is at the top of Background and in Projects with polling switched off |
| | Change Directory... (session, then folder picked) runs `/cd` | open-flow | Same |
| `remove-restore.e2e.js` | Dismiss asks nothing, the row leaves at once, the notice has one Restore button; Restore returns the row | background-ux | The fake CLI never receives `rm`, also after the restore window |
| | Without Restore the fake CLI receives `rm <job id>` once | background-ux | Exactly one `rm`, none while the window is open |
| `states.e2e.js` | Projects: the original of a rewound chat says `rewound` (not `failed`), an interrupted turn says `interrupted` | core-states | A conversation with the same ending and no fork still says `failed`; the fork says none of the three |
| | Open on an idle job whose background tasks were launched before its `startedAt`: no warning, `stop` for the job, the session sent to the panel | core-states | The same job with a task launched after `startedAt` warns ("1 background task still running", Stop and open in panel) and stops nothing |
| | Stop and open in panel on a working job: the question appears, the panel receives nothing before the answer, then the fake CLI gets `stop` and the stand-in records one URI with the session and the pre-filled continue prompt | core-states | The idle hand-off test above also checks that its URI carries no `prompt` |
| | A session open in a chat panel (a child process of the extension host, listed as `interactive`) is listed in Background with the in-chat-panel state | background-ux | |
| `reload-check.js` | After Reload Window every expandable node of Projects, Background and Archived is collapsed | background-ux | A node is open in each section before the reload (otherwise the check proves nothing) |

### Inline buttons (`inline-actions.e2e.js`, 8 tests)

A row draws its buttons while the mouse is over it, so each test moves the mouse over the row (a DevTools mouse move), waits until the page has applied the hover and reads the buttons the row draws (`.actions .action-label`, by accessible name). A button is pressed in the page, like the buttons of a notice: a refresh of the tree can redraw a row between reading a point and a mouse click, and the click would land on the row (seen once in about eight runs).

| Test | Oracle | Negative or edge check |
|---|---|---|
| A running Background row shows Stop, Kill, Delete, in that order | The agreed design (command titles of `package.json`) | Hovering calls nothing on the fake CLI |
| A stopped Background row shows Delete only | Same | |
| A saved Projects row shows Delete only | Same | |
| A session open in a chat panel shows no button | Same | The control: a running job next to it shows its three buttons in the same run |
| A parent row: Delete All, plus Stop All and Kill All while a session below runs | Same | `beta` before and after a running job is added; a Projects folder with nothing running shows Delete All only |
| A custom group of Background shows Stop All, Kill All, Delete All | Same | |
| Inline Delete of a stopped session | The Delete question and its button | One notification only (the click did not also open the session); nothing runs before the answer; after it the row is gone, the transcript is in the trash, and the only non-listing call is `rm <job id>` |
| Inline Delete of a running session | The Stop and Delete question | Nothing is stopped before the answer; then `stop <job id>`, `rm <job id>`, the row is gone, the transcript is in the trash |

Not covered: Kill (the fake CLI has no process-kill call; the unit tests cover it), and Delete of a session that also runs in a chat panel or a terminal (refused; unit tests).

### Accessibility (`accessibility.e2e.js`, 8 tests)

DOM and ARIA evidence for `reviews/2026-12-21-accessibility.md`; no screen reader runs here. The sidebar of the harness window is at VS Code's minimum width (170 px), which is the narrow case of the 200% zoom check.

| Test | Oracle | Negative or edge check |
|---|---|---|
| The titles of Projects, Background (folder and custom mode) draw at most five icons and a `...` button; Refresh, Open Agent View and Settings are not icons | WP14 and the manifest titles | The order of the four Background icons |
| Rows of Projects, Background and Archived have the `treeitem` role, an accessible name that holds the visible label, and a state word in the text of every stopped, failed, interrupted, rewound or needs-input row | WCAG 1.4.1, 4.1.2, 2.5.3 | An archived stopped job says `stopped` |
| A sub-folder of this window's folder is "inside this window's folder" | WCAG 4.1.2 | It is not "other folder" |
| A search result's name ends in its match count; each hit starts with `You:` or `Assistant:` | WCAG 1.1.1, 1.3.1, 2.5.3 | |
| Shift+F10 on the focused first row opens the row menu with Stop, Kill, Delete, Open and Rename (not on macOS: native menu); Escape closes it and the focus stays in the list | WCAG 2.1.1 | A focused row also draws its three inline buttons |
| The title buttons are one tab stop (roving `tabindex`), each a `button` with a name | WCAG 2.1.1, 4.1.2 | |
| The status bullets, including a job that needs input, keep 3:1 against the sidebar in Dark Modern, Light Modern, High Contrast and High Contrast Light | WCAG 1.4.11 (the colour of the drawn image's status, against the drawn sidebar) | None exempt |
| At 200% zoom (`window.zoomLevel` 3.8) a truncated row shows an ellipsis and keeps its whole name for a screen reader | WCAG 1.4.4, 1.4.10 | |

Not covered: the `...` menu of a view title does not open in the headless window (`aria-expanded` stays `false` after a click, Enter and Space; the row context menu opens), so its entries are checked in the manifest test only; the row menu is read in the page only where Familiar's context menus are HTML (the suite sets `window.titleBarStyle` to `custom`, which gives that on Linux and Windows; macOS always draws native menus, so the test does not send Shift+F10 there and the entries are asserted from the manifest); and no screen reader (NVDA, JAWS, VoiceOver, Orca) was run.

On a build without a feature, its tests fail by design: that is how they were written (against the agreed behaviour, before
the feature was merged). All 22 tests and the reload check pass on the integration branch `feat/open-and-background` at `b3339c7`, and on the base commit `efcd900` 10 of the 12 new tests and the reload check fail (the 10 main journeys pass; the two tests that a closed or ignored notification does nothing pass there too, because the base never acted on such a notice either).

### The chat panel loads (`panel-loads.e2e.js`)

One test opens a session in the Familiar chat panel (`familiar.openPanel`) in the real VS Code build and reads the page through its frame (`lib/webview.js`: DevTools lists the webview's frame, and an execution context reaches the inner frame the content is drawn in). It asserts that the header and its buttons are there, the first prompt and the reply are drawn, no raw copy key shows, no "could not load" notice appears and one panel tab is open. It exists because only a real webview host gives the extension a real `cspSource` (a list such as `'self' https://*.vscode-cdn.net`): the unit tests built the page with sources of their own and passed while every tab in VS Code showed "This session could not load". Run it alone with `FAMILIAR_E2E_ONLY=panel-loads` (about 1 s of test, 45 s with the window start). The fixture transcripts are CLI-shaped (a uuid and a parent for every record); a record without them can only be drawn as an unknown item.

### The chat panel suites (epics E2 to E8, `panel-*.e2e.js` and `open-flow.e2e.js`)

Expected results come from the contract (`docs/chat-panel/contract/feature-contracts.md` 0.4) and `docs/chat-panel-decisions.md`, never from what the panel draws. A suite is tagged with the epics it needs (`lib/features.js`): it is skipped, with the reason, until its probe finds the epic in the build; `FAMILIAR_E2E_FEATURES=all` runs every tagged suite, so a missing epic fails instead of skipping (use it for the final run). The tags `e5` (approval cards), `e7b` (bookmarks) and `polish` skip today.

| File | Covers | Needs |
|---|---|---|
| `open-flow.e2e.js` | Open goes to a Familiar tab of this window for any folder (this project, nested, parent, unrelated), tagged with the folder when it is outside; no question, no other window, no terminal; the needs-input notice buttons; `otherFolderOpen` no longer routes Open (D-15) | e2, e8 |
| `panel-guard.e2e.js` | Fork guard: a session held by the Claude Code panel, by an unidentified process or by a terminal of this window is not opened a second time (D-5) | e2, e8 |
| `panel-idle.e2e.js` | An idle session (`blocked`, `idle`, no `waitingFor`) accepts a send; `waitingFor` or `status: waiting` refuses and keeps the draft; no length limit (130,000 characters); `/exit` closes the tab and the session keeps running | e2, e3, e4, e8 |
| `panel-send.e2e.js` | One bracketed paste plus CR per message; Stop is one Esc; Queue; a waiting session is never written to; `!` shell mode (enter, leave, send, transcript row); the mode picker asks the host before every press and locks | e2, e3, e4 |
| `panel-sessions.e2e.js` | History (list, filter, keys, reuse of a tab), New session (`claude --bg`, no prompt), a tab follows `/clear` and `/cd` | e2, e3, e7 |
| `panel-diffs.e2e.js`, `panel-changes.e2e.js` | Show in editor opens a diff; the diff pill counts the session's own edits (D-18) and opens the changes tab | e6 / e2 |
| `panel-flags.e2e.js` | `familiar.attachInTerminal.enabled` and `familiar.officialPanel.enabled` default to off; commands, row menu and New Session follow them | e8 |
| `panel-lifecycle.e2e.js` | Closing a tab stops, removes and restarts nothing; the conversation is the same in a new tab | e2, e3, e4 |
| `panel-cards.e2e.js`, `panel-bookmarks.e2e.js`, `panel-polish.e2e.js` | E5 approval cards (the test plays the hook through the spool folder), E7b bookmarks; polish skips until it lands | e5 / e7b / polish |

Open product bugs are kept as runnable reproductions wrapped in `knownBug({ bug, owner, added, expires })(it)(...)` (`test/e2e/lib/expect-fail.js`, unit-tested in `test/e2e/expect-fail.test.js`): while the bug is open the test passes and prints `# TODO <bug>`; when the bug is fixed the test **fails** ("now passes: remove the knownBug marker"); it also fails after its expiry date (at most 14 days after it was added). It is not `skip`, and not node:test's `todo` option, which the Node 20 runner of the floor refuses and which reports no unexpected pass. The stories are in `.cache/20261222_chat-panel/reviews/e9-bugs.md` (E9-B1 to B7).

Harness notes learned on the way (all test-side):

- The panel takes a session's folder from the listing Familiar holds, not from the `familiar.openPanel` argument: change the fake job's `cwd` (`session.setAgent`), refresh, and let two listings pass (`session.settle()`) before opening.
- A webview in a tab that is not visible does not answer DevTools (`Runtime.evaluate timed out`, `DevTools connection closed`): after a command opens another editor in the group, open the panel again and connect again (`PanelPage.open`).
- Synthetic key events have no default action: `PanelPage.press` sends a trusted key through `Input.dispatchKeyEvent` (a Backspace really deletes); `PanelPage.key` sends only the `keydown`.
- VS Code adds its own `(N files)` to the label of a multi-file diff tab.
- The panel's context ring runs `claude -p /context` (read-only, `--no-session-persistence`): side-effect checks use `session.actionCallsSinceReset()`, which leaves it out.
- `FAMILIAR_E2E_ONLY` takes a comma list (`panel-sessions,panel-smoke`); the whole suite now takes longer than the old 5 minute watchdog, so set `FAMILIAR_E2E_SUITE_WATCHDOG_MS=1000000` for a full run.

## No window outlives its run

Every browser and VS Code window a test or tool starts is guarded by `test/support/instance-guard.js`: a small reaper process,
joined to the launcher by a pipe, ends every process that names the instance's profile folder (and their children) and removes the
folder when the launcher releases it or ends by any means, SIGKILL included. Under `node --test` it also watches the runner. A run
that ends itself (failure, watchdog) keeps its `user-data` for the logs; a killed run does not. A new launcher calls
`guardInstance(profile)` before it starts the instance. Proof: `test/tools/instance-guard.test.js`.

From a terminal inside VS Code, unset `ELECTRON_RUN_AS_NODE` before `node test/e2e/run.js`, or VS Code starts as plain Node.

## Runner choice

Need: start a pinned VS Code with Familiar loaded and run our tests in its extension host, on Node 22 (the version CI uses),
with as few dependencies as possible, and keep `node:test`, which the unit tests already use. Facts checked on 2026-12-19.

| Criterion | `@vscode/test-electron` 3.1.0 (chosen) | `@vscode/test-cli` 0.0.16 | Do without (own download, checksum and spawn) |
|---|---|---|---|
| Role | Downloads VS Code and launches it with a test runner module | CLI and `.vscode-test.mjs` config on top of test-electron, Mocha runner, c8 coverage, watch mode | About 150 lines for download, unpack, platform names and spawn |
| Licence | MIT | MIT | n/a |
| Node engine | `>=22` (4.0.0, published 2026-12-16, needs `>=24.5`) | `^20.19.0 \|\| >=22.12.0` | n/a |
| Last release, last commit | 3.1.0 on 2026-07-24; repository pushed 2026-12-16, not archived, 320 stars | 2026-12-09; repository pushed 2026-12-13, not archived, 53 stars | n/a |
| Downloads, last 30 days (npm) | 5,308,488 | 2,454,230 | n/a |
| Dev only | Yes (`devDependencies`; the VSIX ships only `dist/extension.js` and the files named in `.vscodeignore`, checked with `vsce ls`) | Yes | n/a |
| Installed packages | 38 (lock file diff), `npm audit`: 0 vulnerabilities (also with `--omit=dev`) | 118 together with test-electron; `npm audit` reports moderate advisories in `glob` and `minimatch` through `c8` and `mocha` (GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g) | 0 |
| OSV query, adopted version | no entries | no entries | n/a |
| Test framework | any, we pass a `run()` module and use `node:test` | Mocha, a second test framework next to `node:test` | n/a |
| Fit | Everything needed on three operating systems; the launch options (user-data dir, DevTools port, headless flags, several development paths) are plain arguments | Adds config and Mocha we do not use | Re-implements what test-electron already tests (platform and architecture names, archive formats, version lookup) |

**Decision (2026-12-19, qa-engineer, for the repository owner to confirm):** `@vscode/test-electron@3.1.0`, pinned exactly in
`package.json` and `package-lock.json`. It is the smaller tree (38 packages, no advisory), it needs no second test framework,
and the newest major (4.0.0) needs Node 24.5 while CI runs Node 22 and the release is three days old. Re-evaluate when CI
moves to Node 24.

Rejected: `@vscode/test-cli` (118 packages, moderate advisories in its tree, Mocha we would not use); doing without (more
code than the dependency, and the same code again for macOS and Windows). Considered and not evaluated further:
`vscode-extension-tester` 8.33.0 (Apache-2.0, drives the UI through Selenium, 18 direct dependencies); the 200 lines of
DevTools client here give the same view of the rendered window without it.

Sources: `npm view` and `npm audit` on 2026-12-19; `https://api.osv.dev/v1/query` on 2026-12-19; `https://api.npmjs.org/downloads/point/last-month/<package>`
(2026-11-19 to 2026-12-18); `https://api.github.com/repos/microsoft/vscode-test` and `.../vscode-test-cli` (2026-12-19). OpenSSF Scorecard
data could not be fetched (api.scorecard.dev returned no JSON on 2026-12-19): **[UNVERIFIED]**. Transitive licences in the
lock file: MIT (60), ISC (3), `MIT OR GPL-3.0-or-later` (jszip), `MIT AND Zlib` (pako).

## CI

`.github/workflows/ci.yml` has a second job, `e2e`, next to the unchanged `test-and-package` job.

| Leg | VS Code | Blocks the run? | Why this leg |
|---|---|---|---|
| ubuntu-latest, under `xvfb-run -a` | pinned `1.151.1` | Yes | The build the selectors were written against; the only leg run by the author (without xvfb: headless Ozone locally) |
| macos-latest | pinned `1.151.1` | Yes | Real window on macOS. The first hosted run hung with no test output; the launcher now passes a mock keychain and no GPU there (see below) |
| windows-latest | pinned `1.151.1` | Yes | Real window; the fake CLI goes through `claude.cmd`; green on the first hosted run |
| ubuntu-latest, under `xvfb-run -a` | `1.94.0`, the floor (`engines.vscode`) | Yes | Keeps the stated minimum true: the whole suite passed on it twice on 2026-12-21 (see [The floor](#the-floor-vs-code-194)) |
| ubuntu-latest | `stable` | No | One extra leg, about 2 minutes: early warning that a VS Code upgrade will break a selector |

Choices and their reasons:

- **Pinned build for the macOS and Windows legs, plus one Linux leg on the floor (`1.94.0`).** The suite reads VS Code's own DOM and
  runs in the extension host; since 2026-12-21 it also runs on the `engines` minimum (see [The floor](#the-floor-vs-code-194)), so the
  claim "VS Code 1.94 or newer" is tested, not assumed. Versions between the floor and the pinned build are not run one by one.
- **`stable` leg on Linux only**, because the cost is one more download (about 350 MB, not cached since it moves) and about two minutes.
  The pinned version lives in `test/e2e/version.js`; CI reads it from there, so a bump is one edit.
- **The three pinned legs block** (Familiar is verified on all three operating systems); only the moving `stable` leg does not.
- **Hangs fail fast.** Every step has a bound: the E2E CI step 15 minutes, the whole run 12, the suite 5 (`FAMILIAR_E2E_SUITE_WATCHDOG_MS`
  shortens it to see the report), the reload check 3, the VS Code download 8, each DevTools call and each activation step in the suite.
  A hung suite prints `progress.log` (one line per stage), saves `hung-window.png`, asks the window to quit and exits 1; the run
  folder is uploaded. The first hosted macOS run printed nothing after the extension host started and ended in the 25 minute
  job timeout, which is what these bounds replace.
- **macOS flags** (`--use-mock-keychain`, `--password-store=basic`, `--disable-gpu`, `--disable-renderer-backgrounding`,
  `--disable-backgrounding-occluded-windows`): the fake home folder has no login keychain and nobody can answer a keychain prompt
  on a runner; a window nobody looks at may be throttled. **Hypothesis, not confirmed:** the next hosted macOS run will confirm it
  (green), or `progress.log` will name the stage that hangs.
- **Cache** of `.vscode-test` per OS, architecture and version for the pinned legs (saved only after a green run).
- **On failure** the run uploads `results.txt`, one screenshot per failed test, the calls the fake CLI received and the VS Code logs
  (`.cache/e2e/run-*`, hidden folder, so `include-hidden-files`), 7 days, together with `progress.log` and `hung-window.png`. Not the VS Code profile or the VS Code build.
- Every third-party action is pinned to a full commit SHA with its version in a comment (`checkout` v7.0.1, `setup-node` v7.2.0, `cache` v6.1.0,
  `upload-artifact` v7.0.2), permissions stay `contents: read`, and the job has a 25 minute timeout.
- Validated with `npx --yes @action-validator/cli .github/workflows/ci.yml` (0.6.0, 2026-12-19; a GPL-3.0 tool run through
  `npx` only, not a dependency): no error on the workflow, errors on a deliberately broken copy.
  `actionlint` was not available. **Not verified on a hosted runner:** the job has not run on GitHub; the Xvfb, macOS and Windows paths are untested.

## Real CLI canary

The unit and end-to-end tests above use a fake `claude`. `test/canary/real-cli.js` is the one check that runs Familiar's own code
(`spawnPlan`, `run`, `AgentsSource.list()`, `ProcessTable`) against the **real** Claude Code CLI binary, so the Windows launcher
path and the macOS process handling are proven with the real program. It is not part of `npm test`.

| Where | Trigger | CLI version | Blocks? |
|---|---|---|---|
| `real-cli` job in `ci.yml` (calls `real-cli.yml`) on ubuntu, macos and windows, Node 22 | every push and pull request to `main` | pinned (`2.1.353`) | Yes |
| `canary.yml` (calls the same `real-cli.yml`) | Mondays 05:17 UTC, and on demand | `latest` | A red run is the warning; it is a separate workflow so it cannot fail the `ci.yml` runs the release gate reads |

What a run does, with a timeout on every step and no secret:

1. Installs `@anthropic-ai/claude-code@<version>` with `npm install -g --prefix <temporary folder>`: the launcher a user's `npm i -g`
   makes (`bin/claude` on macOS and Linux, `claude.cmd` on Windows), but nothing outside the temporary folder changes and nothing
   lands in the repository. The npm
   package is a wrapper whose postinstall copies the native binary over `bin/claude.exe`; with `--ignore-scripts` that file stays a
   placeholder script, so the job runs the package's `install.cjs` itself after the install. It prints the package and `claude --version`.
2. `node test/canary/real-cli.js <prefix>` with an empty `CLAUDE_CONFIG_DIR` (no account, no sessions, nothing started or removed):
   `spawnPlan` must resolve the launcher (Windows: the npm `.cmd` shim to the native `claude.exe`), `claude --version` must run through
   Familiar's `run`, `AgentsSource.list()` must return `[]` from `claude agents --json --all`, the process table must read this process
   with the operating system's own tool (`/proc`, `ps`, PowerShell), and a wrong path must reject with `ENOENT`.
3. Runs the script again with no CLI installed and requires a non-zero exit, so the check is known to be able to fail.
4. `node test/canary/hook-env.js <prefix>` (terminal approval cards, no account): renders Familiar's approval plugin, then asks the real
   CLI `claude plugin list --json` with `CLAUDE_CODE_PLUGIN_DIRS` set to the value `src/core/plugin-env.js` builds (the platform's own
   delimiter; a folder with a space). The plugin must pass `claude plugin validate` and be listed once, as scope `session`, for that
   value and for each shape the editor's concatenation can give (a user folder after, before and on both sides of ours); it must not be
   listed with no variable or with a relative folder. The same script runs again with no CLI and must fail. A hook fires only after a model
   call, so this does not prove an answer; that is `test/canary/hook-live.js` (below).

`test/canary/hook-live.js <launcher>` is a by-hand check with an account (not in CI): four transient `claude -p --model haiku` runs in a
private `HOME`, each asking for one file write, with the real plugin and hook program and a `HookSpool` standing in for the window. Result
of 2026-12-22 on Linux, CLI 2.1.348: window answers allow, the file is written; window answers no, it is not; a window with no tab (never acknowledges), the hook falls open after 2 s and the `-p`
run denies; no window, the hook asks nobody and the `-p` run denies. It starts no background job and reads nothing of the real `~/.claude`.

Run it locally (the download is about 250 to 320 MB; use a folder under `.cache/`):

```sh
prefix="$PWD/.cache/claude-cli" && mkdir -p "$prefix"
npm install -g --prefix "$prefix" --ignore-scripts --no-audit --no-fund @anthropic-ai/claude-code@2.1.353
node "$(npm root -g --prefix "$prefix")/@anthropic-ai/claude-code/install.cjs"
RUNNER_TEMP="$PWD/.cache" node test/canary/real-cli.js "$prefix"
```

When the weekly run fails: read which step failed. `version` or `agents` output differences mean a new CLI release changed what Familiar
parses (fix `src/core/model.js` `parseAgents` or the listing, then move the pinned version in `ci.yml`); an install failure is usually
the registry or a changed package layout. The canary lists nothing from an account, so it cannot see a changed row shape for real
sessions: that part stays covered by the unit tests' fixtures.

## The floor (VS Code 1.94.0)

`engines.vscode` is `^1.94.0`. Result of 2026-12-21: **all 30 tests and the reload check pass on VS Code 1.94.0** (commit
`286f582d285a0bc8cb4c5cf3217fc5811544b39a`, Electron 30, Node 20.16 in the extension host), two full runs in a row, on Linux under
Xvfb with `FAMILIAR_E2E_HEADED=1`, the way the `e2e` CI leg runs. Familiar itself needed no change: every failure on the way was in
the harness.

| # | What failed on 1.94.0 | Cause (harness, not Familiar) | Fix |
|---|---|---|---|
| 1 | The window died with SIGSEGV one second after start, with `--disable-extensions` and without Familiar | Electron 30 crashes when it creates a window on Chromium's headless Ozone platform (`--ozone-platform=headless`, the local default); other headless flags (`--headless=new`, `--headless=old`) need a display connection | Run under an X server, as CI does: `xvfb-run -a env FAMILIAR_E2E_HEADED=1 FAMILIAR_E2E_VSCODE=1.94.0 node test/e2e/run.js`. No code change |
| 2 | Every test file failed at load, with no message | `suite/index.js` calls `run({ isolation: 'none' })`, which exists from Node 22; the extension host of 1.94 runs Node 20.16, where the option is ignored and each file would run in a child process without the `vscode` module | `lib/node20-runner.js`: a small in-process runner with `describe`, `it`, `before`, `after`, `beforeEach` and `afterEach`, used only below Node 22 |
| 3 | `no WebSocket` when the suite connected to DevTools | Node 20 has no global `WebSocket` (it arrives in Node 22) | `lib/websocket.js`: a 130-line client, used only when the global is missing |
| 4 | Every section looked empty: `sections ["PROJECTS","BACKGROUND","ARCHIVED"], Background rows []` | 1.94 draws section titles in upper case with CSS, and `innerText` returns the transformed text | `lib/workbench.js` reads titles with `textContent` |

`test/e2e/harness-compat.test.js` (part of `npm test`) tests the client at every frame length boundary and the runner's hook order, timeouts
and failure reporting; two deliberate breakages of each were caught.

Limits of this result:

- Only `1.94.0` and the pinned `1.151.1` were run. Builds in between are **not** tested; Familiar's use of the extension API was not
  compared version by version (the manifest test and the unit tests use a fake `vscode`).
- On a local Linux machine without an X server the floor cannot be run (failure 1); the CI leg uses `xvfb-run`. The first hosted run of that leg is
  **[UNVERIFIED]**: it was run locally under an Xvfb 21.1 started from the Ubuntu package, not on GitHub.
- On the real desktop display, a headed 1.94.0 window failed a toast test of `open-flow.e2e.js` in 3 of 3 runs (a toast that did not show, or did
  not hide within 45 s; a different test each time), a `--headless=new` run on that display passed, and both Xvfb runs passed. A headed
  1.151.1 window on that display passed once. Run the floor on a virtual display only.
- A click on a row or an inline button can be lost while the view redraws (cause found 2026-12-21 with `familiar.open` traced in the
  extension host, under Xvfb on 1.94.0; the same failure hit the hosted 1.94.0 leg in 5 of 6 runs and once a macOS run on 1.151.1). Either the row
  the window still shows has been replaced, so VS Code answers `Actual command not found, wanted to execute familiar.open /N` (the extension
  host dropped that row's delegating command), or the row is replaced between mouse press and release, so nothing is opened and nothing is
  said. The command did not run in either case. `session.openRow` and `session.clickAction` therefore take `{ until, what }`: a probe for
  the FIRST observable effect (a notice, a call to the CLI; never the end of a long chain). The clicked row, and for an inline button the button itself, is tracked in the page (a redraw can keep the row element and still rebuild the button bar inside it: the click then reaches no handler, and the renderer log of a failing window shows no `CommandService#executeCommand` for it; inline buttons are pressed with the mouse); a click is
  made again (at most 5 clicks) only after the notice, after the command ran without its row (VS Code passes the row by a handle that the extension host drops on a refresh while the window keeps the same row element; Familiar then asks "Session" in a quick pick, seen in the screenshot of CI run 50698190686), or when nothing happened within 5 s and the view has replaced that row. A click with no
  effect whose row is still the clicked one reached it and failed, and the test fails ("reached its row but had no effect"). Every repeat is
  written to `progress.log` and to stderr (`# e2e click retry ...`). Use them for any click whose effect can be read; a click that must run
  once and has no readable effect is still made once. After a passed suite the window of 1 run in 15
  did not exit (the 5 min suite watchdog fired); not understood, **[UNVERIFIED]** whether it is Xvfb or 1.94.0.

## Machine budget

Measured on 2026-12-19 on 16 cores and 62 GB RAM, one window at a time, `nice -n 10`, full run of 22 tests and the reload check (105 s),
two runs, samples every second (`vmstat` for CPU, `MemAvailable` for RAM): peak CPU 39% and 56% of the machine, peak extra RAM 1.4 GB
and 1.8 GB (2.2% and 2.9% of total), peak 1-minute load 2.74 and 2.2 (2.18 before the first run), software rendering (headless,
`--disable-gpu`). One VS Code window at a time is the rule for a developer machine. Again on 2026-12-21 with 30 tests and the reload
check (117 s): peak CPU 43%, peak extra RAM 1.2 GB, peak 1-minute load 3.9.

## Limits

- Not covered: the button **Open Its Project** (it starts a second window for the other folder, which the suite does not run; the
  unit tests cover it), the 60 s expiry of the question (unit tests), the real chat panel (the stand-in records URIs and opens no
  chat), and anything that starts, stops or removes a real session. The panel hand-off goes as far as the URI reaching the stand-in.
- macOS and Windows have not been run by the author. Known differences handled in code and unverified there: the Windows fake CLI goes
  through `claude.cmd`, and the headless flag is Linux only.
- Rows are read from VS Code's DOM (see above); a VS Code upgrade can break the selectors.
- A virtual 1600 by 1200 window is set through DevTools so no row is scrolled out of the list.
- The fixture folders live under the repository's `.cache/`; `beta` carries an empty `.git` folder so that folder grouping
  does not depend on a repository above it.
- Reload Window is checked in a second window (see above), not inside the suite.

## Observations

| # | Severity | Observation | Proposed handling |
|---|---|---|---|
| O1 | Low | The extension host log sometimes holds `[error] No tree item with id '1/folder:background:...' found.` (one burst of three entries in 10 rounds of the suite, 2026-12-19). It follows rapid refreshes and view-mode switches; nothing is wrong on screen. It looks like VS Code asking for the children of a node a whole-tree refresh just replaced, and Familiar fires `onDidChangeTreeData` without an element | Test 10 tolerates exactly this message, so the log check stays stable. Option A: leave it. Option B: the engineer checks whether refreshing only changed nodes removes it, then deletes `KNOWN_HOST_NOISE` in the test. **Recommendation:** A, since it is not visible; take B only if users report stale rows |
| O2 | Low | The window under test shows the notification "All installed extensions are temporarily disabled" (the launcher passes `--disable-extensions` so that no built-in extension interferes). It is cleared by every reset | Leave it; the tests read notices by their text, and a test that counts notices uses `session.ownNotices()`, which leaves it out |
