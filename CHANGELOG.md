# Changelog

All notable changes to Familiar are documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.5.4] - 2027-01-02

Each chat can be as wide as its tables need, tables with many columns scroll sideways, and a session opens in Claude TUI or in a plain terminal in its folder. 76 commands and 28 settings in total.

### Added

- Chat panel: **Wide Chat** and **Full Width** in the chat's `⋯` menu. They widen the column of messages, tables, code, cards and message box from at most 720 px to at most 1080 px, or to the whole panel; pressing the checked one goes back. The choice belongs to the session and is remembered; `familiar.chatWidth` is the width of sessions without one. The line you are reading stays in view.
- **Open Terminal**: a plain terminal in the folder a session works in now, from the session's right-click menu in the sidebar and from the `⋯` menu of its chat. It is your own default terminal profile, nothing is typed into it and the session is not touched. Every press opens a new one. A folder that is gone gets a notice instead.

### Changed

- Chat panel: in a table, Markdown or CSV, a short value such as a date, an amount, an id or a short name stays on one line, and longer text wraps only down to about 16 characters. A table that then does not fit scrolls sideways in its own box, fading out at the side that has more; the box takes the keyboard while it scrolls.
- **Open in Terminal** is now called **Open Claude TUI** (**Open This Session in Terminal**: **Open Claude TUI of This Session**), and other buttons and notices that open Claude Code's own screen say Claude TUI. Command ids, settings and Ctrl+Shift+T are unchanged.

### Security

- A folder whose name holds `${` is no longer given to a terminal: Visual Studio Code would replace it with something else and could open another place, such as a link to a network share. A notice says why.

## [2.5.3] - 2027-01-01

A plan can be approved, edited or sent back from one card, switching the permission mode asks only where it can end in Bypass, and Ctrl+Shift+T (Cmd+Shift+T on a Mac) opens the session of a chat in a terminal. What your plugins draw in the terminal shows behind the message box. One viewer steps through every picture, diagram and page of a chat. The command menu shows your plan limits and who you are signed in as, and new sessions use the login you have now. No question opens a system dialog any more. 75 commands and 27 settings in total.

### Added

- **One viewer that steps through the whole chat.** A picture or a block opened from a chat now shows **Previous** and **Next** with its place (**12 / 48**): your pictures, pictures tools returned, the diagrams, CSV tables and pages of replies, and the pictures and pages that were written or linked, in the order of the chat. Left and Right do the same, and **Show in chat** goes to the message an entry comes from. A file outside the project asks before it is shown; one that is gone is passed over with a line that says so. Opened from a file (**Open Preview** in the editor title, now also for picture files), it steps through that folder, where a link that leads out of it and a file whose name says it holds credentials wait for **Show**.
- The viewer tab has one tool bar of icons, in one row at any width; what does not fit is behind **⋯**. The percentage is the button for actual size. Pictures and previews share the one tab.
- **HTML can be shown as a page.** An `html` block of a reply starts at its source, as before, and now has **Show preview**; full view, and **Open Preview** in the editor title of an `.html` file, open it in the preview tab, where the phone and monitor buttons switch between a mobile (412 px) and a desktop (1280 px) layout. Nothing in the page runs and nothing is requested: scripts, remote pictures, style sheets, fonts, frames and redirects are refused, and links go nowhere.
- Chat panel: **Ctrl+Shift+T** (**Cmd+Shift+T** on a Mac) opens the session of the chat you are in in a terminal, on that session's own Claude Code screen, and you can type at once; the chat stays open. It is the keyboard way to **Open in Terminal** of the chat's `⋯` menu, which now names the key, and a command of its own, **Open This Session in Terminal**. When it cannot work, a notice says why. With `familiar.attachInTerminal.enabled` off, and everywhere outside a Familiar chat, the key does what it always did in Visual Studio Code: Reopen Closed Editor.
- Chat panel: **Plugin panel**. What your Claude Code plugins draw above the input box in the terminal now shows in a tray behind the message box: progress tables with a mark for each state and a one-line summary, check lists as tiles, progress bars, keys and values, and anything else exactly as in the terminal. A button at the corner of the message box hides and shows it; hidden, it is a ring of the share done. While a request waits for your answer the tray is away. The button also shows a panel that was hidden in the terminal, without opening the terminal. A plugin's buttons work right here, without opening the terminal. Linux and macOS with a tested CLI version; `familiar.streaming.enabled` turns it off.
- Chat panel: **Edit plan** on a plan card and in the review tab opens the plan's file beside the chat. The card shows what you save, marked **Edited by you**, and approving continues with that text.
- Chat panel: **Usage** in the command menu (`/usage`) shows your plan limits: each limit with a meter, the percent used and when it resets in your local time, extra usage when there is any, and the session's own figures below. The last answer shows at once with its age and is then read again; Claude Code is asked at most once a minute, only when you open the view or press **Refresh**. A reading can take about 10 seconds. The row in the menu shows the last known figure of the limit that applies now, such as **17% of the week**. Needs a subscription login (claude.ai) and Claude Code 2.1.273 or later; otherwise the view says why.
- Familiar notices a change of login (a new stored login, or other login variables in your user `settings.json`) and reads the model list, the plan limits and the account again at once. It reads no token: only file times, variable names and what Claude Code says about the account. On macOS, where a `/login` changes no file, it asks when the window gets the focus. What Familiar starts no longer gets a token, key, address or custom header that a Visual Studio Code started from a session's shell passed on, where your settings hold a token, key or address of their own or held one of them before; a Visual Studio Code started any other way keeps what your shell exports. A linked `settings.json` is followed.
- Chat panel: a session that already runs keeps a token or address you took out of your user `settings.json`. Its chat now says **This session still uses the old login**, once after the change or with your next message, with **Continue in a copy**. The copy and every new session Familiar starts use the login you have now: Familiar sets the removed variables to an empty value in its own settings files. Familiar stops and removes nothing; for sessions started in a terminal, see the FAQ. A turn refused for the login offers **Sign in**, and when your settings or sign-in change after that, **Retry** sends that message once more, also for a token replaced under the same name.
- Chat panel: **Status** (`/status`) shows who you are signed in as: e-mail, organization, plan, how (subscription login, API key, gateway token with its host, or a cloud provider) and when the login ends if Claude Code says so. The e-mail and the organization are shown in that view only; Familiar stores, logs and reports neither.
- Chat panel: a line a plugin of Claude Code logs, such as a progress report, now shows in the chat as one quiet line, as it arrives and after a reload. Point at it to see the plugin's name. Of each plugin, only the latest of the lines in a row shows.

### Changed

- Chat panel: a plan that waits is shown whole on its card, drawn as Markdown, with **Show more**. Below it are three clear answers: approve, write what should change (**Enter** sends it), or keep planning. The review tab uses the same words.
- Chat panel: after the answer the plan's row in the chat says what happened: approved and into which mode, sent back with your text, or **Approved by a hook on this computer, you were not asked**.
- Chat panel: a switch between Ask first, Edit freely, Plan only and Auto, from the mode menu or with Shift+Tab, happens at once. So do **Approve, use auto mode** and **Approve, edit freely** on a plan.
- Chat panel: a question stays where it matters: a switch to Bypass, **Approve, bypass permissions**, and, where Familiar cannot read the session's screen (always on Windows), every step, because the session may be further along than the button says and the next mode may be Bypass. It is an ordinary Visual Studio Code notification, like every other question: no dialog of the operating system, and no answer within 60 seconds means no.
- Chat panel: the mode menu lists Bypass last.
- Chat panel: while a turn runs, or agents or background commands still run, a switch whose way passes a looser mode is refused and says which: **Wait for the turn to end: this switch passes through Bypass**.
- Chat panel: on Linux and macOS, opening the mode menu reads the session's screen once, so the button shows a mode you changed in the terminal, or one a plan approval set.
- Chat panel: in Ask first, Edit freely and Auto, the mode menu says **A hook on this computer answers requests for you** when a hook of your own has been answering permission requests, so that no card reaches you.

### Fixed

- Chat panel: **Open in Terminal** was off for a saved session of a folder that is not open in this window, as if the session did not exist. It now continues that session in its own folder; when its folder or its saved conversation is gone, a notice says so and nothing is started.
- The first terminal Familiar opened in a window did not take the keyboard until you clicked it.
- Chat panel: on a narrow or short panel the buttons of a plan card covered the message preview, and some had no visible shape.
- Chat panel: an approval could continue with a text that was not on screen: the CLI reads the plan's file, which may have changed. The file is now read again before every approval, **Retry** included.
- Chat panel: a plan presented outside plan mode, which Claude Code refuses itself, was shown as **Kept planning**.
- Chat panel: in a session that is not running, the mode menu said "One step at a time" and offered a switch that could only fail. Every other mode is now off and says why, also in a session that is open elsewhere.
- Chat panel: a `!` command that Claude Code did not run, for example because its folder is gone, stayed on "Running…", and the reason showed below it as a message of yours with its `<bash-stderr>` tags. The reason is now the command's output.
- Chat panel: a chat whose file moved at the moment its tab opened, for example through `/cd`, stayed on "Saved copy … Checking for news…" for good. It now shows the conversation from its new place by itself, and a first load that fails says so, with **Retry**, over the saved copy too.
- A session's state could stay behind when Claude Code wrote it twice within a few milliseconds, where file times move in coarse steps, as on Windows: a session that had just started to work still read as idle until its next change.
- Chat panel: with agents running, switching the mode failed with "The mode changes one step at a time". Claude Code draws the list of agents under its status line, and Familiar looked for the mode in the last lines of the screen only. A command's screen is closed again with agents running, too.
- Chat panel: where the screen can be read but says no mode, Familiar no longer presses Shift+Tab without knowing where it is; it says **The mode could not be read from the session. Try again**.
- Chat panel: a switch that stops half-way no longer leaves the session, without a word, in a looser mode than the one it started from and the one you picked. Familiar steps on out of it, and when it cannot, warns **The session may now be in Bypass. Pick a mode again**. Closing the tab does not cut a switch off half-way, and a turn that cannot be checked counts as running. A message that waited behind such a switch comes back as **Not sent** with Retry.
- Chat panel: a message sent from the same window while the mode is being switched is written after the switch, so no turn starts in a mode the switch only passes through. While another Visual Studio Code window switches the mode of a session, a second switch says **Another window is switching the mode**.
- Chat panel: a click in an open command view that was drawn again at the same moment runs what you clicked, or nothing. It could run the button that took its place.
- Chat panel: a command's screen is closed again when a reply above it says "main".
- Chat panel: a band that a mod of Claude Code draws above its input box is never read as part of the reply.

## [2.5.2] - 2026-12-31

Fork a session from the sidebar, a status sort that shows running sessions right after those that need you, and no message that waits forever. 74 commands and 27 settings in total.

### Added

- **Fork Session** in the right-click menu of every session in the sidebar (Projects, Background, Archived and Search), and in the Command Palette for the sessions of Background. It does the same as **Fork** in the menu of a chat: a copy of the conversation as a new session, opened in a new chat tab, while the original is only read. The session needs no open chat tab. Where a fork cannot be made, for example because the session's folder is not open in this window, a notice says why.

### Changed

- Sorting by status now puts running sessions second: needs input, running, killed, done, idle, archived. Killed came before running until now. The counts in a folder's tooltip follow the same order.

### Fixed

- Chat panel: a message could read "Sent, waiting for the agent" for as long as the session worked, although the agent had it. When a message is stopped before the agent's first word, Claude Code puts it back into its input box, and the next message was joined to it ("first messagesecond message") while the session still counted as working. What a stop put back is now cleared first where Familiar can read that box (Linux and macOS), also when the stop came from a terminal or the phone, and a text you typed in the box yourself is still never deleted. A message that was joined to an earlier one is now recognised in the chat, also after Reload Window.
- Chat panel: a long pasted message taken back with the Up key, or by a rewind, came with two lines that Claude Code had put around it (`<pasted_content id="…">`), and sent again it showed them in the chat too. Such lines are now left out wherever a message of yours is shown or given back: the box, the chat, History, search, session titles and the export. Messages already sent that way show clean as well.
- Chat panel: a waiting message that a later one has passed shows as Not confirmed, with its buttons, instead of waiting until the turn ends.

## [2.5.1] - 2026-12-30

A message you send shows once, however and whenever the session takes it. 73 commands and 27 settings in total.

### Changed

- Colours that are easier to tell apart: needs input is a bright yellow, failed and killed are a pinker red, and running stays orange. In a light theme the yellow is deeper, so that it can be read on white.

### Fixed

- Chat panel: a message sent while the agent worked could show twice for up to ten seconds, once in the chat and once more, dimmed, above the working line. It happened when a background task that was started long before ended at the same moment. Now each sent message is matched once with the place in the conversation that holds it, and its waiting copy goes in the same step, also when you send the same words twice, close and reopen the chat, or reload the window.
- Chat panel: a waiting message no longer disappears, or turns to Sent, because of an earlier message with the same words, or because something else was typed into the session at the same moment.
- Chat panel: after a window reload, trying a message again that was not confirmed cannot enter it a second time when that try fails.
- Chat panel: a message marked Not confirmed leaves the list above the message box when the conversation shows it after all, also after Reload Window. A waiting message that you take back into the input box of the terminal shows as Not confirmed at once.

## [2.5.0] - 2026-12-30

Fork a chat from its menu, and code in your own messages now shows as code. 73 commands and 27 settings in total.

### Added

- Chat panel: **Fork** in the session menu (the three dots of the header) makes a copy of the conversation as a new session, named `Fork of <title>`, and opens it in a new chat tab. The original is only read, whether it is stopped, running, or open in a terminal or another window; nothing is typed into it. The copy keeps its folder and permission mode, starts no turn and shows in Projects at once. Without a saved conversation, in Restricted Mode, or when the session's folder is not open in this window, the item is off and says why.

### Fixed

- Two copies of one compacted chat with the same name stay two sessions. The older one was taken for the chat that the newer one continues, and left the lists.
- Chat panel: code in your own messages shows as code, as it does in replies. A block between two ` ``` ` or `~~~` lines gets the same code box, with its colours, Copy, Wrap and Open in Editor, and text between one, two or three backticks on one line shows as inline code. Both showed the raw backticks. This holds for sent and waiting messages, the queue, the prompt pinned at the top, side questions and the rewind confirmation. Everything else you type stays exactly as typed, also a backtick or a ` ``` ` line without its partner, and copying a message still gives the characters you typed.

