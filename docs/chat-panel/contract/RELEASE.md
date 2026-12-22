# Release record: Familiar chat panel contract (contract E0, document 7 of 7)

Reference: Claude Code extension for Visual Studio Code 2.1.353 (command-menu footer, OBS-PNL-010); screenshots S16 to S20 carry no version. Seen 2026-12-19 to 2026-12-22. Route R4, strict tier. Behaviour-only, written without reference source, DOM, CSS or strings files and without our implementation code. Written by the clean-room-parity-analyst role.

## Status: **released 0.3** (2026-12-22)

Released on the coordinator's instruction (decision mode auto; the owner may undo). I edited every file below after the checksums of 0.2 were taken and I cannot compute hashes, so **every checksum reads "recompute"**: the orchestrator recomputes them with `sha256sum`, writes them here and into `SHA256SUMS`, runs `sha256sum -c`, and only then hands 0.3 to the build side. The 0.2 checksums in the history section below are void.

| File | Content | Rows | SHA-256 |
|---|---|---|---|
| surface-inventory.md | 194 inventory rows (147 + 47), counts at 0.3 | 194 | 355b0ca21a5bb585da4abecdc836b219b036cc7ce2cf5aee18ed89922a77fd23 |
| layout-contract.md | 179 layout rows (115 + 64), S19 and S20 scale, code size rule | 179 | 97268815568fedd10e117fa395ff9ea1085865568d4b536e5b2c266d8cdbea9c |
| feature-contracts.md | 13 areas of 0.2 (10 rules edited) plus section 14 (our designs, S19 and S20 rules, code size rule), areas SQ and AGT | 13 areas + section 14 | 68f1129237a8ebf0857228a6b216af0cfbc6177a6182cc505b9b7dd0075749a6 |
| parity-rows.md | 182 parity rows (138 + 13 + 31), 19 entries in the deviation register (11 + DV-A2, A3, A4, P7, M1 to M4), owner decisions OD-6 reaffirmed and OD-7, decisions of 0.3 | 182 | 03dd814ed1cffa5fd7549dce709e157b788b37aa6b1f97deeec06d691af6dcb7 |
| copy-catalogue.md | 373 user-visible strings in our words; "session" as the noun | 373 | 1109cf262ffbce350e9adb01e9d852af013669323f9443c150e7a3979fdd760f |
| icon-map.md | 160 control-to-codicon rows (118 + 42) | 160 | 41f94f0ef12e308bd6605b25dd9443936b78dc82b42e4f3242a11ae9c42e35f0 |
| copy-resolution-0.3.md | New: the 30 copy conflicts with the mobile app, one wording each | 30 | ccac82ed4987e160aab68c810fe7ad7fb3143821bffd0ed616a662b40d0db52a |
| RELEASE.md | This record (not in its own checksum) | n/a | not applicable |

Provenance: S19 and S20 are registered as S19 and S20 (OBS-PNL-019, 020) in `familiar-mobile/.cache/20261222_reference/PROVENANCE.md`; their checksums are those of `SHA256SUMS` lines 23 and 24 there (d0da9c88..., d4b1f429...), copied by me, not recomputed. Owner words of OD-7 are D-005. No image was added to the contract folder.

### Release statement 0.3

"Behaviour contract 0.3 for the Familiar chat panel: contract 0.2 plus the mobile parity items adopted by decision, one shared wording for each of the 30 copy conflicts with the mobile app, the side question overlay and the bookmarks across sessions adapted to the panel, and the tool-call rows measured on the owner's screenshots S19 and S20 (must match). Rows of class ours are our own designs with no reference counterpart. Code text is deliberately smaller than the reference's by owner directive OD-7 (DV-P7). Derived from public documentation, the owner's own screenshots and our own two products' documents, by observation only, without reference source or implementation code; no row is unknown."

### What changed in 0.3

