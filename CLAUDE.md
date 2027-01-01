# Familiar for Visual Studio Code — project instructions

Familiar for Visual Studio Code (Marketplace id `vibeskoding.familiar`, package `familiar-vscode`) is a companion to the Claude Code
VS Code extension: it puts every Claude Code session in one VS Code sidebar and keeps a session working in the background
after its chat tab closes. Familiar's main product is the mobile app (`familiar-mobile`); Familiar exists only as the mobile
app and this extension (no separate core library or web app, decided 2026-12-21). Public, open source, MIT, copyright
"Vibeskoding". Repository `https://github.com/vibeskoding/familiar-vscode`.

## Layout
| Path | Holds |
|---|---|
| `src/core/` | Platform-neutral logic, **no `vscode` import**: session model, states, sort and colour rules, transcript parsing and search index, agent-view and process helpers, native session listing, trash and restore. Kept free of `vscode` so it stays testable without VS Code. |
| `src/vscode/` | Extension code that uses the VS Code API: activation, tree views, commands, terminals, chat-panel handoff. |
| `test/` | `node:test` files mirroring `src/` (`test/core/`, `test/vscode/`). |
| `media/` | Shipped assets: `activity.svg`, `icon.png`, `walkthrough/*.md`. |
| `docs/` | Product docs, `launch-kit.md`, brand sources in `docs/assets/`. |
| `reviews/` | Release reviews (appsec, compliance, code review, QA). |
| `.github/` | Issue and PR templates, `FUNDING.yml`. |

Never hard-code an absolute path of this checkout in any file; the folder may be renamed.

## Commands
| Task | Command |
|---|---|
| Install | `npm install` (Node ≥ 22) |
| Test | `npm test` (= `npm run test:unit` then `npm run test:page`; the page tests in `test/page/` drive Chrome or Chromium one file at a time and fail instead of skipping when `FAMILIAR_REQUIRE_BROWSER=1`, as CI sets it) |
| Related tests | `npm run test:related` (unit and page) and `npm run test:related:e2e`: only the tests of what changed and its related code against `origin/main` (`tools/test/related.js`; `--list` shows the choice). This is the run for every fix and feature (owner, 2026-12-25); `npm test` stays the manual full run |
| Build | `npm run build` (esbuild → `dist/extension.js`, `vscode` external, and the chat panel page in `dist/webview/`) |
| Package | `npm run package` (= `npx --yes @vscode/vsce@4.1.1 package`; runs the build first) |
| Debug | F5 with `.vscode/launch.json` (Extension Development Host) |

`.vscodeignore` ships only `dist/extension.js`, the chat panel page files `dist/webview/*.js`, `dist/webview/lang/*.js` and `dist/webview/LICENSES.txt` (never source maps), `media/`, `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE`, `NOTICE.md`.
Run heavy jobs (vsce, browsers) at `nice -n 10`.

## Rules
- Tests never touch the real `~/.claude`: they build a fake tree under `.cache/` and pass `configDir` explicitly.
- Never run `claude` commands that start, stop or remove real sessions while testing. Never open or read the official
  Claude Code extension's code (proprietary); interoperate only through its public identifiers.
- State the time and space complexity of non-trivial code; nothing quadratic on unbounded input; every spawn has a
  timeout; every timer and listener is disposed.
- No new runtime dependency without a recorded comparison of at least two candidates; the bundle ships only our code.

## Trademark rules (Anthropic) — must hold everywhere
- No "Claude", "Claude Code" or "Anthropic" in the product name, ids, command/setting/view/colour prefixes, icon or logo.
  Plain-text references are fine ("works with Claude Code"). The setting `familiar.claudePath` names the CLI it points to.
- Interop identifiers stay as they are: `anthropic.claude-code`, `claude-vscode.renameSessionTab`, webview id
  `claudeVSCodePanel`, `vscode://anthropic.claude-code/open`.
