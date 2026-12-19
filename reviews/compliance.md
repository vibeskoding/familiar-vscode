# Compliance review: Familiar 0.1.0

Compliance analysis, not legal advice. Qualified counsel must review the items in "For counsel" before the first
public publish.

| Field | Value |
|---|---|
| Product | Familiar 0.1.0, VS Code extension, id `vibeskoding.familiar` (`package.json:2,6`), MIT, copyright "Vibeskoding" |
| Distribution | Public VSIX on the Visual Studio Marketplace; Open VSX via CI (`ovsx`); source on GitHub `vibeskoding/familiar-vscode` |
| Scope in | Anthropic marks and interop identifiers; brand assets and palette; disclaimers; Marketplace and Open VSX publisher terms (privacy, data disclosure, executables, licence, IP, listing accuracy); outbound licence and third-party notices; donation links |
| Scope out | Security design (appsec), code quality, trademark clearance of the name "Familiar" (counsel), tax and payments for donations |
| Phase | Phase 1 2026-12-19 (requirements, checklist). Phase 2 2026-12-19 (verdicts; 3 FAILs). **Re-check 2026-12-19: F1 and F3 fixed, F2 and P7 accepted by the owner as pre-publish conditions, VSIX rebuilt** |
| Package checked | `.cache/20261219_pkg/familiar-0.1.0.vsix`, 17 files, 58.72 KB (`.cache/20261219_pkg/vsce.log:10-34`), sha256 `4781a025b60f0ccb4783869e200a998950d561e49d3a456e1c630b143e4f4f1c` (as reported by the orchestrator; the agent has no shell to hash it) |
| Facts relied on | Orchestrator's briefs (2026-12-19): the VSIX `package.json` and `readme.md` equal the repo files; decisions J1, J2, J3, J7, J8 applied; J4, the README donation placeholders and the screenshot captions kept by explicit owner instruction. The VSIX is a zip the agent cannot open; its content is taken from `vsce.log` and the repo files |
| Author | compliance (legal-compliance-counsel agent); not counsel |

## Verdict

**Overall: PASS WITH CONDITIONS** for the rebuilt VSIX (sha256 `4781a025…f4f1c`). There are no open FAILs. Do not publish
until conditions P2-P7 hold and counsel has decided K1-K5. Two of the conditions were accepted by the owner (the
placeholders in P2 and the captions in P7); publishing with them unresolved would make the listing inaccurate (S4 §3(a)).

| Count | Value |
|---|---|
| Checklist items | 40 (C40 added on re-check) |
| PASS | **38**, of which 6 hold only with a condition or counsel item (C11 P7, C20 P3, C25 K2, C31 P2, C34 P3, C39 P4) |
| FAIL | **0** (F1, F3 fixed; F2 converted to owner-accepted condition P2) |
| N/A now | **2** (C36 checked at upload, P5; C38 owner actions, P6) |

## Phase 2 findings and resolution

| # | Finding | Resolution (re-check 2026-12-19) |
|---|---|---|
| F1 | Windows PowerShell and `node.exe` were not listed as launched programs | **Fixed**: `README.md:143-153`, `docs/privacy.md:19-28` list every program per OS and match `src/core/host.js:21,94-96,297-298` |
| F2 | README donation placeholders shipped | **Owner-accepted condition P2** (kept by explicit owner instruction) |
| F3 | Credentials sentence overstated | **Fixed**: `README.md:132`, `docs/privacy.md:10,15` ("never uses, stores or sends credentials ... keeps only status fields"); matches `src/core/sources.js:31-35` |

Phase 2 detail as found (kept for the record):

