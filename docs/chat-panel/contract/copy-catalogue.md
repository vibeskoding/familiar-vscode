# Copy catalogue: Familiar chat panel (contract E0, document 5 of 7, version 0.4)

Version 0.4 (2026-12-22, checksum: recompute): section 10 adds 38 keys (411 in total) for shell mode, Open and its two settings, the mode steps, the clock's cold state, the pill dash, the new-tab title, the diagram budget and the link title. Two clock keys lose their "definition pending" marker (SPK-cache is defined). The two Mermaid switch keys are no longer placeholders (FC-TRN-26). The noun check of 0.4 found no shipped text with "chat" (section 10.5). Keys written for requests from the build agents appear in section 10.6.

Version 0.3 (2026-12-22): "session" replaces "chat" as the noun in every shipped string (agreed decision, see `copy-resolution-0.3.md`); the 30 conflicts with the mobile app are resolved (section 1 to 8 edited in place, each changed key marked "0.3" in its Where column); section 9 adds the keys of the new rows P2-301 to P2-331 (9.1 to 9.6) and of the tool-call rows measured on S19 and S20 (9.7). Version 0.2 had 225 keys; the key count of 0.3 is at the end. Checksum: **recompute**.

Every user-visible string, in our own words. None of these strings is taken from the reference; where a one-word label coincides with a common word (Copy, Stop, Send, Settings) that is unavoidable and not a quotation. Product name is "Familiar" only; no reference brand, no "Claude" in any label. Text in braces is a variable. Sentence case, no trailing full stop on labels, one full stop on sentences. Written without reference source or our implementation code. Locale: English (localisation keys are the first column).

Noun rule (0.3): "session" is the thing you open, rename, fork or delete; "conversation" is what is in it and appears only inside sentences (Restore files and conversation). The panel's own entries say "session" too (Open Familiar session).

