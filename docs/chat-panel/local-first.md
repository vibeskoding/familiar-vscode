# Local first: the chat panel's copy on the client, and messages that outlive their page

Status: built on `feat/local-first`, 2026-12-27. The rules are those of Familiar's mobile app (its local-first design, DEC-285 to DEC-288); what differs is in the last section.

With Remote-SSH the extension host runs beside the session files and the page is drawn on the machine the user sits at. Everything the panel shows crosses the connection, and a hidden tab keeps no page ([D-1](../chat-panel-decisions.md)), so every switch of a tab brought the whole chat again.

## Measured

Visual Studio Code 1.151.1 and its own server through a proxy that adds 54 ms of round trip; "lossy" also holds back 8% of the segments for 254 ms. A chat of 600 items (1.4 MB), fake CLI. "Shown" is from the command to the text of the chat on screen. Bytes are of the messages, before compression; the page's HTML is apart.

| | Before | Now | Before, lossy | Now, lossy |
|---|---|---|---|---|
| Tab switch back, nothing new | 411 ms, 121,612 B | **296 ms**, 6,111 B | 869 ms | **639 ms** |
| Closed and opened again | 475 ms, 159,247 B | **352 ms**, 8,240 B | 990 ms | **605 ms** |
| First open ever | 625 ms, 159,964 B | 590 ms, 102,679 B | 1,341 ms | 1,344 ms |
| Reload Window, messages of the chat | 160,069 B | 8,345 B |  |  |
| A turn of 12 tool calls and a reply | 277,006 B out, 24 messages in | **31,449 B**, 2 in | | |
| 30 s idle | 0 B | 0 B | | |

One run each, on a machine other jobs were using, so differences under about 50 ms say nothing. In the two rows on top the text now stands before the host has answered (0 round trips of the chat, 1 before). What is left is the page itself: Visual Studio Code asks the host about each of its 18 scripts and styles at every load, which takes about 150 ms of the 296, and about 400 ms when a segment is lost (10 loads each).

A message against a dead line, in the same setup, counted in what the session's terminal received:

| Case | Typed | What the user sees |
|---|---|---|
| Sent while the line is frozen, which then comes back | once | Its bubble at once |
| Sent while the line is frozen, the editor killed 200 ms later | once, by itself, when the chat is opened again | Its bubble at once |
| The same with a shell line (`!`) | never | Not sent, with a button |
| Editor killed 20, 60, 1,600 and 3,000 ms after Enter | once each | |
| Editor killed 700 ms after Enter, after the claim and before the first key | never | Not confirmed, with a button |

| Where the client can keep something (same setup) | Result |
|---|---|
| IndexedDB, `localStorage` of the webview origin | One store for every tab, window and folder of the client; both outlive Reload Window, quit and start |
| The editor killed 300 ms after a write | `localStorage` lost it, IndexedDB kept it (strict and relaxed) |
| IndexedDB: open and read; strict write; a chat of 180 KB; 50 MB | 3 ms; 0.8 ms; 0.3 ms read and 3.9 ms write; 71 ms and 90 ms |
| `setState` | Sent to the host when a tab is revived, so nothing large may lie there |

## The copy of a chat

| Rule | How |
|---|---|
| Shown at once | A script in the head of the page opens the store before the stylesheets are asked for (`client-store.js`); the transcript draws the copy before it says `ready` (`chat-copy.js`). 0 round trips to the text |
| Only what is new | `ready` names what the page holds by hashes of the content. From then on `chat-wire.js` on the host leaves out an item or fact the page has, sends of a tool group only the fields and rows that changed, and of a reply being written only the new words |
| Never wrong | A hash is of what is shown, not of a place in the file: a rewritten, rewound or shortened transcript cannot leave an old item standing. Rows that did not change are not drawn again, and the reader's place stays |
| Never pretends | A copy never says that the session works, waits or has agents, and what is clicked on an item waits until the host has confirmed the list. After 1 s without the host a line under the chat says from when it is |
| No secrets | An item in which a credential is recognised (every class marked `credential` in `redact.js`), or a sign-in file that was read or written, goes without a hash, and the page stores only what has one (`copy-privacy.js`). Each text is read as it is and without colours, controls and invisible characters. A token that was split over lines, encoded or has no known shape passes, as in the mobile app |
| Bounded | The newest 200 items and what is on screen, at most 4 MiB a chat and 500 MiB in all, the longest unused go first. Copies of deleted sessions go, asked at most once an hour; one in the trash stays |
| Written | At most once a second while the chat changes, one transaction. A new version of Familiar starts without copies |

