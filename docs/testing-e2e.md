# End-to-end tests

The unit tests (`npm test`) run Familiar against a fake `vscode` module. The end-to-end tests (`npm run test:e2e`) run the
built extension in a **real VS Code window** (an Extension Development Host) and check what a user sees: the sidebar
sections and their rows, the command palette, settings, context keys, notices and the extension host log. They catch UI
regressions that the fake module cannot show, such as a `when` clause that hides a view or a setting that no longer redraws.

Nothing in these tests touches the real `~/.claude`, starts a real `claude` process or installs the official Claude Code
extension. The window runs with a fake `HOME` and a fake `claude` CLI, both built from synthetic data for every run.

## Run it

```sh
npm ci --ignore-scripts      # once; installs @vscode/test-electron 3.1.0 from the lockfile
nice -n 10 npm run test:e2e  # builds dist/extension.js, then opens one headless VS Code window
```

| Item | Detail |
|---|---|
| Needs | Linux x64, Node 22 or newer, network on the first run (VS Code download, about 364 MB, kept in `.vscode-test/`, git-ignored) |
| Display | None. The window runs with Chromium's headless Ozone platform (`--ozone-platform=headless`), so `xvfb-run` is not needed. `FAMILIAR_E2E_HEADED=1` shows the window instead |
| VS Code build | Pinned to `1.151.1` in `test/e2e/run.js`; `FAMILIAR_E2E_VSCODE=<version>` tries another one |
| One window | The suite uses one VS Code window, tests run one after another |
| Duration | About 12 s on a warm machine (10 tests, 8.5 s of tests) plus the first-run download |
| Result | Exit code 0 when every test passes. On a failure the run folder `.cache/e2e/run-*` is kept with `results.txt`, the VS Code logs and a screenshot per failed test; on success it is removed |
| Flake check | `FAMILIAR_E2E_REPEAT=10 node test/e2e/run.js` runs the whole suite 10 times in one window |

If the download is slow (the built-in downloader took more than 15 minutes for 347 MB on the machine this was written on,
while `curl` of the same file ran at 1.4 MB/s), fetch the archive yourself and unpack it where the runner looks:

```sh
mkdir -p .vscode-test/vscode-linux-x64-1.151.1
curl -L -o .cache/vscode.tar.gz "https://update.code.visualstudio.com/1.151.1/linux-x64/stable"
tar -xzf .cache/vscode.tar.gz --strip-components=1 -C .vscode-test/vscode-linux-x64-1.151.1
touch .vscode-test/vscode-linux-x64-1.151.1/is-complete
```

## How it works

```mermaid
flowchart TD
  A[run.js builds the fake machine] --> B[VS Code starts with Familiar loaded]
  B --> C[suite runs in the extension host]
  C --> D[API calls: commands, settings]
  C --> E[DevTools reads the drawn workbench]
  D --> F[fake claude CLI and fake HOME]
  E --> F
```

