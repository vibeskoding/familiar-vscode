# Compliance review: Familiar 0.1.0

Compliance analysis, not legal advice. Qualified counsel must review the items in "For counsel" before the dates named
there.

| Field | Value |
|---|---|
| Product | Familiar 0.1.0, VS Code extension, package `familiar-vscode`, publisher `vibeskoding`, MIT, copyright "Vibeskoding" |
| Distribution | Public VSIX on the Visual Studio Marketplace; later Open VSX (CI with `ovsx`); source on GitHub |
| Scope in | Anthropic marks and interop identifiers; brand assets and palette; disclaimers; Marketplace and Open VSX publisher terms (privacy, data disclosure, licence, IP, listing accuracy); outbound licence and third-party notices; donation links |
| Scope out | Security design (appsec), code quality, trademark clearance of the name "Familiar" (counsel), tax and payments for donations |
| Phase | **Phase 1, 2026-12-19**: requirements and checklist drafted; verdicts PENDING. Phase 2 sets PASS/FAIL/N/A against the merged tree and the built VSIX |
| Facts relied on | Brief from the orchestrator (2026-12-19); `CLAUDE.md:40-49` trademark rules; `package.json` and `.vscodeignore` in the integration worktree as of 2026-12-19; Familiar has no telemetry and no runtime dependencies (owner's statement, verified in phase 2) |
| Author | compliance (legal-compliance-counsel agent); not counsel |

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
| S11 | GitHub Actions licences | https://github.com/actions/checkout, https://github.com/actions/setup-node, https://github.com/actions/upload-artifact (LICENSE on `main`) | MIT, "Copyright (c) 2018 GitHub, Inc. and contributors" |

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
| O8 | Data disclosures in English in both the description and the README | S3 §8(b)(iii): "if your Offering accesses, collects or transmits any data to you or a third party, you must display the following information ... in both the package or extension description ... and the package or extension README" (items 1-6: conditions incl. "automatically in the background", categories, use and retention, destination, anonymisation) |
| O9 | Launch no executable code beyond what the listing identifies | S3 §8(d): "must not install or launch executable code on the user's environment beyond what is identified in or may reasonably be expected from the Listing Information" |
| O10 | No obfuscation; ordinary minification allowed | S3 §6(d): "must not contain code that has been obfuscated, encrypted, packed"; "ordinary code minification ... is permitted" |
| O11 | No infringement of third-party IP; we license the Offering to users | S3 §4(b): "must not infringe or misappropriate any intellectual property"; §4(c): "You, not Microsoft, will license ... your Offerings"; S6 §3(a): Listing Information must not violate "third-party trademarks or icons" |
| O12 | Listing accurate and kept up to date | S4 §3(a): "must be accurate and kept up to date"; S3 §10(f): information "true, accurate, current, and complete"; S6 §8(b): Listing "not misleading" and describes "data collection functions" |
| O13 | Notifications clearly ours | S4 §1(d): notification "clearly marked as coming from them (and not from Microsoft)" |
| O14 | Documentation available or linked | S4 §1(i): "Publishers must make detailed technical documentation available" |
| O15 | Microsoft marks only per Microsoft guidelines | S3 §4(d): licence to Microsoft Marks "solely as described in the Microsoft Marketing Guidelines" |
| O16 | Report security events | S3 §8(d) and S4 §6: "report suspected security events ... at the earliest opportunity" (owner: appsec) |
| O17 | Icon PNG at least 128x128 px, not SVG; README images https and not SVG | S5: "may not be an SVG"; "PNG file of at least 128x128px"; "Image URLs in README.md and CHANGELOG.md need to resolve to https URLs" |
| O18 | LICENSE file at the root | S5: "Add a LICENSE file to the root of your extension" |
| O19 | At most 30 keywords; unique name and display name | S5: "more than 30 keywords"; "requires the extension name to be unique"; "The same rule applies for the display name" |
| O20 | Open VSX: licence stated (else MIT applies), data information disclosed, same identifier, namespace owner | S6 §4(a): if no licence is specified the Offering is "made available under the MIT license"; S6 §6 "Data Information" if you collect data on use; S7: "use the same identifier between registries", "you must own the ... namespace" |
| O21 | MIT notice in all copies | MIT licence text, `LICENSE:12-13`: "The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software" |

Terms the owner accepts by publishing (owner's legal commitment, not the agent's): S3 governing law Washington State,
King County courts (§14(e)), indemnity of Covered Parties (§11(c)), Microsoft may remove "for any reason or no reason"
(§3(g)); S6 Belgian law, Brussels courts (§11(c)), indemnity of Eclipse (§9(c)).

## Checklist

Verdicts are PENDING until phase 2. "Now" records what the integration tree showed on 2026-12-19 as early warning,
not a verdict.

| # | Item | Requirement | Evidence to check (phase 2) | Now (2026-12-19) | Verdict |
|---|---|---|---|---|---|
| C01 | Product name and display name | O1, O2 | `package.json` `name`, `displayName`; README title | `familiar-vscode`, `Familiar` (`package.json:2-3`): no mark | PENDING |
| C02 | Extension id | O1, O12, O19, O20 | `publisher` + `name` = shipped id; docs and Open VSX use the same id | Brief says `vibeskoding.familiar`; manifest gives `vibeskoding.familiar-vscode` (`package.json:2,6`). See J7 | PENDING |
| C03 | Command ids, titles, category | O1 | Every `contributes.commands[].command` starts `familiar.`; no title names a feature after Claude/Anthropic | All 33 commands `familiar.*`, category `Familiar` (`package.json:129-317`) | PENDING |
| C04 | Setting ids and texts | O1, O3 | Every setting `familiar.*`; `familiar.claudePath` allowed (names the CLI); descriptions use Claude only as plain text; code reads only declared settings | 10 settings `familiar.*` (`package.json:593-670`); code also reads undeclared `familiar.ccrewPath` (`src/vscode/extension.js:41`) | PENDING |
| C05 | View container and view ids | O1 | `viewsContainers`, `views` ids `familiar*`; names Search, Projects, Background, Archived | `package.json:76-113` | PENDING |
| C06 | Colour ids | O1 | `contributes.colors[].id` start `familiar.` | `familiar.otherFolder`, `familiar.failed` (`package.json:673-694`) | PENDING |
| C07 | Context, storage, and other keys | O1 | grep built `dist/extension.js` for `claude`/`anthropic` tokens; only interop identifiers (C08), CLI name `claude`, Claude Code file paths, and plain-text UI strings remain | Not yet built | PENDING |
| C08 | Interop identifiers only | O3, NOTICE.md | Only `anthropic.claude-code`, `claude-vscode.renameSessionTab`, `claudeVSCodePanel`, `vscode://anthropic.claude-code/open`, `claude` CLI, `~/.claude`/`CLAUDE_CONFIG_DIR` | `src/vscode/extension.js:16-17,636`; `src/core/model.js:193`; `src/core/host.js:16`; `package.json:552,559` | PENDING |
| C09 | Marketplace icon | O1, O4, O17 | `media/icon.png`: PNG, at least 128x128 px; no Anthropic/Claude/Microsoft mark, letterform, or look-alike | File not present yet (designer) | PENDING |
| C10 | Activity bar icon | O1, O4 | `media/activity.svg` shape; `vsce package` accepts it (SVG rule in S5 is stated for `icon` and README images; acceptance of a contributed SVG **[UNVERIFIED]** until the package run) | File present, not reviewed | PENDING |
| C11 | Brand sources and other media | O1, O4 | `docs/assets/brand/*`, `media/walkthrough/*`, screenshots: no marks, no Claude logo visible in screenshots of the chat panel (crop or blur it) | `docs/assets/brand/icon.svg` present, not reviewed | PENDING |
| C12 | Palette | Project rule `CLAUDE.md:45`; O2 | No `#D97757` or cream in any asset, manifest, or CSS; warm colours far from `#D97757` | `familiar.otherFolder` `#FF9A1F/#E86A00/#FFA31A/#B35400`: CIE76 ΔE ≥ 28 from `#D97757` (hue 27-33 deg at 100 % saturation vs 15 deg at 63 %); my calculation, D65. Banner `#15171C` | PENDING |
| C13 | Spark, starburst, asterisk shapes incl. codicons | Project rule `CLAUDE.md:45`; O2 | grep `src/` and `dist/` for codicon names containing `sparkle` or `star`, and `$(…)` icons in `package.json`; assets reviewed visually | `ThemeIcon('sparkle')` at `src/vscode/views.js:182` (being replaced). Manifest codicons: none spark-like (`package.json:134-316`) | PENDING (FAIL if unchanged) |
| C14 | Disclaimer in README | Owner rule `CLAUDE.md:46-48`; O2 | Exact text in `README.md` | `README.md` not present | PENDING |
| C15 | Disclaimer in docs index | As C14 | Exact text in `docs/index.md` | Not present | PENDING |
| C16 | Disclaimer in Marketplace description | As C14 | The Marketplace long description is `README.md` as packaged; confirm in the VSIX `extension/README.md` | Depends on C14 | PENDING |
| C17 | Short description wording | O2, O3, O8, O12 | `package.json` `description`: plain-text "works with Claude Code"; no "official", "by Anthropic", "for Claude" as a name; see J3 | `package.json:4`: "...works with Claude Code." Acceptable; lacks "unofficial" and data line | PENDING |
| C18 | Keywords | O2, O3, O19 | Count at most 30; mark use only as referential; see J1 | 15 keywords incl. `claude code`, `claude` (`package.json:39-55`) | PENDING |
| C19 | Affiliation wording everywhere | O2 | README, docs, CHANGELOG, walkthrough, notifications: no claim or hint of partnership; no Anthropic logo | Not present | PENDING |
| C20 | Privacy statement | O7, O8, S4 §3(a)(i)(7) | `docs/privacy.md` exists, linked from README; see J5 | Not present | PENDING |
| C21 | Data disclosures (6 points) | O8, O12, S6 §6 and §8(a)-(b) | README section and short description cover: reads `~/.claude` locally; no transmission by Familiar; `claude` CLI transmits to Anthropic or the configured provider under the user's account; `familiar.continueOnClose` sends a continue instruction automatically in the background; local state only; no anonymisation needed because nothing is collected | Not present (writer briefed 2026-12-19) | PENDING |
| C22 | Telemetry: none | O8, O12, S6 §8(a) | Built `dist/extension.js` contains no `http`, `https`, `net`, `tls`, `fetch(`, `WebSocket`, `createTelemetryLogger`, `TelemetryReporter`, or hard-coded remote URL other than the interop URI and documentation links | `src/` grep 2026-12-19: no network call found | PENDING |
| C23 | Executables launched are disclosed | O9 | List every `host.run`/spawn target in `src/`; each one is named in the README | `claude` (`src/core/sources.js:36`) and `ccrew` (`src/vscode/extension.js:41,726,741`; `src/core/sources.js:120`). See J8 | PENDING |
| C24 | Claude credentials untouched | O6 | grep `dist/` and `src/` for `credentials`, `.credentials.json`, `keychain`, `oauth`, `token`, `ANTHROPIC_API_KEY`; none read or passed | None found in `src/` on 2026-12-19 | PENDING |
| C25 | Claude Code run as installed | O5 | Familiar runs the user's binary unmodified, adds no auth restriction, charges nothing | Design statement; see counsel item K2 | PENDING |
| C26 | Outbound licence MIT | O11, O18, O20, O21 | `package.json` `license: "MIT"`; root `LICENSE` matches; `extension/LICENSE` in the VSIX | `package.json:7`; `LICENSE:1-21` "Copyright (c) 2026 Vibeskoding"; `.vscodeignore:8` ships it | PENDING |
| C27 | NOTICE.md | Brief; O2 | `NOTICE.md` at root, content current; shipped or not per J2 | Written 2026-12-19; `.vscodeignore:2-8` excludes it | PENDING |
| C28 | No third-party code shipped | O11, O21 | `package.json` has no `dependencies`; VSIX file list = `dist/extension.js`, `media/**`, `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE` (+ `NOTICE.md` per J2); bundle has no `node_modules/` module markers | Only `devDependencies.esbuild` (`package.json:702-704`) | PENDING |
| C29 | Build and CI tool licences | O21 (not triggered: not distributed) | esbuild 0.28.2 MIT (S8), @vscode/vsce 4.1.1 MIT (S9), ovsx 1.5.0 EPL-2.0 (S10), actions MIT (S11); all CI-only, none in the VSIX; actions pinned in `.github/workflows/` | Verified on registries 2026-12-19 | PENDING |
| C30 | No obfuscation | O10 | Production build uses esbuild `minify` only; no obfuscator plugin | `esbuild.js:16-17` `minify: production`, `sourcemap: !production` | PENDING |
| C31 | Donation links | O12; O2 | `package.json` `sponsor.url` resolves to a live page; `.github/FUNDING.yml` has no placeholder values; wording never implies Anthropic receives or endorses donations; see J4 | `sponsor.url` `https://github.com/sponsors/vibeskoding` (`package.json:23-25`), liveness unknown; `FUNDING.yml` not present | PENDING |
| C32 | Pricing | S4 §4 table: Free SKU prices "may not be increased to non-zero amounts" | `pricing: "Free"` | `package.json:22` | PENDING |
| C33 | Notifications identify Familiar | O13 | Notification texts; VS Code shows the extension as source | `familiar.notify` (`package.json:614-618`) | PENDING |
| C34 | Documentation and support links | O14, O12 | README usage section; `bugs`, `repository`, `homepage` resolve | `package.json:13-21` | PENDING |
| C35 | README and CHANGELOG images | O17 | All image URLs https; no SVG unless a trusted badge provider | Not present | PENDING |
| C36 | Unique name and display name | O19 | Marketplace and Open VSX have no other `Familiar` display name | **Unknown**: a web search on 2026-12-19 found no extension with display name "Familiar"; resolved at upload | PENDING |
| C37 | Microsoft marks | O15 | No VS Code logo in icon, banner, README; "VS Code" in plain text only | Not present | PENDING |
| C38 | Open VSX readiness | O20, S6 §3(a) | Same id as Marketplace (C02); `license` set; namespace `vibeskoding` owned; owner accepted S6 v1.1 | Owner action; out of scope until the Open VSX publish | PENDING |
| C39 | Security event channel | O16 | `SECURITY.md` or README contact exists (appsec owns) | Not present | PENDING |

## Judgement calls

| # | Question | Options | Recommendation |
|---|---|---|---|
| J1 | Keyword `claude` | A. Drop `claude`, keep `claude code` (search for "claude" still matches the description text). B. Keep both. | **A**: `claude code` is the accurate name of the product Familiar works with (O3); the bare `claude` also covers Claude.ai and the API, which Familiar does not work with, so it reads as capturing the brand rather than describing compatibility (O2). Cost: one line. |
| J2 | Ship `NOTICE.md` in the VSIX | A. Add `!NOTICE.md` to `.vscodeignore` (vscode-eng). B. Repo only; README carries the disclaimer. | **A**: puts the trademark and interoperability notice into every copy at a cost of one line and a few KB. |
| J3 | Short description (Marketplace search card) | A. Append "Independent and unofficial; no telemetry." B. Leave as is; README carries everything. | **A**: S3 §8(b)(iii) asks for the data information in the description as well as the README, and the card is where users meet the Claude Code name first. |
| J4 | `sponsor` field and `FUNDING.yml` | A. Keep only if the GitHub Sponsors page is live at publish; otherwise remove until it is. B. Keep a placeholder. | **A**: a dead or placeholder link makes the listing inaccurate (O12). |
| J5 | Privacy policy | A. `docs/privacy.md` plus README section, linked from the listing. B. README sentence only. | **A**: Familiar reads session transcripts that can contain personal data, and starts a CLI that transmits them; whether "accesses" alone triggers §8(b)(ii) is unclear (K3), and the document is cheap. |
| J6 | Feature words in UI ("Claude chat tab", "Claude session") | A. Allowed as plain-text description of Anthropic's product; never as the name of a Familiar feature, command title, or view name. B. Remove every mention. | **A**: S1 allows accurate plain-text reference (O3); the current view and command names carry no mark. |
| J7 | Extension id mismatch | A. Set `name` to `familiar` before the first publish so the id is `vibeskoding.familiar` (check availability). B. Keep `familiar-vscode` and correct the brief and docs. | **A** if the id `vibeskoding.familiar` is the decided public id: ids cannot be renamed after publishing and a removed name is "permanently reserved" (S5). Owner decides. |
| J8 | `ccrew` program launched by the prototype | A. Remove it from the shipped build (core replaces it, per `CLAUDE.md:10`). B. Keep it and disclose it in README (O9) with its licence. | **A**: Familiar then launches only the `claude` CLI, which keeps the disclosure and the third-party story simple. |

## For counsel

| # | Item | Needed before |
|---|---|---|
| K1 | Clearance of the name "Familiar" (and the icon) as a mark in the markets in scope; this review did not search trademark registers | First public publish |
| K2 | Whether S1 "preinstalling or running Claude Code in your products ... requires agreeing to our Commercial Terms" applies to a free extension that starts the user's own locally installed `claude`; Familiar meets the listed conditions (O5) by design | First public publish |
| K3 | Whether S3 §8(b)(ii) and §8(b)(iii) are triggered by local access only, and whether the README and `docs/privacy.md` wording satisfies them | First public publish |
| K4 | Disclaimer wording and the referential use of "Claude Code" in the description and the keyword (J1) | First public publish |
| K5 | Owner's acceptance of S3 (Washington law, indemnity §11(c)) and S6 (Belgian law, indemnity §9(c)) | Before the owner clicks accept |

## Not verified

- S2 was read through a summary tool after one timeout; it states no rule on nominative use, keywords, or disclaimers. Phrases cited from S2 are as returned on 2026-12-19.
- Microsoft Marketing Guidelines and Brand Guidelines referenced by S3 §4(d) were not read; C37 relies only on not using Microsoft logos.
- Whether `vsce` 4.1.1 accepts `media/activity.svg` (C10): checked by the phase 2 package run.
- Display-name uniqueness (C36) and sponsor page liveness (C31): checked at phase 2 or at upload.