| Area | Change |
|---|---|
| Noun | "session" replaces "chat" in every shipped string; "conversation" only inside sentences |
| Copy | 30 conflicts resolved (27 shared outright, 3 with a stated platform condition); 148 keys added to the catalogue (373 in total, from 225) |
| Mobile items | 21 Adopt items, plus side question (3 rows), bookmarks across sessions (4 rows) and other-client row (proposed): 29 rows; Session menu row and copy row; 31 rows of class ours; 6 Consider items proposed as skip; 6 N/A and 3 equivalent items need no row |
| S19 and S20 | 12 observed rows P2-134 to P2-145 (group header, row anatomy, blocked badge, message body, command block with hook output, file row, edit row, diff snippet, thinking row, new-content dot, composer border by focus, singular agent chip); 20 layout rows LC-200 to LC-219 |
| OD-7 | Code text on every code surface: x-height 0.85 to 0.90 of the body x-height, line pitch at most 0.80 of the body pitch, proved by a webview measurement; DV-P7; rows P2-138, 141, 146; LC-230 to 235; FC-CODE-01, 02 |
| Corrections | LC-052 (focus outline width) replaced by LC-200; C-04 (composer border) resolved as focus-dependent, which reverses the earlier choice A; one open check on LC-061 (C-06) |
| Placeholders | Mermaid Source and Preview (FC-TRN-26), the continued case (FC-SES-10) and the prompt-cache clock (SPK-cache) wait for the mobile session |

### For the gatekeeper (0.3)

1. Recompute the checksums of the seven files, run `sha256sum -c`, update the table above and log the release in PROVENANCE.md (the S19, S20 and D-005 entries are already there).
2. Run the automated specification check for code blocks, selector strings and deny-listed identifiers. New files and sections hold tables and Given/When/Then lines only. Theme variable names (`--vscode-*`) are public VS Code identifiers.
3. S19 and S20 show the owner's own session text and local paths (no company data seen); they stay in the restricted reference folder, like S16 to S18. No text from them is reproduced; the kind labels, the "Blocked" badge word, "Thought for" and the hook label in the catalogue are our own words.
4. Open questions for the orchestrator are in feature-contracts 14.11 (Q-1 to Q-6) and parity-rows section 7 (Q-OD7, Q-M4).

### For counsel (a human lawyer; none is engaged) (0.3)

- Interface words proposed for the approved list, added in 0.3: the command word "rewind" (public command name, used as the label Rewind) and the command word "btw" (the public side-question command, typed by the user), and the hook event names shown as data in the hook band. Earlier proposals stand: `anthropic.claude-code`, the mode identifiers, the add-directory and move-directory commands.
- Trade dress: the tool-call presentation is matched 1:1 on the owner's rule (now also S19 and S20); the code text size is a deliberate difference (DV-P7).
- Wording hazard found on the mobile side: its filter label came from an observed reference label (copy-resolution C-11, CR-2); ours replaces it.

Clean-room statement 0.3: inputs were the 0.2 inputs plus the mobile session's parity diff and shared design note (our own products), the owner's screenshots S19 and S20 and the owner's words of OD-6 (reaffirmed) and OD-7; strict tier; no read exception; S19 and S20 were read by eye at a scale derived from three anchors, no pixel was sampled; every rule marked ours has no reference evidence.

## History: released 0.2 (2026-12-22)

Released on the coordinator's instruction (decision mode auto; the owner may undo). I edited all six contract files after the checksums of 0.1 were taken and I cannot compute hashes, so **every checksum below reads "recompute"**: the orchestrator recomputes them with `sha256sum`, writes them here, runs `sha256sum -c`, and only then hands the contract to the build side. 0.1 checksums are void.

