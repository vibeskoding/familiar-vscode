# Launch kit

For maintainers. Launch copy for Familiar 2.5.3. Not shipped in the extension package.

> Familiar is an independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic PBC.

## 1. Marketplace text

### Short description (limit 200 characters; recount before use)

The `package.json` `description` is the source:

```
Works with Claude Code: open any session in Familiar's own chat panel, close the tab and it keeps working. Search, organise and restore every session from one sidebar. Unofficial, no telemetry.
```

### Long description

The Marketplace renders `README.md`. If a separate text is needed:

```
Every Claude Code session, one sidebar. Open it, chat with it, close the tab, and the work goes on.

- A chat panel of its own: any session opens in the window you are in, whatever its folder
- Projects, Background, Archived and Search in one place, with a colour for each state
- Permission modes and approval cards in the chat, Fork, and one key to the session's terminal
- Search inside transcripts, group, archive, and a delete that moves files to a trash you can restore from
- Works locally and over Remote-SSH and WSL on Linux, macOS and Windows
- Free, MIT, no telemetry, no network calls of its own

Requires Visual Studio Code 1.94 or newer and the Claude Code CLI with background sessions. Familiar starts your installed claude CLI; that CLI sends session content to Anthropic or your configured provider under your own account. The official Claude Code extension is optional.

Familiar is an independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic PBC.
```

### Tags

Use exactly the `keywords` of `package.json`. The keywords include `claude`, `claude code` and `claude-code` so that a search for Claude can find Familiar (owner, 2026-12-23; this replaces compliance review decision J1, which had dropped the bare `claude`). The Marketplace allows at most 30 keywords.

## 2. Demo GIF storyboard (about 25 s, 1280x720)

| # | Seconds | Shot | Caption |
|---|---|---|---|
| 1 | 0-3 | Sidebar open, Projects shows two conversations | "Every session in one place" |
| 2 | 3-8 | New Session in the Familiar panel, type a task that takes a while | "Start a task" |
| 3 | 8-12 | Close the Familiar tab | "Close the tab" |
| 4 | 12-17 | Background shows the session with a full orange dot; a yellow one needs input | "It keeps working" |
| 5 | 17-21 | Search: two words, results with sentences | "Find anything" |
| 6 | 21-25 | Click the session, it opens in the Familiar panel | "Pick it up again" |

Record with a clean profile, no private paths or prompts. Keep the GIF under 5 MB.

## 3. Screenshot shot list

The README pictures are made by `node tools/screenshots/capture.js` from synthetic data (after `npm run build`):

| # | Name | Shows | Theme |
|---|---|---|---|
| 1 | sidebar | Background with every status icon, and the buttons of a row | Dark |
| 2 | chat-panel | A reply with a diagram, a code block and a table | Dark |
| 3 | approval-card | A request to edit a file | Dark |
| 4 | plan-card | A plan with its answers | Dark |
| 5 | chat-panel-light | The same chat as 2 | Light |

Use https URLs or relative paths in the README. No SVG except badges.

## 4. Posts

Every post: say it is free and open source, disclose you are the author, lead with the benefit, link the repo and the Marketplace page. No upvote requests, no referral links, no sponsor links in the body.

### Rules read before writing

| Venue | Source | Read | Status |
|---|---|---|---|
| r/vscode | https://www.reddit.com/r/vscode/about/rules/ | 2026-12-19 | **Could not be read** (the fetch was blocked). Third-party summaries only (https://rankhog.com/subreddits/vscode, https://www.threadotter.com/subreddit-rules/vscode): no blanket ban on self-promotion; the post must be genuinely about Visual Studio Code and show effort; one summary mentions a rule against low-effort or AI-made extensions. **[UNVERIFIED]** Check the live rules before posting. |
| r/ClaudeAI | https://www.reddit.com/r/ClaudeAI/about/rules/ | 2026-12-19 | **Could not be read.** Third-party summaries only (https://agentagency.si/subreddits/r/claudeai): showcases should be free to try, explain how Claude helped, use minimal promotional language and no referral links; karma thresholds differ by source (50 or 100); a megathread exists for new accounts; feed showcase posts have been removed by moderators (https://github.com/yongjip/mergetrain/issues/42). **[UNVERIFIED]** Check the live rules before posting. |
| Hacker News | https://news.ycombinator.com/showhn.html | 2026-12-19 | Read. Show HN is for something people can try, your own work, you answer questions, no landing pages, no recruiting votes, title starts with "Show HN". |

