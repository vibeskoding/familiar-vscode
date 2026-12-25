# Problem report format (version 1)

The format of a Familiar problem report, shared by the Visual Studio Code extension and the mobile app. The reference
code is `src/core/report.js`, `src/core/redact.js` and `src/core/issue-catalogue.js`; the vectors both platforms test
against are `test/fixtures/report-vectors.json`.

## Principles
- Nothing is sent by the app. The user submits a prefilled GitHub page with their own account.
- A report holds cause and effect only, chosen from the closed catalogue below. No message text, title, path or payload.
- The app writes the layout; user text never changes it. Every text is redacted, whoever wrote it.
- With reporting off, nothing is recorded, the log is deleted and nothing about reporting is shown.

## Issue
Form: `.github/ISSUE_TEMPLATE/bug_report.yml` of `vibeskoding/familiar-vscode`, label `bug` (set by the form).
`feature:<id>` is added by `.github/workflows/issue-labels.yml` from the Feature field, because a `labels` query
parameter gives a 404 to a user without the right to label.

Title: `[<feature label>] <cause> → <effect>`; with no recorded problem, `Reported by the user → No failure was recorded`.

Link: `https://github.com/vibeskoding/familiar-vscode/issues/new` with `template=bug_report.yml`, `title`, `feature`
(the label) and one parameter per section, named by its id. GitHub documents prefilling by field id; prefilling a
dropdown is not documented (not verified here).

| # | Field id | Heading | Content | When empty |
|---|---|---|---|---|
| 1 | `summary` | Summary | The fingerprint line, then a table: Feature, Severity, Code, First seen (UTC), Count | cells read `Not provided` |
| 2 | `cause` | Cause | Catalogue cause, plus `while the session was working` or `... waiting for an answer` | `Reported by the user` |
| 3 | `effect` | Effect | Catalogue effect, plus `(<error code>)` and `at <file:line> < ...` of the app's own files (no function name, no other file) | `No failure was recorded` |
| 4 | `expected` | Expected | The feature's fixed sentence | never empty |
| 5 | `steps` | Steps to reproduce | The last 8 catalogued actions before the problem, numbered | `Not provided` |
| 6 | `notes` | User notes | The user's text in a `text` code fence one backtick longer than the longest run inside | `Not provided` |
| 7 | `environment` | Environment | Table `Item / Value`; cells escape `\\ | < > ` * _ [ ]` and break `@` | `Not provided` |
| 8 | `attachments` | Attachments | One unticked item per file to drag into the issue | `Not provided` |

The clipboard text and the preview are the same sections as `### <Heading>` blocks, in this order.

## Length limit
`6000` characters for the whole link. GitHub documents that a longer address answers `414 URI Too Long` and gives no
number (https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue, read
2026-12-22). Own test on 2026-12-22, read-only requests to a public repository's `issues/new?body=...`, no issue
created: 4000 and 6000 characters answered 302 (to the sign-in page), 7000 and 8000 answered 500, 8200 and more 414.

When the link would be longer: the whole report goes on the clipboard, and the link carries only the title, feature,
`summary` and, in `cause`, "The report is too long for a link. It is on your clipboard: replace this line by pasting it here."

