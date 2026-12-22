# Copy resolution 0.3: 30 conflicts between the VS Code panel and the mobile app

Behaviour-only document, written without reference source code or our implementation code. It answers section 4 of the mobile session's parity diff (`familiar-mobile/.cache/20261222_parity/parity-diff.md`, conflicts C-01 to C-30, 2026-12-22). Both sides are our own copy; no reference string is quoted. The shipped words of this side are in `copy-catalogue.md` version 0.3. Decision mode auto (orchestrator); the owner may undo. Checksum of this file: **recompute** (the orchestrator computes it).

How to read it: "Key" is the catalogue key of the VS Code side (a family of keys where several change). "Reason" starts with who changes: **VS Code**, **mobile** or **both**. A shared wording is used by both products character for character, except where the reason names a platform condition.

## 1. Table

| Key | VS Code text (0.2) | Mobile text | Resolution | Reason |
|---|---|---|---|---|
| C-01 noun (all keys that said chat) | chat (New chat, Export chat, this chat) | session | **session** for the object; "conversation" stays for its content in sentences (Restore files and conversation) | VS Code changes: every "chat" in the catalogue becomes "session", including the panel's launch and status entries (Open Familiar session). The mobile note "chat only for the panel name" is not followed, because the agreed decision is session in both products. Rule: session is the thing you open, rename or delete; conversation is what is in it |
| C-02 hdr.new | New chat | New session | **New session** | VS Code changes; follows C-01 |
| C-03 trn.rewind, menu.rewind | Go back to here; menu row Go back | Rewind to here; menu Rewind | **Rewind to here**; menu row **Rewind** | VS Code changes. The word is the public name of the CLI command and matches the state word "Rewound"; it is a plain word, not a quotation. Proposed for counsel's interface list as a public command word |
| C-04 trn.rewind.code, .chat, .both | Restore files only; Restore the conversation only; Restore files and conversation | none yet | **Restore files and conversation**; **Conversation only**; **Files only** | VS Code changes. Shorter rows, the title above them already says what happens. Mobile adds the same three when it builds the choice step |
| C-05 trn.fork | Branch from here | Fork from here; result title "Fork of {title}" | **Fork from here** | VS Code changes. The verb matches the title of the new session |
| C-06 trn.bookmark | Save this reply | bookmark (icon only) | **Bookmark this reply** when not set, **Remove bookmark** when set | both: VS Code renames; mobile adds the accessible name. One verb for set and unset |
| C-07 bm.title, bm.empty, bm.empty.hint | Bookmarked replies; No bookmarks in this chat yet; Use the bookmark icon under a reply to save it here | Bookmarks; No saved responses; Tap the bookmark under a response to keep it here | Title **Bookmarks**. Empty everywhere: **No bookmarks yet** / **Use the bookmark icon under a reply to keep it here.** Empty in one session while others exist: **No bookmarks in this session yet** | both. "Use" fits pointer and touch; "reply" in both products, never "response". The session-scope line is VS Code's own Bookmarks pane state and mobile's "in this session" state |
| C-08 menu.export, export.* | Export chat; hint Copy or save as text | Export session; Copy as text; Save as .md | **Export session**; actions **Copy as text** and **Save as Markdown file**; hint **Copy or save to a file** | both. The file type is spelled out so it localises |
| C-09 menu.clear | Start fresh; hint Clears this chat | Clear and start fresh | **Start fresh**; hint **Clears this session** | both. Shorter |
| C-10 cmp.ctx.compact, work.compacting, menu.compact | Compact the conversation; Compacting the conversation | Compact conversation; Compact now; Compacting conversation | Row, ring tooltip: **Compact conversation**. Working verb: **Compacting conversation**. Button inside the context popover: **Compact now** | both. The mobile proposal was one string for all three places, but its own context popover (M-27) carries "Compact now" next to the figures, where "now" matters. Two strings, each the same on both products |
| C-11 menu.filter | Search commands… | Filter commands… | **Search commands…** | mobile changes. The mobile text came from an observed reference label (its own spec note); ours is original, so ours wins on clean-room grounds. Flag for the mobile session |
| C-12 mode.* | Ask first · Edit freely · Plan only · Auto · Bypass | Ask before edits · Edit automatically · Plan · Auto · Bypass permissions | **Ask first · Edit freely · Plan only · Auto · Bypass** | mobile changes. The VS Code set was written as our own words for the clean-room list; the mobile set was not checked against it. Public identifiers stay unchanged (default, acceptEdits, plan, auto, bypassPermissions) |
| C-13 mode.bypass.hint | Runs everything without asking | Runs every tool without asking. No approval cards will appear. | **Runs every tool without asking. No approval cards appear.** | VS Code changes. More precise. Present tense on both |
| C-14 card.opt.once | Yes, this once | Allow once | **Allow once** | VS Code changes. The owner's pair label on mobile; the verb also reads correctly under the card title "Make this change?" |
| C-15 card.opt.no | No | Deny | **Deny** | VS Code changes. Same reason |
| C-16 card.opt.tell | No, and tell the agent what to do instead | Deny with reason… / "Tell it why (optional)" | **Deny and say what to do instead…** | both. Names the result rather than the form. The ellipsis means a text field opens |
| C-17 card.opt.session | Yes, and allow edits for the rest of this chat | Always allow… (Later) | **Allow and edit freely for this session** | both. Uses the mode name of C-12. On mobile it lives behind More and shows only on edit and write cards when the session's modes include Edit freely |
| C-18 card.q.* | Send answer · Skip · Something else… | Submit · Skip · Other… | **Send answer · Skip · Something else…** | mobile changes. Says what happens |
| C-19 card.plan.title | Plan ready for review; Approve plan; Keep planning | Plan ready: 6 steps; Approve; Keep planning | **Plan ready for review**, followed by **· {n} steps** only when the plan has a countable list of steps; **Approve plan**; **Keep planning** | both. Platform condition: the VS Code plan opens as a Markdown document in the editor and a step count is not always countable, so the suffix is optional here |
| C-20 st.readonly | Another window is using this session. You can read it here | Read-only · attached in Terminal on {computer} + Continue here | **Open in {client}. You can read it here.** + **Continue here**; when the holder is unknown, {client} reads "another program" | both. Names the holder. Platform condition: the Familiar panel is never read-only for another Familiar client (SPK-P2: three clients, no fork), so the line appears here only for a holder outside Familiar |
| C-21 card.error.retry, err.conn.action | Try again; Send again | Retry (cards, screens) | Generic: **Retry**. For a message: **Send again** | VS Code changes the generic one. "Try reopening" stays a specific verb for the notice that a session did not reopen |
| C-22 cmp.agents.aria, tool.sum.agent | {n} helper agents; Ran {n} helper agent(s) | {n} agents; ran N agents | **agents** (no "helper") | VS Code changes. Shorter, same as the chip |
| C-23 tool.sum.write | Created {n} file(s) | wrote N files (list); created a file (example) | **Created {n} file(s)** | mobile changes. Also removes the mismatch inside mobile's own spec |
| C-24 trn.scrollEnd | Jump to latest | ↓ (no accessible name) | **Jump to latest** | mobile changes (accessible name and tooltip) |
| C-25 cmp.ctx.aria | {pct}% of the context window used | Context 62 % used; 62 % of context used | **{pct}% of context used** (the number follows the locale; the sign is attached in English) | VS Code changes. One format for ring name and popover line |
| C-26 st.empty.title, st.empty.body | Start a chat / Ask about your code, or type / for commands | No messages yet | Heading **No messages yet**; body **Ask about your code, or type / for commands** | VS Code changes. The heading names the state, the body helps. This makes the empty state two muted lines instead of one (P2-108, state matrix): our design, re-check in E9 |
| C-27 menu.mcp, menu.instr, menu.styles | Connected tools (hint MCP servers); Instruction files; Output styles | MCP servers; Instructions; Output style | **Connected tools** (hint MCP servers); **Instruction files**; **Output style** | both. Plain words first, the technical term as the hint; "style" singular because one is chosen |
| C-28 menu.signin.note | Sign-in is managed by the command line tool on your computer | Sign-in is managed by claude on the computer | **Sign-in is managed by the command line tool on your computer** | mobile changes. No product name in a label |
| C-29 menu.version | Familiar {version} · agent {agentVersion} | Familiar 0.1.0 · claude 2.5.3 | **Familiar {version} · agent {agentVersion}** | mobile changes. Same rule as C-28 |
| C-30 trn.find | Find in this chat | none | **Find in this session** | VS Code changes; follows C-01 |

