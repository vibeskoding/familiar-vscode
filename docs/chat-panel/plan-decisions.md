# Plan: decision digest (one-click answers and a session-wide digest)

Date 2026-12-22. Author: product designer (technical brief). Status: **proposed; waits for the owner answers Q-D1 to Q-D6 in [`design/decision-digest.md`](design/decision-digest.md) section 14.** The spec is the source of truth for behaviour, copy and states; this file holds the build order, modules, tests and risks.

Code was not readable from this worktree (panel code lives on feature branches). Module names that are not in [`plan-e5b.md`](plan-e5b.md) section 3.3 are **[UNVERIFIED] proposals**; the first implementer maps them to the real files and records the mapping in `docs/chat-panel-decisions.md`.

## 1. Goal and acceptance

Goal: a user who is behind answers open questions and reviews decisions from the assistant's replies with one click, in the panel and (same schema) on mobile.

Done when: AC-1 to AC-17 of the spec pass; every send lands as the user's own bubble; no string sent that the user could not read first; the end-to-end leg of section 6 is green; an independent reviewer signs the security rows of section 7.

Rules that bind (owner, 2026-12-22): no injected prompts, real time, non-blocking, no artificial limits, clean reference style, answerable like the terminal.

## 2. Design summary (decisions the briefs implement)

| Id | Decision | Why |
|---|---|---|
| DD-1 | Recommended click behaviour: **send at once, text fixed and visible**; Shift = put in composer; setting `familiar.digest.answerMode` (`send` default, `draft`) | Spec 2.1. Pending Q-D1 |
| DD-2 | The assistant never authors the sent text. The host builds `{id}: {label}` or `undo #{n}` from parsed fields; the page sends `{itemKey, optionIndex}` only | Closes the injection path (R-D1) |
| DD-3 | Convention: fenced block `familiar-digest`, JSON, `v:1`; heuristic only for the numbered "Decided for you" list, never for questions | No prose guessing |
| DD-4 | Digest is derived from the transcript (pure function), so it is the same after reload, on another window and on the phone; only Seen is local | Real time and no new shared state |
| DD-5 | Aggregate dialog reuses the Agents modal shell; inline card reuses card chrome; one row component | Reuse over new |
| DD-6 | While the dialog is open, new items go behind a "N new" bar; no layout shift under the pointer | Misclick risk |
| DD-7 | Answers are detected by the message start `{id}:` or `undo #{n}`, through a map lookup | O(1) per user message |
| DD-8 | Undo is two steps; Seen is local and sends nothing | Spec 2.1, 2.3 |

## 3. Architecture

```mermaid
flowchart TD
  T[Transcript tail and index] --> P[digest-parse: tokens to blocks to items]
  P --> X[digest-index: revisions, supersede, answers, ages]
  X --> V[Panel view model]
  V --> C[Inline card]
  V --> D[Chip and dialog]
  C --> S[digest-send in the host]
  D --> S
  S --> I[Existing send path: queue, waiting rule, bubble]
  I --> T
  Seen[(Seen flags, local)] --> X
```