| # | Item | Finding (evidence) | Fix | Owner | Severity |
|---|---|---|---|---|---|
| F1 | C23 executables disclosed (S3 §8(d)) | `README.md:145` says Familiar runs `claude` and, where `/proc` is missing, `ps`, and "runs no other binary". On Windows it also runs `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` with `Get-CimInstance Win32_Process` (`src/core/host.js:22,67-69,296-297`). For an npm `claude.cmd` launcher it runs `node.exe` with the CLI's JS entry (`src/core/host.js:83-96`). `docs/privacy.md:12` has the same gap | `README.md:145`: "Familiar launches the `claude` CLI (path from `familiar.claudePath`, else `~/.local/bin/claude`, else `claude` on PATH; on Windows an npm `claude.cmd` launcher is run through its `node.exe`) and opens terminals for it. To see which process belongs to which window it reads `/proc` on Linux, runs `/bin/ps` on macOS, and runs Windows PowerShell (`Get-CimInstance Win32_Process`, read-only) on Windows. It runs no other program." Same facts in `docs/privacy.md:12` | writer | Medium: the listing must identify launched code |
| F2 | C31 donation links / listing accuracy (S4 §3(a), S3 §10(f)) | Shipped `readme.md` (= Marketplace page) shows the placeholders `<<KOFI_URL>>` and `<<SAWERIA_URL>>` (`README.md:183-184`) | Option A: owner supplies the two URLs and writer puts them in. Option B: delete the two lines until the accounts exist. **Recommendation: B**, because the release is not blocked on new accounts and the lines can return in 0.1.1. Then repackage | writer, with the owner's URLs or go-ahead | Medium: visibly unfinished and inaccurate listing |
| F3 | C21/C24 data-disclosure accuracy (S3 §8(b)(iii), S6 §8(b)) | `README.md:132` and `docs/privacy.md:15` say "Familiar never reads or handles Claude credentials or tokens". But Familiar parses whole job `state.json` files (`src/core/sources.js:100-106`, `src/core/trash.js:123-126`), and its own comment says the file "may also hold credentials, which are never read on" (`src/core/sources.js:31`). Behaviour meets S1 (nothing is used, stored or forwarded; only status fields are kept, `src/core/sources.js:32-35`); the sentence overstates it | Replace with: "Familiar never uses, stores or sends Claude credentials or tokens. A Claude Code state file it reads may contain such a value; Familiar keeps only the status fields and discards the rest." (in `README.md:132` and `docs/privacy.md:15`). `NOTICE.md` was already corrected on 2026-12-19 | writer | Low |

## Conditions before the first public publish

| # | Condition | Evidence / reason | Owner |
|---|---|---|---|
| P1 | ~~Rebuild the VSIX after F1-F3~~ **Done 2026-12-19**: rebuilt from the current tree with the corrected `NOTICE.md` (4.48 KB) | `.cache/20261219_pkg/vsce.log:16,34` | vscode-eng |
| P2 | **Owner-accepted.** The `sponsor` URL works only after GitHub Sponsors approves `vibeskoding`: publish after approval, or drop the field for 0.1.0. Before publish, the README placeholders `<<KOFI_URL>>` and `<<SAWERIA_URL>>` (shipped in the Marketplace page) must get real URLs or be removed. Before the repository goes public, the `custom` placeholders in `.github/FUNDING.yml:3` must be replaced or commented out | `package.json:23-25`; `README.md:190-192`; `.github/FUNDING.yml:1-3` | owner |
| P3 | Make the repository public before the Marketplace publish. vsce rewrites the README's relative icon to a GitHub URL (S5 "repository"), and `bugs`, `repository`, privacy and troubleshooting links point to GitHub; all 404 while it is private | `README.md:2,141,166`; `package.json:14-20` | owner |
| P4 | Replace `<<CONTACT_EMAIL>>` and turn on GitHub private vulnerability reporting | `SECURITY.md:7-8`; `CODE_OF_CONDUCT.md:39` | owner |
| P5 | Display name "Familiar" and name `familiar` must be free on both registries (S5: names must be unique). This is checked at upload; a web search on 2026-12-19 found no clash | C36 | owner |
| P6 | Before accepting the agreements, the owner reviews them with counsel (K5): S3 for the Marketplace, S6 v1.1 for Open VSX. The owner must also hold "owner" rights on the Open VSX namespace `vibeskoding` (S7) | C38 | owner |
| P7 | **Owner-accepted.** The caption lines `README.md:23,45,53,63` stay for now. Before publish, replace them with real screenshots or remove them. No screenshot may show a Claude or Anthropic logo: crop or blur the chat panel header | C11 | writer, designer |

## Sources

All read 2026-12-19. WebFetch output is a summary; quoted phrases below were taken from the rendered documents.

