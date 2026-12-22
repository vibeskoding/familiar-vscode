# Release record: Familiar chat panel contract (contract E0, document 7 of 7)

Reference: Claude Code extension for Visual Studio Code 2.1.353 (command-menu footer, OBS-PNL-010); screenshots S16 to S20 carry no version. Seen 2026-12-19 to 2026-12-22. Route R4, strict tier. Behaviour-only, written without reference source, DOM, CSS or strings files and without our implementation code. Written by the clean-room-parity-analyst role.

## Status: **drafted 0.5, waiting for the gate** (2026-12-22)

Contract 0.5 is the visual parity pass: capture S21 (reference, full window) read against two captures of our own panel, and the owner directive OD-11 (colour, font, position, size, interaction, animation and icons matched first). Behaviour-only, written without reference source, DOM, style sheet or DevTools output and without our implementation code. Written by the clean-room-parity-analyst role (`panel-spec-diff`) with Read, Write and Edit only: I cannot compute hashes, so **the checksum of every file I edited reads "recompute"**. The orchestrator recomputes them with `sha256sum`, writes them here and into `SHA256SUMS`, runs `sha256sum -c`, and only then hands 0.5 to the build side. The 0.4 checksums of those five files are void. **No colour is sampled and no motion is measured in 0.5.**

2026-12-22: the hashes of the five edited files were recomputed with `sha256sum` on commit 06d337ae5729e8d4c4ac626a937fe828941acb44, written into the table below and into `SHA256SUMS`, and verified with `sha256sum -c` (7 of 7 OK).

2026-12-22: second component pass: all seven listed files re-hashed with `sha256sum` in the commit "Contract 0.5: sticky prompt, tables, Mermaid, limits withdrawn, Esc hint withdrawn" (the commit after 1ab7fe9; a commit cannot name its own id), written into the table below and into `SHA256SUMS`, and verified with `sha256sum -c` (7 of 7 OK).

2026-12-22: third pass: all seven listed files re-hashed with `sha256sum` in the commit "Contract 0.5: floating bars, Agents modal, typography, decisions OD-12 to OD-16" (the commit after b192b95; a commit cannot name its own id), written into the table below and into `SHA256SUMS`, and verified with `sha256sum -c` (7 of 7 OK).

2026-12-22: fourth pass: the contract edits of fa13869 (Q-27, OD-17, LC-345, OD-7 and LC-230 notes) were committed without new checksums; all seven listed files were re-hashed with `sha256sum` in the commit "Contract 0.5: code font decision Q-27, OD-17, S24 review record" (the commit after 807fb91), written into the table below and into `SHA256SUMS`, and verified with `sha256sum -c` (7 of 7 OK).

2026-12-22: fifth pass: all seven listed files re-hashed with `sha256sum` in the commit "Contract 0.5: dock height ceiling (LC-311, FC-LAY-06, OD-18)" (the commit after c123c07; a commit cannot name its own id), written into the table below and into `SHA256SUMS`, and verified with `sha256sum -c` (7 of 7 OK).

2026-12-22: sixth pass (spec-diff3, render set 15bd7ae): layout-contract.md (0.6 notes on LC-203 and LC-210) and parity-rows.md (OD-20, DV-L2, row chevron placement) edited; all seven listed files re-hashed with `sha256sum`, written into the table below and into `SHA256SUMS`, and verified with `sha256sum -c` (7 of 7 OK). The gap rows N-55 to N-73 and the colour reconciliation are in `reviews/component-gaps.md` sections 3f and 3g (outside this contract folder).

2026-12-22: seventh pass (spec-diff3): layout-contract.md (LC-346 chip box, LC-347 text antialiasing, amendment of LC-345), feature-contracts.md (Q-27 reversed) and parity-rows.md (OD-21) edited; all seven listed files re-hashed with `sha256sum`, written into the table below and into `SHA256SUMS`, verified with `sha256sum -c` (7 of 7 OK). New file `../feature-log.md` (not part of this checksum list).

2026-12-22: eighth pass (spec-diff3): layout-contract.md (section 21 composer menus LC-350 to LC-363 from S39 to S42; section 22 Mermaid colours LC-370 to LC-379 from S43) and feature-contracts.md (FC-MNU-20, 21, the FC-CMP-17 clock amendment, Q-28) edited; all seven listed files re-hashed with `sha256sum`, written into the table below and into `SHA256SUMS`, verified with `sha256sum -c` (7 of 7 OK). The captures S39 to S43 are registered in the restricted reference folder (not in this repository).

