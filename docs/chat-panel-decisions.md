# Familiar chat panel: decisions

Short records for the 2.0 chat panel (epic E2 onwards). Newest last.

## D-1. A hidden panel tab keeps no page (2026-12-22)

**Decision.** The panel tab is created with `retainContextWhenHidden: false`. When a tab is hidden, Visual Studio Code destroys its page; when it is shown again, the page is built from the host's state and from what the page saved with `setState`.

**Why.** `retainContextWhenHidden: true` keeps every hidden page alive, so memory grows with the number of open sessions and has no bound. VS Code documents it as a last resort (https://code.visualstudio.com/api/extension-guides/webview, read 2026-12-22). The saved state is also what the serializer needs to restore tabs after a window reload, so it has to exist anyway.

**Consequence for later epics.** Anything the user would lose by switching tabs must live in the state schema, not in the page:

| What | Epic | Where it lives |
|---|---|---|
| Scroll position of the transcript | E3 | state version 2, restored on `init` |
| Composer draft, attachments, cursor | E4 | state version 2, restored on `init` |
| Which Bookmarks entry is selected | E2 follow-up | state version 2 |
| The transcript itself | E3 | the host re-sends the last window on `init`; the SPK-P5 budget (10,000 turns to the last screen in 1 s) applies to every show |

A change of the state shape raises `STATE_VERSION` in `src/core/panel-protocol.js` and adds a step to `MIGRATIONS`, so tabs saved by the previous version are migrated on restore instead of closed. The acceptance of E3 and E4 includes "switch away and back loses nothing".

**Alternatives declined.** Keep every page alive (unbounded memory); keep it alive only for tabs with a live session (the number of live sessions is also unbounded, and two code paths).

**Decided by** the orchestrator in auto mode (2026-12-22); the owner may undo.

## D-2. Where the panel opens: the editor area only, for now (2026-12-22)

**Decision.** E2 delivers the panel as a tab in the editor area. The secondary side bar view, and the side bar variant of the header (FC-HDR-13), move to epic E7 (sessions).

**Why.** The placement adds nothing until the transcript exists, and it shares the page and the protocol, so it costs the same later.

## D-3. The count for a folder outside the open workspace folders (2026-12-22)

**Decision.** A session whose folder, or whose repository's work tree or git directories, is not inside a folder open in the window shows a muted dash with the reason, and no repository is read.

**Why.** Workspace trust covers the folders open in a window and nothing else; a repository can name commands in its own configuration, attributes and hooks (see [the guide](guide.md#the-changes-count-in-the-familiar-panel)). Reading other repositories needs a consent per folder, which is a product decision for the owner and a security review, not part of E2.

## D-4. The transcript (epic E3, 2026-12-22)

**Decision.** The host indexes the session's jsonl and serves windows; the page draws a virtualised list.

| Part | Decision | Why |
|---|---|---|
| Reader | Offset committed at the last line feed; each line classified from its first 2 KiB without `JSON.parse`; a line over 1 MiB keeps its head only and is drawn as a "Large item" (a tool result over the cap stays in its group). The active chain follows `parentUuid`; a user prompt or compaction whose parent is an older record is a rewind (a new branch), an assistant or tool record never is (parallel tool calls share a parent). | The spike measured about 265 MB/s; a rewrite or shrink is detected by size and the first 256 bytes and starts a new epoch. |
| Entries | A prompt, a reply text, a run of thinking, tool calls and results (one group), a compaction with its summary, an unsupported record, an error. Records the CLI writes for itself (titles, snapshots, queue operations) and sidechains are never drawn. A malformed line is skipped. | Matches FC-TRN-04 and FC-TRN-24. One content block per assistant record is assumed (what the CLI writes); a record with mixed blocks is drawn by its first block. |
| Messages | `transcript.*`, versioned and schema-checked; every reply carries the epoch and an append a sequence number, a gap makes the page say `ready` again. The page never sends a path or a session id. | The render spike section 4.2. |
| Links | Only http, https and mailto, with no credentials, no control or bidi characters, at most 2,048 characters; checked in the page and again in the host. | Transcript text is untrusted. |
| Diagrams | `@mermaid-js/tiny` copied to `dist/webview/mermaid.js`, loaded by a nonce'd script on the first diagram; the result is shown as a `data:` image. Mermaid creates temporary style elements and attributes that the page's policy refuses (the browser logs `style-src` reports from `mermaid.js`); the image is complete and correct, and the policy is not widened. | A widening to `'unsafe-inline'` is refused (O-2). Options if the console noise matters: draw in a sandboxed frame (needs `frame-src`, a new `EXTRA_DIRECTIVES` entry) or filter. |
| Code colour | highlight.js core plus 24 language files loaded when first needed, coloured from the theme's symbol colours (`--vscode-symbolIcon-*`): the page has no editor token colours (spike risk R7). Colours differ a little from the editor. | The product designer may choose another mapping. |
| Code size | Calibrated at run time from the x-height of the body and editor fonts (OD-7): 0.875 of body, the line pitch fixed at 16. Proven by `test/webview/glyph-box.test.js` (ratio 0.867 to 0.875 on five fonts at pixel ratios 1 and 2). | A font-size number cannot hold the ratio on every font. |
| Bookmarks | Three fields per reply in `globalState` (key `familiar.bookmarks`), at most 500; the host accepts only ids on the active chain. The Bookmarks pane list and the picker are epic E7. | FC-BMK-13. |

**Fix round (2026-12-22, after the appsec and tech-lead reviews).**

| Change | Why |
|---|---|
| A reply the Markdown parser cannot handle (nesting beyond 32 levels, any exception) draws as escaped text; an item that cannot be drawn becomes an error row | One reply of about 6 KB made the parser overflow the stack and blanked the whole list (appsec F-1) |
| Records the index skips (system, attachment, progress, `isMeta`) never end a tool group; a group parses its first 200 records and counts the rest from the index; the page draws 100 rows | TL F-1, F-2 and F-10; a long agent turn is one group |
| Shell mode (`!`): two user records, `<bash-input>` then `<bash-stdout><bash-stderr>`, are one user-initiated row. `shellRecord(content)` is a pure function of the content (for the shared corpus). The command is exact (the CLI strips only the `!`); the display trims one space. Stdout and stderr are two folded parts, an empty one is dropped, no exit status exists | Real CLI 2.1.348 shape from panel-e4 |
| Text that comes from a transcript and is shown (file names, paths, commands, output, hook text, diff lines) shows escapes and bidi characters as `<U+XXXX>` tokens | Spoofing (appsec F-6) and terminal escapes in shell output |
| Mermaid: the page's settings cannot be overridden by a diagram's own directive (`secure` list); a diagram is drawn when it is on screen, at most 3 per reply without a click; dense diagrams wait behind Show preview | Appsec F-2 and F-3 |
| Code over 2,000 characters stays plain (the cost of one block grows with the square of its length: 4,000 characters took 400 ms on this machine) | Appsec F-4 |
| Undo of a bookmark removal lasts 8 seconds; handlers failing tell the page once; a network or device path is never opened; a project folder that is a link is not followed | TL F-11, TL F-6, appsec F-8 and F-9 |
| Browser tests moved to `test/page/`, run one file at a time, and fail instead of skipping when `FAMILIAR_REQUIRE_BROWSER=1` (CI) | TL F-8 |
| One E2E test (`test/e2e/suite/panel-loads.e2e.js`) opens a session in the panel in a real VS Code build and reads the page through its frame | Only a real webview host hands out a real `cspSource`; the list `'self' https://*.vscode-cdn.net` was refused by the unit-tested page |

**Caps that stay, and how the whole content stays reachable (owner rule of 2026-12-22: no artificial limits; a presentation cap only where everything remains reachable).**

| Cap | Why it stays | How the rest is reached |
|---|---|---|
| A group draws 100 rows and its host window parses 200 records | One message and the DOM must not grow with the group (a 5,000-call turn) | "Show {n} more" adds 100 rows; rows already fetched show at once, the others are read from the file as the next page of 200 records (`transcript.rows`, `transcript.rowsPage`); results of a page's last calls are found in the 60 records after it. Every call, its result, its file and its full command are reachable; the header counts the calls the page holds |
| Index of records | None. The reader indexes every record (about 100 bytes each: a 180 MB session is about 10 MB). The old stop at 2 million records is gone; `maxRecords` is a test seam only | Not applicable: nothing is cut |
| A message in a window is cut at 200,000 characters; a command and a tool output at 4,000 | Window size | "Show the full message", "Show the full command" and "Show the full output" ask the host for the whole text (`transcript.full`, no limit; the 64 Mi character bound of a message is a sanity check against corruption) |
| Code over 2,000 characters is not coloured | The cost of colouring grows with the square of the length | Nothing is hidden: the block shows as plain text |
| A reply draws 3 diagrams on its own, a dense one (over 200 nodes or 150 connections) waits | One reply must not freeze the page | Every held-back diagram has Show preview; Source is always there |
| A table draws 50 rows | The DOM | "Show all {n} rows" brings in the rest (kept as text until asked for); Copy as Markdown copies the whole table |
| Open on a record over 32 MiB reads the first 32 MiB | Memory | The editor tab shows that text and says at which byte of which file the whole record starts |
| An edit snippet shows 80 rows, a write preview 40 lines | One row of a group | "N more lines" says how many; Show in editor opens the whole change in the diff editor (E6) |
| A message to another agent and a hook's text show 4,000 characters; a tool description 300 | Row size | "Show the full text" on each asks `transcript.full` with `part` `msg`, `hook` or `desc` (the row's command and output have `cmd` and `out`) |

**Open after this round (deferred by the owner to after E9, 2026-12-22):** appsec F-5 option (b) (a host-side confirmation when the link text is itself a URL with another host), appsec F-7 index memory beyond the record budget as a measured figure, tech-lead F-13 (a tool_use over 1 MiB), F-16 (hidden panels keep their whole index), F-17 (smells: magic numbers, one large page module) and F-20 (wording); the delta review of this round by appsec.

**Closed here.** O-1 (nested keys are stripped at every depth; a test fails if an inbound schema uses the opaque `object`). O-2: no new directive was needed; `img-src` admits `data:` and nothing else, scripts still need the nonce.

**Not in E3 (owner and recommendation).**

| Gap | Owner | Recommendation |
|---|---|---|
| Find in conversation (FC-TRN-17), model-change row (FC-TRN-27), idle notice and session-ended divider (FC-TRN-14, 15), message menu with rewind, fork and edit (FC-TRN-20), client tag (FC-TRN-22), Open on a diagram (Enter opens it full size) | E4 and E7 | Build them with the composer and session epochs; none changes the index. |
| `/clear` gives a new session id: the panel keeps showing the old one | E7 | Offer "open the new session" from the sessions source. |
| The hook-refusal wording is matched from our own transcripts, not a published contract | E5 | Replace the heuristic with the hook spool's own record when E5 lands. |

## Open items

| Id | Item | Owner and when |
|---|---|---|
| O-1 | **Closed in E3 (2026-12-22).** `pick` now rebuilds every `shape` and `array` from the keys its schema names (`sanitize`), at every depth, and a test fails if any inbound schema uses the opaque `object`. Original text: `pick` in `src/core/panel-protocol.js` kept unknown keys inside a nested value: a payload field of kind `object` or `shape` is checked for the keys the schema names and passed on whole. Today no inbound message has such a field and the host sends only its own objects, so nothing reaches the host or the page that the sender did not already control. The first inbound message with a nested payload (E3 entry ids, E4 prompt parts, E5 card answers) must strip unknown nested keys, or its schema must list every key, before it ships. | E3, with the first nested inbound schema; the appsec delta review of that epic checks it |
| O-2 | **Closed in E3 (2026-12-22): no new directive.** Original: the widening of the Content-Security-Policy accepts only `data:`, `blob:`, `'self'` and the page's own source. A directive E3 needs beyond `img-src` and `font-src` is a new entry in `EXTRA_DIRECTIVES`, reviewed by appsec. | E3 |