## 2. Summary

| Measure | Count |
|---|---|
| Conflicts | 30 |
| One shared wording, no condition | 27 |
| Shared wording with a stated platform condition | 3 (C-19 optional step count, C-20 holder name, C-25 number format by locale) |
| Left unresolved | 0 |
| VS Code side changes the text | 23 (C-01 to C-10, C-13 to C-17, C-19 to C-22, C-25, C-26, C-27, C-30) |
| Mobile side changes the text | 19 (C-06 to C-09, C-11, C-12, C-13, C-16 to C-20, C-23 to C-29) |

Counting note: a row that changes on both sides is counted in both lines, so the two lines add up to more than 30. Mobile figures follow the mobile text column as given in its diff; the mobile session confirms them against its own spec.

## 3. Differences that stay on purpose (not conflicts)

| Id | Difference | Reason | Decider and date |
|---|---|---|---|
| DV-M1 | Approval cards: numbered choices and Esc here; two buttons (Deny, Allow once) with a More entry on mobile. The words of the choices are shared (C-14 to C-17) | Pointer and keyboard against touch; no shortcut decides a card on mobile | orchestrator, auto mode, 2026-12-22; the owner may undo |
| DV-M2 | Code colours follow the VS Code theme; mobile has its own code theme picker | Editor theme is the platform convention (P2-106) | same |
| DV-M3 | File icons follow the user's icon theme, plus codicons; mobile uses its own icon set | Same | same |

## 4. Open items

| Id | Item | Options | Recommendation |
|---|---|---|---|
| CR-1 | "Rewind" (C-03) is the public command name. Whether a label that equals a documented command name needs counsel's approval for the interface list | A add it to the proposed list in RELEASE.md (done); B keep "Go back" and let mobile change; C ask counsel first | A, already listed; no counsel exists, the owner accepted the residual risk (plan O-1) |
| CR-2 | C-11: the mobile label came from an observed reference label | A mobile adopts ours (done); B ask the mobile session to re-check the rest of its spec against the same rule | B, one message from the orchestrator |

Clean-room statement: wording is original on both sides; the only inputs are our two products' own documents. No reference source, string file or capture was used.