| File | Content | Rows | SHA-256 |
|---|---|---|---|
| surface-inventory.md | Source classification (36 images), 147 inventory rows, kind changes, open items | 147 | 02709ad5046c6647e5b8f6e162cc7cf68f3485f386ddc9bdaee3de8fc3bb3d05 |
| layout-contract.md | Scale method, width matrix, 115 layout rows, colour roles, unmeasured register (16 left) | 115 | 340795c155a6cfc0d6ea44745ad6ba25832283b4007558e916b532fe654ae833 |
| feature-contracts.md | Behaviour rules for 13 areas, examples, full state matrix, observation status | 13 areas | 0ba7bd8802ea3228b0d388ef1e4976d16ad67cd8fd55fd2683aa70c94a9fe9b9 |
| parity-rows.md | 138 parity rows (P2-001 to 133 and P2-201 to 205), 12 deviations, summary, audit log, owner decisions | 138 | d5b6fc993e4a45b8cc0f6d57ac7ccabd4f69f1b9afcbce1cce5e02563c5edffe |
| copy-catalogue.md | 225 user-visible strings in our words | 225 | be48853846bb2649fdd02c242dd3cf22cd04fd879691b2d3daf3509026959432 |
| icon-map.md | 118 control-to-codicon rows | 118 | 03483ce793720cda56c902916817438ba74156b273436b1946bde79a3c34dd63 |
| RELEASE.md | This record (not in its own checksum) | n/a | not applicable |

Screenshots and docs images: 22 files in `familiar-mobile/.cache/20261222_reference/` (mode 700, folder checksums in its `SHA256SUMS`, copied into `PROVENANCE.md`); S16, S17 and S18 are lines 20 to 22. S01 and S02 are the same file.

## Release statement

"Behaviour contract 0.2 for the Familiar chat panel, derived from public documentation and the owner's own screenshots of Claude Code extension 2.1.353 and later, by observation only, without reference source or implementation code; layout, position and size values are measured, derived through a stated scale, or marked as our design to re-check in the E9 side-by-side walk; no row is unknown; the header pill follows an owner decision that differs from the reference, and the add-folder button is a deliberate addition."

## What changed in 0.2

| Area | Change |
|---|---|
| Owner decisions | OD-1 pill = git diff of the session's working directory, hover summary, click opens the changes view (replaces DV-P4 by DV-P6); OD-2 bookmark button toggles the Bookmarks pane; OD-3 new chat opens a new tab; OD-4 the rest resolved from docs and screenshots, otherwise our design (F2, re-check in E9); OD-5 add-folder button, move stays Familiar's Move to Folder; OD-6 tool-call presentation must match |
| New evidence | S16 (changes view), S17 (Bookmarks pane, response actions, scroll button, chip, quote), S18 (tool-call group, agent rows, working line, k figures); docs W-008 (troubleshooting), W-009 (permissions), W-010 (commands) |
| Rows resolved | The nine Unknown rows of 0.1 (P2-006, 008, 013, 029, 066, 087, 108, 109, 110): none is Unknown now |
| Rows added | 25 parity rows (P2-114 to 133 and P2-201 to 205); 30 inventory rows; 30 layout rows; 49 copy keys; 15 icon rows |
| Correction | LC-039: table cell padding is 4 to 5 vertical, not 10 to 12 (misreading in 0.1); LC-031 paragraph gap split into 9, 14 and 4 |
| Scale check | Footer positions agree within 3 px across S06, S13, S17 and S18 (four scales), which supports the scale factors |
| Provenance | S11 is 386 x 47 (0.1 estimate was wrong; no value used it) |

## Owner decisions recorded 2026-12-22

| No | Decision | Where |
|---|---|---|
| 1 | DV-P1 to DV-P5 approved (orchestrator, auto mode, earlier in the day) | parity-rows section 3 |
| OD-1 to OD-6 | As in the table above, quoted verbatim in parity-rows section 6 | parity-rows section 6 |
| 2 | S13 and S14 stay restricted | PROVENANCE.md |
| 3 | OP-01 to OP-12 and the four-width measurements are done in the E9 walk; the release does not wait | feature-contracts section 12 |

Superseded in 0.2: the 0.1 paragraphs about an interim pill rule (feature-contracts, parity-rows summary), DV-P4 (now superseded by DV-P6).

## Rows still Unknown