### X (one post, under 280 characters)

```
Familiar 2.5: a free Visual Studio Code extension with a chat panel for every Claude Code session. Close the tab, it keeps working. Approve, fork, search. No telemetry. MIT. <MARKETPLACE_URL> (unofficial, not affiliated with Anthropic)
```

### LinkedIn

```
Familiar 2.5 is out: every Claude Code session in one Visual Studio Code sidebar, with its own chat panel.

Open any session in the window you are in, chat with it, close the tab and it keeps working. Pick the permission mode, approve requests, fork a conversation. Search inside transcripts, group and archive, and delete into a trash you can restore from.

Free and open source (MIT). No telemetry, no network calls of its own; it reads Claude Code's local files and runs your local claude CLI.

Marketplace: <MARKETPLACE_URL>
Source: https://github.com/vibeskoding/familiar-vscode

Familiar is an independent, unofficial extension, not affiliated with Anthropic. Feedback and issues welcome.
```

### Reddit r/vscode

Title: `I made a free extension that puts all your AI agent sessions in one sidebar (open source)`

```
Hi r/vscode. I'm the author. [OWNER: one honest sentence on why you built it.]

If you use Claude Code, Familiar gives you one sidebar for all sessions (Projects, Background, Archived, search over titles and transcripts) and a chat panel that opens any of them without opening another window. Close the tab and the session keeps running.

Technical bits: plain JavaScript, workspace extension kind so it works over Remote-SSH and WSL, limited support for Restricted Mode, and a cap setting for the search index memory. No telemetry, no network calls of its own.

Free, MIT: https://github.com/vibeskoding/familiar-vscode
Marketplace: <MARKETPLACE_URL>

It needs the Claude Code CLI, and it is unofficial and not affiliated with Anthropic. Happy to answer questions and take bug reports.
```

Post only after reading the live rules, as a normal text post, and take part in other threads first.

### Reddit r/ClaudeAI

Title: `Showcase: Familiar, a free sidebar and chat panel for all your Claude Code sessions`

```
I'm the author, it's free and open source (MIT), no paid tier, no referral links.

Familiar lists the Claude Code sessions of every folder and window in one place, opens any of them in its own chat panel, and keeps them running when you close that tab. Search covers titles, prompts and replies; delete moves files to a trash with a restore command.

How Claude helped: [OWNER: say truthfully whether and how Claude Code was used to build it, what worked, what did not.]

Try it: <MARKETPLACE_URL> / https://github.com/vibeskoding/familiar-vscode
It works with the Claude Code CLI (background sessions). Unofficial, not affiliated with Anthropic. Privacy: no telemetry, no network calls of its own; the CLI you run talks to Anthropic under your account as usual.
Feedback welcome, especially from Windows and Remote-SSH users.
```

If the account is under the karma threshold or the rules say so, use the showcase megathread instead.

### Show HN

Title: `Show HN: Familiar – one sidebar and chat panel for your Claude Code sessions`

```
Hi HN, I'm the author. Familiar is a free MIT-licensed Visual Studio Code extension.

It lists the Claude Code sessions of every folder, opens any of them in its own chat panel, keeps them running when the tab closes, searches transcripts, and moves deleted sessions to a trash folder with a manifest so they can be restored.

How it works: it polls `claude agents --json --all`, reads ~/.claude/projects/*.jsonl for saved conversations and ~/.claude/jobs/*/state.json for summaries (undocumented, so rows degrade gracefully), and runs the local claude CLI. No telemetry, no network calls of its own.

Limits: needs the Claude Code CLI with background sessions; not for virtual workspaces; macOS and Windows are verified by CI, not yet by a person.

Repo: https://github.com/vibeskoding/familiar-vscode
Unofficial and not affiliated with Anthropic. I'll be here to answer questions.
```

Do not ask friends to upvote. HN requires that people can try it without registration; the Marketplace install and the repo meet that.