## A sent message

```mermaid
stateDiagram-v2
  [*] --> Stored: Enter
  Stored --> Claimed: the host is about to type
  Stored --> Waiting: page gone, never typed
  Waiting --> Claimed: plain, under 24 h, session free
  Waiting --> NotSent: command, older, or a file is gone
  NotSent --> Claimed: click
  Claimed --> Delivered: in the transcript
  Claimed --> NotConfirmed: not found
  NotConfirmed --> Claimed: click
  Delivered --> [*]
```

- **Stored** in the client's IndexedDB, strictly, before the host hears of it (`composer-outbox.js`). A store that does not answer in 500 ms holds nothing back. A message with a credential is sent without being stored, and the box says that it would not outlive the tab. A message whose chat nobody opens for 30 days goes; the claims live a day longer.
- What counts as a command is judged on the text as it is typed: a control character in front hides none.
- **Claimed** by its id alone, whatever session it is for, in a folder all windows of the host share, before the first key (`auto-compact-claims.js`). So the host can say of any message whether it may have been typed. Without a claim it was not; with one it is only looked for in the transcript, never typed again by itself. A tab revived without a session id has no transcript to look in: the message reads Not confirmed.
- A claim ends as **done** when the message is delivered (a command too), answered by the panel, or taken out by the user: no page brings it back after that. A message that was turned away while its tab was hidden is not done: it stays as Not sent.
- A tab can go on with another session (`/clear`, also from another client). Its page is then renewed as soon as it is hidden, and each message carries the name of the chat it was sent in: one of another chat is never typed here, it reads Not confirmed.
- The next page of the chat hands over what an earlier one left (`outbox.back`), and the host settles each (`panel-outbox.js`). A page that still lives in another window holds a Web Lock, and its messages are left to it.
- **One bubble a message.** Each record of the transcript takes the sent messages it holds, once and for good, from one ledger per session (`delivery-match.js`): only a record that stands in the file after the send counts, and among those the text decides, the oldest message first and one that was called Not sent last. A message typed behind text that a stop had put back into the CLI's box is in the record of both. Every message that carries items to the page names the bubbles those items replace (`settled`), and `ready` names what the page still shows of an earlier one (`sent`), so its first list does too.
- What goes by itself goes through the held queue: one per turn, in order, never while a card or a dialog is open or another window has the session. No other client is blocked and no terminal is resized.
- Answers to cards and changes of the mode are not messages: they are never stored or repeated.

## What differs from the mobile app

| Mobile | Here | Why |
|---|---|---|
| Keeps the raw lines of the file and compares its last 4 KiB (a mark) | Keeps the finished items and compares hashes of them | The host stands beside the file and reads it in milliseconds; only the way to the page is slow. A hash also sees a change further up, which the mark does not |
| Sealed with a key of the phone | Plain, in the user's profile folder | A webview has no key store. The transcripts lie in plain beside it on a local machine. **Clear Saved Chats on This Device** empties the copies (only a page can, so with no chat open they go when the next one opens); messages that are not sent yet stay, and it says so |
| Opens chats offline, also after a kill | Needs the host for the page itself | Visual Studio Code takes a webview's page and scripts from the extension host. A page that is open stays readable while the line is down |
| Fetches other chats ahead | Only chats that were opened | Unasked traffic on a slow line |
| Session list from the phone | Not built | The sidebar is Visual Studio Code's own tree, drawn from the host: it can hold no copy on the client. The host lists a few hundred sessions in under 0.1 s ([performance](../performance.md)) |
| Sends what is left when the app runs | When a tab of that chat is next shown | Only a page can read the client's store |
| Attachments wait with the message | A file that was not yet with the host is gone: the message reads Not sent and names it | The page may hold only the name |
