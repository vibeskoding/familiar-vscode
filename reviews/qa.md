# QA review: Familiar 0.1.0

Final acceptance (Phase B), 2026-12-19. Build under test: branch `release/0.1.0`, HEAD `49ba6ca` (44 commits). Environment: Linux, Node v24.23.0 (CI uses Node 22), local disposable folders under `.cache/` only; the real `~/.claude` was never read or written.

## Verdict: ACCEPT WITH CONDITIONS

No product defect and no open High or Medium finding. Conditions before or at publication:

| # | Condition | Owner |
|---|---|---|
| C1 | QA-01: replace `<<KOFI_URL>>` and `<<SAWERIA_URL>>` (`README.md:191-192`) with real URLs or remove the lines. Kept by the owner's instruction; accepted as a pre-publish condition | owner |
| C2 | QA-02: add the four screenshots or delete the "Screenshot:" captions (`README.md:23,45,53,63`). Same acceptance | owner |
| C3 | QA-17: after the repository and the Marketplace item exist, recheck every `github.com/vibeskoding/familiar-vscode` and Marketplace link (both return 404 today) | orchestrator |
| C4 | QA-19 (Low): `docs/privacy.md:58` keeps one `[UNVERIFIED]` marker (VS Code user-data path on Windows); verify it or reword | writer |

## 1. Strategy in brief

| Level | What proves it | Where |
|---|---|---|
| Unit (core, no `vscode`) | `node:test` per module, fake config trees under `.cache/` | `test/core/` |
| Unit and integration (VS Code layer) | the extension activated against a fake `vscode` API | `test/vscode/` |
| Smoke (shipped pieces together, outside VS Code) | public core API on a fake `~/.claude`; the built `dist/extension.js` activated and disposed | `test/smoke/smoke.test.js` |
| Documentation against manifest and code | every id, default, range, colour, view, link and behaviour claim | section 4 |
| Package | `vsce ls` and `vsce package` content and README validation | section 5 |

Risk order: data loss (delete, restore), process safety (kill, stop), trust boundaries (Restricted Mode, `claudePath`), listing, search, documentation accuracy. Not covered by QA: a real VS Code host, a real `claude` CLI, manual Windows and macOS runs (CI runs the three-OS matrix), accessibility, load.

## 2. Results (all run by QA on HEAD `49ba6ca`)

| Command | Result |
|---|---|
| `npm run build` | OK, `dist/extension.js` sha256 `c4bdba55...7933c7a` |
| `npm test` | tests 273, pass 273, fail 0, skipped 0, 1.4 s |
| `npm test` after QA added 2 smoke tests | tests 274, pass 274, fail 0, skipped 0 |
| `node --test test/smoke/smoke.test.js` x3 | pass 8 each, no flake |
| `npx --yes @vscode/vsce@4.1.1 ls` | 12 files: `CHANGELOG.md`, `LICENSE`, `NOTICE.md`, `README.md`, `package.json`, `dist/extension.js`, `media/activity.svg`, `media/icon.png`, `media/walkthrough/01..07-*.md` |
| `vsce package` | 17 files, 58.72 KB, no warning; `extension/` tree identical (`diff -r`) to the coordinator's `.cache/20261219_pkg/familiar-0.1.0.vsix` (sha256 `4781a025...f4b1c`, matches the reported value) |
| `grep` of the bundle | 0 hits for checkout paths and for the removed tool's name |

Flaky tests: none. Pre-existing failures: none. Observation: 3 folders `.cache/test-vscode-*` (timestamps 07:08 to 07:11) existed after the coordinator's concurrent runs; QA's own full run created none (listing before and after identical). They are not QA's to delete; they look like left-overs of interrupted runs.

## 3. Smoke test (`test/smoke/smoke.test.js`)