2026-12-22: ninth pass (spec-diff3): layout-contract.md section 23 (task list header button and popover, LC-380 to LC-384) and FC-TODO-10 in feature-contracts.md added from the owner order relayed by ui-todo; all seven listed files re-hashed, `SHA256SUMS` rewritten, `sha256sum -c` 7 of 7 OK.

2026-12-22: tenth pass (spec-diff3): parity-rows.md OD-21 evidence status added (proven and not proven); `SHA256SUMS` rewritten, `sha256sum -c` 7 of 7 OK.

2026-12-22: eleventh pass (spec-diff3): layout-contract.md section 24 (header context text, background-tasks chip, LC-385 to LC-388) and the FC-CMP-11 amendment added from ui-status; `SHA256SUMS` rewritten, `sha256sum -c` 7 of 7 OK.

2026-12-22: twelfth pass (spec-diff3): layout-contract.md sections 25 (queued messages, S44 and S45, LC-390 to LC-396) and 26 (header order swap, LC-397, LC-398) and DV-L3 in parity-rows.md added; `SHA256SUMS` rewritten, `sha256sum -c` 7 of 7 OK.

2026-12-22: thirteenth pass (spec-diff3): FC-TRN-23 amended (wavy Compacted marker, auto-compact, inline Compact now; no reference capture); `SHA256SUMS` rewritten, `sha256sum -c` 7 of 7 OK.

2026-12-22: fourteenth pass (spec-diff3): layout-contract.md section 27 (header folder and git tags, LC-399 to LC-403) and DV-L4 added from ui-status; `SHA256SUMS` rewritten, `sha256sum -c` 7 of 7 OK.

2026-12-22: fifteenth pass (spec-diff3): layout-contract.md section 28 (compaction marker and running row, LC-404, LC-405) added from ui-context; `SHA256SUMS` rewritten, `sha256sum -c` 7 of 7 OK.

2026-12-22: sixteenth pass (spec-diff3): layout-contract.md section 29 (session three-dot menu, LC-406 to LC-408) and DV-L5 added from ui-menu; `SHA256SUMS` rewritten, `sha256sum -c` 7 of 7 OK.

2026-12-22: seventeenth pass (spec-diff3): DV-L4 withdrawn and LC-399 set back to weight 600; LC-402 and LC-403 updated (decisions button, no composer status row); `SHA256SUMS` rewritten, `sha256sum -c` 7 of 7 OK.

| File | Content at 0.5 | Rows | SHA-256 |
|---|---|---|---|
| surface-inventory.md | Unchanged at the first 0.5 pass (no new inventory row; P2-368 notes "none, no inventory row yet"); edited in the second component pass | 207 | 122218d8177ef6005c9cfc20e029e66157638f38c157be7c2cdb5d5eed6f5e98 |
| layout-contract.md | Section 16: LC-240 to 247 (8 geometry rows) and LC-250 to 253 (4 attribute rows); LC-048 and LC-142 edited in place | 191 | f7335a17b5987f0f26c0033a208269d4cee170a5d53eb4dd06fd850eb4d69efe |
| feature-contracts.md | Section 16: FC-TRN-40, 41, 42, FC-CMP-18, FC-SND-10, FC-HDR-15, FC-ATT-01, FC-ANM-01; FC-TRN-24 edited; 3 examples; Q-17 to Q-20. FC-BMK-13 and BMK-A2 read "no limit" (see below) | 13 areas + sections 14, 15, 16 | 55651facc9a69cca37ef4c0e51fd2a29abc2e0679fa51803b482b1ea27c5f46d |
| parity-rows.md | 219 rows (203 + 16: P2-367 to 382), P2-129 edited, DV-C1 proposed, DV-P1 note, section 9 (OD-11) | 219 | 0b35e97a73e39b99c9c78bdda9eadede428e189e0d4544184ab9e3f06f9ad63f |
| copy-catalogue.md | 5 keys added (section 10.7), 3 withdrawn (hdr.files, diff.files.title, diff.files.none) | 416 | 016d3c34997915719962bc8e1e2bd7dc3fabef8a5ca6e4f9742cb65dbafacf61 |
| icon-map.md | Send primary arrow-up, Clock primary clock, add-folder new-folder | 172 | a74671232719238868911e88c0978c9d4ca071d58c655e717351ce9697af3b98 |
| copy-resolution-0.3.md | Unchanged | 30 | ccac82ed4987e160aab68c810fe7ad7fb3143821bffd0ed616a662b40d0db52a |
| RELEASE.md | This record (not in its own checksum) | n/a | not applicable |