| Module | New or changed | Role | Complexity |
|---|---|---|---|
| `src/core/digest-schema.js` **[UNVERIFIED]** | new | `validateBlock(json)` returns `{items, invalid[], versionOk}`; pattern checks, character-class check (spec 9.2), returns items with the cleaned model; pure, no `vscode` import | O(n) in block size, O(1) extra space per item |
| `src/core/digest-parse.js` | new | From one assistant message's markdown tokens: fenced blocks with the exact info string, plus the heuristic of spec 6.5; prefilter `indexOf('familiar-digest')` and `indexOf('Decided for you')` before tokenising | O(message length) once per message |
| `src/core/digest-index.js` | new | `Map<key, Revision>`; `addAssistant(msg)`, `addUser(msg)`; supersede; answer detection by `^\s*([A-Za-z0-9][A-Za-z0-9._:-]*)\s*:` and `^undo\s+#?(\d+)(?!\d)`; `snapshot(now)` returns sections newest first with ages and counts | add O(items in message); user message O(prefix length); snapshot O(items) with items sorted once by time via insertion order (messages arrive in time order, so no sort) |
| `src/core/digest-text.js` | new | `answerText(item, optionIndex)`, `undoText(n)`, `quoteForComposer(item)`, `stripUnsafe(s)`; the only code that builds sent text | O(length) |
| `src/vscode/panel-digest.js` | new | Host side: feeds the index from the transcript stream, handles `digest.answer {itemKey, optionIndex, mode}`, `digest.undo.arm`, `digest.undo.send`, `digest.seen`, `digest.other`; single flight per key; calls the existing send path; stores Seen in `globalState` under `familiar.digest.seen` keyed by session id | O(1) per action |
| Webview card renderer **[UNVERIFIED]** (`card-html.js` family) | changed | Inline card, row component | |
| Webview footer and modal **[UNVERIFIED]** | changed | Chip, Commands menu row, dialog on the Agents shell, live region | |
| `src/core/*-copy.js` | changed | `digest.*` keys of spec section 10 | |

Complexity of the whole feature: parse and index total O(total assistant text) once per session open; per new message O(its length); memory O(items) (no message text retained beyond item fields); snapshot per render O(visible items) with paging. Nothing quadratic: the user-message check is one regex over its start and one map lookup.

Real time: the index is fed by the same stream that draws messages; the chip count updates in the same frame as the message (budget: card and chip within 50 ms p95 of the transcript event, measured in D6). Non-blocking: parsing runs in the host between messages (yield with `setImmediate` per message when scanning a long session); sending is asynchronous with a 3 s confirm bound like AR-5 of plan-e5b.

Rollback: setting `familiar.digest.enabled` (default true after D6 passes); when false the block renders as an ordinary code block and the chip is absent. Code rollback: `git revert` of each brief's merge commit; no data migration (Seen is a key in `globalState`, deleted by the revert).

## 4. Send path rules (D3)