| # | Source | URL | Version / date shown |
|---|---|---|---|
| S1 | Claude Code docs, Legal and compliance | https://code.claude.com/docs/en/legal-and-compliance | Not dated |
| S2 | Anthropic Trademark Guidelines | https://www.anthropic.com/legal/trademark-guidelines | "Effective: Aug 1, 2024" |
| S3 | Microsoft Visual Studio Marketplace Publisher Agreement (via https://aka.ms/vsmarketplace-agreement) | https://cdn.vsassets.io/v/M283_20261213.2/_content/Visual-Studio-Marketplace-Publisher-Agreement.pdf | "Effective date: October 2026"; PDF title "APC Revisions 11-17-26" |
| S4 | Visual Studio Marketplace Participation Policies (via https://aka.ms/vsmarketplace-policies) | https://cdn.vsassets.io/v/M187_20210610.3/_content/Visual-Studio-Marketplace-Participation-Policies.pdf | "Last updated June 2021" |
| S5 | VS Code docs, Publishing Extensions | https://code.visualstudio.com/api/working-with-extensions/publishing-extension | Not dated |
| S6 | Eclipse Foundation Open VSX Publisher Agreement | https://www.eclipse.org/legal/documents/eclipse-openvsx-publisher-agreement.pdf | "Version 1.1 – September 2025" |
| S7 | Open VSX wiki, Publishing Extensions | https://github.com/EclipseFdn/open-vsx.org/wiki/Publishing-Extensions | Not dated |
| S8 | npm registry: esbuild 0.28.2 | https://registry.npmjs.org/esbuild/0.28.2 | `"license": "MIT"` |
| S9 | npm registry: @vscode/vsce 4.1.1 | https://registry.npmjs.org/@vscode/vsce/4.1.1 | `"license": "MIT"` |
| S10 | npm registry: ovsx 1.5.0 | https://registry.npmjs.org/ovsx/1.5.0 | `"license": "EPL-2.0"` |
| S11 | GitHub Actions licences | https://github.com/actions/checkout, https://github.com/actions/setup-node, https://github.com/actions/upload-artifact, https://github.com/actions/download-artifact (LICENSE on `main`) | MIT, "Copyright (c) 2018 GitHub, Inc. and contributors" |

## Obligations found

| # | Obligation | Source and exact text |
|---|---|---|
| O1 | No Anthropic or Claude Code name in our product, feature, or company name, or in our logo | S1 "Using the Claude Code name and logo": "you can't use the Claude Code or Anthropic names or logos as part of your own product, feature, or company name, in your own logo" |
| O2 | No use suggesting Anthropic built, endorses, or partners with Familiar | S1: "or in a way that suggests Anthropic built, endorses, or is partnered with your product"; S2: "You may not use our trademarks in a manner that implies Anthropic's sponsorship or endorsement" |
| O3 | Plain-text accurate reference is allowed | S1: "You can accurately say, in plain text, that your product has Claude Code preinstalled or that it runs Claude Code" |
| O4 | Any other use of marks (logos, design elements) needs written permission | S1: "Any other use of Anthropic's names or logos is governed by our Trademark Guidelines and requires our written permission"; S2: "Our trademarks include our names, logos, brand elements" |
| O5 | Claude Code binary unmodified, its sign-in methods not restricted, no paying for or reselling usage | S1 "Can customers offer Claude Code in their products?": "The Claude Code binary must not be modified"; "may not pay for, resell, or intermediate Claude usage" |
| O6 | Never collect, store, or intermediate Claude credentials or tokens | S1 "Authentication and credential use": "developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow" |
| O7 | Privacy policy if the Offering accesses, collects, or transmits personal data | S3 §8(b)(ii): "You must maintain a privacy policy if (i) your Offering accesses, collects or transmits any Personal Data to you or a third party" |
| O8 | Data disclosures in English in both the description and the README | S3 §8(b)(iii): "if your Offering accesses, collects or transmits any data to you or a third party, you must display the following information ... in both the package or extension description ... and the package or extension README" (items 1-6) |
| O9 | Launch no executable code beyond what the listing identifies | S3 §8(d): "must not install or launch executable code on the user's environment beyond what is identified in or may reasonably be expected from the Listing Information" |
| O10 | No obfuscation; ordinary minification allowed | S3 §6(d): "must not contain code that has been obfuscated, encrypted, packed"; "ordinary code minification ... is permitted" |
| O11 | No infringement of third-party IP; we license the Offering to users | S3 §4(b), §4(c); S6 §3(a): Listing Information must not violate "third-party trademarks or icons" |
| O12 | Listing accurate and kept up to date | S4 §3(a): "must be accurate and kept up to date"; S3 §10(f); S6 §8(b): Listing "not misleading" and describes "data collection functions" |
| O13 | Notifications clearly ours | S4 §1(d): "clearly marked as coming from them (and not from Microsoft)" |
| O14 | Documentation available or linked | S4 §1(i): "Publishers must make detailed technical documentation available" |
| O15 | Microsoft marks only per Microsoft guidelines | S3 §4(d) |
| O16 | Report security events | S3 §8(d), S4 §6 |
| O17 | Icon PNG at least 128x128 px, not SVG; README images https and not SVG except trusted badges | S5 |
| O18 | LICENSE file at the root | S5: "Add a LICENSE file to the root of your extension" |
| O19 | At most 30 keywords; unique name and display name | S5 |
| O20 | Open VSX: licence stated, data information disclosed, same identifier, namespace owner | S6 §4(a), §6; S7 |
| O21 | MIT notice in all copies | `LICENSE:12-13` |

Terms the owner accepts by publishing (the owner's legal commitment, not the agent's): S3 Washington law, King County
courts (§14(e)), indemnity (§11(c)), removal "for any reason or no reason" (§3(g)); S6 Belgian law, Brussels courts
(§11(c)), indemnity (§9(c)).

## Checklist (phase 2, 2026-12-19)

| # | Item | Requirement | Evidence | Verdict |
|---|---|---|---|---|
| C01 | Product name and display name | O1, O2 | `package.json:2-3` `familiar` / `Familiar`; `README.md:5` | PASS |
| C02 | Extension id | O1, O12, O19, O20 | `package.json:2,6` → `vibeskoding.familiar`; README links use the same id on both registries (`README.md:10-12,30`) | PASS |
| C03 | Command ids, titles, category | O1 | 34 commands, all `familiar.*`, category `Familiar`, no title names a Claude feature (`package.json:143-337`) | PASS |
| C04 | Setting ids and texts | O1, O3 | 11 settings, all `familiar.*` (`package.json:654-738`); `familiar.claudePath` names the CLI (allowed); Claude appears only as plain text in descriptions (`package.json:663,668,673,709`); no `ccrew` in `src/` (grep 2026-12-19: hits only in `test/`) | PASS |
| C05 | View container and view ids | O1 | `package.json:91-128`: `familiar`, `familiar.search/projects/background/archived` | PASS |
| C06 | Colour ids | O1 | `package.json:741-762`: `familiar.otherFolder`, `familiar.failed` | PASS |
| C07 | Other identifiers in the bundle | O1 | `dist/extension.js` contains only the interop tokens `anthropic.claude-code` (lines 4, 14), `claudeVSCodePanel` (14), `claude-vscode.renameSessionTab` (15); context keys `familiar.*` (`package.json:105,387`); walkthrough id `familiar.gettingStarted` (`package.json:765`) | PASS |
| C08 | Interop identifiers only | O3, NOTICE | `src/vscode/extension.js:21-22,667`; `src/core/model.js:184`; `package.json:581,588`; all are listed in `NOTICE.md` | PASS |
| C09 | Marketplace icon | O1, O4, O17 | `package.json:26` `media/icon.png`, PNG 128x128 (`docs/assets/brand/README.md:11`; image viewed 2026-12-19): black cat with green cursor eyes and a moon; no mark, letterform, spark or VS Code logo | PASS |
| C10 | Activity bar icon | O1, O4 | `media/activity.svg:1`: one path (cat head, two rectangular eye holes), `currentColor`; vsce accepted it (`.cache/20261219_pkg/vsce.log:23,34`) | PASS |
| C11 | Brand sources and other media | O1, O4 | `docs/assets/brand/*.svg`: no `claude`/`anthropic` text (grep); text is "Familiar" and tagline only; asset rules recorded in `docs/assets/brand/README.md:77-84`. No screenshots exist yet (P7) | PASS (screenshots: P7) |
| C12 | Palette | `CLAUDE.md:45`; O2 | Brand palette is cool navy/lavender plus green `#5CF5A6` (`docs/assets/brand/README.md:27-40`); hex values in SVGs match it plus UI greys and a pink guide line `#FF4D9A` (`preview-sheet.svg:130`); no `#D97757`, `#F0EEE6`, `#FAF9F5` in any asset (grep). Contributed oranges are CIE76 ΔE ≥ 28 from `#D97757` (`package.json:746-749`). Banner `#0F1226` (`package.json:28`) | PASS |
| C13 | Spark, starburst, asterisk shapes incl. codicons | `CLAUDE.md:45`; O2 | Codicons in `src/`: `terminal`, `error`, `comment-discussion`, `folder`, `account`, `comment` (`src/vscode/views.js:45,123,135,190`; `src/vscode/terminals.js:31`), `circle-filled`, `loading~spin` (`src/core/model.js:18-43`); manifest codicons `package.json:148-335` are not spark-like; `sparkle` absent from `src/` and `dist/` (grep) | PASS |
| C14 | Disclaimer in README | `CLAUDE.md:46-48`; O2 | `README.md:198`, exact text | PASS |
| C15 | Disclaimer in docs index | As C14 | `docs/index.md:5`, exact text | PASS |
| C16 | Disclaimer in Marketplace long description | As C14 | Packaged `readme.md` equals `README.md` (orchestrator; `vsce.log:19`) → `README.md:198` | PASS |
| C17 | Short description wording | O2, O3, O8 | `package.json:4`: "...works with Claude Code. Unofficial, no telemetry." (199 characters); plain-text reference, non-affiliation and data line. Whether the short line satisfies all six §8(b)(iii) points is K3 | PASS |
| C18 | Keywords | O2, O3, O19 | 29 keywords (`package.json:39-69`), ≤ 30; `claude code` kept as referential use, bare `claude` dropped (J1) | PASS |
| C19 | Affiliation wording everywhere | O2 | "official" refers only to Anthropic's own extension (`README.md:35,88`; `docs/faq.md:12`; `docs/getting-started.md:10`); non-affiliation in `docs/faq.md:6`, `CONTRIBUTING.md:54-58`, `SUPPORT.md:15`; no Anthropic logo in any file | PASS |
| C20 | Privacy statement | O7, S4 §3(a)(i)(7) | `docs/privacy.md:1-40`; linked from `README.md:141` and `docs/index.md:13` | PASS (link live after P3) |
| C21 | Data disclosures (6 points) | O8, O12, S6 §6, §8 | `README.md:127-141` covers when (timer and on action, automatic reads), what, use and storage, destination ("Nowhere by Familiar"), personal data, and the CLI's background transmission through `familiar.continueOnClose` (`README.md:137`); actions without a click through settings disclosed (`README.md:131`); credentials wording fixed (`README.md:132`, `docs/privacy.md:15`) | PASS (re-check; was FAIL F3) |
| C22 | Telemetry: none | O8, O12, S6 §8(a) | `dist/extension.js` requires only `path`, `child_process`, `fs`, `os`, `crypto`, `vscode` (grep); no `http`, `https`, `net`, `tls`, `fetch(`, `WebSocket`, telemetry API in `src/` or `dist/`. The only URL in `src/` is the install guide, opened in the browser on the user's click (`src/vscode/cli.js:8,80`) | PASS |
| C23 | Executables launched are disclosed | O9 | Launched: `claude` (`src/vscode/extension.js:53,111`; `src/core/sources.js:59`), terminals running it (`src/vscode/terminals.js:22-30`), `/bin/ps` (`src/core/host.js:21,298`), Windows PowerShell (`src/core/host.js:297`), `node.exe` for `.cmd` launchers (`src/core/host.js:94-96`). All five listed in `README.md:143-153` and `docs/privacy.md:19-28` | PASS (re-check; was FAIL F1) |
| C24 | Claude credentials not used, stored or forwarded | O6 | No `credential`, `keychain`, `oauth`, `ANTHROPIC_API_KEY`, token handling in `src/` or `dist/` (grep); job state reduced to status fields (`src/core/sources.js:32-35`); trash moves files only inside `~/.claude` (`README.md:107`). Behaviour PASS; wording see F3 | PASS |
| C25 | Claude Code run as installed | O5 | User's binary run via `execFile` without a shell and without modification (`src/core/host.js:140-144`); no sign-in handling; Familiar is free (`package.json:22`). Applicability of the Commercial Terms clause is K2 | PASS (subject to K2) |
| C26 | Outbound licence MIT | O11, O18, O20, O21 | `package.json:7` `MIT`; `LICENSE:1-21` "Copyright (c) 2026 Vibeskoding"; shipped as `extension/LICENSE.txt` (`vsce.log:15`); `README.md:192-194` | PASS |
| C27 | NOTICE.md | Brief; O2 | `NOTICE.md` at root, corrected 2026-12-19 phase 2; `.vscodeignore:9`; shipped in the rebuilt VSIX (`vsce.log:16`, 4.48 KB) | PASS |
| C28 | No third-party code shipped | O11, O21 | No `dependencies` in `package.json` (only `devDependencies.esbuild`, `package.json:853-855`); 17 files in the VSIX, all Familiar's own (`vsce.log:15-32`); no `node_modules` in `dist/extension.js` (grep count 0) | PASS |
| C29 | Build and CI tool licences | O21 (not triggered) | esbuild 0.28.2 MIT (S8); vsce 4.1.1 MIT (S9) and ovsx 1.5.0 EPL-2.0 (S10) from `tools/release/package.json:6-9`; actions checkout, setup-node, upload-artifact, download-artifact MIT (S11), SHA-pinned (`.github/workflows/ci.yml:41,46,73`; `.github/workflows/release.yml:48,53,112,145,152,158,222`); none shipped; all listed in `NOTICE.md` | PASS |
| C30 | No obfuscation | O10 | `esbuild.js:16-18`: `minify` in production, no obfuscator plugin | PASS |
| C31 | Donation links | O12; O2 | `sponsor` kept (`package.json:23-25`); `README.md:191-192` placeholders shipped, kept by the owner; no wording links donations to Anthropic (`README.md:186-194`) | PASS only with owner-accepted condition P2 (was FAIL F2) |
| C32 | Pricing | S4 §4 | `package.json:22` `Free` | PASS |
| C33 | Notifications identify Familiar | O13 | 31 notifications through `vscode.window.show*Message` (grep: `src/vscode/extension.js` 19, `deletion.js` 9, `cli.js` 2, `terminals.js` 1); VS Code labels the source extension (platform behaviour, not re-tested); none claims to come from Microsoft | PASS |
| C34 | Documentation and support links | O14, O12 | Usage, settings, troubleshooting in `README.md:27-166`; `docs/index.md:7-15`; `package.json:13-21` | PASS (links live after P3) |
| C35 | README and CHANGELOG images | O17 | Icon PNG via relative path, rewritten by vsce (S5); badges from GitHub Actions and img.shields.io (`README.md:9-13`); vsce packaged without an image error (`vsce.log:34`); `CHANGELOG.md` has no images | PASS |
| C36 | Unique name and display name | O19 | Checked at upload (P5) | N/A now (P5) |
| C37 | Microsoft marks | O15 | No VS Code logo in icon, banner or brand assets (C09-C12); "VS Code" in plain text only; non-affiliation in `NOTICE.md:17-18` | PASS |
| C38 | Open VSX readiness | O20, S6 §3(a) | Same id (`README.md:12,30`); licence set (`package.json:7`); data information in the README (`README.md:127-141`); namespace ownership and acceptance of the agreement are owner actions (P6) | N/A now (P6) |
| C40 | Delete scope disclosed (added on re-check) | O8 (use, storage, retention), O12 | Delete moves `file-history/<sid>/` and `tasks/<sid>/` as well (`src/core/trash.js:13,45-46,188`). It never edits the shared `history.jsonl`: the code has a note (`src/core/trash.js:17`) and no write to that file (grep of `writeFile`/`rename`/`rm`/`unlink` in `src/`: writes only in `trash.js`, `pending.js`, `windows.js`). Both points disclosed, including that deleted prompts stay in the CLI's up-arrow history (`README.md:107`; `docs/privacy.md:37,62`) | PASS |
| C39 | Security event channel | O16 | `SECURITY.md:1-31` present; fallback email placeholder (`SECURITY.md:8`, P4) | PASS (P4) |

## Judgement calls (phase 1) and decisions

| # | Question | Recommendation | Decision (orchestrator, 2026-12-19) |
|---|---|---|---|
| J1 | Keyword `claude` | Drop, keep `claude code` | Done (`package.json:39-69`) |
| J2 | Ship `NOTICE.md` | Ship | Done (`.vscodeignore:9`) |
| J3 | Short description | Add "unofficial" and a data line | Done (`package.json:4`) |
| J4 | `sponsor` and `FUNDING.yml` | Keep only when live | Kept per owner → condition P2 |
| J5 | Privacy policy | `docs/privacy.md` plus README section | Done (C20) |
| J6 | "Claude chat tab" wording | Plain text only, never a feature name | Holds (C03, C04) |
| J7 | Extension id | `name: familiar` | Done (`package.json:2`) |
| J8 | `ccrew` | Remove | Done (C04) |

## For counsel

| # | Item | Needed before |
|---|---|---|
| K1 | Clearance of the name "Familiar" and the cat icon as marks in the markets in scope; this review did not search trademark registers | First public publish |
| K2 | Whether S1 "preinstalling or running Claude Code in your products ... requires agreeing to our Commercial Terms" applies to a free extension that starts the user's own `claude`; Familiar meets the listed conditions (C25) | First public publish |
| K3 | Whether S3 §8(b)(ii)-(iii) are triggered by local access only, and whether `package.json:4`, `README.md:127-145` and `docs/privacy.md` satisfy them | First public publish |
| K4 | Disclaimer wording and referential use of "Claude Code" in the description and keyword | First public publish |
| K5 | Acceptance of S3 (Washington law, indemnity §11(c)) and S6 (Belgian law, indemnity §9(c)) | Before the owner clicks accept |

## Observation (non-blocking)

- `docs/privacy.md:30-38` ("What Familiar writes") does not list the per-window heartbeat files
  `windows.json.d/<pid>.json` in Familiar's global storage folder (`src/vscode/extension.js:72`;
  `src/core/windows.js:2-4,74-83`). They hold only `{ pid, startKey, at, intervalMs }`, contain no user content, and are
  removed with the global storage folder (`docs/privacy.md:55`). Suggested row for 0.1.1 or the next docs touch:
  "`windows.json.d/` in Familiar's global storage folder | One heartbeat per open window (process id, start time) | While
  a window runs". Not a FAIL: it is not data about the user, and it stays local.

## Not verified

- VSIX contents beyond `vsce.log` (the agent has no shell to unzip it). The orchestrator stated that the packaged `package.json` and `readme.md` equal the repo files.
- `dist/extension.js` was read as it stood in the worktree on 2026-12-19; that it is the build packaged in the VSIX is taken from `vsce.log:1-8` (the prepublish build ran during packaging).
- S2 was read through a summary tool; it has no rule on nominative use, keywords or disclaimers. Microsoft Marketing and Brand Guidelines (S3 §4(d)) were not read.
- How VS Code labels the source of a notification (C33) was not re-tested.

## Addendum 2026-12-19 (orchestrator)

P2 (donation links) is resolved: GitHub Sponsors is approved and public for the maintainer's personal account and Saweria
exists (https://github.com/sponsors/ifundeasy and https://saweria.co/ifundeasy, HTTP 200 on 2026-12-19). `package.json`
`sponsor`, `.github/FUNDING.yml` (`github: [ifundeasy]`, Saweria under `custom`) and the README "Support Familiar" section
use them; the README states that sponsorships go to the solo maintainer. The Ko-fi placeholder is removed. The screenshot
captions (P7) remain an owner-accepted condition.

## Owner decisions before the first publish (2026-12-19)

- P4: the contact address in `SECURITY.md` and `CODE_OF_CONDUCT.md` is ifundeasy@gmail.com (already public as the commit
  author); private vulnerability reporting is turned on when the repository is created.
- P7: 0.1.0 ships without screenshots; the four caption lines are removed from the README. Real screenshots, cropped so
  no Claude or Anthropic logo shows, are planned for 0.1.1.
- K1-K5: the owner accepts the residual legal risk and publishes without a counsel review. Mitigations in place:
  Anthropic marks appear only as plain-text references with the disclaimer, no Anthropic logo or palette, the user's own
  unmodified `claude` binary and sign-in, no credential handling.
- P3 and the appsec M-2 settings (environment `marketplace` with a required reviewer, tag ruleset on `v*`) are applied
  when the public repository is created, before the first tag push.