| Test | Proves |
|---|---|
| fake tree under `<repo>/.cache` | `CLAUDE_CONFIG_DIR` points at the scratch tree, not `~/.claude` |
| every `src/core` module and `index.js` in a clean child process | `vscode` is never required; nothing outside `src/core` loads; only Node built-ins |
| `index.js` exports | one export per module file |
| list | titles: custom-title, then ai-title, then first prompt line; Unicode title and Unicode folder name |
| plan, delete, list trash, restore | dry run moves nothing; 6 items (transcript, session folder, job folder, session environment, file history, tasks) land in `trash/familiar-20261219T000000Z/`; another session, including its file history, is untouched; restore returns all 6 with identical content; entry leaves the listing; a second restore is refused |
| delete while running | refused, nothing moves |
| tampered manifest (added in Phase B) | a manifest with `../..` in an item is not listed and not restored; no file appears outside the config folder |
| built bundle | requires only `vscode` and Node built-ins; `activate()` registers exactly the 34 contributed commands once each; after dispose no timer is armed and no command remains |

Changes in Phase B: file-history and tasks fixtures (new delete behaviour) and the tampered-manifest test. Only the bundle test depends on `npm run build`; CI now builds first (`ci.yml`, new "Build" step), so it runs on all three OSes.

## 4. Phase A findings: status