### What changed in 0.5

| Area | Change |
|---|---|
| Bookmark limit | FC-BMK-13 (feature-contracts), example BMK-A2 and P2-321 (parity-rows) carry no count limit and no number of bookmarks. They already read so when I opened them (edited before this pass by another hand, per the 0.5 note inside FC-BMK-13); I confirmed by search that "500" survives only in the compaction figure rule (999,500), the diagram time limit (500 ms) and the history mention in BMK-A2, and that no other bookmark cap appears. Files marked recompute |
| Records | Our CLI's bookkeeping records draw nothing; runs of undrawable records collapse; machine-markup messages become one system line (FC-TRN-40, 41) |
| Frame and composer | One column (LC-241), bottom spacer (LC-240), composer rhythm (LC-244), waiting strip (LC-245, FC-SND-10), table gap, pinned bar, scrollbar |
| Header | Closed group of five controls, pitch 30, inset 7; the Files edited button withdrawn (FC-HDR-15) |
| Action row and time | LC-048 corrected to 26; the hour has no leading zero (FC-TRN-42) |
| Attributes (OD-11) | Text roles (LC-250), colour rule (LC-251, FC-ATT-01), motion rule (LC-252, FC-ANM-01), icon shapes (LC-253); icon-map corrections |
| Counts | Layout 179 to 191, parity 203 to 219, catalogue 411 to 416 keys (413 live), rules 8 new |
| Component pass (2026-12-22, panel-spec-diff2) | Section 17 of layout-contract (LC-260 to 262; total 194), feature-contracts (FC-CGP-01 to 05, examples CGP-A to D, Q-21, Q-22) and parity-rows (P2-383 to 390; total 227). Checksums of those three files: **recompute**. The component inventory itself (`reviews/component-gaps.md`) stays on the specification side. The stop glyph colour of LC-082 is corrected by LC-261 |
| Second component pass | LC-260 to LC-291, FC-CGP-01 to 06, P2-383 to 396, DV-C2, DV-C3, DV-A9, Q-21 to Q-24; limits withdrawn (FC-CMP-15, FC-SQ-03, 04, FC-AGT-01, FC-TRN-24, 37, 26) |
| Third pass | Sections 18 (floating bars, OD-15, DV-L1), 19 (Agents modal, S28 to S38), 20 (typography), decisions OD-12 to OD-16, DV-C3, DV-L1, Q-23 to Q-27, gate record for the S24 exposure |
| Fourth pass | Q-27 resolved, OD-17 (fixed font stacks supersede the OD-7 calibration), S24 review result |
| Fifth pass | Dock height ceiling LC-311, FC-LAY-06, OD-18 |

### Gate record: S24 exposure (2026-12-22)

| Item | Record |
|---|---|
| Event | A build agent (`ui-bubble`) opened the reference capture S24 at 15:02:26 +07:00 (08:02:26Z) while looking for our own paste capture; it reported it at 15:02:35 and took nothing from it (its own statement). |
| Decision | The owner accepted option A on 2026-12-22: a documented minor incident, no counsel exists, the owner accepts the risk. The originals were moved out of the shared folder (see PROVENANCE.md). |
| Review | Code-side review `reviews/s24-code-review.md` (tech-lead, 2026-12-22): verdict CLEAN, keep the four post-exposure `ui-bubble` commits 704177b, c2ba8db, 66dc49e, 5759ee8; other agents' later commits were checked only cursorily. |
| Gate point | **LC-272, LC-273 and LC-286 were first committed in `06d337a` (15:07), after the exposure (15:02:26)**; the contract before that was 0.4 (12:46). The numbers reached the builder first by message (15:02:02, 24 s before the exposure), which is the legitimate carrier; the released contract file was not. The gatekeeper notes that the shared contract file lagged the message by about five minutes. |
| Residual risk | Low. The check proves what is in the code, not what the agent remembers. |

### For the gatekeeper (0.5)

