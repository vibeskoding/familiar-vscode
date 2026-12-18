# Secure code review: Familiar 0.1.0

```text
Verdict: GO with conditions: no Critical or High finding; 2 Medium findings become follow-ups with owners and due dates
Change: familiar f98b72e...287cd68 (branch release/0.1.0; 47 files, +9,298 / -542 lines over src/, test/, package.json, .github/workflows/, tools/release/)
Reviewed: 2026-12-19 by application security engineer (appsec); authors: core-eng (src/core), vscode-eng (src/vscode, manifest, packaging)
Covers: this exact range only. New commits need a delta review.
```

- **Independence.** The reviewer wrote the security requirements (SR-1 to SR-26) but no code, tests or workflows in this range.
- **Range note.** The brief named HEAD as 3c8aed3. While this review ran, HEAD moved to 287cd68, which adds only `test/smoke/smoke.test.js` (263 lines). `src/` is identical at both commits.
- **Not covered: the VSIX.** The shipped `.vsix` (sha256 `3de3cbd2…f0f`, reported by the orchestrator) was not present in the worktree, so its hash was not checked against a build of 287cd68. See condition C-1.

## 1. Scope and method

| Item | Value |
|---|---|
| Inputs | Threat model and requirements of 2026-12-19 (T-1 to T-21, SR-1 to SR-26; held in the team's scratch area, not in this repository), the code at 287cd68, `package.json`, `media/walkthrough/*.md`, `.github/workflows/{ci,release}.yml`, `.github/dependabot.yml`, `tools/release/package.json` |
| Method | Source-to-sink trace for each untrusted source in section 2, requirement-by-requirement check (section 3), then the check areas of the brief |
| Severity | Shared scale: R (who can trigger, 1–3) + I (worst outcome, 1–3). 6 = Critical, 5 = High, 4 = Medium, 2–3 = Low. Calibration for a local extension: R2 = normal use, or data written by Claude sessions (which may be prompt-injected); R1 = needs arbitrary file writes as the same OS user outside a sandbox, or repository write access |
| Tests | `node --test "test/**/*.test.js"` at 287cd68: **205 pass, 0 fail** (1.36 s). The brief's 198 predates the smoke test commit |
| Scanners | None installed (gitleaks, semgrep, trufflehog, osv-scanner: `command -v` empty). `npm` 11.21.3 is present; no audit was run, because it sends dependency lists to a third-party service and that needs approval. Secret and personal-data checks were manual greps of `test/`, `media/`, `README.md` and `CHANGELOG.md` |
| Real data | No transcript or state file content was read. The sizes cited (24 GB estate, 1.43 GB largest file) come from read-only listings made in phase 1 |

## 2. Entry points and trust boundaries

| Entry point | Boundary | Who can trigger | Gate in code | Result |
|---|---|---|---|---|
| `claude agents --json --all` stdout | CLI output -> argv, paths, pids | Claude Code, sessions | ids validated before argv (`src/core/model.js:209-243`, `src/vscode/extension.js:94-97,583-589`); pid + start key before kill (`src/core/host.js:306-322`) | OK except L-1 |
| Transcripts `projects/<enc>/<uuid>.jsonl` | session-written text -> UI, index | sessions (prompt-injectable) | UUID file names only (`src/core/projects.js:118-121`), lstat skips links (`:179-180`), capped lines and index (`src/core/util.js:43-65`, `src/core/search.js:123-223`) | OK except M-1, L-2 |
| `jobs/<hex>/state.json` | credentials-bearing file -> summary | sessions | <= 1 MiB, allow-list `pickJob` (`src/core/sources.js:32-35,98-115`) | OK |
| `pending.json` in global storage | any same-user process -> window actions | same-user process | `parsePending` (`src/core/pending.js:20-46`), trust gate (`src/vscode/extension.js:544-551`), listed-session check (`src/vscode/requests.js:23-27`) | OK; SR-8b residual accepted |
| Trash `manifest.json` | same-user file -> file moves | same-user process | schema + fixed rel shapes + safeJoin + realpath + no-overwrite (`src/core/trash.js:46-56,299-380`) | OK except L-5 |
| Workspace settings | untrusted repo -> program path, polling | repo author | `claudePath` read from user settings only (`src/vscode/extension.js:48-53`), absolute existing path (`src/vscode/cli.js:50-57`), machine scope + restricted (`package.json`), intervals clamped (`src/vscode/extension.js:63-67`) | OK |
| Workspace trust | untrusted folder -> spawn cwd | repo author | `requireTrust` on every spawn path, home cwd for CLI calls in Restricted Mode (`src/vscode/cli.js:44,86-100`, `src/vscode/extension.js:60`) | OK |
| Commands, tree items, notifications | user gesture -> actions | user | modal for kill, remove, respawn, delete (`src/vscode/extension.js:681-692,786-798`, `src/vscode/deletion.js:81`) | OK except L-4 |
| Tag push `v*` -> release.yml | repository writer -> Marketplace and Open VSX | repository writer | OIDC, least-privilege jobs, SHA-pinned actions | M-2 |

## 3. Security requirement status

Applied: **21**. Partly applied: **5**. Not applied: **0**. Accepted residual: **1** (SR-8b).

| SR | Status | Evidence (file:line) | Gap |
|---|---|---|---|
| SR-1 absolute programs only | Applied | `src/core/host.js:31-34` (absolute PATH entries only), `:42-50`, `:104-115` (bare name refused with ENOENT), `:67-69` (System32 tools), `:21` (`/bin/ps`) | none |
| SR-2 no shell, `.cmd` via node | Applied | `src/core/host.js:84-97` (entry passes `isSafeRel`), `:113` (`.bat` refused), `:142` (`shell: false`) | integrated terminal path: L-3 |
| SR-3 argv boundaries | Applied | `src/core/model.js:209-243` (`--` before free text, `flagSafeName`, `requireSessionId`), `src/vscode/cli.js:20-22` | none |
| SR-4 identifier validation | **Partly** | `src/core/ids.js:7-22`, `src/core/host.js:306-308`; job ids checked at `src/vscode/extension.js:365,389,583-589,821`, `src/vscode/deletion.js:44` | L-1: `extension.js:410,418,637` pass `s.id` unchecked |
| SR-5 path containment | Applied | `src/core/ids.js:32-62`, `src/core/sources.js:15-18`, `src/core/trash.js:83-87` | none |
| SR-6 trash move (amended: EXDEV copy without links) | Applied | `src/core/trash.js:192-206` (exclusive mkdir 0700), `:209-222`, `:254-263` (atomic manifest 0600), `:271-296` (running check, rollback); tests `test/core/trash.test.js:307,331,369` | none |
| SR-7 restore | Applied | `src/core/trash.js:299-322` (schema, 1 MiB, 10,000 items), `:341-351` (conflict pre-check), `:358-380`; test `:290` | race window: L-5 |
| SR-8 pending.json | Applied | `src/core/pending.js:20-46,56-64,83-99`, `src/vscode/requests.js:11-27`, `src/vscode/extension.js:544-551` | lost update: SR-8b |
| SR-8b concurrent writers | **Accepted residual** | read-modify-write without a lock (`src/core/pending.js:67-81`) | Decision 2026-12-19 by the orchestrator: document for 0.1.0; impact is at most one dropped cross-window request (Low) |
| SR-9 kill identity (amended: pid + start key) | Applied | `src/core/sources.js:75-84` (start key from the listing snapshot), `src/core/host.js:311-322`, `src/vscode/extension.js:685`; tests `test/vscode/safety.test.js:27,53` | none |
| SR-10 Windows CIM query | Applied | `src/core/host.js:22,295-299` (fixed script, `-NoProfile -NonInteractive`, 10 s, 8 MiB) | cost: L-6 |
| SR-11 bounded reads | **Partly** | memory bounded: `src/core/util.js:43-65`, `src/core/search.js:123-223` (64 MiB default, 256 MiB ceiling, 4 MiB per file), `src/core/sources.js:103`, `src/core/projects.js:17-20` | M-1: each changed transcript is re-read from byte 0 (unbounded I/O and CPU); L-7 |
| SR-12 caches pruned | Applied | `src/core/projects.js:212-216`, `src/core/sources.js:118-121`, `src/core/search.js:152-165` | none |
| SR-13 state.json allow-list | Applied | `src/core/sources.js:32-35,106`; parse errors swallowed without input (`:113`) | none |
| SR-14 single-flight, clamped intervals | Applied | `src/core/util.js:23-36`, `src/core/sources.js:54-56`, `src/core/projects.js:140-143`, `src/vscode/lifecycle.js:56-114`, `src/vscode/extension.js:63-67` | none |
| SR-15 workspace trust | Applied | `src/vscode/cli.js:86-100`, `src/vscode/extension.js:60,374,433,544-551,867`, `src/vscode/terminals.js:21`; tests `test/vscode/activate.test.js:172,189` | none |
| SR-16 settings | Applied | `src/vscode/extension.js:48-53`, `src/vscode/cli.js:50-57`; tests `test/vscode/manifest.test.js:89,104` | none |
| SR-17 URIs and markdown | Applied | `src/core/model.js:183-186`, `src/vscode/extension.js:77-82,352-353`; no `MarkdownString` in `src/` | walkthrough links also use `workbench.view.extension.familiar` (built-in, argument-free): accepted |
| SR-18 destructive actions gated | **Partly** | modals at `src/vscode/extension.js:681-692,786-798`, `src/vscode/deletion.js:81`; pending.json cannot delete or kill (`src/vscode/requests.js:11-20`) | L-4: Stop has no modal; Open from pending.json or a notice can stop an idle background process (hand-off) |
| SR-19 sanitised errors | Applied | `src/core/text.js:18-22`, `src/vscode/cli.js:34-41`; every `showErrorMessage` uses `cliMessage` | status bar shows raw stdout: L-2 |
| SR-20 display text | **Partly** | `src/core/text.js:11-15`; used for titles (`src/core/projects.js:114-116`), names in argv and the manifest title | L-2 |
| SR-21 no content in logs | Applied | no `console.*` or OutputChannel in `src/`; workspaceState keeps only ids, names, folders (`src/vscode/extension.js:291-296`) | none |
| SR-22 disposal | Applied | `src/vscode/lifecycle.js:7-48`, `src/vscode/extension.js:845-850,868` | none |
| SR-23 file modes, remote URIs | Applied | `src/core/pending.js:15-16,90-92`, `src/core/trash.js:24-25`, `src/vscode/extension.js:77-82` | none |
| SR-24 exact cwd attribution | Applied | `src/core/projects.js:60-63,186`; delete uses the session's own id under its encoded folder (`src/core/trash.js:36-43`) | none |
| SR-25 linear regex | Applied | no RegExp built from input; `test/core/text.test.js` adversarial input | none |
| SR-26 release hygiene | **Partly** | tools from a lockfile with `--ignore-scripts` (`.github/workflows/release.yml:100,166`); VSIX allow-list (`.vscodeignore`) | L-8, L-9 |

## 4. Findings

Totals: Critical **0**, High **0**, Medium **2**, Low **9**.

| # | Sev (R, I) | CWE | OWASP | Location | Source -> sink | Exploit scenario | Fix and negative test |
|---|---|---|---|---|---|---|---|
| M-1 | **Medium** (R2: normal use while a session writes a large transcript; I2: denial of service of the extension host shared by every extension) | CWE-770 Allocation of Resources Without Limits or Throttling | API4:2023 | `src/core/search.js:189-223` (`load` streams from byte 0), `src/vscode/extension.js:247-273,703-705` (a search per keystroke, 250 ms debounce), `:278-286` (prebuild of all files) | transcript bytes -> `readLines` from offset 0 -> JSON.parse per line | As a user with a working session whose transcript is 1.4 GB, I type a search query. Every keystroke finds the file's mtime changed and re-streams and parses all 1.4 GB. Only the newest 4 MiB of messages is kept, but disk and CPU work grows with file size, and a running load cannot be cancelled. The extension host stays busy for seconds per keystroke. | Read only the tail: start at `max(0, size - maxFileBytes * 4)`, drop the first partial line, and on growth (same dev/ino, larger size) read only the appended bytes, as `ProjectsSource.scanGrowth` does (`src/core/projects.js:99-111`). Check `isCancelled` inside the line loop. Note that budgets count UTF-16 characters, so real heap use is about 2x the setting; say so in the setting's description or count bytes. **Test:** a 64 MiB synthetic transcript; spy on the read range: the first load reads <= 16 MiB; after appending 1 KiB, the next load reads <= 1 KiB plus one partial line; it fails today because `start` is 0 |
| M-2 | **Medium** (R1: holder of repository write or tag-push rights; I3: a release to every Marketplace and Open VSX user) | CWE-862 Missing Authorization | A01:2025 | `.github/workflows/release.yml:24-26` (any `v*` tag), `:134` and its comment "With no rules set, the job runs without waiting"; no check that the tagged commit is on `main` | tag push -> `publish` job with `id-token: write` -> registry trusted publishing | As a contributor with write access (or a stolen token with that scope), I push `v0.1.1` on an unreviewed branch commit. The workflow tests, packages and publishes it with OIDC; no second person approves and branch protection on `main` is bypassed. | (1) In repository settings, protect the `marketplace` environment with required reviewers and a deployment rule for `v*` tags only. (2) Add a tag ruleset restricting who can create `v*` tags. (3) In the `package` job, fail unless `git merge-base --is-ancestor "$GITHUB_SHA" origin/main` (fetch `main` first). **Test:** dry run on a fork: a tag on a branch commit fails at the ancestry check; a tag on `main` waits for approval. Settings (1) and (2) are outside the repository and were not verified here |
| L-1 | Low (R1: a crafted job id in the CLI listing needs same-user writes into the Claude config folder; I2: option injection into `claude stop`/`rm`) | CWE-88 Improper Neutralization of Argument Delimiters in a Command | A05:2025 | `src/vscode/extension.js:410,418` (handToPanel), `:637` (renameViaCli) | `s.id` from `claude agents --json` -> argv of `claude stop` / `claude rm` | An id such as `--all` (if the CLI accepts one) would reach argv as an option. All other call sites check `ids.isJobId` first. | Guard all three with `ids.isJobId(s.id)` (or route through `actOnJob`) and skip the CLI call when it fails. **Test:** a background row with `id: '--all'` opened in the panel never calls `runClaude` with it (extend `test/vscode/safety.test.js:93` to handToPanel and rename) |
| L-2 | Low (R2: session-written names, summaries and transcript text; I1: spoofed or garbled UI text) | CWE-150 Improper Neutralization of Escape, Meta, or Control Sequences | mapping not verified | `src/core/model.js:100-102` (`labelOf` returns raw `name`), `:160-172` (tooltip: raw summary and first prompt), `src/vscode/views.js:188,191` (search hits), `src/vscode/deletion.js:125,144` (manifest title, unvalidated length on read), `src/vscode/extension.js:574` (raw CLI stdout in the status bar), terminal titles built from `labelOf` | session JSON or transcript text -> tree labels, tooltips, notices, quick picks, terminal names | As a prompt-injected session, I set a summary with U+202E or ESC sequences. The tree shows a reordered or misleading label, and a 1 MiB manifest title fills a quick pick. | Apply `text.cleanDisplay` in `labelOf`, `tooltip` field values, `summaryOf`, search hit sentences, `validManifest` (cap `title` at 200 characters) and the status text. **Test:** `labelOf({name: 'a‮b\u001b[31m'})` equals `'ab[31m'`; a manifest with a 1 MiB title lists as 200 characters |
| L-3 | Low (R1: needs `claude.cmd` without `claude.exe` on Windows; I1: today's terminal arguments are fixed words or validated hex) | CWE-88 Improper Neutralization of Argument Delimiters in a Command | A05:2025 | `src/vscode/terminals.js:29-33` (`shellPath` = `claudePath()`), `src/core/host.js:36-39,57-64` (default lookup may return `claude.cmd`) | resolved program -> integrated terminal -> cmd.exe parses `shellArgs` | Spawns with `cp` avoid cmd.exe; the integrated terminal does not. Any future argument from data (a name, a prompt) would be parsed by cmd.exe. | Build the terminal command from `host.spawnPlan` (node + JS entry, no cmd.exe), or refuse `.cmd`/`.bat` for terminals with the existing ESHIM message. **Test:** on `platform: 'win32'` with only `claude.cmd`, the terminal options name `node.exe` and the shim's JS entry, or the open is refused |
| L-4 | Low (R2: any same-user process via pending.json, or a notice click; I1: an idle background process is stopped and the session moves to the chat panel, with no data lost) | CWE-841 Improper Enforcement of Behavioral Workflow | A06:2025 | `src/vscode/extension.js:781-784` (Stop without a modal), `:399-429` (hand-off stops idle sessions without asking), reachable from `src/vscode/requests.js:23-27` and the notice at `src/vscode/extension.js:163-164` | pending `open` / notice "Open" -> `open` -> `handToPanel` -> `claude stop` | A forged `open` request for a listed, idle background session of this folder stops its process and reopens it in the chat panel. | Treat it as a deviation from SR-18: give Stop a modal like Remove and Restart. Either let `handleRequest` call a variant of `open` that never stops a running background process (focus it, or show it in a terminal), or document that hand-off stops idle sessions by design. **Test:** a pending `open` for a background row with a pid makes no `runClaude(['stop', …])` call |
| L-5 | Low (R1: needs a file to appear between the conflict check and the move, plus a cross-device configuration; I2: that new file is deleted) | CWE-367 Time-of-check Time-of-use (TOCTOU) Race Condition | mapping not verified | `src/core/trash.js:209-222` (on copy failure `rm(to, {recursive, force})`), `:341-351` (conflict pre-check runs earlier) | restore target -> `cp` with `errorOnExist` fails -> `rm(to)` | A session resumed between Familiar's pre-check and its EXDEV copy writes the target; `cp` fails with EEXIST and the cleanup removes the session's new file. | Remove the partial copy only when this call created it: `mkdir`/`open` the target exclusively first, or skip the cleanup when the error code is `ERR_FS_CP_EEXIST`/`EEXIST`. **Test:** stub `cp` to throw EEXIST with a pre-existing target; assert the target still exists |
| L-6 | Low (R2: normal use on Windows; I1: CPU cost; every process's command line held briefly in memory) | CWE-770 Allocation of Resources Without Limits or Throttling | API4:2023 | `src/core/host.js:295-299`, `src/core/sources.js:58-64,67-73` (one snapshot per listing, every 5 s while a view is visible) | poll -> PowerShell `Get-CimInstance Win32_Process` (whole table) | Every poll starts PowerShell (hundreds of ms of CPU) and parses the command line of every process on the machine. | Query only the requested pids and their parents with a filter built from validated integers (`ProcessId=<n> OR …`), or reuse a snapshot for 30 s for pids whose start key is already known. **Test:** with an injected runner, two listings within 30 s run PowerShell once, and the filter holds only integers |
| L-7 | Low (R2: many project folders; I1: memory) | CWE-770 Allocation of Resources Without Limits or Throttling | API4:2023 | `src/core/projects.js:20,219-223` (50,000 cap per project folder, not per listing); each entry keeps up to 2,000 characters of first prompt (`:18,55`) | transcript heads -> `ProjectsSource.files` | Hundreds of folders under an open root, each with many transcripts, grow the cache past the intended bound. | Apply `MAX_FILES_PER_LIST` across the whole listing (newest first), and store only `firstLine(firstPrompt)` (<= 200 characters). **Test:** 3 folders x 30,000 synthetic files list at most 50,000 rows |
| L-8 | Low (R1: a compromised registry package would also need to match the lockfile integrity; I2: code execution in the CI or package job, whose token is read-only) | CWE-829 Inclusion of Functionality from Untrusted Control Sphere | A08:2025 | `.github/workflows/release.yml:94`, `.github/workflows/ci.yml:55` (root `npm ci` runs install scripts); `package.json` script `package` uses `npx --yes @vscode/vsce@4.1.1` | lockfile dependencies -> install scripts on the runner | Root install scripts run on the job that builds the released VSIX. | Use `npm ci --ignore-scripts`, then run the one script esbuild needs (`node node_modules/esbuild/install.js`) or install esbuild's platform package explicitly. Point the local `package` script at `tools/release` instead of `npx --yes`. **Test:** CI step log shows `--ignore-scripts` and the build still produces `dist/extension.js` |
| L-9 | Low (R2: anyone reading the public repository; I1: organisation and internal session names, no credentials) | CWE-212 Improper Removal of Sensitive Information Before Storage or Transfer | mapping not verified | `test/core/model.test.js:121-131,153-154,191,230` (present since the base commit f98b72e) | real session and project names -> public test fixtures | The repository goes public with names from a real working environment. | Replace them with synthetic names (`acme/finding: 9`, `/home/u/project`) and run the `sensitive-data-scan` procedure over `test/`, `docs/` and `media/` before publishing. **Test:** a fixture grep for the replaced names returns nothing |

## 5. Check areas

| Area | Result |
|---|---|
| Command and argument injection (incl. Windows `.cmd`) | Assessed: L-1, L-3; no shell anywhere (`src/core/host.js:142`) |
| Files and paths (trash, restore, manifest, ids, cwd, symlinks) | Assessed: L-5; containment, link handling, no-overwrite verified in code and tests |
| Cross-window trust (pending.json) | Assessed: OK; SR-8b accepted residual; L-4 |
| Process signalling (pid reuse) | Assessed: OK (pid + start key; -1, 0, own pid and parent refused) |
| Resource limits | Assessed: M-1, L-6, L-7 |
| Secrets and personal data (providerEnv, transcripts in errors, tooltips, logs) | Assessed: OK in code (SR-13, SR-19, SR-21); search hits show the user's own transcript text by design; L-9 for fixtures |
| URI handling, command links, markdown | Assessed: OK |
| Workspace trust and program-path scope | Assessed: OK |
| Release workflow permissions and OIDC | Assessed: job permissions minimal (`contents: read` default; `id-token: write` only in `publish`; `contents: write` only in `release`, which runs no npm), actions pinned to SHAs, `persist-credentials: false`, `github.ref_name` passed through `env` (no script injection), PAT fallback on one step only. M-2, L-8 |
| Authentication, sessions, CSRF, cookies, SQL, XSS, XML, SSRF, open redirect, cryptography | Not applicable: no server, browser frontend, database, XML parsing, outbound fetch of user URLs or cryptographic code in this extension |
| Shipped VSIX identity | Not part of this verdict (condition C-1) |

## 6. Verdict and conditions

**GO with conditions** for f98b72e...287cd68. There is no Critical or High finding, and every in-scope area was assessed.

| # | Condition | Owner | Due |
|---|---|---|---|
| C-1 | Before publishing, rebuild the VSIX from 287cd68 (or the tag commit) and confirm its sha256 equals the artifact that will be uploaded. A tag on any other commit needs a delta review | orchestrator / vscode-eng (packaging) | before the first tag push |
| C-2 | M-2 parts (1) and (2): configure the environment's required reviewers and the tag ruleset; add the ancestry check (3) | repository admin; vscode-eng (workflow) | before the first tag push |
| C-3 | M-1 follow-up: tail-only and incremental indexing | core-eng | 2027-01-31, or before 0.2.0, whichever comes first |
| C-4 | Low findings L-1 to L-9 are notes; L-1 and L-9 are one-line fixes and worth doing before the repository goes public | core-eng (L-5, L-6, L-7, L-9), vscode-eng (L-1, L-3, L-4, L-8), both (L-2) | at the owners' discretion |

The residual risk from SR-8b (pending.json lost update) was accepted on 2026-12-19 by orchestrator decision for 0.1.0.