| id | Sev | Finding | Status | Evidence |
|---|---|---|---|---|
| QA-01 | High | Ko-fi and Saweria placeholders `README.md:191-192` | **ACCEPTED** (owner's instruction), condition C1 | `grep '<<'` still hits |
| QA-02 | Med | Four screenshot captions | **ACCEPTED**, condition C2 | `README.md:23,45,53,63` |
| QA-03 | High | "runs no other binary" false on Windows | **FIXED** | `README.md:143-155` table lists `claude`, `node.exe` for `.cmd`, `/bin/ps`, `powershell.exe`; `privacy.md:12,23,26`; `troubleshooting.md:36-39` |
| QA-04 | Med | Delete "refuses while it runs" inaccurate | **FIXED**, and the code changed to match: delete refuses for a background, panel or terminal process; the modal offers only a **Stop** button, then the user deletes again (`deletion.js:13-31,83-110`); docs say the same in `README.md:100,107`, `concepts.md:44`, `faq.md:22`, `getting-started.md:38`, walkthrough 06, `CHANGELOG.md:21` |
| QA-05 | Med | Restricted Mode wording | **FIXED** | `README.md:160`, `troubleshooting.md:42-44`, `CHANGELOG.md:37` now list what still runs (home folder as cwd) and what is disabled |
| QA-06 | Med | Uninstall does not clear state | **FIXED** | `privacy.md:52-60` cites microsoft/vscode#119022 and gives removal steps |
| QA-07 | Med | Search cap wording | **FIXED** | `troubleshooting.md:48`: applies at once, LRU, no session left out, 4 MiB per file |
| QA-08 | Med | "every session" search scope | **FIXED** | `README.md:61`, `concepts.md:48` |
| QA-09 | Med | `panelSeen` and automatic actions | **FIXED** | `privacy.md:35`, `README.md:133` |
| QA-10 | Low | "never reads credentials" | **FIXED** | `privacy.md:15`: keeps only status fields, discards the rest |
| QA-11 | Low | `[UNVERIFIED]` markers | **FIXED**, one new marker left | QA-19 |
| QA-12 | Low | Trash path ignores `CLAUDE_CONFIG_DIR`; "job state" | **FIXED** | docs say `trash/` in Claude Code's config folder, "background job folder" |
| QA-13 | Low | Another folder opens a window only with the Claude Code extension | **FIXED** | `README.md:92`, walkthrough 02:7 |
| QA-14 | Low | Quoted CLI message | **FIXED** | `README.md:169`, `troubleshooting.md:7` quote `cli.js` text |
| QA-15 | Low | Walkthrough and guide link text | **FIXED** (walkthrough 03 and 05 edited) | `git diff` |
| QA-16 | Med | CI ran tests before the build | **FIXED** | `ci.yml` "Build" step before Test |
| QA-17 | Info | Remote links 404 | **OPEN**, condition C3 | pre-publish |
| QA-18 | Info | CLAUDE.md file list lacked NOTICE.md | not rechecked, out of the shipped set | n/a |
| QA-19 | Low | New: one `[UNVERIFIED]` in `docs/privacy.md:58` | **OPEN**, condition C4 | grep |

New-behaviour check (delete, file history, tasks): the plan lists `fileHistory` and `tasks` (`trash.js:13-15,45-46,188`), the confirm dialog carries `HISTORY_NOTE`, restore brings them back (smoke test, 6 items), manifests with other kinds or paths are rejected (smoke tamper test and `test/core/trash.test.js`). Docs match: `privacy.md:37`, walkthrough 06:5, `CHANGELOG.md:21`.

Docs-vs-manifest recheck: `.cache/20261219_qa/doccheck.js` reports 0 unknown commands or settings, 0 broken links or anchors, walkthrough media and `command:` links all resolve, disclaimer verbatim in `README.md` and `docs/index.md`, no Mermaid, images only `media/icon.png` and https badges, quick start 5 steps. (The one "unknown id" it prints is `familiar.panelSeen`, a workspace-state key, not a contribution.)

## 5. Owner brief: work items QA can observe

| Item | Verdict | Evidence |
|---|---|---|
| Rename to Familiar ids: 34 commands, 11 settings | PASS | node check: 34 commands, 11 settings, 0 without the `familiar.` prefix; name `familiar`, publisher `vibeskoding`, version 0.1.0, MIT |
| No removed-tool references | PASS | `git grep` hits only the test that asserts their absence (`test/vscode/manifest.test.js:89,96`) and the review files; bundle: 0 |
| Native listing, delete, restore with manifest | PASS | smoke tests (list, 6-item delete, restore, tamper) |
| Walkthrough contributes plus media | PASS | `familiar.gettingStarted`, 7 steps, 7 media files shipped in the VSIX |
| README sections | PASS | Quick start, Feature tour, Bullet legend, Actions, Settings, Privacy and data, What Familiar runs, Requirements, Troubleshooting, Roadmap, Support, Contributing, License, Disclaimer |
| CHANGELOG, Keep a Changelog | PASS | 1.1.0 header, `[Unreleased]`, `[0.1.0] - 2026-12-19`, link references |
| Community files | PASS | `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `SUPPORT.md`, `LICENSE`, `NOTICE.md`, issue templates (bug, feature, config), PR template, `FUNDING.yml` |
| `.gitignore` entries | PASS | `node_modules/`, `*.vsix`, `.cache/`, `trash/`, `**/.claude/settings.local.json`; `git ls-files` shows no tracked `dist/`, `.vsix`, `.cache`, `trash`, `node_modules` |
| `.vscodeignore` ships only what runs | PASS | `vsce ls` list in section 2 |
| `package.json` scripts `test` and `package` | PASS | `node --test "test/**/*.test.js"`; `npx --yes @vscode/vsce@4.1.1 package` |

## 6. Adversarial checks done

Tampered manifest with path traversal (rejected, nothing written outside); delete while a session runs (refused); another session's files untouched by a delete; second restore refused; bundle disposed with timers armed (none left); Unicode titles and folder names; package contents compared byte-for-byte with the coordinator's artifact.

## 7. What this does not cover

Real VS Code, real CLI, concurrency across two windows with real processes, manual Windows and macOS behaviour, accessibility of the tree icons and colours (colour is the only state cue besides shape: review with `accessibility-review` if required), load with thousands of transcripts (core has bounded scans and tests, not load-tested).

## Addendum 2026-12-19 (orchestrator)

C1 is resolved: the owner supplied live donation links (GitHub Sponsors https://github.com/sponsors/ifundeasy and
Saweria https://saweria.co/ifundeasy, both HTTP 200 on 2026-12-19); the Ko-fi entry is removed. `grep '<<KOFI\|<<SAWERIA'`
over README.md, docs/, package.json and .github/ finds nothing. C4 is resolved by commit 8663eac (VS Code user folder per
OS cited from the VS Code settings documentation).

C2 is resolved by the owner's decision of 2026-12-19: 0.1.0 ships without screenshots and the four "Screenshot:" caption
lines are removed from README.md; real screenshots are planned for 0.1.1.