- Microsoft brand rules (https://code.visualstudio.com/brand, read 2026-12-21): in text, call it "Familiar for Visual
  Studio Code", never "VS Code Familiar" or "Familiar for VS Code"; write "Visual Studio Code" at its first mention in
  user-facing text. The Marketplace display name stays plain "Familiar": the Marketplace refused "Familiar for Visual
  Studio Code" as too similar to other "<X> for Visual Studio Code" names (0.1.5 publish, 2026-12-21).
- No spark, starburst or asterisk shapes (including codicons such as `sparkle`), no terracotta `#D97757` or cream palette.
- The disclaimer stays in `README.md`, `docs/index.md` and the long Marketplace description: "Familiar is an
  independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude and
  Claude Code are trademarks of Anthropic PBC."
- Sources: https://code.claude.com/docs/en/legal-and-compliance and https://www.anthropic.com/legal/trademark-guidelines.

## Commits and releases
- Small, descriptive commits: an imperative subject, then a body that explains why. No `Co-Authored-By` or any
  Claude/AI attribution trailer.
- Never commit secrets, `.env`, `*.vsix`, `dist/`, `.cache/`, `trash/`, `node_modules/`.
- Never push, publish (Marketplace or Open VSX), tag a release or create a remote repository without the owner's
  explicit go for that action.
- Bump `version` in `package.json` and add a `CHANGELOG.md` entry (Keep a Changelog) in the same commit.

## CI and release (GitHub Actions)
- `.github/workflows/ci.yml` (macOS: `ci-macos.yml`): every push and PR to `main` runs `npm ci`, the related unit, page
  and E2E tests and `vsce package` on Ubuntu, macOS and Windows with Node 22, and uploads each `.vsix` as an artifact.
- Related tests (owner, 2026-12-25: no full regression): the base is the PR's base, the previous `main` commit, and at
  release the newest published `v*` release (`gate` job). Everything runs when the dependencies, the lockfile, the build or
  the test runner change, when the base is unknown, and on a manual dispatch of `ci.yml`.
- `.github/workflows/release.yml`: a pushed `v*` tag runs a `gate` job (`actions: read`, `contents: read`; waits up to
  30 min for CI), a `package` job (unit tests, one `.vsix`, notes from CHANGELOG) next to the page tests in three
  parts (`page-tests`), a `publish` job that needs all of them (`id-token: write`,
  environment `marketplace`) that publishes tokenless with trusted publishing (`vsce publish --oidc`,
  `ovsx publish --trusted-publishing`), falls back to the `OVSX_PAT` secret only when the Open VSX step fails and the
  secret exists, and a `release` job that creates the GitHub Release. The decisions live in `tools/release/` (Node, no
  dependencies, tests in `test/release/`); the workflow only calls them:
  - `ci-gate.js`: the tagged commit needs no unfinished `ci.yml` run, a green `push` run on `main`, and no `ci.yml` run
    that failed after it (cancelled and skipped runs are ignored). A red or missing push run fails at once; unfinished
    runs are waited for (30 min), a missing push run for 5 min.
  - `channel.js`: the CHANGELOG heading of the version selects the channel. `## [X.Y.Z] - YYYY-MM-DD` is regular;
    `## [0.9.0] - 2026-12-28 - pre-release: release candidate 1` is the Marketplace and Open VSX pre-release channel
    (`vsce package --pre-release`, `vsce publish --pre-release`, `gh release create --prerelease`, the label in the
    Release title and notes). The `version` job output is written only after this parser accepted it; the step that reads
    `package.json` first checks the version with `parseVersion` and writes no output. Refused: the marker on a version >= 1.0.0 or < 0.7.0;
    a version in 0.7.0 to 1.0.0 without
    the marker; any other suffix; a missing, undated or repeated heading. `preflight.js` uses the same parser.
  - `rc-to-final.js`: the first regular release at or above `1.0.0` (`1.0.0`, or `1.0.1` or `1.1.0` when `1.0.0` was skipped)
    is refused unless a tag `v0.9.N` exists and the newest one that is a strict ancestor of the commit (a `v0.9.N` tag on the
    release commit itself does not count) AND has a published GitHub Release that is a pre-release and not a draft (same
    `gh release view` lookup and token as below; a candidate whose release run was refused, a draft, a regular release or a
    lookup that fails does not count, and the newest one that does is the base) differs from it only in `CHANGELOG.md`, `README.md`, files under `docs/`,
    `package.json` with only its `version` changed, and `package-lock.json` with only its two root version fields (`version`,
    `packages[""].version`) changed. A change to anything else, a dependency in the lockfile included, means a new candidate and
    a new soak. The guard ends only when a regular tag `v1.x.y` or higher is a strict ancestor AND has a published GitHub Release
    that is neither a draft nor a pre-release (`gh release view`, token of the gate job); a tag whose release run was refused
    does not end it, and a release that cannot be looked up counts as not published. Versions below `1.0.0` are not checked.
  - Dry run: a manual dispatch of `release.yml` (Actions, Run workflow, a branch) runs `gate`, `package` and `page-tests` with no
    tag and never `publish` or `release` (no environment, no `id-token`); the CI verdict is reported, not enforced.
  - Stages (owner, 2026-12-21): `0.7.x` alpha, `0.8.x` beta, `0.9.x` release candidate, all pre-release; `1.0.0` regular.
- One-time setup (owner): Marketplace publisher `vibeskoding` → Trusted Publishing → policy for owner `vibeskoding`,
  repo `familiar-vscode`, workflow `release.yml`, environment `marketplace`; GitHub environment `marketplace`; Open VSX
  namespace `vibeskoding` with a token in `OVSX_PAT` for the first version only, then a trusted publisher at
  https://open-vsx.org/user-settings/trusted-publishers (same repo, workflow, environment) and delete `OVSX_PAT`.
- Every third-party action is pinned to a full commit SHA with its version in a comment; permissions are least privilege.

**A feature branch is not done until its draft PR passed Linux and Windows CI (`ci.yml`)** (2026-12-28, after the 2.2.0
release kept failing on what an earlier run or a check would have caught). Open the draft PR when the work is finished and fix what fails there, on
the branch; the push still needs the owner's go, so ask for it with the work. Linux results say nothing about Windows
paths and timing: in 2.2.0 a test first met Windows in the release PR. Release day only merges and tags: a red run found
there means the branch was not done. In a test, wait for the condition it asserts (the announced update, the redraw of
the poll), never for a time, and pin the clock when a result depends on the minute.

Release procedure (only with the owner's go):
0. Before every push meant to ship: `FAMILIAR_PREFLIGHT_RELEASE=1 npm run preflight` passes, the build is installed in
   every VS Code the owner uses (local profiles Default and Lean, and the server), and the related tests
   (`npm run test:related`, `npm run test:related:e2e`, with `FAMILIAR_TEST_BASE` the last release tag) pass locally. No problem a check could catch may reach CI or a tag (owner, 2026-12-21).
   The README, the guide and the other user docs describe what the version adds, and their pictures show today's interface (owner, 2027-01-01).
   `tools/release/docs-current.js` refuses a release that adds features without a change in `README.md` and `docs/guide.md`, or with an open
   `<!-- CHECK` mark.
1. One commit: bump `version` in `package.json` and `package-lock.json`, add the dated heading to `CHANGELOG.md`:
   `## [X.Y.Z] - YYYY-MM-DD`, or for a pre-release `## [0.9.N] - YYYY-MM-DD - pre-release: <stage label>`.
2. Open a PR to `main`; merge once CI is green on all three operating systems.
3. Wait until the `main` push run of `ci.yml` on the merged commit is green (the release gate checks it, but a red
   run found there costs a tag). On the merged commit: `git tag vX.Y.Z`, then `git push origin vX.Y.Z`.
4. Watch the Release run: `gate` passes first (it fails with the reason when CI is red, the marker or version is
   refused, or the first regular release differs from the last candidate); approve the `marketplace` environment if reviewers are set.
5. Verify the Marketplace page (a pre-release shows "Pre-Release"; the regular version is unchanged), Open VSX and the
   GitHub Release (marked pre-release for the pre-release channel). After a partial failure, re-run the failed workflow
   (`--skip-duplicate` makes it safe); never move or reuse a tag.
6. Release candidate to 1.0.0: a candidate soaks in the pre-release channel (at least 7 days, proposal); then the 1.0.0
   commit changes only the files `rc-to-final.js` allows, with a regular heading (no marker). A marker on 1.0.0 is
   refused. A pre-release version is higher than the regular one it replaces, so a user on the pre-release channel moves
   to 1.0.0; a regular user never receives a pre-release.

## Reserved names
| Name | Use |
|---|---|
| `familiar` | Lowercase id prefix for commands, settings, views, colours, context and storage keys |
| `familiar-mobile` | The main Familiar app (mobile), bundle id `com.vibeskoding.familiar` |