| Rule | Detail |
|---|---|
| Same pipeline | Uses the composer's send function with an explicit text argument; does not read or write the draft; attaches no selection chips or files (FC-SND-04 applies to composer sends only) |
| Waiting | Refused while the session waits for a permission answer (rule #23, FC-SND-09); the row shows `digest.disabled.waiting`; Shift+Click still inserts into the composer |
| Working | Queues (FC-SND-03); row state Queued until the user message appears in the transcript |
| Single flight | One in-flight send per item key; a second click is ignored; failure returns Failed with Retry of the same text |
| Re-validation | The host re-reads the item by key at click time; a superseded or answered item refuses (0 bytes) and the page refreshes |
| Draft insert (Other…, Shift) | Appends at the caret after a blank line when a draft exists; never replaces; control and bidi characters stripped from inserted text |

## 5. Tests

Unit and integration tests are written with each brief and run once at the end of the unit (D6). Every test uses a fake tree under `.cache/` with `configDir`; none touches `~/.claude`.

| Area | Cases (true and false positives and negatives) |
|---|---|
| Schema | valid minimal; `v` 2; `v` missing or string; `items` not an array; unknown kind skipped; question without id; id `O-4`, `Q.1`, `a:b`, empty, `-x`, Unicode id (invalid); text empty; options empty (Reply only); option label empty, with newline, with U+202E, U+200B, U+0007, tag char (not clickable); two recommended (first marked); `multi` true (invalid); `n` 0, -1, 1.5, 2^53 (invalid), 2^53-1 (valid); duplicate key in one block (last wins); extra fields ignored; `undoable` false hides Undo; 10,000 options parse and page; 5 MB block parses without a cap; deeply nested JSON caught, not a crash |
| Parse | fence with exact info string; near misses (`familiar-digest2`, `Familiar-Digest`, indented fence, tilde fence is valid markdown fence: accepted); a block inside another fence (text, not a block); block in a user message or tool result (ignored); heuristic: heading variants (`## Decided for you`, `**Decided for you**`, `Decided for you:`), items `1.`, `#2`, `3)`; stops at blank line; not a question; not scanned inside a code fence; fenced block in the same message wins; "Decided for you" inside a sentence (no match) |
| Index | supersede; same id twice; asked again after answer reopens; answer by `O-4: yes` (option), `O-4:custom`, `O-4 :x`, `o-4: yes` (no match, case sensitive), `O-44: yes` (no match), `undo #3`, `Undo 3`, `undo #33` (does not answer #3), `undo #3,#5` (answers #3 only; #5 stays open, documented); answer before revision (ignored); reload rebuild; rewind rebuilds; ages and time zones (absolute time shown with offset; relative from UTC epoch; DST day); 1 million user messages with 100 open items stays linear |
| Text | `answerText` equals `{id}: {label}` byte for byte; Unicode label (RTL without controls, combining marks, emoji) preserved; label with a trailing space preserved; `undoText` is digits only; quote for composer strips controls and keeps newlines as `> ` lines |
| Host | single flight (two clicks 20 ms apart: 1 send); superseded click: 0 sends; waiting session: 0 sends; working: queued then Answered; failed send then Retry sends the same text once; Shift mode inserts and never sends; existing draft preserved; page cannot send text (the message schema rejects extra fields); Seen persists per session id and key and revision |
| View | all states of spec section 7 rendered; 320 px no horizontal scroll; roving focus; focus return; "N new" bar with no shift (assert element positions unchanged); live region fires once per rise; reduced motion has no transition; high contrast outlines; hostile text (HTML, 300 KB, ANSI) rendered as text, nothing executes |
| Copy | lint: no `digest.*` string names only the terminal; all keys of spec 10 exist; `digest.undo.text` is not passed through localisation |
| End to end | fake CLI session: assistant message with a block, click answers, bubble appears, state Answered; answer typed in the fake terminal flips to Answered in the session; queue while working; real-CLI leg in D6 with a haiku session whose assistant is asked to emit the block (checks the instruction text of spec 6.6 gets a valid block in 3 of 3 runs) |
| Latency | chip within 50 ms p95 of the transcript event; click to bubble measured, no gate |

Peak CPU and RAM are reported for the end-to-end leg; heavy jobs at `nice -n 10`, at most 8 at once.

## 6. Acceptance by brief

Each brief runs only static checks and the build (working agreement); D6 runs the covering tests once.

## 7. Security risks and mitigations

| Id | Risk | Severity | Mitigation | Brief |
|---|---|---|---|---|
| R-D1 | Assistant-authored text sent as the user's message (injected prompt) | High | The assistant supplies only labels the user reads; the host builds the string (DD-2); the page sends indices; the exact string is shown before and in the accessible description | D3, D4 |
| R-D2 | Hidden characters in a label (bidi, zero width, controls) make the sent text differ from the visible text | High | Rejected at validation (spec 9.2); option not clickable; tested with each class | D1 |
| R-D3 | HTML or markdown injection into the page | High | `textContent` only, no markdown, no links, no attributes from data | D4, D5 |
| R-D4 | Prompt-injected assistant output (from fetched content) posts a deceptive question | Medium | Same exposure as prose; the click only sends a visible message; no tool or command runs from the click; items from sub-agents and tool results are ignored | D1 |
| R-D5 | A later block hides or rewrites an earlier item | Medium | Latest wins but the old one stays in Earlier as Superseded; answers live in the transcript | D2 |
| R-D6 | Two windows both answer; the assistant receives two answers | Low | Row flips to Answered on the transcript event; the second send is possible within that window and is accepted; the doc tells the assistant to treat the last as final (spec 6.6) | D3 |
| R-D7 | Stray send into a waiting session or a stale item | Medium | Re-validation at click time; waiting rule #23 enforced by the existing send path; 0 bytes tests | D3 |
| R-D8 | Huge block or many items freezes the host or the page | Medium | No cap by design: parse once per message with a yield; paged rendering; test with 5 MB and 10,000 options; residual: one very large block blocks the host for its parse time (O(n)); accepted and measured in D6 | D1, D5 |
| R-D9 | Misclick from rows moving under the pointer | Medium | "N new" bar; in-place collapse; no reorder while open | D5 |
| R-D10 | Seen state grows without bound in `globalState` | Low | Stored per session as a set of keys; removed when the session is deleted; no cap | D5 |
| R-D11 | Heuristic mis-detects a numbered list as decisions | Low | Exact heading, consecutive numbered lines, decisions only, tagged "Read from text", Undo two-step | D1 |
| R-D12 | Schema drift between desktop and mobile | Medium | Shared vectors; a v2 is a new tag | D1, mobile |
| R-D13 | A click on a row the user read acts on a newer revision of the same key (the item was superseded or the reply replaced between the draw and the click), so the user sends text they did not read | Medium | Every inbound message that acts on an item carries `rev`, the revision id (reply id plus a fingerprint of the item); `live()` in `panel-digest.js` acts only when it equals the latest, unanswered, unsuperseded revision, else 0 bytes, rows published again and the `digest.stale` note; a card exists only after the host confirmed its revision (found by the security review of 2026-12-22) | D2, D3 |

Threat model note: trust boundary is the assistant's text (untrusted) to the host (parses, builds strings) to the page (renders) and back as indices. Any change that lets the page or the assistant choose the sent string needs a new review.

## 8. Briefs (ordered; each at most about 400 changed lines including tests)

Sizes are ideal days, ranges, to recalibrate after D1 (the parent plan's anchor is not measured yet). Owner decisions Q-D1 to Q-D6 are recorded first as D0.

| Brief | Title | Depends on | Files | Acceptance | Size (d) |
|---|---|---|---|---|---|
| **D0** | Record the owner answers Q-D1 to Q-D6 and the mapping of proposed module names to real files in `chat-panel-decisions.md` | none | `docs/chat-panel-decisions.md` | Dated answer per question | 0.25 |
| **D1** | Schema, validator, parser and heuristic with the shared vectors | D0 | `src/core/digest-schema.js`, `digest-parse.js`, `test/core/digest-schema.test.js`, `digest-parse.test.js`, `test/fixtures/digest/*.json` | Section 5 Schema and Parse rows written; vectors file has one case per row with expected items and sent text | 1.5 |
| **D2** | Index: revisions, supersede, answer detection, ages, snapshot | D1 | `src/core/digest-index.js`, `test/core/digest-index.test.js` | Index rows of section 5; linear-time test | 1 |
| **D3** | Text builders and host handler: answer, undo arm and send, seen, other, single flight, waiting and queue rules | D2 | `src/core/digest-text.js`, `src/vscode/panel-digest.js`, tests | Host and Text rows; 0 bytes on every refusal | 1.25 |
| **D4** | Inline card: row component, option buttons, states, Sends line, long text clamp, option paging | D3 | webview card renderer, copy keys used, tests | States of spec 7 for the card; AC-1 to AC-5, AC-10 to AC-13, AC-17 | 1.5 |
| **D5** | Chip, Commands menu row, dialog on the Agents shell, aggregation, "N new" bar, live region, Seen persistence | D3, D4 | webview footer and modal, `panel-digest.js`, tests | AC-6 to AC-9, AC-14 to AC-16 | 1.75 |
| **D6** | Unit-end: copy lint, a11y pass, end-to-end and real-CLI leg, latency, docs, `CHANGELOG.md`, setting `familiar.digest.*`, the assistant instruction text delivered to the owner as a proposal | D1 to D5 | tests, `docs/`, `package.json` contributes, `CHANGELOG.md` | All of section 5 green; spec AC-1 to AC-17 verified by an independent reviewer; owner demo | 1.5 |
| **Total** | | | | | **about 8.75** |

Order: D0, D1, D2, D3 in sequence (core first, no UI); D4 and D5 can run in parallel after D3 only if D5 owns the shared row component (otherwise D4 then D5); D6 last. The assistant's emit instruction (spec 6.6) can be adopted by the owner as soon as D1 merges, so blocks exist in real sessions while D4 and D5 are built. Ships inside the 2.0.0-rc pre-releases with the rest of the panel (plan.md section 6).

## 9. Mobile coordination

| Item | Action |
|---|---|
| Message to the mobile session | Spec section 11 (copy it unchanged) |
| Shared artefacts | `test/fixtures/digest/*.json` (D1), copy keys (spec 10), this schema |
| Mobile questions | Badge placement, long press for "Put in the composer", missing fields |
| Gate | Mobile starts after the owner accepts the spec; both products pass the same vectors |

## 10. Open items

| Item | Options | Recommendation |
|---|---|---|
| Q-D1 to Q-D6 | Spec section 14 | As stated there |
| Two windows both answer (R-D6) | accept; lock through a marker in the transcript | Accept: a lock needs shared state and a new write |
| Multiple ids in one undo message (`undo #3, #5`) | answer only the first; parse a list | Answer the first only in v1 |
| Assistant ignores the convention | none; hook that reminds it; skill | The instruction text of spec 6.6 in the working agreement; measure the 3 of 3 real-CLI check in D6 |
| Panel module names unverified | map in D0 | Map in D0 |

## 11. Commit

Files: `docs/chat-panel/design/decision-digest.md`, `docs/chat-panel/plan-decisions.md`, on branch `docs/chat-panel-plan`, author `ifundeasy <ifundeasy@gmail.com>`, no trailer.

## 12. D0: owner answers and the real module map (2026-12-22)

### 12.1 Owner answers (the six open questions are decisions)

| Id | Decision | Effect on the build |
|---|---|---|
| Q-D1 | A click sends at once, as a visible user message, through the normal composer send path; Shift+Click puts the same text in the composer as a draft. Setting `familiar.digest.answerMode`: `send` (default) or `draft`, machine scope | The host builds the text (`{id}: {label}` or `undo #{n}`) and calls the input channel; the message follows the queue, waiting and refusal rules of every send |
| Q-D2 | Undo is two steps: the Undo click only puts `undo #{n}` in the composer with focus; the user sends it | No Armed row and no `digest.undo.send` message that sends; the spec rows "Armed undo" and AC-4 are met by the composer step (nothing is sent until the user sends). Cancel is the user clearing the box |
| Q-D3 | No dismissal of a question without answering in v1 | A question stays Waiting until an answer or a newer revision |
| Q-D4 | Seen is local only (saved page state) and sends nothing | `digest.seen` is a request to the host that stores it per session in the page's saved state; no message to the session |
| Q-D5 | No Accept message; Seen only | |
| Q-D6 | The assistant's emit instruction is a text proposal only | Section 6.6 of the spec is the text; no `CLAUDE.md` or user configuration is edited |

Owner rules that bind every brief: no injected prompts (the panel never sends text the user did not choose), real time, non-blocking, no artificial limits (paging is for rendering only), clean, a DOM that does not grow at rest (built lazily; the page canary is 600 elements), colours only through the `FIXED` table of `src/core/panel-tokens.js` with `var()` fallbacks.

### 12.2 Real files for the spec's proposed names

Checked in the code of `feat/panel-int` on 2026-12-22.

| Spec name | Real home | Status |
|---|---|---|
| `src/core/digest-schema.js` | `src/core/digest-schema.js` | new (D1) |
| `src/core/digest-parse.js` | `src/core/digest-parse.js` | new (D1). Scans lines for fences itself; it does not use `marked` (the host bundle has no Markdown parser and the page renderer is separate) |
| `src/core/digest-index.js` | `src/core/digest-index.js` | new (D2) |
| `src/core/digest-text.js` | `src/core/digest-text.js` | new (D3) |
| `src/core/digest-view.js` (not in the spec) | `src/core/digest-view.js` | new, brief D4 to D6 (view model of rows, chip and dialog) |
| `src/core/digest-protocol.js` (not in the spec) | `src/core/digest-protocol.js`, merged into `INBOUND` and `OUTBOUND` of `src/core/panel-protocol.js` next to `composer`, `agents`, `card`, `sq` | new (D2) |
| `src/vscode/panel-digest.js` | `src/vscode/panel-digest.js`, created in `src/vscode/panel.js` next to `this.transcripts` and attached to `this.router` | new (D2, D3) |
| Transcript feed | `TranscriptSession.digestTexts(from, to)` in `src/core/transcript-session.js` (assistant and user entries as plain text in batches), called by `panel-digest.js` from the `onInit` and `onGrow` hooks of `Transcripts` (`src/vscode/panel-transcript.js`) | changed (D2) |
| Existing send path | `Composer.send` and `Composer.report` in `src/vscode/panel-composer.js` call `input.send(sessionId, text, { clientId })` (`src/vscode/input.js`, `src/core/input-channel.js`); delivery states reach the page as `input.pending`, `input.delivery`, `input.refused` (`src/core/composer-protocol.js`) | reused; one new outbound message `input.dropped` (D3) |
| Waiting rule | `composer.session.waiting` (`src/core/composer-session.js`) and the channel's refusal reason `waiting` (decision D-9 of `docs/chat-panel-decisions.md`) | reused |
| Card chrome ("`card-html.js` family") | `src/core/card-html.js`, `src/core/card-tokens.js`, `media/panel/cards.css`, `media/panel/cards.js` for the hook question cards | reused for tokens only |
| Inline card renderer | page: `src/webview/markdown.js` (the `code` renderer sees the fence `familiar-digest`), `src/webview/render.js` (`reply(item)`), new `src/webview/digest-*.js` | new files (D4) |
| Footer chip | `media/panel/composer.js` (`el.agents` and `el.ring` are the neighbouring chips) and `media/panel/composer.css` | changed (D5) |
| Agents modal shell | `src/webview/agents.js` (`agt-dialog`, `role="dialog"`, `aria-modal`), `media/panel/agents.css` | reused (D5) |
| Colour table | `FIXED` in `src/core/panel-tokens.js` | changed only by additions |
| Copy keys | `COPY` in `src/core/panel-copy.js` (merges `composer-copy`, `agents-copy`, `sq-copy`); new `src/core/digest-copy.js` merged the same way; `WEBVIEW_KEYS` and `TRANSCRIPT_PREFIXES` get the `digest.` prefix | changed (D4) |
| Settings | `package.json` `contributes.configuration`, read in `src/core/settings.js` | D4 to D6 |
| Test vectors | `test/fixtures/digest/*.json` | new (D1 cases, D4 to D6 mobile vectors) |
| No-inject guard | `test/vscode/no-inject.test.js` (source scan for places that can send text) | must stay green; `panel-digest.js` sends only through `digest-text.js` |

### 12.3 Where the page learns an item's state

The transcript window and the digest index are separate. The page validates a block itself with the shared pure `digest-schema.js` (bundled into the page, as `markdown.js` already bundles `../core`), so an inline card needs no block ordinal from the host. The host owns the state of each item key and pushes it (`digest.*` messages, D2). An item of an older revision (the key's latest revision is in another message) is drawn Superseded.

### 12.4 Changes after the reviews of 2026-12-22

| Change | Why | Where |
|---|---|---|
| No limit on an id, a label, a text, an answer or a count: `MAX_KEY_CHARS` (1,024) and the 2,000 characters of an answer text were removed; nothing is truncated or refused for its length | Owner rule: no artificial limits, the context window is the only limit | `digest-schema.js`, `digest-index.js` |
| Technical safeguards that stay, each with its reason: the JSON nesting depth of 256 (a recursive parser can overflow its stack; a deeper block is not a digest); wire ceilings of the page-to-host messages (2^26 characters per key, as the composer's message; 100,000 watched keys, 10,000,000 Seen records), which cap a runaway page and cut nothing a person writes | A parser needs a bound on recursion; a schema needs a ceiling | `digest-schema.js` (`MAX_JSON_DEPTH`), `digest-protocol.js` |
| A key that two items share (in one block or in two blocks of one reply) drops every item with that key | Ambiguous: the user cannot tell which one a button answers; the strictest safe choice. Deviation from spec 6.2 and 6.4 (last wins), proposed by the mobile review, to be confirmed by the owner | `digest-schema.js`, `digest-parse.js`, spec 6.2, 6.4 |
| `rev` is client-local | Each client hashes its own serialisation; the vectors pin `msg`, state and sent text only | spec 9.10, `digest-vectors.md` |
| A click queued while the agent works and a revision that changes before it lands: the message stays as the user saw it; it does not answer the newer revision; that row stays open and says `digest.stale`; an unchanged item turns Answered here | The queued bubble is the user's visible text; answering a different question with it would be a message they did not read | `DigestIndex.addUser` (`sentMsg`), `panel-digest.js`, vectors |

### 12.5 Fixes of the security review (2026-12-22, decided by the orchestrator under the owner's rules)

| Finding | Fix |
|---|---|
| M1 invisible characters | `UNSAFE_RE` is built from `\p{Default_Ignorable_Code_Point}` plus controls, separators, the Braille blank and the interlinear marks; the quote for the composer uses the same class. Deviation from the order "all of U+FE00 to FE0F": U+FE0E and U+FE0F directly after a pictographic character stay allowed (ordinary emoji such as a heart; the reviewer's controls need them), every other selector use is unsafe. The composer's own `HIDDEN` chip class is not widened (a typed emoji would show a chip) |
| M2 hostile reply | a loop replaces the spread of `result.invalid`; a message that fails in `feed` is logged and skipped; `scanning` is cleared in a `finally` |
| M3, M4, L1 route | `needsReview(label)` (200 characters, `@` token, `[Image #n]`, leading `/` or `!`, newline): the host puts such text in the composer; the page asks for the draft route for the same labels; `answerMode=draft` always wins. 200 characters is a reading threshold, nothing is cut or refused |
| L2 | `familiar.digest.enabled` has `scope: machine`; the public-interface snapshot and `docs/stability.md` say so |
| L3 | one sentence added to the assistant instruction (spec 6.6) |
| L4 | the host names the item whose own send is exactly the landed prompt (`DigestIndex.matchKey`) before the trie decides |
| L5 | the id trie drops an id when its question is answered (memory follows the open ids) |
| L6 | the dialog focuses the first row, not a button, on open; a repeated Enter or Space never activates a button |
| L7 | `unicode-bidi: isolate` on labels, ids, the Sends line and the answer summary |
| L8 | `digest.items` is posted only when the rows or the scanning flag changed |

### 12.6 Regular expressions in the digest code (audit of 2026-12-22, after the numbered-line finding)

Finding: `NUMBERED_RE` (`\s+(.+)$`) was O(n^2) on a numbered line of spaces followed by U+2028 or U+2029 (`.` does not match a line terminator, so after `\s+` consumed the run the engine gave one space back at a time: 80,000 spaces took 6.7 s). `OPEN_FENCE_RE` (`(`{3,}|~{3,})(.*)$`) had the same shape with a run of backticks followed by U+2028. Both are replaced by character scans (`digest-parse.js`); the fence and heading scans too. Lines end at LF, CR (CR LF is one), U+2028 and U+2029; the fence body is the raw text between the fence lines.

| Regex | Where | Verdict |
|---|---|---|
| `OPEN_FENCE_RE`, `CLOSE_FENCE_RE`, `HEADING_RE`, `NUMBERED_RE`, the line split | `digest-parse.js` | Replaced by scans (O(length), each character read once) |
| `ID_RE` `^[A-Za-z0-9][A-Za-z0-9._:-]*$` | `digest-schema.js`, `digest-text.js` | Linear: one class under one star, then `$`; a failure at the end costs one backtrack pass over a single class, no alternative to retry |
| `UNSAFE_RE` (class, `\p{Default_Ignorable_Code_Point}` with a lookahead, one lookbehind of one character) | `digest-schema.js`, copied into `digest-text.js` (`UNSAFE_ALL`) and `digest-view.js` (`HIDDEN`) | Linear: no quantifier, constant work per position |
| `MENTION_RE` `(^|[^\p{L}\p{N}_.])@\S\|\[Image #\d` | `digest-text.js` | Linear: no quantifier on a repeated class; the alternatives start at different characters |
| `COMMAND_RE` `^\s*[!/]` | `digest-text.js` | Linear: anchored once, `\s*` then one class, a failure backtracks over the run once |
| `/\r\n?\|\u2028\|\u2029/g`, `/\t/g`, `/\r\n/g` | `digest-text.js`, `digest-view.js` | Linear: literal alternatives, no overlap beyond the CR LF prefix |
| `/^[ \t]+/` | `digest-index.js` (twice) | Linear: anchored, one class, no continuation that can fail |
| `/\s+/g` replaced by a space | `digest-view.js` | Linear: global, each run consumed once, nothing follows it in the pattern |

Tests: `test/core/digest-parse.test.js` (a million spaces or tabs then U+2028 or U+2029; runs of digits, dots, markers, hashes, backticks, tildes and white space; a reply of 1,000 hostile lines, each bound well under what a quadratic scan needs).

### 12.7 What "duplicate key" means (decided 2026-12-22; the corpus and the owner's rules are the arbiter)

| Case | Rule | Cases |
|---|---|---|
| The same member name twice in one JSON object, anywhere in the block, nested or in a field nobody reads (names compared after unescaping: `"id"` and `"\\u0069d"` are one name) | **The whole block is rejected** (`status: invalid`, nothing drawn). `JSON.parse` keeps the last member, which would let a reply hide a member from a reviewer who reads the first; an assistant could then show one option and send another. `hasDuplicateMember` in `digest-schema.js`, one pass | `schema.json`: "duplicate JSON object key: the whole block is rejected"; the corpus `digestParse` cases |
| Two items with the same item key (`q:<id>` or `d:<n>`) in one block, or in two blocks of one reply | Every item with that key is dropped and counted invalid (reason `duplicate`); the block itself stays and its other items are kept | `schema.json`, `parse.json`, `vectors.json` |
| The same item key in a later reply | A newer revision: the earlier one is superseded (not a duplicate) | `vectors.json` |
| The same number twice in a "Decided for you" list | The last line wins and takes the place of that line | `parse.json` |

An earlier version of this note said "the last value wins" for the JSON member case and asked the owner; that is replaced by the decision above.

### 12.8 Line terminators (decided 2026-12-22, replaces the L9 note)

Lines end at LF, CR and CR LF only (CommonMark); U+2028 and U+2029 are ordinary characters, as in the page's Markdown renderer, so the host and the page now agree and the L9 difference is gone. A fence opening line that holds U+2028 or U+2029 is not a fence opening; a numbered "Decided for you" line whose text holds one is not a numbered line (they may be part of the white space before the text); "1. " has no text and ends the list, "1.  " has a blank text and the list goes on; the heading words fold ASCII case only (U+0130 and U+212A do not). The corpus pins all of it (`digestBlock`). The scans stay single-pass: a numbered line of a million spaces then U+2028 is linear (`test/core/digest-parse.test.js`).

### 12.9 The shared conformance corpus

`test/fixtures/conformance/` is the corpus of familiar-mobile `main` 45f90ba (PR #15), corpusSha256 `475db32a5c3192f18c11a6de392cbbfed3217133f596686ee806b9cdc0a1149d`, **provisional**: it moves once more (a `workingClock` function and one more `digestBlock` case are queued) and only the final one is to be pinned. The earlier areas are byte-identical to the previous pin. `test/core/conformance-digest.js` maps `digestParse`, `digestBlock` and `digestRows` to our code (shape only); all 830 cases pass. Differences found and fixed in our code: the duplicate member rule, the line terminators, `1. ` with no text, ASCII-only case folding of the heading, `-0` as version 0.