| Part | File | What it does |
|---|---|---|
| Launcher | `test/e2e/run.js` | Creates `.cache/e2e/run-*` with the fake machine, downloads the pinned VS Code, starts it with an isolated user-data folder, extensions folder and logs folder, and a DevTools port on the loopback interface |
| Fake CLI | `test/e2e/fixtures/fake-claude.js` | Answers `agents --json --all`, `--resume <id> --bg [-- <prompt>]`, `stop`, `rm` and `attach` from a JSON state file; refuses anything else and refuses to run without `FAKE_CLAUDE_STATE`; logs every call to `FAKE_CLAUDE_LOG` |
| Fixture | `test/e2e/fixtures/data.js`, `build.js` | Two saved conversations, four background sessions (two running, one stopped a day ago, one idle for 30 days), two project folders (`alpha` is the workspace, `beta` is not), job state files, and user settings that set `familiar.claudePath` to the fake CLI. `data.js` is the oracle of the tests |
| Reader | `test/e2e/lib/cdp.js`, `workbench.js` | A small Chrome DevTools Protocol client (Node's `fetch` and `WebSocket`, no dependency) that reads section titles, tree rows, notices and the quick input, and presses keys |
| Session | `test/e2e/lib/session.js` | Activates the extension, resets every test to the same start (fixture state, default settings, no search, no notice) and waits until the default sidebar is drawn |
| Tests | `test/e2e/suite/familiar.e2e.js` | The ten tests below. `suite/index.js` runs them with `node:test` inside the extension host |

Why DevTools: the extension API cannot read what another extension's tree view shows, and Familiar exposes no test hook,
so rows are read from the rendered workbench. The selectors (`.part.sidebar .pane-header`, `.monaco-list-row`,
`.notifications-toasts .notification-toast`, `.quick-input-widget`) are VS Code internals, not API. That is why the VS Code
version is pinned; an upgrade is a deliberate change that may need selector fixes.

Test files end in `.e2e.js`, so `npm test` (`test/**/*.test.js`) never loads them.

## Tests

Expected results come from the manifest (`package.json`) and `fixtures/data.js`, never from what the extension prints.

| # | Test | Oracle | Negative or edge check |
|---|---|---|---|
| 1 | Activates and registers every contributed command | `contributes.commands` (39) | Lists the missing ones |
| 2 | Command palette lists Familiar commands and hides those whose context key is off | `menus.commandPalette` `when` clauses | `Move to Group` absent until `familiar.grouping.custom` is on, present after the toggle; `Rename Alias` (`when: false`) never listed |
| 3 | Projects, Background and Archived render; Projects lists the saved conversations | Fixture titles | The `docs` subfolder is a collapsed node; a session of a folder this window does not have open is not in Projects; Search is not shown |
| 4 | Background grouped by folder; the setting switches to custom groups | `familiar.background.groupBy` description | Workspace folder first with its count (2 and 1); the 30-day-old session is not in Background; custom mode shows one `Ungrouped` group of 3 |
| 5 | Sort picker sorts and keeps the choice | `familiar.sortBy` enum | Picks `Name Z to A` through the quick pick with the keyboard; the order of two rows flips and no row is lost |
| 6 | Search finds a word in a transcript | The fixture reply text | Only the matching session is listed (with `1 match`); Projects gives way to Search; clearing restores Projects; an absent word lists nothing |
| 7 | Archive age setting | `familiar.archiveAfterDays` (default 14) | Default archives the 30-day session; `0` archives nothing; `0.5` also archives the session idle for one day; running sessions are never archived |
| 8 | A background session that disappears from the listing | The fake CLI state | The row leaves Background after a refresh and the others stay |
| 9 | Needs-input notice | The notice text in `extension.js` | A running session turns `waiting`: a notice with an Open button names it; with `familiar.notify` off the next change shows none |
| 10 | Extension host log | VS Code log files | No `[error]` entry (one named exception, see O1); every call to the fake CLI was `agents --json --all`, so viewing sessions never starts, stops or removes one |

Each test starts from `reset()`, so the order does not matter. Waits are conditions with a 20 s bound; there are no fixed
sleeps and no retries. A failed test saves a screenshot to the run folder.

Verified to detect regressions (2026-12-19): with the built bundle patched, the tests failed as expected for
`isArchived` always false (7), notices disabled (9), a missing command registration (1), grouping forced to folder (2, 4),
the sort comparator ignoring the setting (5), search returning every session without hits (6) and the listing never
dropping a session (8). The bundle is a build output, not source.

## Runner choice

Need: start a pinned VS Code with Familiar loaded and run our tests in its extension host, on Node 22 (the version CI uses),
with as few dependencies as possible, and keep `node:test`, which the unit tests already use. Facts checked on 2026-12-19.

| Criterion | `@vscode/test-electron` 3.1.0 (chosen) | `@vscode/test-cli` 0.0.16 | Do without |
|---|---|---|---|
| Role | Downloads VS Code and launches it with a test runner module | CLI and `.vscode-test.mjs` config on top of test-electron, Mocha runner, c8 coverage, watch mode | Own download, checksum and spawn code |
| Licence | MIT | MIT | n/a |
| Node engine | `>=22` (4.0.0, published 2026-12-16, needs `>=24.5`) | `^20.19.0 \|\| >=22.12.0` | n/a |
| Released | 3.1.0 on 2026-07-24; repository pushed 2026-12-16, not archived | 2026-12-09; repository pushed 2026-12-13, not archived | n/a |
| Downloads, last 30 days (npm) | 5,330,841 | 2,455,132 | n/a |
| Installed packages | 38 (lock file diff), `npm audit`: 0 vulnerabilities | 118 together with test-electron; `npm audit` reports moderate advisories in `glob` and `minimatch` through `c8` and `mocha` (GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g) | 0 |
| OSV query, adopted version | no entries | no entries | n/a |
| Test framework | any, we pass a `run()` module and use `node:test` | Mocha, a second test framework next to `node:test` | n/a |
| Fit | Everything needed; the launch options (user-data dir, DevTools port, headless flags) are plain arguments | Adds config and Mocha we do not use | Re-implements what test-electron already tests |

**Decision (2026-12-19, qa-engineer, for the repository owner to confirm):** `@vscode/test-electron@3.1.0`, pinned exactly in
`package.json` and `package-lock.json`. It is the smaller tree (38 packages, no advisory), it needs no second test framework,
and the newest major (4.0.0) needs Node 24.5 while CI runs Node 22 and the release is three days old. Re-evaluate when CI
moves to Node 24.

Rejected: `@vscode/test-cli` (118 packages, moderate advisories in its tree, Mocha we would not use); doing without (more
code than the dependency). Considered and not evaluated further: `vscode-extension-tester` 8.33.0 (Apache-2.0, drives the UI
through Selenium, 18 direct dependencies); the 150 lines of DevTools client here give the same
view of the rendered window without it.

Sources: `npm view` and `npm audit` on 2026-12-19; `https://api.osv.dev/v1/query` on 2026-12-19; `https://api.npmjs.org/downloads/point/last-month/<package>`
(2026-11-18 to 2026-12-17); `https://api.github.com/repos/microsoft/vscode-test` and `.../vscode-test-cli`. OpenSSF Scorecard
data could not be fetched (api.scorecard.dev returned no JSON on 2026-12-19): **[UNVERIFIED]**. Transitive licences in the
lock file: MIT (60), ISC (3), `MIT OR GPL-3.0-or-later` (jszip), `MIT AND Zlib` (pako).

## Machine budget

Measured on 2026-12-19 on 16 cores and 62 GB RAM, one window, `nice -n 10`: peak CPU 31% of the machine (vmstat idle
samples every 2 s), peak extra RAM about 1.3 GB (2.2% of total), peak 1-minute load 2.48 (2.43 before the run), software
rendering (headless, `--disable-gpu`). One VS Code window at a time is the rule for a developer machine.

## Limits

- Not covered: opening a session in the official Claude Code chat panel, hand-off between the panel and Background, moving
  a session to another folder window, and anything that starts, stops or removes a session. Those need the proprietary
  extension or a real CLI and stay with the unit tests (fake `vscode`) and manual checks.
- The launcher runs on Linux x64. The fake CLI is a Node script with a shebang, which a Windows `claudePath` cannot run
  directly, and the headless flags are Linux only; macOS would show a window.
- Rows are read from VS Code's DOM (see above); a VS Code upgrade can break the selectors.
- A virtual 1600 by 1200 window is set through DevTools so no row is scrolled out of the list.
- The fixture folders live under the repository's `.cache/`; `beta` carries an empty `.git` folder so that folder grouping
  does not depend on a repository above it.

## Observations

| # | Severity | Observation | Proposed handling |
|---|---|---|---|
| O1 | Low | The extension host log sometimes holds `[error] No tree item with id '1/folder:background:...' found.` (one burst of three entries in 10 rounds of the suite, 2026-12-19). It follows rapid refreshes and view-mode switches; nothing is wrong on screen. It looks like VS Code asking for the children of a node a whole-tree refresh just replaced, and Familiar fires `onDidChangeTreeData` without an element | Test 10 tolerates exactly this message, so the log check stays stable. Option A: leave it. Option B: the engineer checks whether refreshing only changed nodes removes it, then deletes `KNOWN_HOST_NOISE` in the test. **Recommendation:** A, since it is not visible; take B only if users report stale rows |

## Proposal: optional CI job (not applied)

`.github/workflows/ci.yml` is unchanged. If the owner wants the suite in CI, add a separate Ubuntu-only job, non-blocking
until ten consecutive runs are green:

```yaml
  e2e:
    name: End-to-end (ubuntu-latest)
    runs-on: ubuntu-latest
    timeout-minutes: 15
    continue-on-error: true   # drop after ten green runs
    steps:
      - uses: actions/checkout@<full SHA, as the other jobs>
        with:
          persist-credentials: false
      - uses: actions/setup-node@<full SHA, as the other jobs>
        with:
          node-version: 22.x
          cache: npm
      - run: npm ci --ignore-scripts
      - uses: actions/cache@<full SHA>   # VS Code build, keyed by the pinned version
        with:
          path: .vscode-test
          key: vscode-1.151.1-linux-x64
      - run: npm run test:e2e
      - if: failure()
        uses: actions/upload-artifact@<full SHA, as the other jobs>
        with:
          name: e2e-run
          path: .cache/e2e
          retention-days: 7
```

Unverified on a hosted runner: headless Ozone should work without `xvfb`; if the image lacks a library, run
`xvfb-run -a npm run test:e2e` instead (the extra `--ozone-platform=headless` flag is harmless there).
Options: (A) the job above on every pull request, about 1 to 2 minutes plus the cached download; (B) nightly and before a
release only; (C) none. **Recommendation:** B first, then A once the suite has stayed green, because the suite reads VS Code
internals and a nightly run finds a breakage without blocking a pull request.