### dev.to article outline

Title: "One sidebar for all my AI coding sessions"

1. The problem: sessions scattered across folders, windows and terminals.
2. How Claude Code background sessions work (`claude --bg`, `claude agents`).
3. Design: a sidebar and a panel over files and the CLI; no server of its own.
4. Hard parts: never forking a conversation, which process belongs to which window, checking a process id before Kill, bounded memory.
5. Safe delete: plan first, move not erase, manifest, restore.
6. Privacy stance and what the CLI still sends.
7. The mobile app in development, and how to help.
8. Disclaimer and links.

### 60-second video script

| Time | Visual | Voice-over |
|---|---|---|
| 0-8 | Several windows and terminals | "Your sessions are everywhere. Which one needs you?" |
| 8-18 | Familiar sidebar opens | "Familiar puts them in one place. Free, for Visual Studio Code." |
| 18-30 | Open a session, send a message, close the tab | "Chat with any of them. Close the tab and it keeps working." |
| 30-40 | Yellow bullet; notice with Open | "When a background session needs you, you get a notice." |
| 40-48 | Search | "Search every session by title or transcript." |
| 48-54 | Delete question, then Restore | "Delete moves files to a trash you can restore from." |
| 54-60 | End card with name and URL | "No telemetry, MIT. Search Familiar in the Marketplace. Unofficial, not affiliated with Anthropic." |

## 5. Replying about issue #75723

Read on 2026-12-19: https://github.com/anthropics/claude-code/issues/75723 ("VS Code extension: view/attach to background agents so conversations survive window close") was closed as not planned by the stale bot on 2026-09-21 and locked on 2026-11-21. It has no human comments and cannot take a comment.

Guidance:

- Do not open a new issue just to advertise Familiar.
- Engage only where a thread is open and Familiar genuinely answers the question.
- Disclose that you are the author, be brief, do not repeat it across threads.

Short draft for such a thread:

```
Disclosure: I'm the author. If it helps, I built a free, open source extension, Familiar, on top of `claude --bg` / `claude agents`: a sidebar lists your sessions and its chat panel reopens them; closing that tab leaves the session running. It's unofficial and has no telemetry. https://github.com/vibeskoding/familiar-vscode, happy to take feedback there.
```

## 6. Post-launch checklist

| Day | Item | Done |
|---|---|---|
| 0 | Verify the Marketplace page, the Open VSX page and the GitHub Release (release steps: CONTRIBUTING.md, "Releasing") | [ ] |
| 1 | Install from the Marketplace on a clean profile and run the getting-started tutorial | [ ] |
| 1 | Post X and LinkedIn; record the GIF | [ ] |
| 2-3 | Read live Reddit rules; post r/vscode and r/ClaudeAI (or the megathread); Show HN when you can answer for several hours | [ ] |
| 7 | Triage issues and Q&A; publish the dev.to article | [ ] |
| 14 | Review install counts and feedback | [ ] |
| 30 | Retrospective: issues closed, installs, top requests; update the roadmap | [ ] |
| later | Move GitHub Sponsors to the vibeskoding org once Vibeskoding is a registered company (PT Perorangan); then update `.github/FUNDING.yml` (`github:`) and the `sponsor` field in `package.json` | [ ] |

Link to anthropics/claude-code threads only as in section 5.

## 7. Follow-up: Verified publisher badge

Target date: **2027-06-19**, six months after the first publish (adjust to the real first-publish date).

Eligibility (source https://code.visualstudio.com/api/working-with-extensions/publishing-extension, read 2026-12-19): the publisher has had an extension on the Marketplace for at least 6 months, and the domain's registration is at least 6 months old. The page also says the site must use HTTPS and answer a HEAD request with 200, and subdomains do not qualify.

Steps:

1. Open Marketplace publisher management and choose the `vibeskoding` publisher.
2. Open **Details**.
3. Enter Verified domain `https://vibeskoding.com`.
4. Select **Save**, then **Verify**.
5. Add the TXT record the dialog shows at the DNS host (vibeskoding.com uses Cloudflare DNS).
6. Select **Verify** in the dialog.
7. The Marketplace team reviews within 5 business days.

Warning: changing the publisher display name later revokes the badge.