## Attachments
A link cannot upload a file. Screenshots are added by the user (pick, paste or drop; never captured), can be blacked
out, are re-encoded as PNG (which drops the file's metadata) and saved as `screenshot-<n>.png` with
`familiar-diagnostics.md` in one folder, which the app opens; the user drags the files into the issue. Images are not
redacted automatically: each one says "Check before attaching". Nothing is attached by the app itself. The mobile app may use its share sheet for the same files.

## Fingerprint
`reportFingerprint(featureId, code)` returns `<!-- familiar-report v=1 feature=<id> code=<code> -->`. An unknown
feature reads `other`; a code that does not match `^[a-z][a-zA-Z.-]{0,60}$` reads `none`. Two reports with the same
line are the same problem. A change of the rule raises `v`.

## Redaction
`redactReport(text, context, extra)` is pure. `context` is `{ home, user, host }`. A class is
`{ id, rules(context) }` returning `[pattern, mark]` pairs; classes run in the order below. `extra` ones run after the
secret rules (before `base64-run`), so hiding a word can never remove the name a secret rule needs.

Matching is on a folded form: default-ignorable code points removed, then Unicode NFKC (of the text and of `context`).
Every class runs over every form: the text as it is, and the folded form with terminal sequences, controls and
ignorables each removed or turned into a space, in all eight combinations. A text with percent-encoded
control bytes (`%00`, `%1B`, `%C2%85`; not tab or newline) is read eight more times with those treated as controls; they
stay in the text that is shown. Every rule is also tried
at each place where something was removed, as if the text started there. In every form the user and host
names and IPv4 addresses are also read with such a place as a boundary at either end, and an address may carry a port
after a dot (`10.20.30.40.22` becomes `[ip].22`). An address after a word and a dot (`ver.10.20.30.40`) is taken out too. `short-token` and `wrapped-token` run by themselves, the
others as one chain in order; whatever any run takes out is taken out, so a normalisation can only add redaction. A look-alike keeps its own character when its NFKC form would add a space.
When no rule takes anything out, the text keeps its own characters (emoji joiners, typography); terminal sequences and
controls always go.

| # | Class | Takes out | Mark |
|---|---|---|---|
| 0 | `plain-text` | First: ANSI OSC, CSI and charset sequences and C0/C1 controls but tab and newline go (CR LF becomes LF), invisible characters inside a word go, full-width `:` `=` become plain, non-breaking and repeated spaces around `:` `=` become one | |
| 1 | `private-key` | `-----BEGIN ... KEY-----` blocks, also cut off | `[redacted]` |
| 1a | `short-token` | `gh?_` (4 characters or more), `tskey-`, `do?_v1_`; in a pass of its own | `[redacted]` |
| 1b | `wrapped-token` | A `gh?_` or `sk-ant-` token broken by spaces or line breaks (pieces together 8 characters or more); a JWT broken at a dot | `[redacted]` |
| 2 | `auth-header` | The rest of the line after `Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie`, `X-Api-Key` and `:` `=` `%3A` `%3D`, also inside escaped JSON | `[redacted]` |
| 3 | `bearer` | The value after `Bearer` or `Basic` (8 characters or more) | `[redacted]` |
| 4 | `url-credentials` | Everything between `scheme://` and the last `@` of the run | `[redacted]@` |
| 5 | `webhook` | The path of Slack, Discord and Telegram bot addresses | `[redacted]` |
| 2c | `secret-families` | PHP `define()` of a secret name, XML secret elements (`<wsse:Password>`, `<client-secret>`, CDATA), `requirepass`, `masterauth`, Redis `AUTH`, `psk`, `PreSharedKey`, `mosquitto_* -P`, `sqlcmd -P`, `mongo* -p`, `-storepass` `-keypass`, `vault login`, `net use` with a share | `[redacted]` |
| 3a | `secret-commands` | `user:pass@tcp(`, `user/pass@DB`, SQL `IDENTIFIED BY` and `set password to`, `curl -uuser:`, `az login -p`, `htpasswd -b`, `ldapsearch -w`, `-U user%`, `--passphrase`, `echo ... \| sudo -S`, a value after `name=` on the next line, `aws_secret_access_key value` | `[redacted]` |
| 4a | `secret-forms` | netrc, `redis-cli -a`, `zip -P`, `--pass`, `-p<value>`, `TOKEN value`, `value=` beside a key-like name, `?code=` `?key=`, a YAML list under `secrets:`, the value on the next line, Indonesian "passwordnya" / "kata sandi saya", `.pgpass`, URL-encoded JSON | `[redacted]` |
| 5a | `secret-shapes` | PuTTY and SSH2 key bodies, `<password>`-like elements, indented block or next-line values, "password is ...", table cells, `sshpass`/`docker login -p`, `auth` `sessionid` `signingKey` `accountKey` `sig` `otp` `pin` `sandi` values, `user:password@host` | `[redacted]` |
| 6 | `named-secret` | The rest of the line after a name holding password, pwd, secret, token, api key, access key, private key, client secret, credential, `pw`, or ending `_key` `_auth` `_pat` `_pw`; after `--password` and the like; the password of `curl -u` and `mysql -p` | `[redacted]` |
| 7 | `known-token` | `sk-`, `gh?_`, `github_pat_`, `glpat-`, `npm_`, `ovsx*_`, `xox?-`, `AKIA`, `ASIA`, `AIza`, `ya29.`, `SG.`, `sk_live_` and the like, `whsec_`, `AGE-SECRET-KEY-1` | `[redacted]` |
| 7a | `jwt` | Three base64url parts starting `eyJ` | `[redacted]` |
| 8 | `base64-run` | 28 or more base64 characters, slashes included, holding a digit and both cases | `[redacted]` |
| 9 | `remote` | `user@host:path` of a git or copy remote | `[remote]` |
| 10 | `email` | Email addresses, also with `%40` and non-ASCII letters | `[email]` |
| 10a | `number` | 13 to 19 digits (cards, national ids), international and Indonesian phone numbers | `[number]` `[phone]` |
| 10b | `identifier` | MAC addresses, tax numbers (NPWP form), `(0xx)` landlines | `[mac]` `[number]` `[phone]` |
| 11 | `ipv4` | Dotted quads, not three-part versions | `[ip]` |
| 12 | `ipv6` | Full and `::` forms, with a zone | `[ip]` |
| 13 | `project-dir` | The CLI's project folder name (`-home-name-work-app`) | `[project]` |
| 14 | `own-home` | This device's home folder, both slash forms | `~` |
| 15 | `own-host` | This device's host name, full and short (3 characters or more) | `[host]` |
| 16 | `own-user` | This device's user name as a whole word (3 characters or more) | `[user]` |
| 17 | `any-home` | `/home/x`, `/Users/x`, `C:\\Users\\x`, names with spaces when a separator follows | `~` |
| 17a | `abs-path` | Any other absolute path of three parts or more (not a URL's) | `[path]` |
| 17b | `private-path` | UNC shares, and everything below `~` | `[path]` `~/[path]` |
| 18 | `long-run` | 28 or more key characters holding letters and digits, or 32 or more holding a letter | `[redacted]` |

Every class also reads the text without its accents and other combining marks (an accent, a strike-through), so a mark inside a
token does not end it; accented text with nothing to take out stays as it was written.

True positives and false positives are the `redact` and `keep` lists of `test/fixtures/report-vectors.json`.
The order of work is allow-list first: every field the app gathers is a catalogue text or a value checked against a closed
shape, so no log or error text reaches a report. Redaction is the second layer, over what the user typed or edited.

## What the user confirms
The dialog says next to the button that the issue is PUBLIC.
The dialog shows the exact title and body. Submit stays off until the preview matches the form and the user ticks
"I checked the preview and the images"; any change takes the tick back. The host sends only what it last previewed, and only with the confirmation set.

Kept on purpose: counts after `tokens`, `auth: <words>`, `~/.claude/settings.json` and `CLAUDE.md`.

Known limits (why the confirmation exists): a secret written as plain prose in other words, a value with no name, no
known shape and under 28 characters, the second half of a wrapped token of another kind, look-alike letters of another script, names of other servers and
people, internal host names and URLs, paths of two parts, paths that contain spaces, and everything inside a screenshot. This is not "never leaks": the confirmation is the last guard. Every rule is bounded, so the pass is linear in the text.

Mobile adds, as `extra` classes (proposals, to be written with vectors on the mobile side): SSH host and user of each
saved connection (literal names from the app's own store), key fingerprints (`SHA256:<43 base64>` and MD5 colon form),
remote absolute paths, push tokens (FCM, APNs) and the computer name.

## Local log
At most 40 entries, at most 7 days, one per (code, state, error code) with a count and a first-seen time; a repeat within 60 s is not counted again. Stored as
codes; checked field by field when read.

## Catalogue
| Code | Feature | Severity | Cause | Effect |
|---|---|---|---|---|
| `notice.error` | other | error | An action in Familiar | An error notification was shown |
| `notice.warning` | other | warning | An action in Familiar | A warning notification was shown |
| `delete.failed` | manage | error | Delete a session | The delete failed |
| `delete.refused` | manage | warning | Delete a session | The delete was refused |
| `running.check` | manage | error | Check whether a session is running | The check failed |
| `restore.failed` | manage | error | Restore a deleted session | The restore failed |
| `move.failed` | manage | error | Move a session to another folder | The move failed |
| `move.settings` | manage | warning | Move a session to another folder | The previous folder was not added to the project settings |
| `rename.failed` | manage | error | Rename a session | The rename failed |
| `open.folder` | open | error | Open a session | Its folder is not available |
| `open.failed` | open | error | Open a session | The session did not open |
| `open.terminal` | background | error | Open a session in a terminal | The terminal did not open |
| `background.keep` | background | error | Keep or stop a session in the background | It was not kept or stopped |
| `background.dismiss` | background | error | Dismiss a background session | It was not dismissed |
| `background.id` | background | error | Act on a background session | The session has no valid background id |
| `cli.command` | settings | error | A Claude Code CLI command | The command failed |
| `cli.missing` | settings | error | Familiar started a Claude Code CLI call | The CLI was not found |
| `window.record` | settings | warning | Familiar recorded this window | The record failed |
| `panel.load` | open | error | Load a chat tab | The tab did not load |
| `panel.limit` | open | warning | Open another chat tab | The tab limit was reached |
| `panel.action` | transcript | error | An action in the chat panel | The action failed |
| `diff.open` | diffs | error | Open the changes of a session | The diff did not open |
| `link.refused` | transcript | warning | Click a link in the chat | The link was not opened |
| `cli.failed` | settings | error | Familiar called the Claude Code CLI | The call failed |
| `cli.timeout` | settings | error | Familiar called the Claude Code CLI | No answer in time |
| `send.failed` | composer | error | Send clicked | The message was not delivered |
| `send.unconfirmed` | composer | error | Send clicked | Delivery was not confirmed in time |
| `start.failed` | open | error | A new chat was started | The session did not start |
| `transcript.failed` | transcript | error | The transcript was read | It could not be shown |
| `load.stuck` | transcript | error | A session was opened | Still loading after 30 s |
| `card.failed` | approvals | error | A card was answered | The answer was not sent or not confirmed |
| `sq.failed` | side-question | error | A side question was asked | No answer came back |
| `diagram.failed` | transcript | warning | A diagram was drawn | It could not be drawn |
| `page.error` | transcript | error | The chat panel page was running | An unexpected error was thrown in the page |
| `page.rejection` | transcript | error | The chat panel page was running | A background step of the page failed |
| `host.rejection` | other | error | Familiar was running | A background step of the extension failed |
| `connect.lost` (phone only) | connection | warning | Connected to a computer | The connection was lost |
| `connect.hostKey` (phone only) | connection | error | Connect to a computer | The identity of the computer changed and the connection was blocked |
| `tap.noEffect` (phone only) | other | warning | A button was tapped | Nothing happened |
| `app.crash` (phone only) | other | error | Familiar was running | It closed unexpectedly |

Every composer note key `cmp.note.*` and `cmp.autocompact.failed.*` of `src/core/composer-copy.js` is also a code:
feature `composer`, severity `error`, cause `A message box action`, effect the note's own fixed text.

The phone app (`familiar-mobile`, `main` 614eacd) logs the entries marked "phone only" and, with the same words as above,
`send.failed`, `send.unconfirmed`, `start.failed`, `transcript.failed`, `load.stuck`, `card.failed`, `sq.failed` and
`diagram.failed`. To a cause it adds the same `while the session was ...` words, and to an effect one of the phone's error
codes: `(timeout)`, `(refused)`, `(offline)`, `(closed)`, `(auth)` or `(notFound)`. Its reports open the issue page of
`vibeskoding/familiar-mobile`, with the same layout.

## Features
| Id | Label | Expected |
|---|---|---|
| `sessions` | Session list and sidebar | The sidebar lists every session with its current state. |
| `search` | Search | Search finds the sessions that hold the words. |
| `open` | Opening a session or starting a chat | The session opens in a chat tab, or a new chat starts. |
| `composer` | Message box and sending | The message is delivered to the session, or the reason it cannot be is shown. |
| `transcript` | Chat transcript | The conversation is shown completely and stays up to date. |
| `approvals` | Approvals, questions and plans | The answer chosen on a card reaches the session. |
| `agents` | Agents pane | The pane shows the background agents and their state. |
| `decisions` | Decisions | The questions and decisions of a session are listed and can be answered. |
| `side-question` | Side question (/btw) | The side question is answered without touching the session. |
| `bookmarks` | Bookmarks | A bookmark is kept and opens its place in the conversation. |
| `history` | History | The History list shows the sessions and opens the chosen one. |
| `diffs` | Diffs and file changes | The changes of the session open as a diff. |
| `background` | Background sessions and terminal | A background session keeps running and can be stopped, opened or dismissed. |
| `manage` | Move, rename, delete and restore | The session is changed as asked, or nothing changes and the reason is shown. |
| `settings` | Settings, startup and Claude Code CLI | Familiar starts and the Claude Code CLI answers. |
| `connection` (phone only) | Connection to a computer | The phone connects to the computer and stays connected. |
| `files` (phone only) | Files and previews | The file opens and shows its content. |
| `terminal` (phone only) | Terminal | The terminal shows the session and takes input. |
| `notifications` (phone only) | Notifications | A session that needs you notifies the phone. |
| `updates` (phone only) | App updates | A newer version is found and installed. |
| `other` | Something else | The action does what its label says. |

## Actions
| Code | Step text |
|---|---|
| `ready` | Opened or showed a chat tab |
| `composer.send` | Clicked Send |
| `composer.compact` | Asked to compact the conversation |
| `composer.command` | Chose a command from the command menu |
| `composer.attach` | Added an attachment |
| `composer.terminal` | Asked for the terminal step |
| `composer.focusView` | Switched Focus view |
| `composer.focusSaved` | Restored Focus view |
| `chat.new` | Started a new chat |
| `history.open` | Opened History |
| `history.choose` | Chose a session in History |
| `bookmarks.toggle` | Opened or closed Bookmarks |
| `diff.open` | Opened the changes |
| `transcript.openDiff` | Opened the diff of one edit |
| `transcript.retry` | Clicked Retry |
| `transcript.rewind` | Chose Rewind |
| `transcript.open` | Opened a large entry |
| `transcript.link` | Clicked a link |
| `file.open` | Clicked a file path |
| `menu.run` | Chose an item of the session menu |
| `dirs.open` | Opened Manage Directory |
| `addDir.pick` | Chose Add Directory |
| `session.takeover` | Chose Continue here |
| `card.answer` | Answered a card |
| `card.retry` | Retried a card |
| `card.approvals` | Opened the approvals |
| `sq.ask` | Asked a side question |
| `diagram.open` | Expanded a diagram |

A command of the extension is the code `command:familiar.<name>`, read "Ran the command familiar.<name>".

The phone logs `composer.send`, `chat.new` and `card.answer` with the same words, and `session.open` (phone only), read
"Opened a session".