1. Recompute the checksums of the five edited files and RELEASE-listed `recompute` entries, run `sha256sum -c`, update the table, log 0.5 in PROVENANCE.md (S21, D-006, D-007 are registered there).
2. Run the automated specification check. New text holds tables and Given/When/Then lines only; the plain words that look like data names are the six record kinds in FC-TRN-40 (our CLI's own record types, from our sessions, not reference identifiers).
3. Run the sampling request SR-01 to 26 and the recording request REC-01 to 14 of `reviews/visual-gaps.md` (spec side, restricted). Until they return, LC-251 and LC-252 stay "not sampled" and "unmeasured".
4. Open items Q-17 to Q-20 (feature-contracts 16.3), each with a recommendation. DV-C1 needs the product manager.
5. The 19 gaps went to the owning agents by message in our words; no image and no reference string crossed.

### For counsel (a human lawyer; none is engaged) (0.5)

- The owner now wants colour, font, size, animation and icons to match, which goes beyond layout and position: sampled colours and measured timings of the reference's own interface raise get-up and design-right questions, separate from code copying. The owner accepted the residual risk on 2026-12-22 (plan O-1) without review.
- The brand orange and the brand spark are excluded under the project trademark rule and flagged "TRADEMARK - owner decision" wherever the reference uses them.
- SR and REC read only the owner's own installation by pixel reading of screenshots and screen recording; no source, style sheet or DevTools output is read.
- No new interface word is proposed in 0.5.

Clean-room statement 0.5: inputs are capture S21 (OBS-PNL-021) and our own captures D-006, D-007 read by eye at +/- 1.5 px, the owner's words of OD-11 as relayed, and our contract 0.4; strict tier, rung 4; no read exception; every reference value is one look; no colour sampled, no motion timed, no reference text quoted.

## History: released 0.4 (2026-12-22)

Contract 0.4 folds in the owner decisions and the orchestrator's auto-mode decisions made after 0.3.1 (all 2026-12-22; decision mode auto, the owner may undo the auto ones). Behaviour-only, written without reference source or our implementation code; no reference material was read or needed for 0.4, and nothing in it was observed by me. Written by the clean-room-parity-analyst role (`panel-copy`), edited with Read, Write and Edit only: I cannot compute hashes, so **the checksum of every file I edited reads "recompute"**. The orchestrator recomputes them with `sha256sum`, writes them here and into `SHA256SUMS`, runs `sha256sum -c`, and only then hands 0.4 to the build side. The checksums of 0.3 and 0.3.1 for those five files are void.

| File | Content at 0.4 | Rows | SHA-256 |
|---|---|---|---|
| surface-inventory.md | 207 inventory rows (194 + 13, kind G) | 207 | a81f6a752ff5b584f5b822150dceca90297d183ef893a3fd30e2c74972452f84 |
| layout-contract.md | Unchanged from 0.3: 179 layout rows. Shell state, shell row, the strips and the Shell command row have no layout rows yet (feature-contracts Q-10) | 179 | 97268815568fedd10e117fa395ff9ea1085865568d4b536e5b2c266d8cdbea9c (unchanged) |
| feature-contracts.md | 14 rules edited in place, section 15 added: 26 new rules (SHL 13, OPN 4, FC-SND-09, FC-MNU-11, FC-CMP-16, FC-CMP-17, FC-HDR-14, FC-TRN-37 to 39, FC-CPY-01), 14 examples, open items Q-7 to Q-16; Q-6 resolved | 13 areas + sections 14 and 15 | f6bafa9e7b661d3f2b8a2afb70d8613516b68ee962071032425e7721f1f3c343 |
| parity-rows.md | 203 parity rows (182 + 21), 24 deviation entries (19 + DV-A5, A6, A7, A8, P8), decisions of 0.4 in section 8 (OD-8 to OD-10, 9 orchestrator decisions) | 203 | 85a3410ec78b739b80557f60a54d8cc1dbf1edffa8963d9b58c7a57048a86fbb |
| copy-catalogue.md | 411 user-visible strings (373 + 38, 7 of them the diff-tab keys for panel-e6), noun check in 10.5 | 412 | b66545d121257b4252dcd1c50c0762e84f678382d9f10d3c0b1ceee086eb8cc1 |
| icon-map.md | 172 control-to-codicon rows (160 + 12) | 172 | 2627dea1a9960edeb4675acd0c055d13ed6d7bca2f3dbddf510ee493512f9b44 |
| copy-resolution-0.3.md | Unchanged from 0.3: the 30 copy conflicts | 30 | ccac82ed4987e160aab68c810fe7ad7fb3143821bffd0ed616a662b40d0db52a (unchanged) |
| RELEASE.md | This record (not in its own checksum) | n/a | not applicable |

### Release statement 0.4

"Behaviour contract 0.4 for the Familiar chat panel: contract 0.3.1 plus the owner's shell mode and Open routing, the orchestrator's safety rules for the input channel, the defined prompt-cache clock, the pill dash, the display limits and the noun check. Rows of class ours have no reference counterpart. Derived from our own decisions, our own spike and our own session records, without reference source or implementation code; no row is unknown; ten open items are listed with a recommendation."

### What changed in 0.4

| Area | Change |
|---|---|
| Shell mode (owner) | Leading exclamation mark gives a visible Shell state; leave by Backspace on an empty box or Esc; same send frame; never into a waiting session; no programmatic leading mark; multi-line paste warning; "Runs when the turn ends"; Shell command menu row (35 rows); no sandbox statement; user-initiated transcript row with two folded parts and no exit status; the CLI's two-record shape; corpus area `shellRecord` pending. Rows P2-340 to 349, FC-SHL-01 to 13, DV-A5 |
| Open routing (owner) | Open goes to the Familiar panel; "Attach on Terminal" behind `familiar.attachInTerminal.enabled`, the hand-off behind `familiar.claudePanel.enabled`, both false by default; refusal of a session held by the official panel unless the hand-off is on. Rows P2-350 to 353, FC-OPN-01 to 04, DV-A6 |
| Add-folder (owner) | Unchanged; the add-directory word and the move-directory word named in FC-ADD-08 |
| Input channel (#23, #24, #25) | Never write into a waiting session (one exception: the trust answer of the panel's own add-directory prompt); command probe only in trusted folders; mode picker steps with a host modal, one press per step, a persisted lock, stale as unknown. Rows P2-360 to 362, DV-A7 |
| Clock (#13) | Defined from SPK-cache (lifetime per reply, minutes rounded up, hidden, warm, cooling, cold) and hidden while working; "definition pending" removed from P2-080, FC-CMP-08 and two copy keys; Q-6 resolved |
| Display (orchestrator) | Pill dash with reason tooltip (DV-P8); diagrams drawn only when visible, 3 automatic per reply, Mermaid limits kept; syntax colouring up to 4,000 characters; link title is the normalised URL (DV-A8) |
| Noun | "chat" removed from user-visible text: 13 uses in 10 places; the catalogue had none; new key hdr.untitled |
| Counts | Parity 182 to 203, inventory 194 to 207, catalogue 373 to 411, icons 160 to 172, deviations 19 to 24 |

### For the gatekeeper (0.4)

1. Recompute the checksums of the five edited files, run `sha256sum -c`, update the table above and log the release in PROVENANCE.md. Layout-contract and copy-resolution keep their 0.3 checksums.
2. Run the automated specification check. New text holds tables and Given/When/Then lines only; the new plain words that look like code are the two setting ids, the two command words `/add-dir` and `/cd`, and the three record marker names (bash-input, bash-stdout, bash-stderr) in FC-SHL-12.
3. Corpus: `shellRecord` is pending (the mobile session writes it); the SPK-cache corpus of 28 cases exists (`spikes/cache/reference/corpus.json`) but has no case for the "hidden while working" rule.
4. Ten open items (feature-contracts 15.7, Q-7 to Q-16), each with a recommendation. Q-14 needs a number from the orchestrator (the freshness limit of a mode reading). Q-8 needs a corpus case.
5. Layout rows for the shell state, the strips, the shell row and the menu row are not written; they would need the E9 walk or the orchestrator's go to set them by our design.

### For counsel (a human lawyer; none is engaged) (0.4)

- Interface words proposed for the approved list, added in 0.4: the command words `/add-dir` and `/cd`, the three record marker names of FC-SHL-12 (bash-input, bash-stdout, bash-stderr) and the exclamation mark as the CLI's shell prefix. Earlier proposals stand.
- No trade-dress question is new: every row of 0.4 is our own design (class ours). The sandbox state is deliberately not shown.
- Our two setting ids and the existing hand-off identifier `anthropic.claude-code` are the only places the official panel is named; copy never uses "Claude".

Clean-room statement 0.4: inputs are the owner's and orchestrator's decisions of 2026-12-22 as briefed to me, our spike report SPK-cache, and our own contract files 0.3.1; strict tier; no read exception; no reference screenshot or page was opened for 0.4. The record shape in FC-SHL-12 and the "waiting" and "working" meanings come from the orchestrator and are not verified by me.

## History: released 0.3 (2026-12-22)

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


## Checksum completion 0.4

2026-12-22: the orchestrator recomputed the contract files for 0.4, wrote `SHA256SUMS` and verified it with `sha256sum -c`. Q-14 answer (decision #25 as built in E4): the per-session press lock is kept in global state and forgotten after 24 h; a mode reading is fresh only when it comes from a prompt written after the last press, otherwise the mode is unknown and no step is offered.