## [2.4.1] - 2026-12-29

A rewind made in the terminal now shows in the chat at once. 73 commands and 27 settings in total.

### Fixed

- Chat panel: when you rewind a session in its terminal (Esc twice or `/rewind`, then a restore of the conversation), the rewound messages leave the chat, History, the decision list and the saved copy of the chat within about a second. They stayed until your next message in the terminal. Claude Code writes nothing down at a rewind, so Familiar looks once at the session's screen when a dialog closes; it types nothing, and removes nothing when it is not sure. This needs a background session on Linux or macOS and a verified Claude Code version. In any other session, such as `claude` run directly in a terminal, the chat still follows with your next message. The changes list keeps the edits, because restoring the conversation leaves your files as they are.
- Chat panel: a rewind made in the chat or found in the terminal stays after Reload Window. The rewound messages came back until your next message. When the session ends, or its terminal goes on with another session (`/clear`), before that message, Claude Code itself brings them back, and so does the chat.
- Chat panel: a command (`/model`) or a shell line (`!ls`) typed after a rewind no longer keeps the rewound messages in the chat for good.
- Chat panel: after a rewind to the very first message, the next message starts the chat over. The old messages could stay above it for good.

## [2.4.0] - 2026-12-29

Much less battery and CPU use, the session you are in marked with the list's own selection and an orange text, and about fifty fixes in the chat panel, sending, sessions and approvals. 73 commands and 27 settings in total.

### Changed

- The session you are in is now marked with the list's own selection, as the Explorer marks the file you edit, instead of the theme's highlight colour and an arrow. Every section on screen that shows the session selects its row, scrolls to it when it is out of sight and takes no focus; no closed folder or section is opened for it: a closed folder that holds the session is selected instead, and the selection moves to the row when you open it. Its text also takes the orange of the Familiar icons (theme colour `familiar.activeSession`), because the selection of a list without focus is faint in most themes; `explorer.decorations.colors` set to `false` turns the orange off. What you select yourself stays until you go to another session. Visual Studio Code cannot clear a selection for an extension, so the last selected row stays while a file is the active editor.

### Removed

- Chat panel: the limit of 30 open chat tabs in one window. As many sessions as you like can be open.
- A message, command or name that ends in a backslash (`C:\Users\`) is sent. It stayed in the session's input box, where the next message was joined to it.
- Two messages sent quickly while the session is slow to answer: the second is no longer shown as Not sent while it waits for the first, and a message shown as Not sent is never typed afterwards, so sending it again cannot enter it twice.
- After Stop before the first word of a reply, the next message goes out alone. The CLI puts the stopped message back into its input box, and only its last line was cleared, or nothing when you typed on within 2 seconds.
- A message sent from the chat no longer clears a draft you typed in a terminal. After a Stop, an unanswered prompt or a message that was not confirmed, the session's input box is read first and emptied only when it shows exactly what Familiar typed there. Over a draft of yours the message is not sent, a waiting one stays until you click Send now, and the chat says why; where the box cannot be read (Windows) nothing is cleared and the chat says so. After an answered prompt the box is not read: a draft left there still goes out joined to your message.
- Compact that could not be sent no longer leaves the chat "compacting" with every new message held.
- A compaction is no longer reported as failed while its `/compact` is still on its way to a slow session. The held message was then kept as not confirmed, though the compaction ran.
- A session that stops or ends while it compacts no longer holds your messages for good: the chat says that the compaction did not finish, and the next message goes out.
- One failed read of the terminal size no longer closes the hidden connection to a session, which could happen in the middle of a send, and no longer restarts the reader of the reply being written.
- Send now and Retry say why nothing is sent when the session cannot be continued or is open somewhere else. They did nothing, without a word.
- A message still on its way when `/clear` starts a new session no longer leaves its bubble in the chat for ever: it goes when the message was delivered, and the message is marked Not confirmed when it was not.
- Export session: a file that cannot be written is named in the message, and a target that is not a local file is written where you chose it.
- Chat panel: a picture pasted into a draft is no longer lost when you press Up before it has finished attaching. The draft that Down brings back could never be sent.
- Chat panel: a message the session refused no longer runs into the draft in the box (what you typed since, or the draft that Up had set aside). It stays above the box as Not sent, with its files; an empty box still takes the text back.
- A message whose stopped session could not be continued comes back into the box with its files. Only the text came back, and the next send went out without them.

### Fixed

- Chat panel: a click in the `/` menu, the `@` list, a picker, History or the approvals popup is no longer lost, and no longer lands on another row, when the popup gets new rows at that moment. The rows stay still under the pointer and the new ones show once it leaves.
- Approval cards: a plan longer than 64 KiB, or a question that long, can be approved or answered from its card. Before, the card said Not sent, and Retry said the same.
- Approval cards on a Mac whose `date` command knows no nanoseconds: a card closes when you answered the request in the terminal; before it stayed open.
- Approval cards: after `/clear` in an open chat tab, a card that was open can still be answered, and the approvals button no longer says that the session is not watched.
- Plan review: after `/clear` in an open chat tab, the comments and the note on an open plan stay with it, so **Send feedback** still sends them.
- New session: a session that takes more than 5 seconds to be listed, or whose window is reloaded while it starts, gets its tab as soon as it is listed, and Retry looks for it first. Before, Retry started a second session.
- A background session whose conversation is kept under another folder than the one it is listed with (its job worked in a worktree) stays in Background and in search, opens, and keeps running when its tab closes. It was taken for an empty chat and offered for removal. Remove on an empty chat no longer removes a job that may have a worktree of its own.
- Renaming a session that waits for an answer, then stopping it, no longer starts it again to apply the name.
- Renaming a stopped session that cannot be started (its folder is gone) shows one error and the old name, not the same error again at every change.
- Delete and the hand-offs are no longer refused for up to 20 seconds after a rename.
- With two Claude Code chats of the same title, Rename Session, Send to Background and showing the open chat no longer act on the wrong one.
- A session handed over in another window no longer closes its Familiar tab here, and its queued messages are kept, after a window reload as well.
- A side question or command that finished is no longer reported as timed out when a server it started keeps its output open.
- Search Sessions says when no session matches; the sidebar was left empty.
- The sidebar shows a session active less than a minute ago as "now", as the session picker does, and the search count reads "1 session" instead of "1 session(s)".
- New Group says when a group of that name already exists.
- The diff of an edit opens for a session whose conversation is kept under another folder.
- Questions and notices say "1 session" or "2 files" instead of "session(s)" and "file(s)".
- A file that a `workbench.editorAssociations` entry sends to Familiar's editor for session rows opens as text. Its tab closed before, or a listed session opened instead.
- Battery: a working session no longer redraws the window all the time. The dots and rings of the chat panel take one step a second instead of moving at the display's rate, and stand still while the window is in the background; the sidebar's running mark is a full orange dot that stands still, where it was a turning arc.
- Battery: while a session works, the chat panel no longer reads the whole transcript again every two seconds, looks through a long turn again with every call, or runs `claude agents` more than about once in two seconds.
- Battery: while no session works, Familiar runs `claude agents` once a minute instead of every five seconds, and otherwise only when a file of Claude Code changes or you act. A session that starts, ends or needs input shows within two seconds.
- Chat panel: the model picker, the command menu and the other popovers over the message box shrink and scroll in a short panel; their first rows ran off its top.
- Report Issue no longer lists "An unexpected error was thrown in the page" on a narrow chat panel where nothing was thrown.
- Chat panel, 220 to 320 px wide: Stop stays inside the message box, the More options menu stays in the panel with its labels whole, nothing in the header lies over anything else, and a second click on Bookmarks closes the pane instead of opening History.
- Chat panel: one running task or agent reads "1 background task running" and "1 agent running", not "1 background tasks running".
- Chat panel: with many attached files or a notice in a short panel, Send and the footer stay inside the message box; the files shrink to one row that scrolls.
- Chat panel: an approval card scrolls in one place. A long command or plan had a second scrollbar inside the card's own; in a short panel the whole card scrolls and its choices stay in view.
- Chat panel, Report Issue and plan review: radios and check boxes take the theme's checkbox colours; they were white or grey in dark themes.
- Chat panel, high contrast themes: your messages and an agent's prompt have the theme's edge; in High Contrast Light they could not be told from the page.
- Chat panel: opening the command menu, the More options menu or History with the mouse no longer highlights the first row; the arrow keys and typed words still do. The first Down then marks the first row, and Enter runs only a marked row.
- Chat panel: every dialog has the same width and side margins, and the main button is the last one in /permissions and /plugin as well.
- Chat panel: every queued message has the same gap between its text and its state, and Cancel and Save of its editor stay in view in a short panel.
- Chat panel: a failed Edit, Write or Read shows the reason and no longer looks like a change that was made; its group shows how many calls failed, and a call you declined says so.
- Chat panel: the end of the chat stays in view when the panel gets shorter, for example when the terminal opens.
- Chat panel: a word or an address longer than the line wraps everywhere in a reply instead of running out of the panel.
- Chat panel: links flow with the sentence: no gap after a footnote number, and a long address wraps with its arrow at its end.
- Chat panel: an output you opened in a running group stays open when the last call ends.
- Chat panel: a table wider than the panel scrolls sideways and keeps its words whole.
- Chat panel: character references such as `&amp;` and `&copy;` in a reply are drawn as the characters they name.
- Chat panel: right-to-left text in replies and messages reads from the right.
- Chat panel: the output of a search, a page fetch or another tool stands in the same box as the output of a command.
- Chat panel: the numbers of a list from 100 on stay inside the reply.
- Chat panel: when a session waiting for background work repeats the same closing line after every notification, only the latest one shows; "3 earlier like this" above it shows the others in their places.
- Chat panel: a compaction shows its time in the same format as the messages, and a single search reads "searched once".
- Chat panel: a row that opens and closes (thought, tool call, group of calls, finished agent, command output, compaction and the like) reacts to the pointer only from its text to its chevron; the empty rest of the line does nothing.

## [2.3.0] - 2026-12-29

The sidebar shows which session you are in, and a session can be renamed in any state. 73 commands and 27 settings in total (no change).

### Added

- The sidebar highlights the session you are in on every row it has (Projects, Background, Archived, Search): its text takes the theme's list highlight colour and a small arrow stands at the end of the row. It follows the active editor tab (a Familiar chat, a Claude Code chat, a terminal that runs a session), leaves when another kind of editor is active, and never scrolls the list, selects a row or takes the focus.

### Fixed

- Rename Session works in every state instead of asking you to wait: a working session is renamed at once (`/rename` is typed into it, nothing is stopped), and a session open in a terminal or in another window gets its new title written to its transcript. While a permission prompt, question or dialog waits, the new name is shown and applied after your answer. An idle background session is no longer stopped to be renamed, and renaming a saved conversation no longer starts a temporary background job.

## [2.2.0] - 2026-12-27

Reopened chats are drawn from this device, a sent message outlives its tab, and no approval card shows for a request already answered elsewhere. 73 commands and 27 settings in total (Clear Saved Chats on This Device is new).

### Added

- Chat panel: a chat you have opened before is drawn from a copy on the machine you sit at, before the host has answered, and then only what is new crosses the connection. Reopening such a chat sends about 95% less data (6 to 8 KB instead of 122 to 159 KB on a chat of 600 items) and showed its text about 0.1 s sooner with 54 ms of round trip, 0.2 to 0.4 s when the line also loses packets. The first open of a chat and the session list are not faster. The copy never says that a session works, and says from when it is when the host does not answer within a second. This matters with Remote-SSH on a slow line; see `docs/chat-panel/local-first.md`.
- Chat panel: a message you send is stored on your device before anything else. Closing the tab, reloading the window or losing the connection no longer loses it: a plain message that was never typed goes by itself when that chat is next shown within a day, a command waits for a click as **Not sent**, and one whose fate is unknown reads **Not confirmed** and is never typed again without a click. A message with a credential in it is sent without being stored, and the panel says so.
- **Familiar: Clear Saved Chats on This Device** empties these copies; messages that are not sent yet stay. The copies are not encrypted. Text in which a credential or a sign-in file is recognised is never copied; recognition is pattern matching, so a bare key with no known name or prefix can still be stored.

### Changed

- Chat panel: while a session works, only what changed is sent to the panel: one more tool call no longer sends its whole group again, and a reply being written sends only its new words.

### Fixed

- Chat panel: a long pasted message no longer shows twice, once as sent and once still waiting.
- Approval cards: a request that another PermissionRequest hook has already answered no longer shows a card, a badge, a "needs input" mark or a notification, also for sub-agents, and its waiting hook ends. A request that is really open shows its card about 1 second after it is asked. A card also closes within about 2 seconds of an answer in the terminal when Watch all sessions is off, and the end of another call of the same tool no longer closes it.

## [2.1.2] - 2026-12-26

The unsent draft survives walking and reusing the sent messages. 72 commands and 27 settings in total (unchanged since 2.0.1).

### Fixed

- Watch all sessions, and the sessions Familiar starts, keep working after an editor update: the hook now names a link in Familiar's storage that is repointed to the current program, so VS Code Server updates no longer ask you to renew it. An installed hook asks once more.
- Chat panel: walking the sent messages with Up and Down no longer loses the unsent draft: pressing Up past a message of pictures only threw it away, as did a walk interrupted by a reload of the list, and text typed while an older page was loading was replaced for good. Sending a recalled message (or running a recalled command) now puts the unsent draft back in the box.

## [2.1.1] - 2026-12-25

An idle session no longer shows as working. 72 commands and 27 settings in total (unchanged since 2.0.1).

### Fixed

- A background session whose process is idle no longer shows as working (the list's spinning mark, the chat panel's running line and Stop): the CLI can list such a session as `working`, for one only renamed and never prompted. It still shows as working while background tasks run, and Familiar still does not stop it on its own. A slash command that runs locally (`/rename`, `/model`) no longer counts as the start of a turn.

## [2.1.0] - 2026-12-25

Views for skills, plugins and the sandbox, editable command views, and fixes for lost job files, stale background tasks and messages that would not send. 72 commands and 27 settings in total (unchanged since 2.0.1).

### Added

- Chat panel: `/skills`, `/plugin` (also `/plugins` and `/marketplace`) and `/sandbox` open a view in the panel instead of only offering the terminal. `/skills` lists personal and project skills and sets who sees each one (On, Name only, User only, Off) in the local settings file. `/plugin` lists installed and built-in plugins and your marketplaces, turns a plugin on or off, uninstalls it, installs one found by a search of every marketplace at the scope you pick, adds or removes a marketplace (each one `claude plugin` call), and types `/reload-plugins`. `/sandbox` shows the mode and strict mode in effect and the file that decides each, the excluded commands, allowed hosts and writable folders, and on Linux whether bubblewrap and socat are installed, and saves a regular-permissions, no-sandbox or strict-mode pick in the local settings file, as `/sandbox` does. **Auto-allow** opens `/sandbox` in the session's terminal, where the CLI's own dialog turns it on.
- Design and per-command limits of these views: `docs/command-views.md`.

### Changed

- Chat panel: `/permissions`, `/mcp` and `/config` can now change what they show. `/permissions` adds an allow, ask or deny rule to user, project or local settings and removes one. `/mcp` turns a server on or off and reconnects it (`/mcp enable|disable|reconnect` typed into the session), rejects a project server, removes a server and adds an HTTP server (`claude mcp`), and shows which servers are off. **Approve** on a project server opens the CLI in a new terminal in the session's folder, where you approve the server when it asks and then type `/exit`: approving is done only in the CLI's own dialog. For a server you rejected, the view names `claude mcp reset-project-choices`. `/config` lists the CLI's `/config` options with the value in effect and types `/config key=value` for a pick.
- `/hooks` stays read only and now groups each hook's event, matcher and type by the settings file it comes from, with **Open** per file; it shows nothing of what a hook runs, which the file in the editor shows faithfully.
- Every change in these views happens only on your click, only in a trusted workspace for a folder inside it, and one that lets code run, widens what runs without a question or takes a check away asks first, naming exactly what changes and in which file or command. A removal edits the file the entry was read from and is never reported as done when nothing changed. Server environment values, headers and tokens are never shown, and characters you cannot see are shown as `<U+XXXX>`.
- The local settings file is read and written where the CLI keeps it since 2.1.211: `.claude/settings.local.json` at the root of the git repository (the main checkout for a worktree), not in the session's folder.

### Fixed

- Removing a background row no longer loses the job's scratch files. **Dismiss**, **Remove All**, the chat panel's **Dismiss Background** and Familiar's own tidy-ups (after a hand-off to the chat panel, an empty chat's Remove, a move, Rename) run `claude rm`, which erases the job's folder, its `tmp/` files included. Familiar now moves those files to its trash first; **Restore Deleted Session…** lists them as "<name> (scratch files of job <id>)" and puts them back. A job with no files in `tmp/` makes no trash entry. When the files cannot be moved the job is not removed and the reason is shown; when `claude rm` fails or keeps the job, the files go back.
- A Monitor that expired no longer counts as a background task for days: the chat panel said "3 background tasks running" with ages of 24 to 54 hours, and Stop, Move and hand-off refused the session for them, although nothing ran. A Monitor's notices carry no status, so its expiry notice was never read as its end. Now a Monitor that is not persistent ends with its expiry notice when that notice comes at or after its deadline (its start plus its timeout), in the session's transcript or its sub-agent's file; its row reads done, with its run time up to the expiry. A notice before the deadline (a watched command can print the same line), a persistent Monitor, or one without a deadline still counts, so a session that may still run work is never stopped.
- Send right after a session's background job ended no longer says "No live session to send to" and gives the text back: the session is continued and the message is written once.
- Windows: the session list that Familiar reuses for a moment is now dated from when the CLI answered, not from the end of the slower process query after it, so it is no longer taken for fresher than it is.
- Windows: a transcript rewritten in place at the same size within the file system's timestamp precision (a restore or a sync) is now read again from the start, instead of the panel keeping what the old file said.
- `/plugin` Discover no longer freezes the window's extensions for seconds when your marketplaces offer thousands of plugins, or one has a very long description: only the matches on screen are prepared for display, 100 at a time with **Previous** and **Next**, and the search still covers every plugin.

### Security

- Report Issue: a token with an accent or a strike-through mark inside it is now taken out of the text whole; part or all of it could stay readable in the preview and the issue.

## [2.0.1] - 2026-12-25

Copy link, a more compact and consistent chat panel, auto-compact controls, and fixes for stuck messages, duplicate tabs and notices, Esc, and Delete.

### Added

- Setting `familiar.chatLineHeight` (1.2 to 1.8, default 1.4): the line height of the chat panel's text as a multiple of its font size. Every line pitch and vertical gap of the transcript follows it in proportion, font sizes stay, and rows you click never get shorter than 24 px; open panels change at once.
- Copy link in the chat panel, the plan review tab and the preview tab: hovering or focusing a web address or a file path shows a small copy button at its end. It copies the real address (its tooltip shows it, so a label that names another site is visible) or the absolute path with its line, shows the check mark like the other Copy buttons, and never opens the link. Tab from the link reaches it; Ctrl+C (Cmd+C on a Mac) on a focused link copies it too. Right-click on a link adds **Copy Link**, or **Copy Path** and **Copy Relative Path**, next to Cut, Copy and Paste (new commands `familiar.copyLink`, `familiar.copyLinkPath`, `familiar.copyLinkRelativePath`).
- Claude Code's agent view off (`disableAgentView` in your settings or in a workspace folder's `.claude` settings, `CLAUDE_CODE_DISABLE_AGENT_VIEW`, managed settings, or a CLI older than 2.1.139): the Background section shows a short card that says what turns it off and what you gain, in place of an error. **Turn On Agent View** is offered only for your own user settings file when Familiar can edit it safely, and writes `"disableAgentView": false` there on your click, after a backup; a linked file is opened instead. "Administrator" is said only when a managed settings file says so. **Keep It Off** is remembered in every window and **Familiar: Set Up Agent View** undoes it. While it is off, New Session and Open in Terminal use a terminal, the chat tab of a saved session offers **Continue in Terminal**, and every other action that needs it says why in one line. The state follows the CLI and the folder's files live, with no restart (4 new commands).
- The panel's `/permissions` view lists the session's directories, like the Workspace section of the CLI: the working folder and every added directory with where it comes from. A click shows the folder, and **Add directory** opens the folder picker. Nothing is written to a settings file.
- Chat panel: the context popover sets the auto-compact window, how full the context gets before the CLI compacts by itself. It shows the size in effect and where it comes from (your user settings, a project file, managed settings, `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, or Auto), offers Auto, 200k, 400k, 600k and 1M and a size of your own (`500k`, `1.5M`, `250000`; at least 100k), and saves it for the session's model in your user settings, where `/autocompact` saves it, so the terminal uses it too. A higher scope that wins is said. The CLI reads the size when a session starts, so a running session gets it from **Apply to this session**, which runs `/autocompact`. `/autocompact` in the `/` menu opens this choice. The context ring and its figures then read against that window.

