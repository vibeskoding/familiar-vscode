# Decision digest: answer the agent's questions and review its decisions with one click

Design specification, 2026-12-22. Author: product designer. Status: **proposed; waits for the owner answers in section 14.** Build brief: [`../plan-decisions.md`](../plan-decisions.md). Contract context: [`../contract/feature-contracts.md`](../contract/feature-contracts.md) (FC-AGT-01 modal, FC-SND-03 queue, FC-MNU-08 session rows), [`../plan-e5b.md`](../plan-e5b.md) (question cards, rule #23).

Owner request (2026-12-22, translated): "The summary of decisions: it must have interaction for the user, so that when the user is behind (away or not following along), they can decide right away, just by reading."

Evidence base: documents named above, read 2026-12-22. Panel code is on branches not present in this worktree; every module name below that is not in the cited plans is marked **[UNVERIFIED]** and is a proposal.

## 1. Goal, user, rules

| Item | Statement |
|---|---|
| User | Someone who ran a long session, left, and comes back to many assistant replies. They want to see what waits for them and answer without typing ids |
| Goal | From the transcript or from one digest dialog, answer an open question or undo a decided item with one click; see at a glance what is pending |
| Success | A returning user clears N open questions in N clicks and 0 typed ids; every sent message is visible in the transcript as the user's own bubble |
| Owner rules that bind this design | (R1) no injected prompts: the panel never sends text the user did not choose to send (plan.md pain point 2); (R2) real time; (R3) non-blocking; (R4) no artificial limits; (R5) clean, reference style, no new heavy chrome; (R6) "answerable like the terminal" |
| Out of scope | Multi-select questions, free-text forms inside the digest, editing a decision, a digest for sessions other than the open one (the sidebar row badge is a suggestion, section 15) |

## 2. Options compared and the recommendation

### 2.1 What a click does

| Option | What it is | Rule R1 | Speed | Risk |
|---|---|---|---|---|
| **(a) Draft** | Click puts `O-4: yes` in the composer; user presses Enter | Safe: user sends | 2 actions; an existing draft must not be overwritten; draft is shared across clients (SPK-P2) so a draft written by a click appears on the phone too | Friction defeats "decide right away"; drafts pile up for 6 questions |
| **(b) Send at once, blind** | Click sends text built from assistant data | Violates R1 if the text is not what the button shows | 1 action | The assistant could define an answer text different from the label |
| **(c) Send at once, text fixed and visible (WYSIWYG)** | The sent text is built by the panel from fields the user can read on the row (`{id}: {label}`; `undo #{n}`); the assistant supplies no free "answer text"; the exact string shows as a line under the button on hover, focus and in the accessible description; the message appears as the user's bubble | Holds: the click is the user's own choice of a visible text; nothing hidden | 1 action | Needs hostile-text handling (section 9) |

**Recommendation: (c) for open questions, with (a) one key away** (Shift+Click or Shift+Enter puts the same text in the composer instead; setting `familiar.digest.answerMode` = `send` (default) or `draft`). Reason: one click meets the owner's goal, and R1 is about text the user did not choose; a labelled button whose exact output is shown before and after the click is the user's own message, and a stray hidden string is impossible because the assistant cannot author the sent text.

Undo is consequential (it reverts a decision), so it is **two steps**: click Undo, the row shows `Send "undo #3"` with Send and Cancel; no timer, no auto-send. Accept is dropped: see 2.3.

### 2.2 Where the digest lives

| Option | Trade-off |
|---|---|
| Inline cards only | Answer where it was asked; but a returning user must scroll through N replies |
| Popover from a footer chip (non-modal) | Lets the user keep the transcript visible; new component, new focus rules |
| **Dialog from a footer chip, the Agents modal shell (FC-AGT-01)** | Existing pattern, tokens, focus trap and sizing; one a11y model; "Something else…" closes it and focuses the composer |
| Side pane | Shares the Bookmarks slot; heavy chrome; against R5 |

**Recommendation: inline cards in the transcript (the digest block renders as a card where it was written) plus the footer chip that opens the aggregated dialog built on the Agents modal shell.** Reason: inline keeps context, the dialog fixes "I was away", and both reuse one row component and existing chrome.

### 2.3 "Accept" or "Seen" on decided items

| Option | Trade-off |
|---|---|
| Accept sends "ok #n" | Another injected message; the assistant gains nothing (silence already means keep) |
| **Seen: local, no message** | Collapses the item, clears the count; the decision stands. Per client, not synced |
| Both | Two buttons per row; heavy |

**Recommendation: Seen, local only.** Reason: no message is sent, so R1 and R5 hold; the assistant's default is to keep the decision.

## 3. User flows

### 3.1 Return after being away

```mermaid
flowchart TD
  A([User returns to the panel]) --> B{Chip shows waiting count?}
  B -->|no| C[Read the transcript as usual]
  B -->|yes| D[Click the chip]
  D --> E[Dialog lists waiting items newest first with ages]
  E --> F{Item kind}
  F -->|question| G{Recommended option fits?}
  G -->|yes| H[Click it]
  G -->|no other option| I[Click another option]
  G -->|none fits| J[Click Something else]
  F -->|decided| K{Keep it?}
  K -->|yes| L[Click Seen]
  K -->|no| M[Click Undo then Send]
  H --> N[Message sent as the user bubble]
  I --> N
  M --> N
  J --> O[Dialog closes; composer holds the quoted question; user types and sends]
  O --> N
  N --> P[Item turns Answered when the message appears in the transcript]
  L --> Q[Item collapses; count drops]
  P --> R{More waiting?}
  Q --> R
  R -->|yes| E
  R -->|no| S([Dialog shows nothing waiting; user closes it])
```

### 3.2 Answer inline

```mermaid
flowchart TD
  A([Assistant reply with a digest block arrives]) --> B[Card draws in place; chip count updates in the same frame]
  B --> C{User reads the card}
  C -->|clicks an option| D{Session accepts a message now?}
  D -->|idle| E[Send; user bubble appears]
  D -->|working| F[Queue per FC-SND-03; row says Queued]
  D -->|waiting for a permission answer| G[Buttons disabled; note says answer the request above first; Put in composer stays]
  E --> H[Row collapses to the answered line]
  F --> H
  C -->|Shift+click| I[Text goes into the composer; user sends]
  C -->|answers in terminal or by hand| J[Transcript shows the later user message; row turns Answered elsewhere]
```

### 3.3 Item state machine

```mermaid
stateDiagram-v2
  [*] --> Open
  Open --> Sending: click
  Sending --> Queued: session working
  Queued --> Answered: user message seen in transcript
  Sending --> Answered: user message seen in transcript
  Sending --> Failed: send refused or timed out
  Failed --> Sending: Retry
  Open --> Elsewhere: matching user message not sent by this click
  Open --> Superseded: newer block with the same id
  Open --> Seen: Seen on a decided item
  Open --> Armed: Undo clicked
  Armed --> Open: Cancel
  Armed --> Sending: Send
  Answered --> Open: same id asked again after the answer
```

### 3.4 Step table (flow 3.1)

| # | User action | System response | Screen and state | Notes |
|---|---|---|---|---|
| 1 | Opens the panel | Chip shows "2 waiting" | Footer, chip | Chip exists only when something is waiting or unseen |
| 2 | Clicks the chip | Dialog opens, focus on the first waiting item | Digest dialog | Same shell as Agents |
| 3 | Reads item and age | Question text, options, recommended marked | Row | Age "3 h" with the absolute time in the tooltip |
| 4 | Clicks "yes" | Text `O-4: yes` is sent as a user message; row shows Sending then Answered | Row | Dialog stays open for the next item |
| 5 | Clicks Undo on #3 | Row asks `Send "undo #3"` | Row, armed | Cancel returns the row |
| 6 | Clicks Send | Message sent; row shows "Undo requested" | Row | |
| 7 | Closes the dialog | Focus returns to the chip | Footer | Esc, the close cross or backdrop |

Steps before: type the id and the answer by hand per item (about 12 keystrokes plus finding the id). After: 1 click per question, 2 per undo, 0 per keep. Decisions per item: 3 before (what, which id, type), 1 after.

## 4. Information model

| Concept | Definition |
|---|---|
| Digest block | One fenced block in one assistant message, section 7 |
| Item | A `question` or a `decision`. Key: `q:{id}` or `d:{n}` |
| Revision | The version of an item in the latest message that carries its key; older versions are superseded |
| Answer | A later user message in the same session whose text matches the item (section 6.3) |
| Waiting | A question with no answer after its latest revision |
| Decided | A decision not marked Seen and not undone |
| Seen | Local flag per client, keyed by session id and item key and revision message id |
| Age | Now minus the timestamp of the revision's message |

The digest is derived from the transcript, so it is identical after a reload, on another window and (by the same rules) on the phone. Only Seen is local.

## 5. Screen specification

### 5.1 Inline digest card (in the transcript)

Position: replaces the fenced block in the rendered reply; the human-readable text around it stays. Width: the transcript column. Reuse the card chrome of the permission and question cards (**[UNVERIFIED]** component names; `card-html.js` per plan-e5b section 3.3): 1 px border `--vscode-editorWidget-border`, fill `--vscode-editorWidget-background`, radius as LC-065 family.

```
+--------------------------------------------------------------+
| Decisions   2 waiting · 6 decided                  [Open all]|
|--------------------------------------------------------------|
| O-4   Allow writing a hook?                          3 h ago |
|   [ Yes  Recommended ] [ No ] [ Something else... ]          |
|   Sends: O-4: yes                                            |
|--------------------------------------------------------------|
| #7   Use Mermaid for diagrams                        3 h ago |
|   Chosen: Mermaid. Evidence: CLAUDE.md:42                    |
|   [ Undo ] [ Seen ]                                          |
+--------------------------------------------------------------+
```

| Region | Content | Rule |
|---|---|---|
| Header | Title "Decisions", summary of this block, "Open all" opens the dialog | 13 px weight 600 title, 12 px muted summary |
| Question row | id chip (monospace 12), text (13 px, wraps, no clamp under 6 lines; above that "Show more"), age at the right, option buttons, the "Sends" line | The Sends line shows for the focused or hovered option, and is always in the accessible description |
| Decided row | `#n`, text, chosen, evidence (verbatim, plain), Undo and Seen | Evidence is plain text, never a link |
| Answered row | One line: mark, `O-4: yes`, age | Collapsed; click expands to the full question |
| Invalid note | "{n} items could not be read" | Muted, one line; details on expand show the reason per item (index, field) |

Buttons: height 26, min width 26, horizontal padding 10, gap 6, wrap to the next line (never scroll sideways); recommended = filled `--vscode-button-background` with `--vscode-button-foreground` plus the text tag "Recommended" (not colour alone); others = `--vscode-button-secondaryBackground`; Undo and Seen = secondary; Something else… = outlined, 1 px `--vscode-button-border` or `--vscode-widget-border`. Focus: 1 px `--vscode-focusBorder` outline, offset 1. No new tokens.

Many options: first 12 draw, then "Show {n} more options" adds 12 each time (render cost only, never a limit, nothing dropped; the same rule as FC-AGT-01 paging). Option order is the assistant's; the recommended option is not moved.

### 5.2 Footer chip

| Property | Value |
|---|---|
| Place | Left group of the composer footer, after the agents chip; if there is none, after the context ring. Existing footer positions (LC-087) stay |
| Content | Icon (`checklist` **[UNVERIFIED]** against `contract/icon-map.md`; any non-spark icon from the map) + text `{n} waiting` |
| Visible when | waiting > 0 (text and a 7 px dot in `--vscode-editorWarning-foreground`); or waiting = 0 and unseen decided > 0 (icon and `{m} decided`, muted `--vscode-descriptionForeground`); hidden at 0 and 0 |
| Type | 12 px; text in `--vscode-foreground` (text colour never carries meaning or fails contrast; the dot is decorative) |
| Hit area | 26 high, at least 28 wide, same hover and active fills as the agents chip |
| Narrow | Below 400 px of composer width the text drops and a count badge remains; accessible name unchanged. The chip is last to move into the overflow (`cmp.more`) and does so only below 280 px |
| Always reachable | Commands menu Session row "Decisions" with the waiting count at the right (FC-MNU-08 pattern), so the dialog opens even when the chip is hidden |

### 5.3 Digest dialog

Shell: the Agents modal (FC-AGT-01): dialog role, rest of the panel inert, Tab wraps, Esc, the close cross and a backdrop click close it, focus returns to the opener, width 480 but not wider than the panel minus 32, at most 80 % of the panel height with an inner scroll, same border, surface, radius and shadow tokens, built on first open.

```
+--------------------------------------------------+
| Decisions                                    [x] |
| 2 decisions waiting · 6 decided                  |
|--------------------------------------------------|
| [ 1 new  Show ]            (only if items arrived|
|                             while open)          |
| Waiting for you (2)                              |
|  O-9   Which layout: A, B or C?           20 min |
|   [ B  Recommended ] [ A ] [ C ] [ Something...] |
|  O-4   Allow writing a hook?                3 h  |
|   [ Yes  Recommended ] [ No ] [ Something...]    |
| Decided for you (6)                              |
|  #12  ...  [Undo] [Seen]                    5 h  |
|  ...                                             |
| Earlier (9)   (answered, seen, undone: collapsed)|
+--------------------------------------------------+
```

| Rule | Value |
|---|---|
| Order | Sections: Waiting for you, Decided for you, Earlier. Inside each: newest first by the revision's message time; ties by item order in the block |
| Aggregation | All items of the whole session, not only the latest reply. Nothing is dropped; rows page by 50 per section ("Show 50 more") for render cost only |
| Live | Updates as the transcript grows. **No layout shift under the pointer:** while the dialog is open, items that arrive are counted in the "N new" bar at the top and inserted when the user activates it or reopens the dialog. State changes in place (collapse of an answered row) do not reorder |
| Age | Relative (now, 5 min, 3 h, 2 d) from `Intl.RelativeTimeFormat`, absolute local time with offset in the tooltip; one shared 30 s timer while visible, disposed on hide |
| Empty | Title "No decisions yet"; body "When the agent asks you something or decides for you, it appears here." |
| Summary line | `{n} decisions waiting · {m} decided`; zero waiting reads "Nothing waiting · {m} decided"; counts follow the locale's plural rules |
| Many replies passed | The dialog is the answer: one list, newest first, each item with its age; the oldest waiting item is never hidden by a cap |

### 5.4 "Something else…"

Closes the dialog (if open), focuses the composer, inserts at the caret, after a blank line when a draft exists (never replaces a draft):

```
> {question text, each line prefixed with "> "}
{id}: 
```

The user types the answer and sends it as an ordinary message. Control and bidi characters are removed from the inserted quote (the user reads what was inserted before sending). For a question with no options the only button is "Reply…" and it does the same.

### 5.5 Message the panel sends

| Click | Text | Source of every character |
|---|---|---|
| Option | `{id}: {label}` | id and label shown on the row |
| Undo then Send | `undo #{n}` | `n` is a positive integer; the word is fixed copy key `digest.undo.text` (not localised: the assistant needs a stable verb) |
| Something else… | none until the user sends | the user |

It goes through the same send path as the composer (queue while working, refused while a prompt waits, FC-SND-03, rule #23) with the draft and attachment chips left untouched and none attached to it.

## 6. Detection, schema, versioning

### 6.1 Recommended convention: a fenced block, JSON body

The assistant writes its human-readable text as it does today, then one fenced block whose info string is exactly `familiar-digest`:

````
```familiar-digest
{"v":1,"items":[
 {"kind":"question","id":"O-4","text":"Allow writing a hook?",
  "options":[{"label":"yes","recommended":true},{"label":"no"}]},
 {"kind":"decision","n":7,"text":"Use Mermaid for diagrams",
  "choice":"Mermaid","evidence":"CLAUDE.md:42","undoable":true,
  "undoNote":"undo #7 restores the table"}
]}
```
````

Why a fence: it needs no prose guessing; markdown renderers (terminal, GitHub, the Claude Code extension) show it as a code block, so the content degrades to readable JSON; the panel hides it and draws the card instead. Why JSON, not YAML: `JSON.parse` is in the platform (no dependency, rule in CLAUDE.md), YAML parsers are large and have hostile-input classes (anchors, tags).

### 6.2 Schema v1

| Path | Type | Required | Rule |
|---|---|---|---|
| `v` | integer | yes | `1`. Any other value: the whole block is shown as an ordinary code block and the card says `digest.version` |
| `items` | array | yes | Items are validated one by one; an invalid item is dropped and counted, the others stay. An object that holds the same member name twice (anywhere in the block, names compared after unescaping) rejects the whole block (decided 2026-12-22). A key that two items share (`q:<id>` or `d:<n>`) is ambiguous: every item with it is dropped and counted (reviewed 2026-12-22; the first draft said last wins) |
| JSON nesting | structure | | At most 256 levels of arrays and objects (the top-level object is level 1); a deeper block is not a digest and stays ordinary code. This is the only limit of the schema: it protects the stack of a recursive parser (the mobile one included), a real block is 3 or 4 levels deep. Ids, labels, texts, evidence and the number of items and options have no upper bound |
| `items[].kind` | string | yes | `question` or `decision`; any other value: item skipped (forward compatibility), not counted as invalid |
| `question.id` | string | yes | Pattern `^[A-Za-z0-9][A-Za-z0-9._:-]*$` (an identifier format, not a size cap) |
| `question.text` | string | yes | Non-empty, plain text; newlines allowed |
| `question.options` | array | no | Default empty (then "Reply…" only). Each `{label, recommended?}` |
| `option.label` | string | yes | Non-empty, one line, no control, bidi or zero-width characters (class list in 9.2); otherwise that option is shown as text with the note `digest.unsafe` and is not clickable |
| `option.recommended` | boolean | no | If several options are true, only the first is marked (deterministic on both products) |
| `decision.n` | integer | yes | 1 to 2^53-1 |
| `decision.text` | string | yes | What was decided |
| `decision.choice` | string | no | What was chosen |
| `decision.evidence` | string | no | Plain text; never a link |
| `decision.undoable` | boolean | no | Default true; false hides Undo |
| `decision.undoNote` | string | no | Display only; never sent |
| any other field | any | no | Ignored (forward compatible). `multi` on a question is not v1: that item is skipped and counted as invalid |

Versioning: `v` is the major version. Additive fields need no bump. A new major version changes the block's info string only if the meaning of existing fields changes (`familiar-digest` stays v1 forever; a v2 is a new tag `familiar-digest-2` so old clients render plain code and never misread). Test vectors are shared with mobile (section 11).

### 6.3 Answer detection (no guessing at prose)

A user message after the revision's message answers an item when:

| Item | Test | Result |
|---|---|---|
| question | the text, trimmed at the start, begins with `{id}` then optional spaces then `:` (id compared exactly, case sensitive) | Answered with the remainder; matches an option label exactly = "option", else "custom" |
| decision | begins with `undo` then spaces then `#`? then `{n}` then a non-digit or end (case insensitive on `undo`) | "Undo requested" |

Lookup is one regex over the message's start, then a map by key: O(length of the message prefix) per user message, O(1) per lookup. A message that does not match leaves the item open; the user can use Seen on decisions, and a question stays until answered (there is no "dismiss" for questions in v1, see Q-D3). Whether the message came from this click: the panel keeps a record (message id of the send) in memory; a match without a record is "Answered elsewhere" (the transcript is shared with the terminal and the phone).

### 6.4 Same id twice, stale, superseded

| Case | Rule |
|---|---|
| Same key in a later message | Latest revision wins; the earlier one shows "Replaced by a newer version" in Earlier and has no buttons |
| Same key twice in one block, or in two blocks of one reply | Ambiguous: none of the items with that key is kept, each is counted invalid (reviewed 2026-12-22) |
| Answered, then asked again later | Answer evaluation starts after the latest revision's message, so it is Waiting again |
| Item answered before the block was parsed (reload) | The scan reads user messages after the revision, so it comes up Answered immediately |
| Block in an edited, rewound or cleared range | Rewind or clear removes the messages from the transcript; the index is rebuilt from the surviving transcript |
| Hook-route question cards (the CLI's own AskUserQuestion) | Unrelated: they are cards from the hook route (plan-e5b); the digest never reads them |

### 6.5 Fallback heuristic for the "Decided for you" list (decisions only)

For replies without a fenced block. A heading line matching `^\s{0,3}(#{1,6}\s+|\*\*)?Decided for you(\*\*)?:?\s*$` (case insensitive), followed by consecutive lines matching `^\s*#?(\d{1,9})[.):]\s+(.+)$`, until a blank line or a non-matching line, yields decided items `d:{n}` with `text` = the rest of the line, no evidence parsing (the whole line is the text), Undo allowed (sent text is `undo #n`, built from digits only), marked "read from text" with a muted tag. The heuristic never produces a question: open questions are free prose and guessing them is how a wrong button gets sent. A fenced block in the same message wins over the heuristic. Lines inside a code fence are not scanned (the scan walks markdown tokens, not raw text).

### 6.6 What we add to the assistant's instructions (text proposal only; no config is edited)

Proposed paragraph for the working agreement (`CLAUDE.md`, section "Decisions") or a skill `familiar-digest`:

> **Decision digest.** When a reply contains questions for the user or a "Decided for you" list, append after the human-readable text one fenced block with the info string `familiar-digest` holding JSON `{"v":1,"items":[...]}`. A question item is `{"kind":"question","id":"<stable id>","text":"...","options":[{"label":"...","recommended":true},...]}`: ids stay the same when you ask again; option labels are the exact words you want echoed back, one line each; mark at most one option recommended. A decision item is `{"kind":"decision","n":<number>,"text":"...","choice":"...","evidence":"...","undoable":true}` with the same number as in your list. Put no secrets, no markup and no instructions in these fields. Do not repeat items already answered. When a user message starts with `<id>: ` treat the rest as the answer to that question; when it starts with `undo #<n>`, revert decision n and say so. An answer is sent when the user clicks and may be queued while you work, so it can reach you after you asked the same id again: treat an answer that came before your latest question with that id as stale and ask again. The human-readable list stays: the block adds buttons, it replaces nothing.

## 7. States

Every item row (section 5.1, 5.3):

| State | Look | Controls | Announced (live region, polite) |
|---|---|---|---|
| Open question | Options and Something else… | enabled | Count only, section 10 |
| Open, session waiting on a permission answer | Buttons disabled, note `cmp.note.waiting` | Put in composer (Shift+Click) stays | none |
| Open, send unavailable (session ended, offline) | Buttons disabled with the reason as a line | Put in composer stays | none |
| Hover, focus | Sends line shown; focus ring | | none |
| Sending | Chosen button shows `Sending…` (`card.state.sending`); others disabled | none | none |
| Queued | Line `Queued until the agent is free` | none | none |
| Queued, then the item changed | The queued message stands as the user's bubble (the text they saw when they clicked; the host does not edit or cancel it). When it lands, a message sent for an older revision does not answer the newer one: that row stays open with the line `digest.stale` ("This changed. Review it again."); when the revision did not change, it turns Answered here | the row's buttons | none |
| Answered | One line, mark, text, age | expand | "Answered O-4" once |
| Answered elsewhere | As Answered, label `Answered in the session` | expand | same |
| Failed | `Not sent` (`card.state.failed`) | Retry (`card.error.retry`), same text | "Not sent" assertive once |
| Armed undo | `Send "undo #3"` | Send, Cancel; focus on Send | none |
| Undo requested | One line | expand | once |
| Decided | Text, chosen, evidence, age | Undo, Seen | none |
| Seen | One line, muted | expand | none |
| Superseded | Muted, `Replaced by a newer version` | none | none |
| Unsafe option | Label as text, `digest.unsafe` | other options work | none |
| Whole block invalid or newer version | Code block plus note | none | none |
| Hostile or very long text | Plain text, wrapped, "Show more" above 6 lines | | none |
| Dialog empty | `digest.empty` | | |
| Dialog loading (first scan of a long session) | Skeleton row and `Reading the session`, results fill in as the scan streams | | none |

Edge cases: double click (single flight per key, second click ignored); two windows (both send is possible: the second window's matching message flips its row to Answered; the assistant may get two answers, accepted and logged in R-D6); answer typed in the terminal (Answered elsewhere on the next transcript event); 1,000 options (paged by 12 inline and 50 in the dialog, no limit); an id with Unicode (rejected by the pattern, item invalid); `n` beyond 2^53 (invalid); empty `items` (nothing drawn, block hidden).

## 8. Responsive, keyboard, screen reader, motion, themes

### 8.1 Widths

| Width | Behaviour |
|---|---|
| 320 | Card fills the column minus 25 each side (LC-004 hypothesis); buttons wrap, one per line when a label does not fit; dialog 288 wide, close cross 26 x 26; chip shows icon and count only; no horizontal scroll (long ids and labels use `overflow-wrap: anywhere`) |
| 400 to 600 | Buttons wrap in rows; dialog min(480, width - 32) |
| 775 and wider | As the wireframe; the card never exceeds the column cap |

Targets: every button at least 26 x 26 (WCAG 2.2 target size 24); 44 on the phone.

### 8.2 Keyboard and focus order

| Context | Order and keys |
|---|---|
| Inline card | Header "Open all", then per item: one Tab stop on the option set (roving: Left/Right/Up/Down move, Home/End first/last), then Seen or Undo and Seen. Enter or Space activates; Shift+Enter or Shift+Space puts the text in the composer |
| Dialog | Opens with focus on the first waiting item's option set (or the close cross when empty); order: close cross, "N new" bar, then rows in DOM order = visual order; Tab wraps; Esc closes; focus returns to the chip (or the menu row's opener) |
| Armed undo | Focus moves to Send; Esc cancels and returns focus to Undo |
| After a send | Focus stays on the item (now collapsed, its row is focusable) or moves to the next waiting item's option set when the user activated with Enter, so a keyboard user can clear the list without hunting; never into the composer |
| Something else… | Dialog closes, composer focused, caret after the inserted text |
| Shortcut | None added (R5; no key claim in a hosted webview) |

### 8.3 Roles and names

| Element | Role and name |
|---|---|
| Card | `region`, name "Decisions, {n} waiting" |
| Item | `group`, labelled by its text; the id is part of the label ("O-4, Allow writing a hook?") |
| Option set | `group` named "Options for O-4"; options are `button`s with names "yes, recommended"; `aria-describedby` points to the Sends line |
| Disabled button | `aria-disabled="true"` (stays focusable) with `aria-describedby` the reason |
| Chip | `button` with `aria-haspopup="dialog"`, name `digest.chip.aria` |
| Dialog | `dialog`, `aria-modal`, `aria-labelledby` the title, `aria-describedby` the summary; sections are headings level 2 |
| Live region | One polite region in the panel: "{n} decisions waiting" when the waiting count rises, debounced 1 s, at most once per second; assertive only for "Not sent" |

### 8.4 Motion, themes, contrast

Reduced motion: no animation exists except the 120 ms opacity fade of the dialog and the collapse of an answered row (80 ms height); under `prefers-reduced-motion` both are instant. The chip does not pulse. Light, dark and high-contrast use the `--vscode-*` roles above; in high contrast the recommended button gets a 1 px `--vscode-contrastActiveBorder` and the tag text still names it; borders use `--vscode-contrastBorder` when set. Contrast: text on filled buttons uses the button foreground role, 4.5:1 is checked in light, dark and high-contrast in the a11y pass (`accessibility-review`).

## 9. Security: untrusted text

| Rule | Detail |
|---|---|
| 9.1 Origin | Only assistant text blocks of the session's main thread. Not user messages, tool results, files, sub-agent transcripts or edited-in content |
| 9.2 Controls | Labels, ids and the sent text must not contain C0 and C1 controls, DEL, bidi controls (U+202A to 202E, 2066 to 2069, 200E, 200F, 061C), zero-width characters (U+200B to 200D, 2060, FEFF) or Unicode tag characters (E0000 to E007F). A label with one is shown with chips (`card.escape`) and is not clickable. Body text (question text, evidence) shows chips for them and is never sent |
| 9.3 Render | `textContent` only, no HTML, no markdown, no autolinks, no images, no `href` from the data; ids and labels are never placed in an attribute without escaping (data attributes carry only the item key hash) |
| 9.4 What is sent | Built in the host from parsed fields by `digest-send` (section in the plan): the page sends `{itemKey, optionIndex}`, never text; the host re-reads the item and builds the string, so a compromised page cannot send arbitrary text |
| 9.5 Auto-run | Nothing runs, opens or sends on parse, render, focus or timer. A click or key is required for every send |
| 9.6 Length | No limit on size or on the number of items, options, or characters of an id, a label or a sent text (the only structural guard is the JSON nesting depth of 256, section 6.2); the view clamps a long text with a Show more control, the sent text is never cut; rendering is paged, parse runs once per message in the host with a yield between messages (O(n) in block size) |
| 9.7 Spoofing | The assistant can still word a question misleadingly; mitigation is that the user sees the exact sent string and the message lands as their own bubble, and the owner's rule that nothing is executed by the click itself: it is a message to the assistant |
| 9.8 Clutter and ids | A hostile later block cannot hide an earlier answered item (answers stay in the transcript); same-id revisions are labelled "Updated" and the earlier one stays in Earlier |
| 9.11 Invisible characters | The class of 9.2 is every Unicode `Default_Ignorable_Code_Point` (all variation selectors included), the Braille blank, the interlinear annotation marks, controls, separators and lone surrogates. The only exception is U+FE0E or U+FE0F directly after a pictographic character (an ordinary emoji); a selector after anything else, or a second one, is unsafe |
| 9.12 Route of a click | A label that is longer than 200 characters, holds an `@` mention token or `[Image #n]`, starts as a slash command or a shell line, or holds a newline is never sent at once: the host puts the exact text in the composer for the user to read and send. The user's `familiar.digest.answerMode` = `draft` always wins; a page can ask for the draft, never for send over it |
| 9.9 Fail closed | Parse error, unknown version, unsafe text: no buttons for that item, never a guessed button |
| 9.10 Identity of a click | `rev` is client-local: a hash computed by each client from its own serialisation of the item, never compared across products (the mobile app makes its own; shared vectors pin the state and the sent text, never `rev`). A click names the revision the user read (`row.rev`: the id of the reply plus a fingerprint of the item), not only the item key. The host acts only when that revision is still the latest, not answered and not superseded; otherwise it sends nothing, publishes the rows again and says `digest.stale`. A card is drawn only after the host confirmed the revision, so a block of a reply that is still streaming, or one the host does not hold, has no buttons (risk R-D13) |

## 10. Copy keys (ours, English, localisable; shared with mobile)

| Key | Text | Place |
|---|---|---|
| `digest.title` | Decisions | card and dialog title |
| `digest.chip.waiting` | {n} waiting | chip |
| `digest.chip.decided` | {n} decided | chip, quiet |
| `digest.chip.aria` | {n} decisions waiting. Open the list | chip name |
| `digest.summary` | {waiting} decisions waiting · {decided} decided | dialog subtitle (plural forms per locale) |
| `digest.summary.none` | Nothing waiting · {decided} decided | same, zero waiting |
| `digest.sec.waiting` | Waiting for you | section |
| `digest.sec.decided` | Decided for you | section |
| `digest.sec.earlier` | Earlier | section |
| `digest.rec` | Recommended | tag |
| `digest.other` | Something else… | reuses `card.q.other` |
| `digest.reply` | Reply… | question without options |
| `digest.sends` | Sends: {text} | line under the option |
| `digest.undo` | Undo | decided row |
| `digest.undo.confirm` | Send "undo #{n}" | armed row |
| `digest.undo.text` | undo #{n} | the sent text, not localised |
| `digest.cancel` | Cancel | armed row |
| `digest.seen` | Seen | decided row |
| `digest.draft` | Put in the composer | Shift+Click hint and disabled-state alternative |
| `digest.age` | {age} ago | row (formatted) |
| `digest.new` | {n} new. Show | dialog bar |
| `digest.more` | Show {n} more options | paging |
| `digest.more.items` | Show {n} more | section paging |
| `digest.text.more` / `digest.text.less` | Show more / Show less | long text |
| `digest.state.queued` | Queued until the agent is free | state |
| `digest.state.answered` | Answered: {text} | state |
| `digest.state.elsewhere` | Answered in the session: {text} | state |
| `digest.state.undone` | Undo requested | state |
| `digest.state.superseded` | Replaced by a newer version | state |
| `digest.state.seen` | Seen | state |
| `digest.state.failed` | Not sent | reuses `card.state.failed` with `card.error.retry` |
| `digest.disabled.waiting` | The session is waiting for an answer. Answer the request above first | reuses `cmp.note.waiting` |
| `digest.disabled.ended` | This session is not running. You can put the answer in the composer | state |
| `digest.invalid` | {n} items could not be read | card note |
| `digest.version` | This list uses a newer format. Update Familiar to use it | card note |
| `digest.unsafe` | This option has hidden characters. Use "Something else…" | option note |
| `digest.stale` | This changed. Review it again. | notice after a click on a row that was replaced |
| `digest.tag.text` | Read from text | heuristic items |
| `digest.empty.title` / `digest.empty.body` | No decisions yet / When the agent asks you something or decides for you, it appears here. | dialog empty |
| `digest.loading` | Reading the session | dialog loading |
| `digest.live` | {n} decisions waiting | live region |
| `digest.menu` | Decisions | Commands menu Session row |
| `setting.answerMode` | Answer buttons send at once | setting `familiar.digest.answerMode` |

Copy lint (AR-1 style): no string names the terminal as the only place to answer.

## 11. Mobile (familiar-mobile): what must be the same

| Topic | Shared requirement |
|---|---|
| Schema, validation, limits | Section 6 exactly; one set of test vectors (`test/fixtures/digest/*.json` here, copied to mobile) with the expected parse result and sent text per case |
| Sent text | `{id}: {label}` and `undo #{n}`; never other text |
| Detection | Fence token `familiar-digest`, the heuristic of 6.5, answer matching of 6.3, supersede rules of 6.4 |
| Sections, order, age | Waiting, Decided, Earlier; newest first; relative ages |
| Copy | Section 10 keys; same words |
| Seen | Local per device (not synced) |
| Platform differences allowed | Dialog becomes a bottom sheet; the chip becomes a badge on the session screen's composer row; Shift+Click becomes a long press ("Put in the composer"); targets 44 x 44; haptic on send optional |
| Not allowed | Sending any text other than the two forms; auto-send; rendering assistant text as HTML or markdown |

Message for the mobile session (`plan-decisions.md` section 9 points here):

> The VS Code panel is adding a decision digest: the assistant ends replies with a fenced block `familiar-digest` (JSON, `v:1`, items of kind `question` with options, or `decision` with number `n`). The panel renders cards, one-click answers (sent text is exactly `{id}: {label}` or `undo #{n}`, shown before the click and landing as the user's bubble) and an aggregate list (Waiting for you, Decided for you, Earlier; newest first, with age). Please read `docs/chat-panel/design/decision-digest.md` on branch `docs/chat-panel-plan` sections 6, 9, 10, 11 and the vectors when the first brief lands, and tell us (1) where your session screen can host a count badge, (2) whether a long press is acceptable for "Put in the composer", (3) any schema field you need that v1 lacks. Do not implement before the owner accepts the spec; the copy keys are shared.

## 12. Acceptance criteria (Given/When/Then)

| # | Scenario |
|---|---|
| AC-1 | Given a reply with a valid block of two questions and one decision, when it arrives, then the chip reads "2 waiting" within one frame and the card shows two question rows and one decided row |
| AC-2 | Given an open question O-4 with options yes (recommended) and no, when the user clicks yes, then the user's bubble `O-4: yes` appears, the row becomes Answered, the draft and chips are unchanged |
| AC-3 | Given the same question, when the user Shift+Clicks no, then the composer contains `O-4: no`, nothing is sent, and an existing draft keeps its text above it |
| AC-4 | Given decision #3, when the user clicks Undo, then nothing is sent until Send is clicked, and Cancel restores the row |
| AC-5 | Given the session works, when the user clicks an option, then the message is queued and the row says Queued until the user message appears |
| AC-6 | Given the session waits for a permission answer, when the digest is open, then the option buttons are disabled with the reason and Put in the composer works |
| AC-7 | Given a waiting item, when the user types `O-4: yes` in the terminal, then within one transcript event the row reads Answered in the session |
| AC-8 | Given 50 replies passed, when the user opens the dialog, then every waiting item of the session is listed newest first with ages and none is capped |
| AC-9 | Given the dialog is open, when a new block arrives, then no row moves and the bar reads "1 new. Show" |
| AC-10 | Given an option label with a bidi control, when rendered, then it shows a chip, is not clickable, and nothing with the control is ever sent |
| AC-11 | Given a block with `v` 2, when rendered, then it is an ordinary code block with the `digest.version` note |
| AC-12 | Given the same id in two replies, when the later arrives, then the earlier is Superseded and no longer clickable |
| AC-13 | Given a reply without a block but with the "Decided for you" list, when rendered, then decided items with Undo appear tagged "Read from text" and no question buttons are made |
| AC-14 | Given a 320 px panel, when the card and dialog open, then there is no horizontal scroll and all targets are at least 24 px |
| AC-15 | Given a screen reader, when the chip count rises, then "{n} decisions waiting" is announced once politely; each option reads its name and what it sends |
| AC-16 | Given reduced motion, when the dialog opens or a row collapses, then nothing animates |
| AC-17 | Given two clicks 20 ms apart, then exactly one message is sent |

## 13. Analytics (local only, no telemetry leaves the machine)

None collected. If the owner adds telemetry later: `digest_answered {mode: send|draft|other}`, `digest_undo_sent`, `digest_seen`, with no text.

## 14. Questions for the owner

| Id | Question | Options | Recommendation |
|---|---|---|---|
| Q-D1 | Default of a click | (a) send at once (WYSIWYG); (b) draft; (c) per setting, default send | **(c) with default send** |
| Q-D2 | Undo two-step or one click | one click; two steps | **Two steps**: it reverts a decision |
| Q-D3 | A way to dismiss a question without answering | none in v1; "Not now" local flag like Seen | **None in v1** (a dismissed question the assistant still waits on hides the blocker) |
| Q-D4 | Seen synced between desktop and phone | local; synced through a file in the session store | **Local** (no new shared state) |
| Q-D5 | Accept as a message | none; send "ok #n" | **None** |
| Q-D6 | Instruction text for the assistant goes into the working agreement | yes, section 6.6; a skill instead | **Working agreement paragraph** (read in every session) |

## 15. Suggestions not in scope

A waiting count on the sidebar session row; a status-bar item when the panel is hidden; multi-select questions (v2 tag); a `resolved` item kind so the assistant can close items it no longer needs.

## 16. Quality check

Reuse: Agents modal shell, card chrome, chips, paging rule, queue and waiting rules, existing tokens; new component: the chip (needed because the existing chips are specific to agents and context) and the row component shared by card and dialog. States, responsive, keyboard and copy are specified in sections 7, 8, 10. Not verified: panel module names, the `checklist` icon, contrast numbers (to be measured in the a11y pass).
