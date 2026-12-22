# Icon map: Familiar chat panel (contract E0, document 6 of 7, version 0.4)

Version 0.4 (2026-12-22, checksum: recompute): section 8 adds 12 rows (172 in total) for shell mode, the Open flags, the diagram budget and the new lines. The Shell glyph is the text character "$", not a codicon. The pill dash and the "Mode unknown" label are text only and need no row.

Version 0.3 (2026-12-22, checksum: recompute): section 7 adds 42 rows (160 in total). Row labels in sections 1 to 6 that said chat, go back or branch now follow `copy-catalogue.md` 0.3 (session, Rewind, Fork); the codicons are unchanged.

Version 0.2 (2026-12-22): section 6 adds 15 rows (118 in total), including the add-folder button.

Every control maps to a codicon from the VS Code icon set (MIT, gallery at https://microsoft.github.io/vscode-codicons/). No reference icon is redrawn and none is described by shape beyond what the control means. No sparkle, star, starburst or asterisk shapes: the codicons `sparkle` and `star-full` are excluded everywhere. Written without reference source or our implementation code.

**Verification status: [UNVERIFIED].** Name existence was checked on 2026-12-22 by a summarising fetch of the codicons mapping file (https://raw.githubusercontent.com/microsoft/vscode-codicons/main/src/template/mapping.json). That tool is not reliable for a long file, and one result conflicts with an earlier project note (the mobile brief records `zap` as absent from codicons 0.0.46, the fetch reported it present in the current repository). Before build, the implementer checks every name against the codicon version bundled with the lowest VS Code version we support (minimum from `package.json`, to be read by the build side). Names the check reported missing are marked "missing"; use the listed fallback.

## 1. Header and placement

| Control | Codicon | Note |
|---|---|---|
| Bookmark button | `bookmark` | No filled variant exists (`bookmark-filled` missing): toggled state by accent colour and pressed fill (DV-P5) |
| History button | `history` | |
| New chat button | `add` | |
| Maximise (side bar variant) | `screen-full` | restore uses `screen-normal` |
| Close (side bar variant) | `close` | |
| Diff pill | none | Text only, two coloured figures |
| Editor title launch icon | `comment-discussion` | Our own mark may replace it; never a spark shape |
| Status bar entry | `comment-discussion` | same |
| Tab dot waiting / finished | `circle-filled` | colour carries the state; a second shape (`bell` badge) for colour-blind users |
| Onboarding checklist | `mortar-board` | |

## 2. Transcript and tool rows

| Control | Codicon | Note |
|---|---|---|
| Rewind affordance | `discard` | curved arrow |
| Fork from message | `repo-forked` | |
| Edit and resend | `edit` | |
| Copy | `copy` | |
| Save a reply (bookmark) | `bookmark` | |
| Quote | `quote` | |
| Scroll to latest | `arrow-down` | |
| Idle notice | `info` | |
| Wavy divider | none | drawn as a rule, no icon |
| Group chevron | `chevron-right` / `chevron-down` | |
| Status done / failed | `circle-filled` / `error` | green and red by role |
| Status running | `loading` | animated, off under reduced motion |
| Tool: read | `file` | |
| Tool: edit | `edit` | |
| Tool: write | `new-file` | |
| Tool: command | `terminal` | |
| Tool: search | `search` | |
| Tool: fetch | `globe` | |
| Tool: agent | `hubot` | |
| Tool: other | `tools` | |
| Open in editor | `go-to-file` | |
| Diff added count | `diff-added` | optional beside the count |
| Background indicator | `sync` | |
| Run in background | `debug-pause` | meaning "move aside"; alternative `play` |
| To-do list | `checklist` | |
| Thinking row | `lightbulb` | |
| Find | `search` | |

## 3. Composer

| Control | Codicon | Note |
|---|---|---|
| Add context | `add` | |
| Commands | `terminal-cmd` | boxed look is drawn by the button; `slash` is missing |
| Model and effort | none | text button |
| Selection chip | `list-unordered` | with a `close` cross |
| Open-file chip | `file` | with a `close` cross |
| Agents chip | `hubot` | with a count |
| Context ring | none | drawn ring, 16 px |
| Clock | `clock` | **0.5: primary is `clock` (a round face with two hands, as the reference); `watch` is only a fallback, it draws a wristwatch** |
| Mode: Ask first | `shield` | |
| Mode: Edit freely | `edit` | |
| Mode: Plan only | `checklist` | |
| Mode: Auto | `rocket` | `zap` avoided because of the version note above |
| Mode: Bypass | `unlock` | `shield-off` is missing |
| Send | `arrow-up` | **0.5: primary is `arrow-up` (an arrow pointing up, 14 px, in the 26 px box); `send` is a paper plane and is not used** |
| Stop | `debug-stop` | solid square; alternative `stop-circle` |
| Queue | `add` | with the word |
| Mention (@) | `mention` | |
| Attach | `attach` | |
| Suggestion hint | none | ghost text |

## 4. Command menu

| Row | Codicon |
|---|---|
| Attach a file | `attach` |
| Mention a project file | `mention` |
| Go back | `discard` |
| Bookmarks | `bookmark` |
| Export chat | `export` |
| Start fresh | `trash` |
| Model | `robot` |
| Effort | `dashboard` |
| Workflows | `play` |
| Fast mode | `rocket` |
| Fall back when flagged | `shield` |
| Connected tools | `plug` |
| Plugins | `extensions` |
| Slash commands | `terminal-cmd` |
| Hooks | `symbol-event` |
| Instruction files | `book` |
| Memory | `database` (name to verify) |
| Output styles | `list-unordered` |
| Permission rules | `law` |
| Sandbox | `beaker` |
| Open in terminal | `terminal` |
| Panel settings | `settings-gear` |
| Focus view | `eye` |
| Previous design | `window` |
| Usage | `graph` |
| Status | `pulse` |
| Help docs | `question` |
| Report a problem | `report` |
| Section headers | the icon of the first row, 16 px, muted |

Q (mobile DEC-84) applies here too: every row carries a leading icon, 16 px, column aligned.

## 5. Cards, sessions, states

| Control | Codicon |
|---|---|
| Permission card (edit) | `edit` |
| Permission card (command) | `terminal` |
| Question card | `question` |
| Plan card | `checklist` |
| Consent card | `lock` |
| Error row | `error` |
| Retry | `refresh` |
| Accept / reject change | `check` / `close` |
| Session status dot | `circle-filled` |
| Archive | `archive` |
| Rename | `edit` |
| Delete | `trash` |
| Filter | `filter` |
| Search | `search` |
| Account | `account` |
| Sign-out (not offered, DV-P3) | `sign-out` |
| Read-only | `eye` |
| Offline | `warning` |

## 6. Added in 0.2

| Control | Codicon | Note |
|---|---|---|
| Add-folder button (our addition) | `new-folder` | **0.5: `new-folder` (a folder with a plus); `root-folder` drew a shape that reads as a camera.** Name existence **[UNVERIFIED]** by me, fallback `folder`. Never a spark shape |
| Bookmarks pane header | `bookmark` | Pane title icon, 16 px |
| Bookmarks pane close | `close` | |
| Show in chat | `go-to-file` | In the pane's button |
| Bookmark toggle in the pane | `bookmark` | Solid look by the accent fill (DV-P5) |
| Changes tab | `diff` | Tab icon; the host draws file icons and letters |
| Long user message expand | `chevron-down` | `chevron-up` when open |
| Group header suffix: blocked | `circle-filled` | Warning colour, 7 px |
| Group header suffix: stopped | `circle-large-outline` | Muted hollow ring, 7 px |
| Code block copy | `copy` | |
| Image attachment chip | `file-media` | Name **[UNVERIFIED]**; fallback `file` |
| Chip remove | `close` | 12 px |
| Footer overflow button | `kebab-vertical` | Same glyph as the mobile app |
| Status line while loading | `loading` | Animated; still under reduced motion |
| Move to Folder note | `folder-opened` | Shown in the note, no new control |

Rows: 10 (header and placement) + 27 (transcript and tool rows) + 19 (composer) + 29 (command menu) + 18 (cards, sessions, states) + 15 (added in 0.2) = **118**, one per control. Rows with a stated fallback or caveat: bookmark, scroll, clock, send, stop, commands, mode Auto, mode Bypass, run in background (9). One name (`database`, memory row) was not in the checked list and is unverified.

## 7. Added in 0.3

Names marked **[UNVERIFIED]** were not in the list checked on 2026-12-22 and are to be confirmed by the implementer as the note at the top says; the fallback is used when the name is missing. No sparkle, star or asterisk shape.

| Control | Codicon | Note |
|---|---|---|
| Message menu: Rewind to here | `discard` | same glyph as the icon that opens the menu |
| Message menu: Fork from here | `repo-forked` | |
| Message menu: Edit and resend | `edit` | |
| Message menu: Copy | `copy` | |
| Delivery state: Sending | `loading` | 10 px, still under reduced motion |
| Not sent, error rows, card Not sent | `error` | error role |
| Retry | `refresh` | |
| Compaction divider chevron | `chevron-right` / `chevron-down` | |
| Unsupported and large item rows | `info` | |
| Large item: Open | `go-to-file` | |
| Table: Copy as Markdown | `copy` | |
| Model change row, "Also open on" row | `info` | |
| Card answered here: allowed | `check` | neutral colour, not green |
| Card answered here: denied | `close` | |
| Card answered on another client | `broadcast` | **[UNVERIFIED]**; fallback `link-external` |
| Card expired | `clock` | fallback `watch` |
| Needs-terminal card | `terminal` | |
| Needs you bar dot | `circle-filled` | warning role, 8 px |
| Risk hint line | `warning` | 12 px |
| Menu row: Compact conversation | `fold` | **[UNVERIFIED]**; fallback `chevron-up` |
| Menu row: Agents | `hubot` | |
| Menu row: Workflow runs | `play-circle` | **[UNVERIFIED]**; fallback `play` |
| Menu row: Side question | `comment` | |
| Export: Copy as text | `copy` | |
| Export: Save as Markdown file | `save` | |
| Version drift row | `info` | the dot on the button is drawn, not an icon |
| Agents pane header | `hubot` | |
| Stop agent, Stop workflow | `debug-stop` | danger role |
| Agents pane: Open transcript | `go-to-file` | |
| Agents pane: background task row | `terminal` | |
| Workflow runs pane header | `play-circle` | **[UNVERIFIED]**; fallback `play` |
| Workflow: Copy result | `copy` | |
| Sessions view action: Bookmarks | `bookmark` | tooltip carries the count |
| Bookmarks picker: remove button | `close` | |
| Side question: Clear | `clear-all` | **[UNVERIFIED]**; fallback `trash` |
| Side question: close | `close` | |
| Side question: Copy answer | `copy` | |
| Deleted-session state | `circle-slash` | **[UNVERIFIED]**; fallback `error` |
| Edit row hover action (show in editor) | `go-to-file` | |
| Command block continuation glyph | `arrow-small-right` | **[UNVERIFIED]**; fallback the text character for a return arrow |
| Thinking row dot, neutral mark | `circle-filled` | muted role, 8 px |
| Blocked row dot and group mark | `circle-filled` | warning role |

Rows added in 0.3: **42**; total **160** (118 + 42). Rows with a caveat in this section: 8 (broadcast, clock, fold, play-circle twice, clear-all, circle-slash, arrow-small-right: a name to verify or a fallback).

## 8. Added in 0.4

Names marked **[UNVERIFIED]** were not in the list checked on 2026-12-22; the implementer confirms them as the note at the top says and uses the fallback when a name is missing. No sparkle, star or asterisk shape.

| Control | Codicon | Note |
|---|---|---|
| Shell state glyph in the box and on the shell row | the text character "$" | not a codicon; monospace, muted role, OD-7 sizes |
| Menu row: Shell command | `terminal-bash` | **[UNVERIFIED]**; fallback `terminal` (the Open in terminal row keeps `terminal`, so the two rows differ only in the fallback case by their labels) |
| Paste warning strip | `warning` | 12 px, warning role |
| "Runs when the turn ends" strip | `clock` | fallback `watch`; muted role |
| Shell row: Output and Errors parts | `chevron-right` / `chevron-down` | closed / open |
| Shell row: Copy | `copy` | |
| Reason line under the box while the session waits | `info` | muted role |
| Static command list line (folder not trusted) | `info` | |
| Diagram not drawn: Show preview | `eye` | **[UNVERIFIED]**; fallback `play` |
| Sessions view action: Attach on Terminal | `terminal` | only with its setting |
| Sessions view action: hand-off to the official panel | `link-external` | only with its setting |
| Open refused note | `info` | |

Rows added in 0.4: **12**; total **172** (160 + 12). Rows with a caveat in this section: 3 (terminal-bash, clock, eye).

Clean-room statement: icons chosen from the public codicon set by meaning; no reference icon was described, traced or reproduced.