Our own working verbs (cat-themed, from the mobile brief section 24 S6; never the reference's words): Prowling, Pawing through, Sniffing around, Kneading, Pouncing, Purring, Stalking the bug, Batting at it, Chasing the cursor, Whisker-twitching, Tail-flicking, Stretching, Circling, Tiptoeing, Perching, Eyeing it, Nudging, Pacing, Untangling yarn, Sharpening claws.

## 1. Header and history

| Key | Copy | Where |
|---|---|---|
| hdr.diff.aria | {added} lines added, {removed} lines removed in this session | pill tooltip and accessible name |
| hdr.diff.k | {n}k | compact figure |
| hdr.bookmark | Bookmarks | bookmark button tooltip |
| hdr.bookmark.on | Hide bookmarks | tooltip while the bookmarks pane is open |
| hdr.history | History | history button tooltip |
| hdr.new | New session | new session tooltip (0.3) |
| hdr.maximise | Make panel larger | side bar variant |
| hdr.close | Close panel | side bar variant |
| hist.search | Search past sessions | popover placeholder (0.3) |
| hist.empty | No past sessions yet | popover empty (0.3) |
| hist.noMatch | Nothing matches "{query}" | popover no result |
| hist.time.now | now | relative time |
| hist.time.min | {n}m | relative time |
| hist.time.hour | {n}h | relative time |
| hist.time.day | {n}d | relative time |

## 2. Transcript

| Key | Copy | Where |
|---|---|---|
| trn.user.time.aria | Sent at {time} | timestamp |
| trn.rewind | Rewind to here | message menu row (0.3) |
| trn.rewind.code | Files only | rewind choice (0.3) |
| trn.rewind.chat | Conversation only | rewind choice (0.3) |
| trn.rewind.both | Restore files and conversation | rewind choice |
| trn.fork | Fork from here | message menu row (0.3) |
| trn.edit | Edit and resend | message menu row |
| trn.copy | Copy | message and reply action |
| trn.copied | Copied | confirmation |
| trn.bookmark | Bookmark this reply | reply action, not set (0.3) |
| trn.bookmark.off | Remove bookmark | reply action, set (0.3) |
| trn.quote | Quote | selection chip |
| trn.scrollEnd | Jump to latest | scroll button |
| trn.divider.exit | Session ended | wavy divider label (0.3) |
| trn.idle | Idle for {duration}. Your next message may be slower and use more of your quota. | idle notice |
| trn.attach.n | Image {n} | attachment chip |
| trn.pinned.aria | Your last message, pinned | pinned prompt |
| trn.find | Find in this session | find field (0.3) |

## 3. Tool rows and working line

| Key | Copy | Where |
|---|---|---|
| tool.sum.read | Read {n} file(s) | group summary part |
| tool.sum.edit | Edited {n} file(s) | group summary part |
| tool.sum.write | Created {n} file(s) | group summary part |
| tool.sum.run | Ran {n} command(s) | group summary part |
| tool.sum.search | Searched {n} time(s) | group summary part |
| tool.sum.fetch | Fetched {n} page(s) | group summary part |
| tool.sum.agent | Ran {n} agent(s) | group summary part (0.3, "helper" dropped) |
| tool.sum.other | Used {n} tool(s) | group summary part |
| tool.running.run | Running a command | present tense header |
| tool.running.count | {n} tool calls | running header meta |
| tool.running.one | {n} still running | running header meta |
| tool.result.lines | {n} lines | right meta |
| tool.result.line1 | 1 line | right meta |
| tool.moreLines | {n} more lines | code preview toggle |
| tool.openEditor | Show in editor | code preview link |
| tool.collapse | Collapse | group link |
| tool.agent.tally | {tokens} tokens · {tools} tools · {time} | agent row meta; the tokens part only when known; "1 tool" for one (fmt.tool.one); middle dot separators |
| tool.bg | Running in the background | indicator row |
| tool.bg.transcript | Open its transcript | indicator icon tooltip |
| tool.runBg | Send to background | action under a running call |
| tool.todo | Task list | pinned list heading |
| tool.thinking | Thinking | thinking row |
| work.verb.line | {verb}… {elapsed} | working line |
| work.phase.think | thinking | phase |
| work.phase.run | running a command | phase |
| work.phase.read | reading files | phase |
| work.phase.edit | editing {file} | phase |
| work.phase.wait | waiting for you | phase |
| work.tokens | {n} tokens | phase suffix |
| work.stopHint | **withdrawn (DV-C3, owner request 2026-12-22: no visible stop hint)** | was: after the Esc keycap |
| work.compacting | Compacting conversation | working verb during compaction (0.3) |

## 4. Cards

| Key | Copy | Where |
|---|---|---|
| card.edit.title | Make this change to {file}? | permission card title |
| card.edit.added | +{n} | card meta |
| card.opt.once | Allow once | option 1 (0.3) |
| card.opt.session | Allow and edit freely for this session | option 2 (0.3) |
| card.opt.no | Deny | option 3 (0.3) |
| card.opt.tell | Deny and say what to do instead… | option 4 (0.3) |
| card.esc | Esc | decline hint |
| card.cmd.title | Run this command? | command card |
| card.scope.hint | Use the left and right arrows to change where this is remembered | scope hint |
| card.scope.project | this project | scope label |
| card.scope.session | this session | scope label (0.3) |
| card.scope.all | all projects | scope label |
| card.q.submit | Send answer | question card |
| card.q.skip | Skip | question card |
| card.q.other | Something else… | question card |
| card.plan.title | Plan ready for review | plan card; a countable plan adds " · {n} steps" (card.plan.steps) |
| card.plan.open | Open plan | plan card |
| card.plan.approve | Approve plan | plan card |
| card.plan.revise | Keep planning | plan card |
| card.term.title | Share this terminal text with the agent? | terminal consent |
| card.diff.accept | Accept this change | editor diff action |
| card.diff.reject | Reject this change | editor diff action |
| card.error | Something went wrong: {reason} | error row |
| card.error.retry | Retry | error row (0.3, generic retry) |

## 5. Composer

| Key | Copy | Where |
|---|---|---|
| cmp.placeholder | Message Familiar… | idle placeholder |
| cmp.placeholder.queue | Type to queue another message… | placeholder while working |
| cmp.suggest.hint | Press Tab to use this | ghost suggestion tooltip |
| cmp.add | Add files and context | add button tooltip |
| cmp.add.file | Attach a file | add menu |
| cmp.cmds | Commands | commands button tooltip |
| cmp.model | Model and effort | model button tooltip |
| cmp.model.fmt | {model} {effort} | model button text |
| cmp.sel.chip | {n} lines selected | selection chip |
| cmp.sel.drop | Leave out the selection | chip cross tooltip |
| cmp.file.drop | Leave out this file | chip cross tooltip |
| cmp.agents | {n} agents | agents chip text |
| cmp.agents.aria | {n} agents running. Open the list | agents chip name (0.3) |
| cmp.ctx.aria | {pct}% of context used | ring name and popover line (0.3) |
| cmp.ctx.compact | Compact conversation | ring tooltip action (0.3) |
| cmp.clock.aria | Prompt cache: {min} minutes left | clock name; minutes rounded up (FC-CMP-17, 0.4) |
| cmp.clock.min | {n}m | clock text, warm and cooling; **visible while the session works since 2026-12-22 (Q-22, FC-CMP-17)** |
| cmp.mode.aria | Mode: {mode}. Change mode | mode button name |
| cmp.send | Send | send tooltip |
| cmp.stop | Stop | stop tooltip |
| cmp.queue | Queue | queue button when working with text |
| cmp.mention.none | No match | @ menu empty |

Mode names (our words; public identifiers in brackets for counsel's list): Ask first [default], Edit freely [acceptEdits], Plan only [plan], Auto [auto], Bypass [bypassPermissions]. Unchanged in 0.3; the mobile app adopts them (C-12).

| Key | Copy | Where |
|---|---|---|
| mode.default | Ask first | mode menu |
| mode.default.hint | Asks before edits and most commands | mode menu hint |
| mode.acceptEdits | Edit freely | mode menu |
| mode.acceptEdits.hint | Edits workspace files without asking | mode menu hint |
| mode.plan | Plan only | mode menu |
| mode.plan.hint | Describes the plan and waits for approval | mode menu hint |
| mode.auto | Auto | mode menu |
| mode.auto.hint | A second check decides instead of asking you | mode menu hint |
| mode.bypass | Bypass | mode menu |
| mode.bypass.hint | Runs every tool without asking. No approval cards appear. | mode menu hint (0.3) |

## 6. Command menu

| Key | Copy | Where |
|---|---|---|
| menu.filter | Search commands… | filter placeholder |
| menu.sec.context | Context | section |
| menu.sec.session | Session | section |
| menu.sec.model | Model | section |
| menu.sec.custom | Customize | section |
| menu.sec.settings | Settings | section |
| menu.sec.account | Account | section |
| menu.sec.support | Support | section |
| menu.attach | Attach a file | row |
| menu.mention | Mention a project file | row |
| menu.rewind | Rewind | row, hint "Files and conversation" (0.3) |
| menu.bookmarks | Bookmarks | row, hint "Saved replies" |
| menu.export | Export session | row, hint "Copy or save to a file" (0.3) |
| menu.clear | Start fresh | row, hint "Clears this session" (0.3) |
| menu.model | Model | row, value at right |
| menu.effort | Effort ({level}) | row with slider |
| menu.workflows | Workflows | row, switch, hint "Plan multi-agent runs" |
| menu.fast | Fast mode | row |
| menu.fallback | Fall back when a message is flagged | row, switch |
| menu.mcp | Connected tools | row, hint "MCP servers" |
| menu.plugins | Plugins | row |
| menu.slash | Slash commands | row |
| menu.hooks | Hooks | row |
| menu.instr | Instruction files | row, hint "CLAUDE.md" |
| menu.memory | Memory | row, hint "What the agent remembers" |
| menu.styles | Output style | row, hint "Reply format" (0.3, singular) |
| menu.perms | Permission rules | row |
| menu.sandbox | Sandbox | row, hint "Limits for commands" |
| menu.terminal | Open in terminal | row, terminal glyph |
| menu.extSettings | Panel settings | row |
| menu.focus | Focus view | row, switch, hint "Hide tool calls" |
| menu.oldLook | Use the previous design | row, hint "Changes a setting" |
| menu.usage | Usage | row |
| menu.signin.note | Sign-in is managed by the command line tool on your computer | muted line (DV-P3) |
| menu.status | Status | row, hint "Versions and model" |
| menu.help | Help docs | row |
| menu.report | Report a problem | row |
| menu.version | Familiar {version} · agent {agentVersion} | footer line |

## 7. Placement, status and states

| Key | Copy | Where |
|---|---|---|
| plc.tab | {title} | tab label |
| plc.status | Familiar session | status bar entry (0.3) |
| plc.launch | Open Familiar session | editor title icon tooltip (0.3) |
| plc.dot.wait | Waiting for your answer | tab dot tooltip |
| plc.dot.done | Finished while you were away | tab dot tooltip |
| st.empty.title | No messages yet | empty state heading, muted (0.3) |
| st.empty.body | Ask about your code, or type / for commands | empty state line, muted |
| st.loading | Loading this session… | resumed session (0.3) |
| st.offline | Can't reach the session right now | offline banner |
| st.readonly | Open in {client}. You can read it here. | read-only line (0.3; {client} reads "another program" when unknown) |
| st.readonly.take | Continue here | read-only action |
| ses.archived | Archived | sessions section |
| ses.stats.cost | Cost | stats label |
| ses.stats.api | Model time | stats label |
| ses.stats.elapsed | Elapsed | stats label |
| ses.stats.lines | Lines changed | stats label |
| ses.stats.lines.v | {added} added, {removed} removed | stats value |
| ses.account | Account and usage | row |
| ses.details | View details | link |

## 8. Added in 0.2

| Key | Copy | Where |
|---|---|---|
| hdr.diff.tip | {files} files changed in {folder}: {added} added, {removed} removed. Click to review | pill tooltip |
| hdr.diff.tip.one | 1 file changed in {folder}: {added} added, {removed} removed. Click to review | pill tooltip, one file |
| hdr.addDir | Add a folder to this session | add-folder button tooltip (0.3) |
| hdr.addDir.list | Folders added so far: {list} | tooltip second line |
| hdr.addDir.more | and {n} more | tooltip, after five folders |
| hdr.addDir.off | No live session to add a folder to | tooltip while disabled (0.3) |
| addDir.pick.title | Choose a folder to add to this session | folder picker title (0.3) |
| addDir.pick.button | Add folder | folder picker button |
| addDir.queued | The folder will be added when the current turn ends | note when the agent is working |
| addDir.wait | Waiting for you to trust this folder in the terminal | wait line during the trust prompt |
| addDir.done | Folder added: {path} | note on success |
| addDir.error | Could not add the folder: {reason} | error row; the reason is the command line tool's own message, shown as it comes |
| move.live | Moving this session to {folder} without stopping it | note for Move to Folder on a live session (0.3) |
| move.done | Moved to {folder} | note after a successful move |
| bm.title | Bookmarks | pane title (0.3) |
| bm.close | Close bookmarks | pane close tooltip (0.3) |
| bm.show | Show in session | pane button (0.3) |
| bm.remove | Remove bookmark | pane toggle tooltip |
| bm.ago | {time} ago | pane row time |
| bm.empty | No bookmarks yet | pane empty state (0.3) |
| bm.empty.hint | Use the bookmark icon under a reply to keep it here. | pane empty state (0.3) |
| bm.list.aria | Bookmarks, oldest first | list accessible name, this-session scope (0.3) |
| chg.tab | Changes in {session} · {n} files | changes tab label |
| chg.tab.one | Changes in {session} · 1 file | changes tab label, one file |
| chg.empty | No changes in this folder yet | changes tab, nothing to show |
| chg.notRepo | This folder is not a git repository, so there is nothing to compare | pill tooltip and changes tab |
| trn.expandMsg | Show the full message | long user message chevron |
| trn.collapseMsg | Show less | long user message chevron, open |
| tool.blocked | {n} blocked | group header suffix |
| tool.stopped | {n} stopped | group header suffix |
| code.copy | Copy code | code block icon tooltip |
| fmt.k | {n}k | thousands in tallies |
| fmt.tool.one | 1 tool | agent tally, one tool |
| fmt.time.s | {s}s | elapsed under a minute |
| fmt.time.ms | {m}m {s}s | elapsed under an hour |
| fmt.time.hm | {h}h {m}m | elapsed from an hour |
| cmp.more | More options | footer overflow button |
| cmp.chip.remove | Remove attachment | chip cross tooltip |
| err.conn | The connection to this session ended before your message finished. It may not have been sent | error row (0.3) |
| err.conn.action | Send again | error row action |
| err.load | This session could not load | error row or panel notice (0.3) |
| err.load.steps | Reload the window, or open the logs to see what happened | recovery line |
| err.reopen | This session did not reopen, so a new session was started | notice (0.3) |
| err.reopen.action | Try reopening | notice action |
| st.loading.starting | Starting the session… | status line while a resumed session starts |
| st.loading.plugins | Getting plugins ready… | status line while a resumed session starts |
| st.loading.slow | Still starting. This is taking longer than usual | status line after 10 seconds |
| st.empty.tour | Take a quick tour | empty state link |
| st.readonly.wait | If nothing else has it open, wait a few minutes and try again | read-only line, second sentence |

## 9. Added in 0.3

Keys for the rows P2-301 to P2-331. Where a text comes from a shared design of the mobile app (side question, global bookmarks) the wording is kept identical on both products on purpose.

### 9.1 Messages and transcript

| Key | Copy | Where |
|---|---|---|
| trn.act.menu | Message actions | tooltip of the icon left of a user message |
| trn.act.off | Stop the turn first | tooltip on Rewind and Edit and resend while the agent works |
| trn.send.sending | Sending… | delivery line under the bubble |
| trn.send.queued | Queued | delivery line, message waits behind a running turn |
| trn.send.failed | Not sent | delivery line, in the error colour |
| act.retry | Retry | generic retry action |
| trn.from | from {client} | muted tag after the message time |
| client.phone | phone | client name |
| client.terminal | terminal | client name |
| client.window | another window | client name |
| client.program | another program | client name, holder unknown |
| trn.compact | Conversation compacted · {before} → {after} tokens | compaction divider |
| trn.compact.auto | Conversation compacted · {before} → {after} tokens · auto | divider after an automatic compaction |
| trn.compact.plain | Conversation compacted | divider when the figures are unknown |
| trn.compact.show | Show the summary | divider chevron tooltip |
| trn.compact.hide | Hide the summary | divider chevron tooltip, open |
| trn.unsupported | Unsupported item: {kind} | row for a record type we cannot draw |
| trn.large | Large item ({size}) | row for an item over 1 MiB (drawn in pages, never refused) |
| trn.large.open | Open | action on that row |
| fmt.size.kib | {n} KiB | size figure |
| fmt.size.mib | {n} MiB | size figure |
| fmt.m | {n}M | millions in token figures |
| tbl.copy | Copy as Markdown | table action |
| tbl.showAll | Show all {n} rows | table action when more than 50 rows |
| tbl.showLess | Show fewer rows | table action, expanded |
| code.mermaid.source | Source | diagram switch (FC-TRN-26; no longer a placeholder in 0.4) |
| code.mermaid.preview | Preview | diagram switch (FC-TRN-26; no longer a placeholder in 0.4) |
| trn.model | Model set to {model} | system row after a model change |

### 9.2 Cards, waiting and trust

| Key | Copy | Where |
|---|---|---|
| card.input.label | Written by the agent | label above verbatim input |
| card.risk.delete | Deletes files | risk hint |
| card.risk.net | Uses the network | risk hint |
| card.risk.outside | Outside the project | risk hint |
| card.escape | U+{hex} | chip for an invisible or control character |
| card.escape.aria | Control character U+{hex} | chip accessible name |
| card.plan.steps | {n} steps | optional suffix after the plan title |
| card.state.sending | Sending… | card while the answer goes out |
| card.state.once | Allowed once | collapsed line |
| card.state.session | Allowed for this session | collapsed line |
| card.state.no | Denied | collapsed line |
| card.state.tell | Denied with a note | collapsed line |
| card.state.answer | Answered | collapsed line, question card |
| card.state.plan.ok | Plan approved | collapsed line |
| card.state.plan.revise | Kept planning | collapsed line |
| card.state.elsewhere | Answered on {client} | collapsed line, answered by another client |
| card.state.expired | Expired | collapsed line, nobody answered and the request is gone |
| card.state.failed | Not sent | error row on a card |
| card.state.show | Show this request | collapsed line tooltip |
| card.term.only | This question can only be answered in the terminal | needs-terminal card |
| act.openTerminal | Open terminal | action on that card, on an expired terminal-only card and in the version note |
| need.bar | Needs you | waiting bar above the composer |
| need.bar.n | Needs you · {n} waiting | same, two or more |
| need.review | Review | waiting bar action |
| trust.explain | Trusting a folder lets the agent read and change files in it. | line under the trust wait line |
| trust.done | Folder trusted | note after the trust prompt is answered |

### 9.3 Composer, menu and session states

| Key | Copy | Where |
|---|---|---|
| cmp.ctx.figures | {used} of {limit} tokens | context popover |
| cmp.ctx.compactNow | Compact now | context popover button |
| cmp.ctx.busy | Wait for the turn to end | reason under a disabled Compact now |
| cmp.ctx.off | Not available in this session | reason, ended or read-only session |
| cmp.size.counter | **withdrawn (no message size limit, FC-CGP-06)** | was: counter from 90 % of the limit |
| cmp.size.over | **withdrawn (no message size limit, FC-CGP-06)** | was: counter over the limit |
| menu.compact | Compact conversation | Session row, hint "Frees up context" |
| menu.agents | Agents | Session row, hint "Helpers and background tasks", value the running count |
| menu.runs | Workflow runs | Session row, hint "Multi-agent runs" |
| menu.btw | Side question | Session row, hint "Not added to the conversation" |
| menu.btw.ask | Ask: {text} | row shown while the filter reads "btw {text}" |
| export.copy | Copy as text | export choice |
| export.save | Save as Markdown file | export choice |
| export.saved | Saved {file} | note after saving |
| menu.drift | Agent version is newer than tested | Support row, with a dot on the menu button |
| drift.detail | Agent {agentVersion} is newer than tested (up to {testedVersion}). The session may miss details; the terminal always works. | text under that row |
| st.live | Now running in the background. You can continue here. | replaces the read-only line for 4 seconds |
| st.deleted | This session no longer exists | deleted-session state |
| st.deleted.go | Go to sessions | action on that state |
| st.also | Also open on {client} | muted system row |

### 9.4 Agents and workflow runs

| Key | Copy | Where |
|---|---|---|
| agt.title | Agents | agents pane title |
| agt.bg | Background tasks | pane section |
| agt.empty | No agents are running | pane empty state |
| agt.prompt | Prompt | detail label |
| agt.calls | Tool calls | detail label |
| agt.transcript | Open transcript | detail action |
| agt.stop | Stop agent | detail action |
| agt.stop.off | Stopping one agent is not available in this version | reason under a disabled Stop agent |
| agt.earlier | Show earlier agents | list end action |
| wf.title | Workflow runs | pane title |
| wf.group.running | Running workflow {name} · phase {k} of {n} | transcript group header, running |
| wf.group.done | Ran workflow {name} · {n} agents | transcript group header, done |
| wf.stop | Stop workflow | run action |
| wf.copy | Copy result | run action |
| wf.copied | Result copied | confirmation |
| wf.empty | No workflow runs in this session | pane empty state |
| wf.state.run | Running | phase state |
| wf.state.done | Done | phase state |
| wf.state.wait | Waiting | phase state |
| wf.state.stop | Stopped | phase state |

### 9.5 Bookmarks across sessions

| Key | Copy | Where |
|---|---|---|
| bm.scope.this | This session | scope toggle |
| bm.scope.all | All sessions | scope toggle |
| bm.saved | Saved to Bookmarks | status bar message for 3 seconds after saving |
| bm.removed | Bookmark removed | undo bar and undo message |
| act.undo | Undo | generic undo action |
| bm.gone.reply | Response no longer available | row, reply gone |
| bm.gone.session | Session no longer available | row, session gone |
| bm.empty.scope | No bookmarks in this session yet | empty state in this-session scope while others exist |
| bm.showAll | Show all sessions | button in that state |
| bm.pick.title | Bookmarks | picker title |
| bm.pick.placeholder | Search bookmarks | picker filter |
| bm.sidebar | Bookmarks ({n}) | sidebar title action tooltip; "Bookmarks" at zero |
| bm.cmd | Familiar: Bookmarks | command palette title |
| bm.meta | {title} · {time} | second line of an all-sessions row |
| bm.list.aria.all | Bookmarks in all sessions, newest first | list accessible name, all-sessions scope |

### 9.6 Side question

| Key | Copy | Where |
|---|---|---|
| sq.title | Side question | popup title and dialog name |
| sq.placeholder | Ask about this session… | question field |
| sq.ask | Ask | button |
| sq.note | From this conversation only. Not saved in it. | note under an answer |
| sq.copy | Copy answer | button tooltip |
| sq.copied | Answer copied | confirmation |
| sq.clear | Clear | title row button |
| sq.cleared | Side questions cleared | undo bar text |
| sq.close | Close side question | close tooltip |
| sq.empty | Ask a quick question about this session. It is not added to the conversation. | empty state |
| sq.ex1 | What did you change in the last turn? | example question |
| sq.ex2 | Which files have you read so far? | example question |
| sq.ex3 | Why did you pick that approach? | example question |
| sq.asking | Answering… | working line |
| sq.wait | Wait for the answer | tooltip on a disabled Ask |
| sq.error | Could not get an answer: {reason} | error row, with act.retry |
| sq.readonly | This session is open elsewhere. Earlier answers stay readable. | reason line, field disabled |
| sq.older | {n} older questions | count above the dimmed earlier questions |
| sq.tooLong | **withdrawn (no question length limit, FC-CGP-06)** | was: note when over the limit |
| sq.announce.ok | Answer ready | polite announcement |
| sq.announce.fail | Could not get an answer | polite announcement |

### 9.7 Tool rows from S19 and S20, singular agent chip, fork title

The kind labels are our own words, one per tool kind; they are not the tool names the CLI records and not the reference's labels. Sentence rule for the group summary of section 3 (FC-TRN-29): the "(s)" of those keys means "a" or "an" and the noun for one, the number and the plural for more; the first part of a sentence starts with a capital and later parts in lowercase; reads and edits count distinct files.

| Key | Copy | Where |
|---|---|---|
| tool.kind.read | Read | muted kind label |
| tool.kind.edit | Edit | muted kind label |
| tool.kind.write | Write | muted kind label |
| tool.kind.run | Command | muted kind label |
| tool.kind.search | Search | muted kind label |
| tool.kind.fetch | Fetch | muted kind label |
| tool.kind.agent | Agent | muted kind label |
| tool.kind.message | Message | muted kind label for a message to another agent |
| tool.kind.other | Tool | muted kind label |
| tool.row.blocked | Blocked | badge on a refused call |
| tool.row.queued | Queued | meta of a message row |
| tool.msg.to | To {recipient} | muted first line of a message body |
| tool.hook | Hook output | bold label before the text a hook returned |
| tool.thought | Thought for {time} | thinking row |
| tool.range | (lines {from}-{to}) | muted range after a file link |
| cmp.agents.one | 1 agent | agents chip text, one agent |
| trn.fork.title | Fork of {title} | title of a forked session |

Count (rows counted from the file): 9 sections, **373 keys** = 225 of 0.2, plus 1 key added in sections 1 to 8 (trn.bookmark.off), plus 147 in section 9 (9.1: 28, 9.2: 26, 9.3: 20, 9.4: 20, 9.5: 15, 9.6: 21, 9.7: 17). Keys marked "(0.3)" in their Where column in sections 1 to 8 (text changed, or the two clock keys marked for the pending definition): 47 (48 matches of the marker minus the noun rule line). Two keys are placeholders: code.mermaid.source and code.mermaid.preview.

## 10. Added in 0.4

### 10.1 Shell mode

| Key | Copy | Where |
|---|---|---|
| shell.announce | Shell command | polite announcement when the box enters Shell state |
| shell.send | Run command | Send tooltip while the box is in Shell state |
| wait.reason | Answer the request first | reason under the box while the session waits (FC-SND-09); also the reason on a disabled Send in Shell state |
| shell.paste.warn | This paste starts with ! and has several lines. Sending it runs all of it as a shell command. | warning strip |
| shell.queued | Runs when the turn ends | muted strip while the agent works |
| menu.shell | Shell command | command menu row, Context section |
| menu.shell.hint | Type a command to run | hint of that row |
| shell.out | Output | folded part of a shell row (standard output) |
| shell.err | Errors | folded part of a shell row (standard error) |
| shell.copy | Copy command | tooltip of the Copy button on a shell row |

### 10.2 Open and its two settings

| Key | Copy | Where |
|---|---|---|
| open.refused | This session is open in another panel, so it was not opened here | one-line note when Open is refused (FC-OPN-04) |
| act.attachTerminal | Attach on Terminal | sessions view action; only with the setting on |
| act.handoff | Hand off to the other panel | sessions view action; only with the setting on |
| set.attachTerminal | Show the Attach on Terminal action on sessions. Off by default. | description of `familiar.attachInTerminal.enabled` |
| set.claudePanel | Allow handing sessions off to the other panel, and opening sessions it holds. Off by default. | description of `familiar.claudePanel.enabled` |

### 10.3 Mode steps and the command list

| Key | Copy | Where |
|---|---|---|
| mode.step.title | Change mode | title of the host modal, every step |
| mode.step.body | This session changes mode one step at a time. Step {k}: switch to {mode}. | body of that modal |
| mode.step.ok | Switch | confirm button of that modal |
| mode.locked | A mode change is in progress | reason on the disabled mode picker |
| mode.unknown | Mode unknown | mode button label while the reading is stale |
| mode.unknown.tip | The current mode could not be read just now | tooltip of that label |
| menu.static | Commands from this folder are not loaded because it is not trusted | muted line above the static command list (FC-MNU-11) |

### 10.4 Clock, pill, titles and limits

| Key | Copy | Where |
|---|---|---|
| cmp.clock.cold | cold | clock text when nothing is left |
| cmp.clock.cold.aria | Prompt cache expired | clock name when cold |
| hdr.diff.dash | – | pill text for an untrusted or outside folder (an en dash, muted) |
| hdr.diff.untrusted | This folder is not trusted, so its changes are not counted | pill tooltip |
| hdr.diff.outside | This folder is outside the folders open in this window, so its changes are not counted | pill tooltip |
| hdr.untitled | New session | title of a new tab until the first message names it |
| code.mermaid.show | **withdrawn (no gated or budget state, FC-TRN-26, FC-TRN-37)** | was: Show preview button |
| code.mermaid.budget | **withdrawn (no diagram budget, FC-TRN-37)** | was: not-drawn state of a diagram |
| link.title | {url} | title of a link: its normalised URL (FC-TRN-39) |

### 10.5 Noun check ("session", not "chat")

| Check | Result |
|---|---|
| Keys searched for the word "chat" in their copy, 411 keys | 0 shipped texts contain it |
| Key names containing "chat" | 1 (trn.rewind.chat, text "Conversation only"); an id, never shown; kept so the build side's references stay valid |
| Texts that call the thing a "conversation" | 12 uses, all for what a session holds (Restore files and conversation, Compact conversation, Conversation compacted, From this conversation only, and the like); kept by the noun rule |
| Rules and examples of feature-contracts | 13 uses changed in 0.4, in 10 places (FC-HDR-01, 11, 13, HDR-A, FC-BMK-05, 06, ADD-D, FC-CRD-08, the Loading state name, OP-03): new tab title, no live session tooltip, error row note, button and state names. Remaining "chat area" mentions describe a screen region and are not shipped copy |

### 10.6 Keys for build-agent requests

Requested by panel-e6 (diff tabs), answered 2026-12-22. Texts are ours; "session" is the noun.

| Key | Copy | Where |
|---|---|---|
| diff.tab.edit | {file} · this edit | tab title of the diff of one edit |
| diff.tab.file | {file} · all edits in this session | tab title of the diff of a file across the session |
| diff.tab.snippet | {file} · edit text only | tab title when the file could not be rebuilt and only the tool's own old and new text is compared |
| diff.none | No edits to show | diff tab body with nothing to compare |
| diff.error | Could not build this diff: {reason} | diff tab body on failure |
| diff.files.title | Files edited in this session · {n} | list title |
| diff.files.none | No files edited in this session yet | list empty state |
| hdr.files | Files edited in this session | header button next to the diff pill (opens the edited-files list) |

Further requests are answered with the key and the text and added here in the next version.

**0.5 withdrawal:** hdr.files, diff.files.title and diff.files.none are withdrawn (the Files edited button is removed; FC-HDR-15). The build side removed hdr.files already.

### 10.7 Keys added in 0.5

| Key | Copy | Where |
|---|---|---|
| trn.sys.task | Background task update | system line for a task-notification record (FC-TRN-41) |
| trn.sys.cmd | Command run | system line for a slash-command echo record |
| trn.sys.out | Command output | system line for a local-command output record |
| trn.hidden.n | {n} items not shown | collapsed run of undrawable records (FC-TRN-40) |
| hdr.diff.unsafe | This folder's git settings can run commands, so its changes are not counted | pill tooltip, third dash reason (FC-HDR-14, 0.5; pending go) |
| trn.hidden.n.one | 1 item not shown | the same with one item (not used when a single row is drawn as FC-TRN-24; kept for a run that shrinks) |

Count (0.5): 11 sections; **416 keys** = 411 of 0.4 plus 5 in section 10.7, 3 of the 411 withdrawn (net 413 live).

Count (0.4): 10 sections; **411 keys** = 373 of 0.3 plus 38 in section 10 (10.1: 10, 10.2: 5, 10.3: 7, 10.4: 9, 10.6: 7). Keys with a changed Where column in sections 1 to 9: 4 (the two clock keys and the two Mermaid keys). Placeholders left: 0.

Clean-room statement: copy is original; the reference's strings were cited by location only and none is reused; mode identifiers and the command words "rewind" and "btw" are public identifiers proposed for the approved interface list. Mobile wording quoted in `copy-resolution-0.3.md` is our own project's.
