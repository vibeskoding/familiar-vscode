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