**None.** Rows resolved by our design carry the note "F2, our design, re-check in E9": P2-029, 066, 087, 108, 110, 118 (and the layout rows LC-044, LC-084, LC-126, LC-150). Measured in E9: the layouts at 300, 400, 600 and 900 px (31 of 32 matrix cells), the 16 remaining unmeasured items of the layout contract, the pill against the reference on one session (C-03), the composer border in bypass (C-04) and the agents chip label colour (C-05).

## Contents check against the acceptance list

| Criterion | Result |
|---|---|
| Every element visible in the classified screenshots has an inventory row and a layout row or an unmeasured entry | Yes: 147 inventory rows, 115 layout rows plus the 16 remaining unmeasured items |
| Header group fully specified | Yes: look and geometry (LC-010 to 027 and LC-150), counting rule (OD-1), tooltip, click, bookmark pane, new tab, add-folder button, alignment with and without the pane |
| Tool-call presentation specified as must-match | Yes: LC-140 to 144 and LC-053 to 062, rows P2-040 to 049, 054 to 056, 122, 129 to 132, tolerance 2 px |
| No reference string quoted | Yes: reference strings are cited by location only; where owner words are quoted they are our own project's words |
| No image in the contract folder | Yes (7 markdown files) |
| No code block other than examples | Yes: tables and Given/When/Then lines only; command names such as add-directory appear as plain words |
| SHA-256 values match | 6 of 6, `sha256sum -c SHA256SUMS` OK (orchestrator, 2026-12-22) |

## For the gatekeeper

1. Recompute the six checksums, run `sha256sum -c`, update the table above and log the release (PROVENANCE.md already has the 0.2 entry with the condition).
2. Run the automated specification check for code blocks, selector strings and deny-listed identifiers; the files contain theme variable names (`--vscode-*`), public VS Code identifiers, not reference identifiers.
3. S13 and S14 stay in the restricted reference folder; S16 to S18 show only our own repositories and chat text.
4. No counsel opinion stands behind the contract: the owner accepted the residual risk on 2026-12-22 (plan O-1). The auto-mode decisions are the orchestrator's, not counsel's.

## For counsel (a human lawyer; none is engaged)

- Trade dress and get-up: layout, position and size are matched 1:1 on the owner's rule, now including the tool-call presentation and the Bookmarks pane; look is ours (own icons, copy, colours; DV-1, DV-2, DV-P1). Whether matching proportions of a standard chat layout carries a get-up risk is a question for counsel, listed because the owner accepted the risk without review.
- Deliberate differences recorded for the owner: DV-P6 (pill rule) and DV-A1 (add-folder button, which moves the pill, bookmark and history buttons 30 px left of the reference positions).
- Interface names proposed for an approved list: `anthropic.claude-code`; permission-mode setting values `default`, `plan`, `acceptEdits`, `bypassPermissions` and the mode name `auto`; the documented commands for adding a working folder and moving a session (names appear in the docs W-009, W-010; used as plain words in our rules).
- Terms of the reference service and extension: not reviewed by me; observation was of the owner's own installation, plus public docs.

Clean-room statement: inputs were ladder rungs 1 and 4 (public docs W-001 to W-010; owner screenshots O001 to O018), the owner's answers OD-1 to OD-6, our brief and mobile decision records; strict tier; no read exception; every observed behaviour rests on one to five captures (O002 duplicates O001) and none was reproduced from a fresh state by me; rules marked our design have no reference evidence and are re-checked in the E9 walk.


## Checksum completion 0.2

2026-12-22: the orchestrator recomputed all six files for 0.2, wrote `SHA256SUMS` and verified it with `sha256sum -c`; contract 0.2 is released to the build side.


## Checksum completion 0.3

2026-12-22: the orchestrator recomputed the contract files of 0.3 (including copy-resolution-0.3.md), wrote `SHA256SUMS` and verified it with `sha256sum -c`; 0.3 is released to the build side.

## 0.3.1 (2026-12-22)

FC-TRN-26 and P2-307 filled from the mobile Mermaid design (familiar-mobile `.cache/20261222_proto-icons/mermaid-design.md`, SC-100, DEC-143), edited by the orchestrator; checksums recomputed into `SHA256SUMS` and verified.