### Changed

- Chat panel system rows are one line: a notice (a background task, a slash command, its output) or an error note whose text does not fit ends in an ellipsis and gets a chevron that shows the whole text; a failed notice and an error show a red exclamation mark in place of the info glyph.
- The chat transcript is more compact, with the font sizes unchanged: lines within a paragraph sit on a 20 px pitch (about 1.4) instead of 21, every gap between blocks is 0.7 of what it was (paragraphs 8, lead-in 11, headings 14 and 6, list items 4, turns 32), and tool, activity and notice rows are one 24 px click target high, so the space between them and the text around them looks the same as between two paragraphs; rows in a run (notices, tool rows) follow each other on that 24 px pitch, and the space seen between the end of a turn and the next prompt, and between a prompt and its answer, is 16 px.
- Chat panel Agents window: the detail of one agent is cleaner. Its time, tokens, tool calls, type, model and mode sit together in the header; the Report and the Prompt are two titled sections on one inset, the prompt reads like chat text with no box or scrollbar of its own; while the agent runs the Report says it is still working, and once it ends without one it says so; the actions are one row: **Open transcript** and, while it runs, **Stop in terminal** (its tooltip says why), in place of a Stop button that could not be used. The output box of a background task spans the view and has the thin scrollbar.
- With a Claude Code CLI version Familiar has not verified (the CLI updates itself), the once-per-version notice now says in one line which features are off and why: Rewind, the card buttons that type into a waiting session, and the line-by-line reply (Linux and macOS).
- The chat panel's message box, the pinned prompt, the selection toolbar and the small menus over the text draw a faint hairline in Familiar's orange with a soft shadow, a step stronger while the box has focus, in place of the red or blue edge of the permission mode; the mode stays visible through its label and shield. The pinned prompt is frosted glass: the conversation shows softly through it. High contrast themes keep a solid border, an opaque fill and no blur.
- Chat panel pickers (model, permission mode, cache lifetime): the check mark alone marks the current choice, with no fill, edge or accent bar, and the row a mouse opened on is not highlighted; hover still shows, and the keys show where they are. In the model picker the check sits at the row's middle and "Currently ..." is small and muted on the title line. The approvals popup puts the bypass note on its title line at the right ("Bypass mode: rarely asks", the full sentence in its tooltip and for screen readers); the key storage warning keeps a full line.
- Chat panel: **Compact now** is a real button with its glyph, and the line under the context bar says what it does or where it stands: ready, waiting for the running turn, queued, compacting, or unavailable and why. The **Compact now** of a "Prompt is too long" row is a button too.
- The running mark of the session list and the context ring while a compaction runs are one two-tone ring: a bright arc over three quarters of the circle and a dim quarter (it was about half and half), in the running orange of each theme, standing still under reduced motion.
- Chat panel menus and pickers (model, permission mode, commands, the overflow menu): rows, dividers and titles sit as far from the right edge as from the left, with or without a scrollbar, and the check, value, slider or switch ends as far from the right as the label starts from the left. The scrollbar of these lists is the panel's thin one in Visual Studio Code too, instead of a wide classic bar. A row is highlighted only after an arrow key or Tab moves through the list, or under the pointer; opening a menu highlights none.
- Chat panel: one UI standard for every popup, dialog and pane (`docs/ui-standard.md`). Monospace text has one size and one 18 px line everywhere: code blocks, tool output, diffs, source and table views, approval cards, command views, the preview and plan review tabs and Report Issue (it was 12 to 14 px on 16, 19, 20 px or the font's own line).
- Chat panel `/rewind` and the other command views (`/mcp`, `/permissions`, `/hooks`, `/config`, `/usage`, `/status`, `/help`, `/memory`): a 14 px title row with a plain glyph instead of a tinted tile, 28 px rows on 14 px text, the timeline rail 8 px from the numbers and 8 px from the messages (it was 5), and rows as far from the right edge as from the left with or without a scrollbar. The rewind confirmation marks the chosen option with its radio only.
- Chat panel Decisions: "Waiting for you" and "Decided for you" are section headings with room under them and no divider right below.
- Chat panel Manage Directory and Report Issue follow the standard dialog: a title row with an icon close button (Report Issue had a "Close" text button), rows and fields as far from both edges, 26 px inputs and buttons on a 4 px radius, the Primary tag without an edge, and thin scrollbars instead of the wide native ones.
- Chat panel popovers, menus and panes (the session menu, History, the task list, Bookmarks, the side question, the queued-message editor, the Agents window): rows, fields and dividers sit as far from the right edge as from the left, with or without a scrollbar; rows are 28 px with their text 12 px in, and every popup has the same 8 px corner.
- Chat panel code: fenced blocks, drawn formats (CSV, TSV, JSON, Mermaid, draw.io, Excalidraw and the others), tool output, diffs and approval-card commands are one box with the same corner, edge and fill. Fenced blocks and drawn formats share one 28 px header with the language or format at the left and 24 px actions at the right; "Show source" is a quiet action in that row instead of an underlined link over the drawing.
- Chat panel message box and Bookmarks follow the UI standard too: attachment chips are 4 px apart with a 4 px corner, a faint tint and 12 px text on a 16 px line, 12 px from the top and sides of the box; the footer sits 5 px from the left, right and bottom edges, and Send, Queue and Stop have the 4 px control corner. The Bookmarks scope toggle and its buttons are 26 px high, and the current scope is marked by a check alone (it was a fill). The `/rewind` subtitle and the Report Issue intro are one short line: "Pick a message. Nothing changes until you confirm" and "Nothing is sent until you submit it on GitHub yourself."
- Chat panel context popover: the chosen auto-compact preset is marked by its check alone, as in every picker (it was filled as well), and each helper line is one short sentence. Approval cards, the selection toolbar, the preview, image viewer and plan review tabs use the standard's 26 px buttons, 4 px control corners and 16 px radio buttons.

### Fixed

- Scrolling up while the chat updates no longer snaps the view back to the end.
- macOS, on a screen that is not Retina: inline code is no longer drawn visibly smaller than the text around it.
- A decision or question whose first line is very long no longer freezes Visual Studio Code when you ask to have it explained.
- Windows: saving a setting from the panel (cache lifetime, auto-compact, agent view) no longer fails with "The settings file could not be written" when another process has the file open for a moment.
- Delete Session no longer moves the background job of another conversation that was resumed from the deleted one.
- Delete Session no longer loses a background job's scratch files. It ran `claude rm` before moving the files, and that command erases the job's folder (its `tmp/` files included), so **Restore Deleted Session** could not bring them back. Delete now only moves the folder to Familiar's trash, which also takes the row out of Background.
- Chat panel context popover: when auto-compact is off (`autoCompactEnabled: false`, `DISABLE_AUTO_COMPACT` or `DISABLE_COMPACT`), it says so in one line and names what turns it off; **Turn On** is offered only when your user settings decide it and writes `"autoCompactEnabled": true` there on your click, after a backup (a quiet **Turn Off** when it is on). The window is no longer shown as in effect while it is off, and the ring then reads against the model's context. The popover says what 100% of the ring is ("of your auto-compact window (700k)" or "of the model's context (1M)") and, where the documentation gives it, where compaction starts (`CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` included).
- Chat panel: **Esc** stops the running turn from anywhere in the tab, also when the page itself has no keyboard focus (the tab title, right after the tab was revealed, after a reload); an open popover closes first, one layer per press. A turn the panel cannot stop (the session is open in another window or terminal, or does not run in the background) says so instead of doing nothing, a stop without a channel says so too, a second press while a stop is under way joins it, and a turn that ended while background agents run no longer gets a second Esc. On an idle session **Esc twice** (within 0.8 s) opens the **/rewind** view with an empty box and clears the draft otherwise (Ctrl+Z or Up brings it back), as in the CLI; a held key counts once and an input method composing is ignored. The Stop button's tooltip says **Stop (Esc)** (new command `familiar.panel.escape` for the key; 72 commands and 27 settings in total).
- Chat panel: a command the CLI runs at once during a turn and keeps no record of (`/rename`, `/color`, `/effort`, `/model` and the like) no longer stays at the bottom as "Sent, waiting for the agent": its bubble says "Ran. The CLI keeps no record of it" and goes; a command the CLI really queued still says it waits, until its record shows. A waiting message also settles once the turn ends while background agents keep the session busy, and the live reply preview no longer shows the summary of a thinking block (with "· summary") as reply text.
- Chat panel: the reply being written no longer shows the terminal's drawing of a table. A table the CLI draws as records on a narrow terminal (each row as `Header: value` lines between long rules, a cell of an empty header without its label) and a box table are shown as the table they stand for; one that cannot be read back yet shows the text before it and a quiet "Writing a table…" line. Fragments of the CLI's own lines (`· summary`, a tool row whose marker blinks, with its time) are left out, and the recorded reply now always replaces the preview, also when the screen showed its words in another order.
- Background view: **Remove from Group** is shown only for a session that is in a group, not for one listed under Ungrouped.
- The "needs input" notice appears once per wait in one window only (the one you are in, else the one with the session's tab), never while the tab is in front of you, and its button shows the tab where it already is, in another window too (Go to Window); a click after the wait ended opens nothing new.
- A session never gets a second chat tab: opening it from the list, Search, Switch Session or the "needs input" notification shows the tab it already has, also a tab a window reload restored that was not looked at yet, and the tab of its job after its id changed; a second tab that exists already closes and the other one is shown.
- The "waiting for you" card names the call the CLI's own dialog asks about when the approval hook's request for it ran out, instead of only listing every open call; every open call stays on the card, and the card stays while the session waits.
- A waiting session with several calls open gets Deny on its card when the dialog on its screen is the own dialog of exactly one of them, read again right before the key. With the current Claude Code CLI only Deny is offered there: its PermissionRequest hook input carries no `tool_use_id`, so Familiar cannot show that every other open call was decided, which Allow needs. Two calls with the same dialog, or a screen that shows none, give no key, and a key another call took is reported as not confirmed. A sub-agent's dialog must name that call's own agent.
- Open terminal shows the session in a terminal of its own at the size of the terminal panel: it no longer shows Familiar's hidden attach, which kept the size the session had before and drew the session smaller.
- Chat panel `/` menu: your own skills and the folder's commands are listed in a new chat and in a stopped session too, not only while a session runs. As before, only in a trusted window and for a folder open in it.
- Chat panel: `/resume` and `/continue` open the list of all your sessions (Switch Session), and the one you pick opens in a chat tab. They opened the History of the current chat.
- Chat panel `/` menu: a skill or command you add while a chat is open is listed the next time the menu opens, without reopening the tab.
- Chat panel: the Decisions button was built with the name "undefined" until its first decision arrived.
- Chat panel is lighter: every turn added to the transcript restyled the whole panel (about 620 elements per turn on a long chat, 2.0.0 included), because the header's fade was switched by a `:has()` rule on the panel. The page now sets that state itself, so a turn restyles about 80 elements, and style work per live turn drops by about four fifths.
- Chat panel approvals: an opened entry of the approvals history now starts with its outcome and time ("Allowed once", "Expired") instead of the request's question ("Run this command?"), so it no longer looks like a request with its buttons missing. An expired entry says why in one line: no answer within 10 minutes, the turn stopped, the request changed, or that it closed before an answer was confirmed. In bypass mode the note no longer says that no approvals are needed (hooks or the CLI can still ask), and the header's approvals popover says a request is waiting whenever one is.

### Security

- A side question (`/btw`) can no longer run any tool: the CLI itself refuses every call, whatever your or the folder's allow rules and hooks permit. Before, only the question asked it not to.
- Opening a diff of a long session no longer holds up Visual Studio Code while the file is rebuilt.
- Opening the `/` menu can no longer hang or exhaust Visual Studio Code through a planted file or folder: the check for new skills and commands reads settings only of the session's own folder, with the size, file type and time limits of every other settings read, never follows a link to a network share (nor looks at a session folder on one), does not follow links in command folders, looks at most at 5,000 entries for at most 5 seconds, stops at the workspace folder or your home folder, and runs once per folder at a time.

## [2.0.0] - 2026-12-24

**Meet the Familiar chat panel.** Open any session in the window you are in, whatever its folder, chat with it, and close the tab while it keeps working. A session held by the Claude Code panel opens to read. No command, setting or view id of 1.x is removed or renamed; the major version marks the changed behaviour below. 64 commands and 26 settings in total (12 commands and 13 settings added since 1.0.1).

### Changed: breaking behaviour

If you want the 1.x hand-off to the Claude Code panel back, turn on `familiar.officialPanel.enabled`.

- With the default settings, closing a Claude Code chat tab no longer moves its session to Background and no longer continues its step, and opening one no longer takes over the background session (`familiar.keepOnClose`, `familiar.continueOnClose` and `familiar.autoHandoff` act only while `familiar.officialPanel.enabled` is on).
- **Open** goes to the Familiar panel, and so does a click on a session row (Projects, Background, Search), every button of a "needs input" notification and `familiar.open`. A session opens in a tab of this window whatever its folder: this project, a folder below it or a folder outside every open folder. No other window opens and no question is asked. The tab of a session of a folder outside this window's folders names that folder.
- The hand-off to the Claude Code panel is off by default and behind the new setting `familiar.officialPanel.enabled`: **Retry in Chat Panel**, **Send to Background**, the stop-and-continue flow with its pre-filled continue prompt, and what Familiar does when a Claude Code chat tab opens or closes (`familiar.keepOnClose`, `familiar.continueOnClose`, `familiar.autoHandoff`, `familiar.otherFolderOpen`). While a setting is off its commands leave the Command Palette and the menus, and anything that still runs one is refused with a note. Both settings are read on every use.
- Familiar never injects a prompt into a session. The "Familiar (VS Code extension): ..." texts (the continue prompt of a closed chat tab and the pre-filled prompt of a stop-and-open hand-off) are sent only while `familiar.officialPanel.enabled` is on; the Familiar panel sends only what you type or pick.
- **New Session** and **New Session in Folder…** (and a new-session request from another window) open a new chat tab in the Familiar panel of this window while `familiar.officialPanel.enabled` is off; with it on they behave as before.

### Added

- **Always allow** on approval cards, when the CLI itself offers to remember the request: the card lists exactly what will be remembered and where (the rule, this session or this project's local settings), it is never the preselected choice, and the CLI writes the rule, not Familiar. On a card read from the session it appears only when the dialog on the screen shows such a row. It is not offered for a mode change or for folder access alone.
- Slash commands in the chat panel open its own controls and views instead of a screen only a terminal shows: `/rewind` lists your messages, `/autocompact` shows and saves the window, `/permissions`, `/mcp`, `/hooks` and `/config` are read only (nothing that can hold a secret is shown), and a command that only the CLI can run says why before **Open terminal**. A screen that is open anyway has **Close screen**, which sends Esc only after the screen was read.
- Familiar chat panel: a tab per session with the transcript, a message box, Send, Stop and the send queue. It reads the session from Claude Code's files and writes into it only what you type or pick.
- Chat panel session menu (three dots at the end of the header): Open in Terminal, Rename Session, Dismiss Background (asks first, then `claude rm`; a refusal is shown and nothing more happens), Change Directory, Add Directory, Manage Directory, Copy Title, Copy Session ID, Copy Directory and Delete Session.
- Manage Directory: the primary and added directories of a session, updating live; the sidebar's session menu has Add Directory and Manage Directory for a session with a running process.
- Chat panel model picker in two steps (model family, then version) with the CLI's descriptions and prices, the check mark that follows the session, an effort slider with the levels of the current model, and an Ultracode switch. The models, versions, effort levels, switches and slash commands come from the installed CLI at run time (cached per CLI version, refreshed in the background, a built-in seed when the CLI cannot be asked), so new or removed models need no update. The commands menu rows Bookmarks, Export session, Clear session, Focus view and the flagged-message switch now work, and its version line shows the CLI version. The row "Use the previous design" is removed (there is no previous design).
- A chat panel tab shows when the session needs you: its icon gets a dot in the colour of a needs-input session in the sessions view, and its title gets a leading dot and "(needs you)" so it is also announced. It shows while an approval, question or plan card is open, while the session waits for an answer, and while a decision-digest question waits, and clears the moment that is gone (no polling, no animation). The tab comes back with the right badge after a reload.
- Task list in the chat panel header: while the session has a task list (from the TodoWrite and task tools) a checklist button sits next to the context text. Hovering it shows a text summary ("Task list: 3 of 7 done. Now: Fixing the footer"); a small mark says whether a task is in progress or all are done. Clicking opens a popover under the button with every task, updating live, reachable by keyboard (arrows, Esc). The Task list rows in the transcript are unchanged; there is no list above the message box any more.
- Selecting text in the chat panel shows a small floating toolbar with Copy, Quote and Side question, reachable with Tab: a raised surface with a caret pointing at the selection, placed above it when there is room so it covers neither the selection nor the line you read next. Copy confirms in place; Side question opens the popup with the selected text as the quoted context (asking with no typed question asks the text itself). Selecting no longer copies by itself.
- Mermaid diagrams in the chat panel are drawn in a clean rounded box with Show source, Expand and Copy; Expand opens the diagram in a separate editor tab with zoom, fit, 100%, pan, Copy source and Show source. The limits on the number and size of diagrams are gone.
- Decision digest in the chat panel: an assistant reply that ends with a `familiar-digest` block gets answer buttons, and a **Decisions** button in the header, right of the approvals shield, shows what waits for you (a count badge while questions wait; hidden when there is nothing). It opens a popover under the button with every open question and decision of the session, newest first with its age, in compact rows (the text is rendered as inline Markdown and clamped to three lines; Undo and Seen are small icon buttons on the meta line), with the answered ones muted below; a new item waits behind an "N new" button so no row moves under the pointer. A click sends the answer at once as your own message with the text shown under the button (`O-4: yes`); Shift+Click puts it in the message box instead; Undo puts `undo #3` in the box for you to send. The text is always built by Familiar from what the button shows, never by the assistant. New settings `familiar.digest.enabled` and `familiar.digest.answerMode` (`send` or `draft`).
- Keyboard in the chat panel: **Ctrl+K** (Cmd+K on a Mac) opens and closes the Command menu from anywhere on the page; **Esc** anywhere on the page closes an open popover first and then stops the turn (a held key and an input method composing do nothing); the **Ctrl+F** (Cmd+F on a Mac) opens History with its search field focused, and the same key or Esc closes it and returns the focus; it applies only while a Familiar tab is active and has the focus, so editors and views keep their own Find, and you can rebind it in Keyboard Shortcuts (**Show History**, `familiar.panel.history`). That command and **Focus the Message Box** (`familiar.panel.focusComposer`, no default keybinding) show in the Command Palette while a Familiar tab is active.
- Message box of Familiar's panel: the file open in the editor and the text selected in it show as chips above the text (a file name, "N lines selected"), each with a cross that leaves it out of that message; on send they are named as `@path` and `@path#Lstart-end` mentions. The new settings `familiar.composer.attachOpenFile` and `familiar.composer.attachSelection` (both on) turn them off.
- Image chips show a thumbnail; the cross of every chip appears on hover or focus. Pictures and files can be pasted, or dropped on the box from the editor, the explorer or the file manager, in any number and size.
- The Bookmarks pane of Familiar's panel: the bookmarked replies of this session (oldest first, the first words and the time), the whole reply of the selected one in the transcript's own styles, **Show in session** to scroll to it and highlight it, and a solid bookmark button that removes it. A removal can be undone for 8 seconds. An **All sessions** switch lists every bookmark, newest first, with the session's title; opening a bookmark of another session opens that session's tab and scrolls to the reply. A reply or a session that no longer exists says so and can still be removed.
- **Bookmarks** (`familiar.bookmarks`): a picker of the bookmarks of every session, from the Command Palette and the `…` menu of Projects.
- A card in the chat panel can answer a permission, question or plan prompt that no hook reported (the session was already waiting): the new setting `familiar.cards.keyAnswers` (user settings only; on by default) lets a click write one fixed key into the session, after Familiar read the session again and confirmed that the same request is still open.
- Approval cards for Claude Code sessions started in a terminal of this editor: the new setting `familiar.cards.terminalSessions` (user settings only; on by default, and one notice says so, once) makes Familiar add one environment variable, `CLAUDE_CODE_PLUGIN_DIRS`, to the terminals it opens, pointing at a plugin folder in Familiar's own storage that carries the approval hook. Nothing is written to your own settings or any file you maintain. It takes effect for new terminals; the command **Familiar: Stop Approval Cards in Terminals** turns it off and removes the variable and the folder. Needs Claude Code CLI 2.1.280 or later; sessions in other terminals keep their terminal dialog.
- A session that waits in a terminal Familiar cannot answer (an external terminal, the Claude Code panel) shows a read-only card in its Familiar tab: the full request and the line "This request is waiting in the terminal where the session started". It has no button and writes nothing; it reads the CLI's own session file and the session's transcript.
- When a message fails with "Prompt is too long" and the CLI does not compact by itself, Familiar sends `/compact` once and queues the failed message again as a visible item (setting `familiar.autoCompact`, on by default; it never repeats for the same error, and a failed compaction shows a Compact now retry).
- A compaction is drawn as a wavy rule with "Compacted · 97% of 1M context · 14:32" ("Auto-compacted" when the CLI did it), the summary folded under it; while it runs the transcript shows a Compacting conversation row and the context ring turns.
- Each queued message has its own **Send now**, **Edit** and **Remove from queue** (with Undo).
- **Enter** sends at once, also while a turn runs; only the **Queue** button holds a message.
- An Agents window lists the main agent, sub-agents and background commands of a session.
- Chat panel: **Copy** on every message of yours. Pasted into the message box it brings back the words with their picture and file chips; pasted elsewhere it is readable text, and a message that is one picture copies the picture.
- Chat panel: **Rewind** asks first (the message, what leaves, and whether to restore the conversation, the code or both), then drives the CLI's rewind and returns the message to the box. Linux and macOS with the CLI versions it was checked on (2.1.348 and 2.1.357); otherwise it says why and offers the terminal.
- Plan review: **Review plan** on a plan card (and on a plan in the chat, or `/plan` while the session plans) opens the whole plan in an editor tab. Select text, or move to a paragraph by keyboard, to comment on it; comments are kept per session and plan across reloads. **Send feedback** keeps planning and sends one message with each quoted excerpt, its comment and your general note, shown before and after sending. A plan is approved with the CLI's own choices (ask before edits, or auto mode). Where comments cannot be sent (no approval hook on the session), Familiar says so and offers the terminal.
- Watch all sessions: one button in the approvals popover (or **Familiar: Watch All Sessions**, or the setting `familiar.cards.watchAll`, off by default) adds a hook to your user-level Claude Code settings, so a permission request of any session on this computer can be answered in the chat panel while that session is open there. Your other settings and hooks stay, a copy of the file is saved first, and **Stop Watching All Sessions** removes exactly what was added. The button and the command do it at once and say which file changed, with **Undo** and **Show file**; turning the setting on asks first. The hook does nothing when Familiar is not there. It is refused when the editor runs from an AppImage mount, a temporary folder or a place another user can write. Linux and macOS.
- Chat panel: the reply being written appears line by line while the session works, and is replaced by the finished message when it lands. Familiar reads the session's screen with one more `claude attach` while the panel is visible; it types nothing and leaves the size of your terminals alone. Linux and macOS; setting `familiar.streaming.enabled` (on by default).
- Chat panel code blocks have a header with the language or file name and Copy, Wrap lines and Open in editor (an untitled document; nothing is run or written). Every line is shown, and the header of a long block stays in view while it scrolls. Syntax colours are Familiar's own for dark, light and high contrast themes. Paths and web addresses inside a block are links.
- Report Issue (the chat panel's session menu, the sidebar title menu, the command **Familiar: Report Issue** and a **Report** button next to errors): opens a prefilled GitHub issue with a fixed layout that you read and submit with your own account; nothing is sent by Familiar. Familiar keeps a short local list of the problems it saw (cause and effect only), redacts credentials and personal data from every text, and can save screenshots you black out yourself for you to drag into the issue. New setting `familiar.reportIssue.enabled` (on by default; off records nothing, deletes the list and hides everything about reporting).
- Up and Down in the chat panel's message box walk through the messages this chat has sent, as in a shell, newest first and all the way back to the first one (messages sent from the terminal or another device count, slash commands too). Up works on the first line of the text or in an empty box, Down on the last line; your unsent draft and its attachments come back when you step past the newest. It never waits for the host, works at key-repeat speed, and leaves the arrows to an open slash menu or mention list and to an IME composition.
- Chat panel header: an approvals button (a shield with a check, or with a slash) between the diff pill and the bookmark button shows whether Familiar watches the session's approval requests, with a dot for a session that is not watched (warning colour) or a request that waits (yellow), and a popover that says in one or two sentences what that means for you, with one button for the next step (turn on watching, open the settings, or open the session's terminal). It replaces the line above the message box that said approvals appear once you allow Familiar.
- The chat draws draw.io, Excalidraw, math, JSON, CSV and TSV tables, notebooks, ANSI colour, images and SVG besides Mermaid. Graphviz, HTML and scripts are shown as source and never run.

### Changed

- Chat panel: the views of `/rewind`, `/mcp`, `/hooks`, `/config`, `/permissions`, `/usage`, `/status`, `/help`, `/memory`, `/autocompact` and `/fast` are redesigned. Each has a title row with its own glyph and the command, a line that says what it shows, rows with an icon, a muted second line and chips: the scope of a setting (User, Project, Local), the transport of an MCP server and, for a project server, whether it is approved, rejected or not approved yet (read from your settings; whether a server is connected is known only to the CLI and is not shown). `/rewind` is a numbered timeline with the time of each message and the current point marked. Context use is a small meter, `/autocompact` and `/fast` are one row of choices with the saved one marked, a long list has a filter field, and the rows work with the arrow keys, Home, End, Enter and Esc. A view that takes a moment shows its frame at once; a view that fails says so in it. The rewind confirmation uses the same frame and shows its choices as rows to pick. The model picker marks the current model with a tint, a rail and an accent check and shows a tag such as Latest as a chip; the context card keeps its share on one line and a softer Compact now button.
- Chat panel layout: header, messages and message box share one 720 px reading column with the same edges; tool activity is small and muted so the answer stands out; headings, lists and paragraphs have more room; the header's git tags and change figures have no edges; on a narrow panel the folder name stays whole.
- Claude Code CLI 2.1.357 joins the tested versions: the reply shows while it is written, and the CLI is no longer reported as untested.
- The session menu labels: Attach to Terminal is now Open in Terminal (on by default; a setting you turned off stays off), Move to Folder is Change Directory, Restart on Current Version is Restart, Rename is Rename Session, Delete is Delete Session, Dismiss is Dismiss Background. Open in Familiar Panel is gone from the menu: Open (and a click on a row) does it.
- The add-folder button of the chat panel header is gone; Add Directory is in the session menu.
- Mermaid diagrams of every type the bundled library draws (gantt, pie, journey, timeline, git graph, quadrant, xy chart, state, class, ER and more) use one palette in dark, light and high-contrast themes: steel-blue fills, a bright blue border, neutral greys and a coral for today and critical items.
- A session that the Claude Code panel holds is not opened a second time (that would fork it): Open says "Open in the Claude Code panel, or close it there first". Its state label is now "In Claude Code panel"; a session with a tab in the Familiar panel is marked "Familiar panel: open in this window" in its tooltip and in its screen reader label.
- The command ids do not change; only where they show does.
- The approval hook of terminal sessions waits for an answer only when a Familiar tab for the session shows the request: the panel acknowledges it within moments, and without an acknowledgement in 2 seconds the hook lets the terminal (or a `claude -p` run) decide, so scripts are not held up for ten minutes.
- In the context popover Compact now sits beside the figures and is never disabled by a running turn: it waits in the queue and runs when the turn ends.
- Queued messages are the last content of the chat, below the working line and above the message box; a finished turn with background agents still running no longer holds them, and a message that cannot be confirmed comes back as a held item marked "Not confirmed".
- Chat panel: code blocks and the source view of a drawn format (table, diagram and the others) show every line and wrap by default, with a Wrap button; a preview has none and follows the width of its box.
- Chat panel: emails, letters, Markdown and prose in a fence are a document card with a rendered preview and the source on request. The reply, card and table Copy give formatted text (a real table, with TSV) that keeps headings, bold, lists and tables when pasted into a mail or a document; a menu beside each gives Markdown, plain text or CSV. Every Copy button shows a check mark, or says that it failed. The same buttons work inside a notebook shown in the preview panel.
- Chat panel: **Rewind** and **Copy** of your messages are at the left of the bubble, and the bubble reaches the right edge of the column.
- Chat panel: the permission-mode menu has compact rows with an icon, a name and one line each, sits above its button, and marks the current mode. On Linux and macOS every mode of the session can be picked: Familiar reads the session's screen before and after each Shift+Tab, and stops when the screen does not confirm it. The question before a switch stays. While a turn runs, a switch that would pass through a looser mode is refused.
- Chat panel: one popover is open at a time. It closes when focus moves (the message box included), when you type elsewhere, on Esc (without stopping the turn), on a press or scroll outside it and when the panel loses focus.
- Chat panel: the context ring is now a pie, a purple arc and a translucent wedge for the share of the context in use, over a faint ring. It stays purple at every level, as does the popover bar; from 80 % and 95 % the tooltip and the popover say in words that the context is filling up.
- The context ring shows at every level of use: `familiar.contextRing.threshold` now defaults to `0` (was `50`). A value you set yourself is kept.
- Chat panel inline code flows with the sentence: a long path wraps where it must and the text goes on after it, instead of standing as a block of its own. Its box is now a faint tint with no border.
- Chat panel code highlighting has no size limit (it stopped at 2,000 characters): a long block shows as plain text first and is coloured in pieces while on screen, without blocking the page.
- Chat panel links: a link now opens with Ctrl+click (Cmd+click on macOS, Alt or Option+click when `editor.multiCursorModifier` is `ctrlCmd`, as in the terminal) or Enter; a plain click does nothing. Only a path that exists is a link, a folder included.
- Chat panel colours: inline code, local paths (dotted underline) and web addresses (solid underline and arrow) each have their own colour in dark, light and high contrast themes; code blocks are highlighted with the same palette and use the inline code size.
- Chat panel Agents window: a modal in the middle of the panel, at most 560 wide and 70 % of its height, the list scrolling under a fixed header.
- Chat panel Agents window: one compact line per row. The state is the colour of the mark alone (the sidebar's colours; the word is in the tooltip), a background command has a shell icon instead of the word "shell", and finished agents and tasks are folded behind their counts, so the headings count what runs.
- Decisions popover: Undo and Seen are small icon buttons, a seen decision stays a normal row with a green check, "Show more" follows the ellipsis on the third line, and a search field finds by number, text or reason (case and accents ignored), highlights the words, opens a match hidden in the cut part and clears with Esc.
- Decisions: an Explain button on every decision and waiting question sends one message asking for a plain explanation before you decide; the row says "Asked" until the reply.
- Chat panel popovers: every text action (Undo, Seen, Show more and the others in Decisions, the task list, the side question and the Agents window) is a small button in the dialogs' style, and Show more sits under the text instead of over it.
- Chat panel popovers: History, Decisions, the task list and approvals are equally wide (at most 520, at most the panel minus 16) and sit under their buttons, 8 px inside the panel. The prompt cache lifetime popover is one two-part control with the current choice marked, and says when the choice is being saved, is saved, or why it was not.
- New session bullets (they replace the dot and ring): the colour is the status (purple idle, orange turning arc running, yellow needs input, green done, red killed, grey archived) and the shape says where the folder lies (open here, below, elsewhere) and whether the conversation was forked. A session open in the Claude Code panel shows its own status, with the fact in its tooltip; blue appears only as the needs-input dot of a chat panel tab, which now follows the session within a second. The needs-input notification is a warning, so its icon is yellow. The border of a pending permission, question or plan card is that yellow too, and sorting by status orders by these six states (needs input, killed, running, done, idle, archived). On the tab icon the dot sits at 5 o'clock. The colours `familiar.otherFolder`, `familiar.needsInput` and `familiar.failed` are no longer used.
- The session bullets sit a little further right in their box, so a group's indent guide no longer nearly touches them.
- The running arc turns over a faint full circle of the size and stroke of the outline bullets, so it no longer looks out of line with them.
- The chat panel's History button (now "Chat history") lists the messages of THIS chat instead of your sessions: with the search field empty it shows your own messages, newest first, with the time at the right (HH:mm today, then 5m, 3h, 2d) and a picture marker; typing searches your messages and the assistant's replies, ignoring case and accents, with a You or AI marker and the hit marked in a snippet. The search runs in the extension host over an index built from the end of the transcript, so it never blocks the chat and has no cap on results; the list follows the chat live. Choosing a message (click, or Enter) scrolls the chat to it, loading older parts of the transcript as needed, keeps it clear of the pinned prompt bar and highlights it for about 1.5 seconds (still, under reduced motion), marking the matched words inside a reply. Sessions are switched, renamed, archived and deleted from the sidebar or from the new command **Familiar: Switch Session…**, a quick pick with Rename, Archive and Delete buttons on each row.
- Compact Conversation is in the three-dot menu of a session, the context figure in the header opens the context popover, and a "Prompt is too long" row has its own Compact now button, so compacting does not need the context ring.

### Security

- The `@` list reads a symbolic link, and an added folder that is itself a link, only after following it without going to a network share. A project's settings add folders to it only in a trusted workspace that holds the session's folder, never a file system root, the home folder or a parent of the project, and at most 20 of them; one folder's reading stops at 100,000 entries.
- On Windows, a path in the text such as `~///host/share`, a share written as `\??\UNC\host\share`, or a folder the session moved to on a network share, could make the extension look at that share without a click, sending the user's credentials to its host. Every path is now checked again after it is resolved, and a network path is touched only when it lies inside one of your own folders on that share. The same holds for a repository's `.git` or `gitdir:`, for a symbolic link or junction, for `additionalDirectories` in a project's settings, and for a project's `.claude` folder or settings files that link to a share.
- An answer card sends no key unless the session's screen, read right before it, shows that very request's dialog with its option numbers. Verified on Claude Code CLI 2.1.348 and 2.1.357 (Linux); on any other version, on Windows and for other dialogs the card offers Open terminal instead.
- A file or folder whose path reads as a second `@` mention (whitespace followed by `@`, for example a crafted folder name in a cloned repository) is no longer attached, named or offered in the `@` menu, so a message cannot pull in another file of yours.
- Long or crafted text no longer freezes the extension host or the chat panel: the approval card's risk hints, the path links and the first line of a bookmark are read in linear time.
- A crafted reply no longer freezes the chat panel: a web address ending in thousands of `)`, plain text broken into many short pieces, many paragraphs and thousands of footnotes are read in linear time; a Markdown table whose header is far wider than its rows, and a formula whose matrix rows or macros would make millions of cells, are shown as their source with a note instead of being drawn.
- A side question (`/btw`) runs only for a session whose folder lies inside a trusted workspace folder; elsewhere the popup says why and starts nothing.
- A read-only session is refused by the extension itself, not only by the chat page.
- A message is no longer written into a permission prompt that opened after an older session listing had started: the read before a write now waits that listing out and reads again.
- Add Directory refuses a folder whose name holds invisible characters, which would have been removed on the way and have added another folder.
- What you approve is shown as written. A plan is drawn verbatim: no terminal colour, math, diagram or other format replaces its source, character references are not decoded, links and images show where they lead, and nothing (reference definitions, fence info strings, extra table cells, the marks of a glob or a path) is left out. Soft hyphens, tag characters, fillers, bidirectional and zero-width characters (and, in what you approve, the braille blank) show as visible tokens in tool rows, plans, question cards, card titles and the pages of a very large record. Only command output is coloured.

### Fixed

- Chat panel: `@` lists only the files and folders of the session's folder and of the folders added to it, not of the window's workspace. Each row has its glyph, its name and its short folder; files open in the editor and used last come first, dot files after the rest, typing matches fuzzily, and an empty result says so. The empty first row and the list of parent folders are gone.
- Mermaid diagrams no longer freeze the chat panel. Only a small plain one is drawn by itself (up to 50 lines and 3,000 characters, with no directive, front matter or node data, and not a gantt, packet or block diagram); any other shows its source and a **Draw diagram** button. YAML aliases, which would hang the panel, are refused by the loader inside the diagram library, and the block says so. A very large ANSI block shows its source until you ask for the preview, and control characters in a huge code block are drawn as visible tokens.
- Chat panel: the token count of the working line moves while the turn thinks or runs a tool, on any CLI version (Linux and macOS). Claude Code shows no count while the reply text streams and records one only when a block is finished, so the line holds the last figure then. A figure read from the screen is written as Claude Code writes it (`3.4k`).
- Chat panel: the effort level you choose stays. The slider can be dragged, and the chosen level shows as applying (or queued) until Claude Code is seen to take it; a level changed while a turn runs no longer snaps back to the old one, and the panel says that it applies from your next message. When it cannot be applied, the old level returns and a line says why.
- Chat panel: once a card is answered the focus goes to the message box, never to the next card, and a held key or the second click of a double click answers nothing, so no request is approved without being read.
- Chat panel: the selection toolbar (Copy, Quote, Side question), the copy menu and the inline file notice have a clearly visible edge in the message box's border colour, so they no longer blend into a table or code block under them.
- Chat panel: the conversation now fades out right at the message box. While the jump-to-latest button showed, a band of empty background sat between the last visible line and the box. The floating pinned message has a border in the message box's colour, which follows the box's focus and permission-mode colour.
- Chat panel: nothing stays above the message box but a request to answer. The mode note ("No approvals needed in this mode") and the answered requests are now in a popup of an **Approvals** button in the composer row, with a count of the answered requests you have not looked at.
- Continuing a stopped background session no longer makes a copy of it. Claude Code starts a copy under a new id when a session that has a background job is given a flag, and Familiar passed its name: the chat was not continued, the message was not sent and an empty "needs input" session was left in the list. No flag is passed to such a session now. If the CLI still copies, Familiar removes the empty copy it just made, says so, and a second Send starts no other one. Copies made by earlier builds stay until you dismiss them.
- The chat panel is lighter on a session with many agents: a tab no longer reads every sub-agent file again (on a 180-file, 840 MB session about 6 s of processor time for each new tab and 1,500 file reads a second while it was shown), the footer no longer waits for that first read, and a tab that is shown again draws its footer at once.
- An old session can be continued from the chat panel. A session whose job had finished or stopped, or that `claude agents` no longer lists, showed a dead Send button with no reason. Send now continues it in the background under the same id (`claude --resume <id> --bg`) and then writes your message; nothing starts until you send. Where it cannot, one line says why with one action (New chat, Move to Folder, Open setting, Manage trust). A session open in a terminal is never continued: its line says to exit it there.
- Opening a session is calm: while it loads or starts there is one thin progress bar under the header and one short line, nothing for a load under 150 ms, and the header and message box stay where they are. A large transcript shows its latest page before the whole file is indexed. A new session now shows its transcript as soon as it is started (it stayed on "Starting the session…" until the tab was switched), takes messages while it starts and sends them once, and a failed start or read keeps the tab with one sentence and Retry instead of closing it.
- Clicking a session that is open in the Claude Code panel no longer ends in a notice: it opens in the Familiar panel to read, with a banner above the composer. For a chat tab of this window, Continue here (or just Send) closes the tab and continues the session in the background.
- The chat panel feels instant when you press Send: the working line (verb and dots) and the Stop button show in the same frame as your message instead of up to 5 s later, and they follow the real turn (a listing of the CLI at each change of the transcript) instead of the views' 5 s poll. Typing a slash command or a shell line promises nothing.
- Sending is faster: the first byte goes to the session about 250 ms after the press instead of 535 ms (the attach reports when the CLI has started, with the fixed 400 ms wait kept as the fallback), and a message turns Sent the moment its record is in the transcript instead of up to 100 ms later.
- The transcript tail polls every 100 ms instead of 500 ms when the file watcher cannot be trusted (a remote or network file system, an exhausted watch limit).
- Selected text in the chat panel no longer blinks or loses its selection while the transcript updates: a row that holds the selection is patched in place, rows are no longer all re-inserted when one is added, the working line is not redrawn on every update, and the browser's own scroll anchoring no longer fights the list's.
- Pictures in the chat panel: a sent message shows its pictures as thumbnails (an image-only message no longer shows an empty "…" bubble with a chevron), and a pasted, dropped or picked picture shows a thumbnail in its chip at once, without waiting for the extension. The composer puts an `[Image #N]` token in the text at the caret, linked to the chip; deleting the token hides the chip, and a sent message shows the picture in place of its token. The page asks for the bytes only when it draws a picture, and keeps only a small thumbnail.
- Pasted and dropped files are no longer deleted when their message is sent, when the tab closes or when the extension starts: they stay for as long as their session exists, and files of sessions that are gone are removed after 30 days.
- Familiar's mark is now on the tab of every Familiar chat panel, on the project folder row in Projects that holds a session open in the Familiar panel, and the row of such a session says "Familiar" in its description (its state colour icon does not change).
- Chat panel: inline code is a little smaller than the text around it, whatever the screen's scaling: its letters and digits are never taller than the body's.
- Chat panel: the header of a code block no longer slides over its code near the pinned prompt, which cut wrapped lines and hid the scrollbar. Paths in code are underlined only under the pointer, with keyboard focus or while Ctrl or Cmd is held.
- Chat panel: a message that ends with a picture or a file is sent. It could stay unsent in the session's input box, because Enter picked the CLI's file completion for the last `@path`.
- Chat panel: tables, diagrams, data tables and display math start at the left edge with the text instead of being centred, and a table's copy button stands beside it without adding height.
- Chat panel `/` menu: it no longer stays empty when opened before its rows arrived, "Mention file from this project" shows its file list again, "Slash commands" lists every command (no cap) without touching the draft, and a typed `/filter` no longer stays in the box after a row runs.
- Typed `/model`, `/effort`, `/focus`, `/export` and `/tasks` open the panel's own control instead of a terminal screen.
- `/clear` is typed once and no longer reported as failed, and the first message after Stop is no longer swallowed by a command the CLI put back into its input box (`/compact`).
- Chat panel: what you chose or typed in a card, an unsent side question and an edit of a queued message survive switching away from the tab and back.
- Chat panel: Escape that closes the selection toolbar no longer stops the running turn.
- Chat panel: an open Agent row keeps its scroll position while the agent runs; the context popover, the Agents detail and the queue's Undo keep keyboard focus across updates.
- Chat panel: opening a table, a long prompt or a long output at the end of the chat no longer jumps to the bottom, and an opened table or prompt stays open.
- Chat panel: diffs and command lines are flat rows again, without a grey box behind each line or a shifted context line.
- Chat panel: a call that waits for permission reads as waiting, not as done.
- Chat panel: a tall approval card scrolls its request above the buttons, and a long folder is cut in the middle, with your home folder as `~`.
- Chat panel: the working and compacting lines keep the normal gap under the block above them.
- Chat panel: the time and Rewind of your message sit in one row under its bubble, the same place every time; the room is reserved, so nothing moves on hover and the time never reads as part of the message before it.
- Deleting or dismissing a session, from the sidebar, a group action, the chat panel or outside Visual Studio Code, closes its chat tab and the viewers opened from it; a dismiss you restore brings the tab back. The question says how many queued messages are discarded with the session.
- Changes made in a terminal or another window show within about a second.
- Background in your own groups mode lists the sessions directly while you have no group; Ungrouped appears only next to a group of yours.
- A pasted or attached picture of a message sent while the agent was working shows its thumbnail and opens again (it was a blank chip and "no longer in the session file"), also when several waiting messages were joined into one. The picture is read from its file: one in Familiar's attachment folder or the session's folder shows by itself, one elsewhere opens when clicked.
- Taking up an earlier message again (Up arrow, or pasting a copy of it) brings back its pictures and files as chips instead of showing `@path` lines, so sending it writes the same message; a file that is gone is marked and not sent. Up arrow and Copy now also include messages sent while the agent was working.
- A PDF or other file attached to a sent message shows as a chip with its name, not as an `@path` line: a click opens it, and a file that is gone says so.
- Old pasted and dropped files are deleted only when no session's transcript can show them; the clean-up at start no longer depends on the session list having loaded.
- Chat panel: short words such as `src/app` or `Q-D1` no longer carry wide gaps around them.
- Chat panel: CSV and TSV tables of up to 200 rows wrap to the box instead of scrolling sideways; all have centred headers and columns aligned by their content.
- Chat panel: a table wraps its long code, paths and addresses instead of scrolling sideways, and only scrolls when its columns cannot fit at all. It starts at the left with centred headers; numbers and amounts are right aligned, short values such as status, ids and dates are centred, and text stays left, unless the Markdown sets an alignment. The copy button no longer covers a header.
- Chat panel: Quote focuses the message box with the cursor on the line right below the quote, with no blank line between them.
- Chat panel: lines that start with `>` in your own messages are drawn as quote blocks (sent, waiting and pinned: accent bar, soft tint, three lines then "Show more"), with the text after them outside; copying still gives the `>`.
- After Reload Window, on New Session and on a slow or remote window the chat panel no longer flashes as a bare page (a large heading, plain buttons and a text box without style). Until its files are in, it shows one loading bar and one line and then appears once; if a file cannot be loaded it says so and offers Reload panel. A new session keeps saying "Starting the session…" until it is ready, and a tab whose new session was interrupted by a window reload offers Retry and keeps the messages typed for it.
- Chat panel: a permission request of a background sub-agent now gets a card, with the agent's name and the whole command; before, a session waiting on one showed nothing. When the request cannot be proven to be the only open one, the card has no answer button, says why and offers Open terminal.
- Chat panel: a sub-agent's waiting card is no longer removed when the main turn ends or another agent's tool finishes, and two agents asking for the same command each get a card.
- Chat panel: sending, stopping or answering from the panel no longer changes the size of your own terminals. Familiar attaches at the size the session has at that moment and lets go when that size changes; its own attaches to one session end together. Linux and macOS; on Windows the attach cannot be sized.
- Chat panel: a message no longer shows twice, briefly or for good: its waiting bubble is replaced by the message in the transcript in one step, and no longer depends on the delivery check seeing it.
- Chat panel: a background task's notification no longer makes a waiting or unsent message count as delivered and disappear. A slash or `!` command is matched by its own record.
- Chat panel: a turn that started during a second delivery attempt leaves the message Queued, not Sent.
- Chat panel: the view keeps following the reply when the working line appears, and output you unfolded no longer folds again while the agent works.
- Chat panel: inline code and file chips are no longer bold inside bold text, headings and table heads.
- Focus view is one setting for all chat tabs of a window: switching it in one applies to the others at once, and new and reloaded tabs follow it.
- Focus view stays closed: a running agent no longer shows its row under a collapsed group, and the switch is kept across a reload after the host updates the panel's saved state.
- Focus view no longer hides tool calls and thoughts: it collapses all of them. Each stays as its one-line header and can be opened, items that arrive while it is on arrive closed, and turning it off brings back what was open or closed before.
- The background task count of the composer, the Agents window and Claude Code's terminal now agree: tasks started by sub-agents, moved to the background after running a while, or watched with Monitor are counted, and one ended by TaskStop or with its stopped agent is no longer counted as running.
- Stopping or moving a session now sees the background commands its sub-agents started (it could end them without saying), and no longer refuses over a task that `TaskStop` or its stopped agent already ended.
- The terminal icon is no longer drawn clipped.
- Chat panel: the Open terminal button of a card did nothing; it now opens the session's terminal.
- Chat panel: a reply's Copy and Bookmark icons are no longer drawn over what follows (a tool group, a divider, the next message). The row has its own room, and the time of your message shows above its bubble.
- Chat panel: inline code no longer looks larger than the text around it; it is slightly smaller, with a lower box, also in the decisions popover and cards.

### Upgrade and rollback

- Sessions started from the Familiar panel get an approval hook for that one session (a file in Familiar's storage passed with `--settings`), so their requests show as cards. Approval cards for terminal sessions (`familiar.cards.terminalSessions`) and for requests no hook reported (`familiar.cards.keyAnswers`) are also on by default; one notice says so, once. Turn either off in Settings or from the approvals button in the panel header.
- To go back, install 1.0.1 with **Install Another Version…** in the Extensions view. Groups, archive marks and the trash stay readable. If you turned terminal approval cards on, run **Familiar: Stop Approval Cards in Terminals** first and open new terminals.

## [1.0.1] - 2026-12-22

### Fixed
- The chat panel no longer shrinks the layout of a session in your terminal or on another device. It attaches to a session only while it sends (a burst of messages shares one attach), and on Linux and macOS with a wide terminal, so it is never the smallest client; on Windows the attach is 80 columns wide for the length of a send.
- Send and Stop in the chat panel no longer wait on the CLI: the box is ready to type and send within 100 ms even when the session listing hangs, Stop writes Esc at once while a turn runs (Linux and macOS), and the approval-card folders and the session-folder checks no longer use blocking disk calls, so a slow disk or an unreachable folder cannot freeze Visual Studio Code.
- A message from the chat panel now reaches the CLI about 0.6 s sooner: the attach waits 400 ms for the CLI to draw its first frame instead of 1 s (measured: a paste written earlier than about 85 ms is lost, 100 ms and more were never lost in 20 trials each); a paste that is lost anyway is caught and written again, and is never shown as Sent. Send now and Take back act at once and no longer wait behind a send, and the typing path no longer takes a process snapshot or a synchronous folder check.
- Sending from the chat panel no longer waits on a slow or stuck CLI: the message shows as Sending at once and becomes Not sent, with Retry, when a step does not answer in time (a listing 3 s, opening the terminal 5 s, the whole send 20 s); Stop never waits behind a send; a send needs one listing of the sessions instead of two; and the program lookup of the CLI no longer scans PATH on every call, so an unreachable folder on PATH cannot freeze Visual Studio Code.
- A conversation that Claude Code continued in a new session after compacting it no longer shows twice under the same name: the old session is grey with the word "continued" in Projects, and its stopped background job is hidden from Background.
- A saved conversation whose recorded end state is an inherited object key (such as `constructor`) shows as saved instead of breaking its row.
- A chat open in a chat panel is listed once in Projects, in the Chat Panel group, instead of also in its folder; it returns to its folder when the panel closes.

### Changed
- **Remove from Background** is now **Dismiss** (**Remove All from Background** and **Remove All from Archived** are **Dismiss All**). The menus offer it only on a job that has ended: Stop and Kill end a running job, Dismiss clears an ended job from Background (the conversation stays in Projects), Delete moves the conversation to the trash.
- A session you just dismissed is not offered Dismiss again in Projects while its restore window is open.

52 commands and 13 settings in total (unchanged since 1.0.0).

## [1.0.0] - 2026-12-21

The first stable release. The code is that of [0.9.0](#090---2026-12-21---pre-release-release-candidate-1) (release candidate 1), now on the regular channel for everyone: every change since 0.1.7 is listed there. From 1.0 the public interface in [`docs/stability.md`](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/stability.md) is kept stable within 1.x, and only the latest 1.x release is supported.

- 52 commands and 13 settings in total (unchanged since 0.9.0).

## [0.9.0] - 2026-12-21 - pre-release: release candidate 1

Release candidate for 1.0, published on the Marketplace and Open VSX pre-release channel: only users who chose **Switch to Pre-Release Version** get it; everyone else stays on 0.1.7 until 1.0.0. Please report anything that looks wrong with **Familiar: Copy Diagnostics** attached ([known issues](https://github.com/vibeskoding/familiar-vscode/blob/main/docs/known-issues.md)).

### Changed

- The command **Delete Permanently…** is now **Delete…** (same command id), and its question no longer says "permanently": a deleted session's files move to Familiar's trash, and **Restore Deleted Session…** brings them back. The question now says so.
- Rows in **Background** and **Archived** show the colour of their state, also for sessions of other folders (before, those rows were purple or orange by folder).
- Every view title shows at most five icons: **Refresh**, **Open Agent View** and **Settings** moved to the `...` menu.
- Familiar never opens a second process on a chat that already runs in a terminal or in a window it cannot identify: **Open**, **Retry in Chat Panel** and **Attach to Terminal** show the terminal of this window that runs it, or a notice when there is none.
- When Claude Code's data cannot be read with certainty, Familiar does not act on its own: a background job is given to `claude rm` only when its state file says it shares the folder (`bgIsolation: "none"`; an older job without the key stays in Background), and a session whose background tasks cannot be read is not stopped by a click, Move, Stop All or Rename. **Stop**, **Kill** and **Stop and open in panel** still work and name what they end.

### Added

- **Familiar: Copy Diagnostics** copies a short report for bug reports to the clipboard: versions, operating system, Familiar's settings (the CLI path only as set or unset), session counts per state and the last error class. It holds no title, path, session id or job id; `docs/privacy.md` lists every line.
- Familiar checks the Claude Code CLI version once per activation (and when `familiar.claudePath` changes) and tells you once per version when it is not one Familiar was tested with. It never refuses to run.
- Familiar warns once when it cannot record this window for other windows, so their chats may not be recognised.
- 52 commands and 13 settings in total.
- README: screenshots, a "Supported platforms" table (Linux verified by a person; macOS and Windows by CI, including the real Claude Code CLI), the Claude Code CLI versions Familiar is tested with (2.1.348 and 2.1.353), and an optional platform test report for macOS and Windows users.
- `docs/stability.md`: what counts as Familiar's public interface (command ids, settings, views, colours, context keys), the deprecation rule and how stored data may change; a test pins every public id.
- `docs/known-issues.md`, `SUPPORT.md` support tiers, and the release reviews of 0.1.1 to 0.1.5 in `reviews/`.

### Fixed

- Search and refresh no longer hold up Visual Studio Code on large histories: on 10,000 transcripts the longest pause fell from about 400 ms to about 40 ms during a search and from about 130 ms to about 16 ms during a refresh, and a common-word search takes about 1.7 s instead of 5.5 s. One transcript that cannot be read no longer fails the whole search.
- A blocked `/cd` job fails the move and is left as it is, instead of being stopped and removed.
- A failed or timed-out move no longer leaves a background job behind for a saved session; a job that waits for you or is busy is left as it is, and the message says so.
- Rename no longer renames a session whose job did not stop.
- Move, Move All and Rename check every running job of a conversation before they stop them (Rename also stops any other idle job of that conversation, needs a fresh listing, and refuses while a terminal or another window's chat runs on it): with two jobs on one conversation, an idle one next to a working one is now a busy session (before, only the first listed job was checked and the working one was interrupted without a question).
- The views redraw only when a row changed, not on every poll (an idle list about once a minute, when the age labels move): a click, for example on an inline Delete, no longer loses its row when it lands during a redraw, which opened the "Session" picker or said "Actual command not found".
- When Familiar cannot read the process list (a timeout on Windows), it no longer stops a background session, closes a chat tab or removes a session from Background on the strength of "open in no chat panel".
- Opening a session in the chat panel works on its own job when another window resumed it too.
- A waiting row shows its open question even when the job file says "working".
- Accessibility: stopped sessions say "stopped", search results and hits have complete names, a sub-folder is no longer announced as "other folder", and the needs-input bullet meets 3:1 contrast in the light themes.
- Invisible characters are removed from displayed text and refused in move targets; transcript reads no longer follow links or block on a pipe; one request that cannot be deleted no longer drops the others.

### Internal

- A reproducible performance benchmark (`tools/bench`) and `docs/performance.md`.
- An accessibility review of the four views (`reviews/2026-12-21-accessibility.md`).
- Recorded Claude Code 2.1.348 data shapes as synthetic fixtures, with contract tests that remove or rename every field Familiar reads and require a degraded row, never a crash or a destructive default.
- CI runs Familiar's session listing against the real Claude Code CLI on Linux, macOS and Windows on every change (pinned 2.1.353), and weekly against the newest CLI in a separate workflow.
- CI runs the end-to-end suite on VS Code 1.94.0, the lowest version Familiar supports.
- Release workflow: publishes only a commit whose CI on `main` is green, supports the Marketplace and Open VSX pre-release channel (a CHANGELOG heading marker), guards the step from the last release candidate to 1.0.0, uses no Actions cache, and can be rehearsed with a manual dry run that never publishes.
- Flaky tests fixed (waits bounded by the slowest runner, Windows folder removal retried), and `tools/flake/rerun.js` reruns a test file N times.
- `SECURITY.md` supports only the latest release.

## [0.1.7] - 2026-12-21

### Added

- **A "continue" prompt after Stop and open in panel.** When Familiar had to stop a session that was working, or had background tasks running, because you chose **Stop and open in panel**, the chat panel opens with a message already typed in the prompt box ("Familiar (VS Code extension): this session was stopped so it could open in the chat panel while it was working. Continue where you left off."). It is pre-filled, not sent: press Enter to resume the interrupted step. Idle sessions, saved sessions, Retry in Chat Panel of a session that is not running, and the hand-off after a move open without a prompt. It uses the `prompt` parameter of the panel's documented open URL.
- A release preflight (`npm run preflight`) runs in CI and before every publish: README images and badges, the disclaimer, data disclosures and display name are checked against the live Marketplace before anything is tagged.
- 51 commands and 13 settings in total (unchanged).

## [0.1.6] - 2026-12-21

### Fixed

- The Marketplace display name is **Familiar** again. The Marketplace refused to publish 0.1.5 under "Familiar for Visual Studio Code" because other "<name> for Visual Studio Code" extensions exist; the README still introduces it as Familiar for Visual Studio Code. 0.1.6 is the first published version with everything listed under 0.1.5.
- 51 commands and 13 settings in total (unchanged).

## [0.1.5] - 2026-12-21

Tagged but not published: the Marketplace refused its display name (see 0.1.6).

### Added

- **Inline buttons on every session row**, in Projects, Background, Archived and Search, shown while the mouse is over the row, in this order: **Stop**, **Kill**, **Delete**. A running background job (also a running archived one) has all three; a stopped job, a saved conversation and an archived session have **Delete** only, since there is no process to stop. Stop and Kill act at once, as before; Delete asks once. A session open in a chat panel keeps the panel menu and has no buttons: stopping, killing or deleting a conversation that is open in a chat tab would break or fork it.
- **Inline buttons on parent rows**: **Delete All Sessions…** on every folder group (Background and Archived), Projects folder and custom group, plus **Stop All Sessions** and **Kill All Sessions…** while a session below runs. A custom group of Background now has Stop All, Kill All and Delete All (also in its right-click menu), and so does an Archived folder group that holds a running session. The Chat Panel group and the matched sentences under a search result have none.
- The commands have icons: Stop and Stop All `$(debug-stop)`, Kill and Kill All `$(circle-slash)`, Delete and Delete All `$(trash)`.

### Changed

- The Marketplace name is now **Familiar for Visual Studio Code** (the form Microsoft's brand guidelines ask for), and the README says what it is: a companion to the Claude Code extension, the VS Code side of Familiar, whose main app is for mobile. The README is short and written for first-time users; the full reference moved to `docs/guide.md`.
- **Delete Permanently…** on a session that runs only as background jobs is one step: the question **Stop and delete "<title>" permanently?** shows the plan (and what stopping ends when the session is working or has background tasks), and its one button, **Stop and Delete**, cancels a waiting Remove, stops the job, waits until it has ended, lists and plans again, and deletes. Nothing is stopped before the button is pressed; if the session still runs afterwards, a new job of it appeared, or the plan holds something you were not shown, it deletes nothing and says why. A session open in a chat panel, a terminal or another window is still refused. **Delete All Sessions…** does the same for the running jobs of a group: one question says how many are stopped first and names the busy ones; sessions in a chat panel, a terminal or another window are skipped and counted. Delete refuses a session that Familiar is opening or moving at that moment, holds the session lock from the stop until the files have moved (a background start in another window waits for it; opening the chat in another window does not take that lock yet), and checks for a running process again, from a fresh listing, right before the files move; Delete All shows a progress notification while it stops jobs.
- Rows of Archived and custom groups of Background have a context value ending in `.running` while a session runs, so Stop, Kill and Stop All match them; Delete Permanently, Stop and Kill are also in the right-click menu of an archived row. **Unarchive** is the first inline button of an archived row.
- A new face for the familiar: a round black cat with soft ears and big round phosphor eyes, each with one catch-light, in front of an orange harvest moon with craters. The Marketplace icon, the activity-bar mark, the Chat Panel marks and the social preview share it.
- 51 commands and 13 settings in total (unchanged).

### Fixed

- A chat-panel process that holds no conversation (no transcript and no tab, for example one the Claude Code extension starts when a window opens) no longer shows in Background and under **Chat Panel**. It offered no way to stop or remove it, since panel rows have the panel menu only. A new chat now shows up there once its first message is sent.

## [0.1.4] - 2026-12-19

### Added

- End-to-end tests that run Familiar in a real VS Code window (a fake `claude` CLI and a synthetic Claude folder, never your sessions), with a CI job on Linux, macOS and Windows; see `docs/testing-e2e.md`.

### Changed

- **Open** on a session of a folder that is not open in this window asks once, in one notification with three buttons: **Open Its Project** (primary: its folder's window resumes it), **Move to This Project** (moves it here, then opens it in the chat panel) and **Attach to Terminal**. Closing the notification, or no answer within 60 seconds, does nothing. **Retry in Chat Panel** asks the same way.
- **Move to This Project**, **Move to Folder…**, **Move All** and drag and drop only move a session; they no longer open it. Projects and Background refresh once after the moves.
- **Remove from Background** acts at once, without a question: the row leaves Background and a notification offers **Restore** for 60 seconds; `claude rm` runs only when that time is over, so Restore is a full undo. A removal still waiting survives Reload Window (only the window that made it offers Restore again), and using the session in Familiar meanwhile cancels it in every window. Just before `claude rm` runs, a fresh check of what `claude agents` lists keeps the session when it is open in a chat panel or its job runs as another live process (a terminal outside Familiar is not seen); a removal overdue by more than 60 seconds at the next start is not run, the row is shown again and a notice says so. One window runs `claude rm`, from your home folder. Remove All from Background still asks once.
- **Background** also lists the sessions that are open in a chat panel, in this window or another, with the panel's state and menu (Open, Send to Background, Rename, Copy); Stop, Kill, Attach, Remove, Move and Delete stay hidden on them. The "moved from Background to the chat panel" notice appears only when the move stopped background tasks.
- The prompt that continues a session whose chat tab closed mid-step (`familiar.continueOnClose`) now says it comes from Familiar: "Familiar (VS Code extension): the chat tab closed while you were working, so this session now runs in the background. Continue where you left off."
- Every folder, Chat Panel and group of Projects, Background and Archived starts collapsed, also after **Reload Window**; search results start expanded, as before. Expand All works as before.
- 51 commands and 13 settings in total (unchanged).

### Fixed

- Background agents and shell commands started by an earlier process of a session no longer count as still running (they ended with that process): opening a session after Send to Background or a move no longer warns about them and keeps it in a terminal.
- The original of a chat that was rewound or forked in the chat panel shows as grey **rewound** instead of a second, red **failed** row.
- A conversation stopped with Esc shows **interrupted**, not **failed**.
- Familiar's own tidy-ups no longer give `claude rm` a background job that has a worktree of its own, or whose state Familiar cannot read, because Familiar cannot tell whether deleting that worktree is safe (`claude rm` removes a worktree Claude created for the job when that is safe and keeps it when it has uncommitted changes, per the Claude Code docs, read 2026-12-19): a move (the session's old jobs and the job the move started), opening a background session in the chat panel, and Rename of a saved session. Such a job stays in Background and Familiar says so; Remove from Background stays the explicit way to remove it. Delete, Move, the hand-off and Rename share one check.

## [0.1.3] - 2026-12-19

### Changed

- **Stop**, **Kill** and **Restart on Current Version** of a single session act at once, without a confirmation: choosing them is the decision, and the conversation is kept. Stop All and Kill All on a folder still ask once.
- 51 commands and 13 settings in total (unchanged).

## [0.1.2] - 2026-12-19

### Added

- **Batch actions on a Projects folder**: Stop All Sessions, Kill All Sessions…, Archive All Sessions, Remove All from Background, Delete All Sessions… and the new Move All to Folder… act on the sessions of the folder and of the folders below it. Delete All Sessions… says in its question that the folder and its files stay; only the conversations move to Familiar's trash.
- **Move All to Folder…** on every folder group and Projects folder: pick any folder, confirm once, move every session there with `/cd`.
- `ask`, the new default of `familiar.otherFolderOpen`: a click on a session of another folder starts nothing and shows a notification with **Move to This Project** and **Move to Folder…** (it hides after a few seconds and stays under the bell). `currentWindow` keeps the old behaviour (a terminal tab) and offers the same two moves.
- `familiar.move.addPreviousFolder` (off by default, user settings only): after a move, the previous folder is added to `permissions.additionalDirectories` in the target's `.claude/settings.local.json`, so the session keeps access to its files.
- **Copy Title** and **Copy Directory** on every session row (Copy Directory also on folder rows: the real path, not the alias).
- In a window with one folder, Background and Archived show that folder's sessions at the top without a folder row; their batch actions are in the section's `…` menu under **This Project's Sessions**.
- 51 commands and 13 settings in total.

### Changed

- Familiar never opens a modal (operating-system) dialog: every question, including the confirmations of Delete, Kill, Stop, Restart, Remove and Move, is a VS Code notification with one action button; its details are part of the message.
- **Move to This Window's Folder** is now **Move to This Project** (and **Move All to This Project**); **Open in Chat Panel (retry)** is now **Retry in Chat Panel** and shows only for a session the chat panel refused.
- The **Open in Chat** group of Projects is now **Chat Panel**, with Familiar's mark in orange.
- Parent rows (folder groups, Projects folders, Chat Panel, custom groups) show `· <count>`; the folder path moved to the tooltip.
- Order in two levels: folders keep a fixed order (this window's first, then by name) and only sessions follow **Sort Sessions…**. In Background and Archived this project's sessions come first, above the folder rows; in Projects the sub-folders come first and the folder's own sessions after them (so they never read as part of the Chat Panel group). Before, Background ordered its folder groups by the sort.
- Tooltips use the hover's own font and size: one `Key: value` line per field instead of a monospace code block, and the folder path as plain text. Familiar wraps every tooltip line itself at 60 cells (a CJK character or an emoji counts two; a path breaks after a separator, a run without spaces anywhere, never inside an emoji, a flag or an accented letter; a line starting with `=`, `<` or `|` is escaped so it stays text), a title takes at most two lines, a field three, a sentence four (an error six), and a cut ends in an ellipsis: a long value can no longer make a tooltip wide or tall.
- The prompt that continues a session whose chat tab closed mid-step is now just `continue`.

### Fixed

- A session whose folder was renamed or deleted was reported as "Claude Code CLI not found" when it was opened or moved: starting the CLI in a folder that does not exist fails with the same error code as a missing program. A missing folder is now its own error. Opening such a session offers to move it (one notification), and the move recreates the old folder empty for Claude Code's `/cd`, then removes it again (only while it is still empty). Moves out of missing folders run one at a time, so no move removes a folder another one still uses. A path that is a file now, a network path, or one with nothing below the root of the file system (a drive that is not mounted) is never recreated. Stop, Remove and the other job commands of such a session run from the home folder, and closing the chat of such a session says the folder is missing.
- Delete Permanently runs `claude rm` only for a job whose state says it has no worktree of its own (`claude rm` deletes that worktree); for any other job, or one whose state cannot be read, the job folder goes to the trash with the conversation and no folder is deleted.

## [0.1.1] - 2026-12-19

### Added

- **Move to This Window's Folder** (`familiar.moveHere`), **Move to Folder…** (`familiar.moveToFolder`: this window's folders, the folders of your other sessions, or Browse…) and **drag and drop** of session rows onto a folder (Projects, Background, Archived) or onto a session row of that folder, with multi-select. The move is Claude Code's own `/cd`: Familiar stops a running process after you confirm, runs `claude --resume <id> --bg -- "/cd <folder>"` in the session's folder, waits until the session is listed in the new folder and returns a saved session to a saved conversation. It refuses sessions open in a chat panel, tells you when a folder needs trust approval, and never edits a transcript. A drop asks once (count, source folders, target), skips and counts what cannot move, runs at most four at a time and refreshes once. In custom grouping a drop on a group assigns the group.
- `move` as a third value of `familiar.otherFolderOpen`: a click on another folder's session moves it here, after a one-time confirmation that names both folders. The default stays `currentWindow`.
- **Background and Archived grouped by folder** (the new default): the folder of this window first, then the others, ordered by the view's sort; a group shows its count and its parent folder; a session below the root shows its sub-folder; the group without a folder is last. The setting `familiar.background.groupBy` (`folder` or `custom`) and a button in the Background title switch to your own groups; people who already had groups keep them (a one-time migration sets `custom` for them).
- **Rename Alias…** and **Reset Alias** on a folder group or a Projects folder: a label of your own (one line, at most 60 characters), shared by every window; the path stays in the description and the tooltip.
- **Batch actions on a folder group**: Stop All Sessions, Kill All Sessions…, Archive All Sessions, Unarchive All Sessions, Remove All from Background / Archived, Delete All Sessions… and Move All to This Window's Folder. Each applies to the sessions it makes sense for, skips the rest with a count, asks once when destructive, runs at most four calls at a time and refreshes once.
- A notice, once per transition, when Claude Code itself moves a session from Background into a chat panel (`"<name>" moved from Background to the chat panel of this window`, or `another window`). Hand-offs made by Familiar in this window are not announced (another window's are, until 0.1.2).
- Tidy tooltips for every row, as untrusted Markdown: a bold title and an aligned block (State, Folder, Session id, Job id, Process, Last active, Started, Prompt, Summary; empty fields left out), and for folders the alias or name, the real path and the sessions per state.
- Accessibility: every session and folder row has a label for screen readers, a session that needs input or failed says so in words, and a loading row shows before the first listing.
- 48 commands and 12 settings in total.

### Fixed

- Two copies of the extension reacting to the same chat-tab close could start the same conversation twice in the background. Starting a background session now takes a per-session lock shared by all processes (`familiar-locks-<user id>/<session id>` in the operating system's temp folder, replaced after 60 seconds), released when the start settles.
- A background job that the listing shows as working or blocked, but without a process id, now counts as running (it is not started a second time, is stopped before a move, and is never archived by age).
- The folder of a move is checked before it goes into `/cd <folder>` for every entry point (this window's folder, Move to Folder…, drop, Move All): it must be an absolute path to an existing real directory without control, bidirectional-override or line-separator characters, and its real path (symlinks resolved) is what `/cd` gets, so a crafted folder name cannot add text to the prompt.
- Every title, folder name, alias and summary shown in a row, a tooltip, a dialog or a notification is cleaned of control characters and bidi overrides, and cannot form a Markdown link.
- On Windows, two windows could in rare cases both act on the same cross-window request (for example "open this session here"), because a rename can succeed twice there. A request is now claimed by creating its claim marker exclusively, so exactly one window acts on it.
- After a window reload, chats that were open are no longer moved to Background when `familiar.keepOnClose` is off.
- A job the list shows as working or waiting without a process id is no longer opened in the chat panel while alive: the hand-off, Rename and the duplicate-row logic treat it as running, and Kill All counts it as skipped. The check before a stop looks at every row of the session.
- After a move, the job `/cd` leaves running is stopped (and waited for) before the chat panel opens the session or the job is removed.
- An archive mark that the use of its session has cleared is deleted instead of piling up.
- Every notification and dialog goes through one function that cleans titles, folder names, paths and CLI messages (control and bidi characters, Markdown link syntax); a test fails if any code shows a message another way.
- Transcript reads (the background-work check and the title and state scans) open only regular files, without blocking and without following links, so a FIFO planted in a project folder cannot hang a thread.
- Move to This Window's Folder opens the session in the chat panel again: the job Claude Code's `/cd` leaves is listed working but idle, and the no-kill guard now treats exactly that job (created by Familiar's own `/cd`, status idle or missing, no pending background tasks) as stoppable. Every other working job keeps the guard.
- Two quick clicks on a session of another folder no longer start two background jobs: starting one is guarded in the window and across windows.
- Two chats with the same title are told apart by their session id where it is known: closing one still continues it, a new tab is not mistaken for a running background session of that title, and opening a background session never closes another chat's tab.
- Opening a background session looks at a fresh listing before anything is stopped, so a session Claude Code has just taken into its panel is left alone.
- Two stopped jobs of one conversation show as one row (the most recent); two running jobs get distinct row ids; a job the list shows as busy or waiting counts as running even without a `state`.
- `familiar.archiveAfterDays` below 0 or not a number no longer archives everything (it means never), and closing one tab no longer waits for other open chats before continuing it in Background.
- A session archived by hand and used again (its transcript is newer than the mark) comes back from Archived.
- Remove from Background on a conversation with several jobs shows the count in its one confirmation and removes every job.
- When the chat panel takes a session's URL but never shows the chat, the row stays in Background and a notice says so; a session of another folder that opens in a terminal now says why and offers **Move to This Window's Folder**.
- No flow of Familiar ends work in flight any more: a session that is working, or whose transcript tail (last 4 MiB) shows background agents or shell commands still running, is not stopped by opening it in the chat panel (it attaches in a terminal; "Stop and open in panel" is the explicit way), is skipped and counted by Move and Stop All, is named in the confirmation of Stop, Kill, Kill All, Restart and Delete's Stop button, and Rename waits for it; the notice that Claude Code took a session into a panel says how many background tasks that stopped.

### Changed

- The default archive age is now 14 days: a background session without a running process that was idle longer moves to Archived. Set `familiar.archiveAfterDays` to `90` to keep the old behaviour; `0` still means never.
- Background and Archived are grouped by folder by default instead of by your own groups (see above to switch back). New Group… switches to custom groups first.
- Every flow that ends a background job's process for a hand-off (open in the chat panel, move, Stop All, delete, rename) goes through one `stopJob` function.
- The message of **Open in Chat Panel (retry)** for a session of another folder points to **Move to This Window's Folder**.

## [0.1.0] - 2026-12-19

First public release. Familiar evolved from a private prototype.

### Added

- Activity-bar sidebar with four sections: **Projects** (with an **Open in Chat** group), **Background**, **Search** and **Archived**.
- Saved conversations listed natively from Claude Code's local transcripts. A title is the last custom title, else the AI title, else the first prompt; last activity is the transcript file time.
- Bullet colours for state and a full dot or ring for process state, with two theme colours, `familiar.otherFolder` and `familiar.failed`.
- Background sessions that survive closing a chat tab (`familiar.keepOnClose`, `familiar.continueOnClose`, `familiar.autoHandoff`).
- Groups for background sessions, archive and unarchive, and automatic archiving (`familiar.archiveAfterDays`).
- Full-text search over titles and transcripts, with up to 5 matching sentences per session.
- **Delete Permanently…** refuses while the session's process runs anywhere, shows its plan, then moves the conversation's files (transcript, session folder, job folder, session environment, file history, tasks) to `trash/familiar-<UTC stamp>/` in Claude Code's config folder with a `manifest.json`.
- **Restore Deleted Session…** (`familiar.restoreDeleted`) brings a deleted session back.
- `familiar.searchIndexMaxMB` (default 64, 8 to 1024) caps the memory of the search index.
- A friendly message when the `claude` CLI is missing.
- A getting-started walkthrough.
- 34 commands and 11 settings in total.

### Changed

- Saved conversations no longer need an external tool; they are read directly.
- Memory is bounded, and nothing runs while the views are hidden except a cheap badge poll (`familiar.hiddenPollSeconds`).
- **Kill** first checks that the process id still belongs to the session.

### Security

- No telemetry and no network calls of its own.
- Restricted Mode: listing, search and opening in the chat panel work; commands that start a terminal or run the CLI in the workspace folder are disabled.
- Virtual workspaces are not supported.

[Unreleased]: https://github.com/vibeskoding/familiar-vscode/compare/v2.4.0...HEAD
[2.4.0]: https://github.com/vibeskoding/familiar-vscode/compare/v2.3.0...v2.4.0
[2.3.0]: https://github.com/vibeskoding/familiar-vscode/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/vibeskoding/familiar-vscode/compare/v2.1.2...v2.2.0
[2.1.2]: https://github.com/vibeskoding/familiar-vscode/compare/v2.1.1...v2.1.2
[2.1.1]: https://github.com/vibeskoding/familiar-vscode/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/vibeskoding/familiar-vscode/compare/v2.0.1...v2.1.0
[2.0.1]: https://github.com/vibeskoding/familiar-vscode/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/vibeskoding/familiar-vscode/compare/v1.0.1...v2.0.0
[1.0.1]: https://github.com/vibeskoding/familiar-vscode/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/vibeskoding/familiar-vscode/compare/v0.9.0...v1.0.0
[0.9.0]: https://github.com/vibeskoding/familiar-vscode/compare/v0.1.7...v0.9.0
[0.1.7]: https://github.com/vibeskoding/familiar-vscode/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/vibeskoding/familiar-vscode/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/vibeskoding/familiar-vscode/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/vibeskoding/familiar-vscode/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/vibeskoding/familiar-vscode/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/vibeskoding/familiar-vscode/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/vibeskoding/familiar-vscode/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/vibeskoding/familiar-vscode/releases/tag/v0.1.0
