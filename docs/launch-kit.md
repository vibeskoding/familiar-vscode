# Launch kit

For maintainers. Describes Familiar 0.1.0. Not shipped in the extension package. Placeholders to replace before use: `<<KOFI_URL>>`, `<<SAWERIA_URL>>`, `<<CONTACT_EMAIL>>`, and screenshots.

> Familiar is an independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic PBC.

## 1. Marketplace text

### Short description (about 175 characters, limit 200; recount before use)

```
Summon AI agents that never leave. Close the chat tab and the session keeps working in the background. Find and resume every session from one sidebar. Works with Claude Code.
```

The current `package.json` description is a longer variant; the owner decides which to use.

### Long description

Use the README as the long description (the Marketplace renders `README.md`). If a separate text is needed:

```
Familiar puts every Claude Code session in one sidebar. Close a chat tab and the session does not end: it moves to Background under the same id and keeps working. Come back later, search every title and transcript, and pick up where it stopped.

- Sessions that outlive the tab, with an interrupted step carried on
- Projects, Background, Archived and Search in one place, with a colour for each state
- Groups, archive, and a safe Delete Permanently that moves files to a trash you can restore from
- Works locally and over Remote-SSH and WSL on Linux, macOS and Windows
- Free, MIT, no telemetry, no network calls of its own

Requires VS Code 1.94 or newer and the Claude Code CLI with background sessions. Familiar starts your installed claude CLI; that CLI sends session content to Anthropic or your configured provider under your own account. The official Claude Code VS Code extension is optional.

Familiar is an independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic PBC.
```

### Tags (29)

`claude code`, `ai agents`, `agent`, `background`, `background agents`, `sessions`, `session manager`, `session history`, `chat history`, `conversation history`, `resume`, `search`, `transcript search`, `terminal`, `llm`, `ai`, `coding assistant`, `productivity`, `remote ssh`, `wsl`, `remote development`, `agent view`, `long running`, `sidebar`, `archive`, `groups`, `restore`, `trash`, `multi-window`

`package.json` uses exactly these 29 keywords. The bare keyword `claude` is left out on purpose: it would also match Claude.ai and the API, which Familiar does not work with (compliance review J1).

## 2. Demo GIF storyboard (about 25 s, 1280x720, light and dark not needed)

| # | Seconds | Shot | Caption |
|---|---|---|---|
| 1 | 0-3 | Sidebar open, Projects shows two conversations | "Every session in one place" |
| 2 | 3-8 | New Session, type a task that takes a while, it starts working | "Start a task" |
| 3 | 8-12 | Close the chat tab | "Close the tab" |
| 4 | 12-17 | Background shows the session with a spinning blue bullet; a yellow one needs input | "It keeps working" |
| 5 | 17-21 | Search: two words, results with sentences | "Find anything" |
| 6 | 21-25 | Click the session, it returns to the chat panel | "Pick it up again" |

Record with a clean profile, no private paths or prompts. Keep the GIF under 5 MB.

## 3. Screenshot shot list

| # | Name | Shows | Size |
|---|---|---|---|
| 1 | sidebar-overview | Projects, Background (two groups), Archived | 1280x800 |
| 2 | bullets | A tree with every bullet colour, full dot and ring | 1280x800 |
| 3 | search | Search results with matching sentences | 1280x800 |
| 4 | close-tab | Chat tab closing next to a Background row | 1280x800 |
| 5 | delete-plan | The Delete Permanently plan dialog | 1280x800 |
| 6 | restore | The Restore Deleted Session picker | 1280x800 |
| 7 | settings | Familiar settings page | 1280x800 |

Use https URLs or relative paths in the README. No SVG except badges.

## 4. Posts

Every post: say it is free and open source, disclose you are the author, lead with the problem, link the repo and the Marketplace page. No upvote requests, no referral links, no sponsor links in the body.

### Rules read before writing

| Venue | Source | Read | Status |
|---|---|---|---|
| r/vscode | https://www.reddit.com/r/vscode/about/rules/ | 2026-12-19 | **Could not be read** (the fetch was blocked). Third-party summaries only (https://rankhog.com/subreddits/vscode, https://www.threadotter.com/subreddit-rules/vscode): no blanket ban on self-promotion; the post must be genuinely about VS Code and show effort; one summary mentions a rule against low-effort or AI-made extensions. **[UNVERIFIED]** Check the live rules before posting. |
| r/ClaudeAI | https://www.reddit.com/r/ClaudeAI/about/rules/ | 2026-12-19 | **Could not be read.** Third-party summaries only (https://agentagency.si/subreddits/r/claudeai): showcases should be free to try, explain how Claude helped, use minimal promotional language and no referral links; karma thresholds differ by source (50 or 100); a megathread exists for new accounts; feed showcase posts have been removed by moderators (https://github.com/yongjip/mergetrain/issues/42). **[UNVERIFIED]** Check the live rules before posting. |
| Hacker News | https://news.ycombinator.com/showhn.html | 2026-12-19 | Read. Show HN is for something people can try, your own work, you answer questions, no landing pages, no recruiting votes, title starts with "Show HN". |

### X (one post, under 280 characters)

```
Familiar 0.1.0: a free VS Code extension that keeps your Claude Code sessions working after you close the chat tab. Search every session, group, archive, restore deleted ones. No telemetry. MIT. <MARKETPLACE_URL> (unofficial, not affiliated with Anthropic)
```

Thread idea: a GIF (storyboard), a bullets image, a privacy note.

### LinkedIn

```
I kept losing long-running Claude Code sessions when I closed a chat tab in VS Code, so I built Familiar.

Familiar is a free, open source (MIT) VS Code extension. Close a chat tab and the session moves to Background under the same id and keeps working. One sidebar lists every saved and running session, with search over titles and transcripts, groups, archive, and a delete that moves files to a trash you can restore from.

It has no telemetry and makes no network calls of its own; it reads Claude Code's local files and runs your local claude CLI.

Marketplace: <MARKETPLACE_URL>
Source: https://github.com/vibeskoding/familiar-vscode

Familiar is an independent, unofficial extension, not affiliated with Anthropic. Feedback and issues welcome.
```

### Reddit r/vscode

Title: `I made a free extension that keeps AI agent sessions running after you close the chat tab (open source)`

```
Hi r/vscode. I'm the author. [OWNER: one honest sentence on why you built it.]

What it does: if you use Claude Code in VS Code, closing a chat tab normally ends the session. Familiar hands it to a background session under the same id, so it keeps working. It also gives you one sidebar for all sessions: Projects, Background, Archived, and search over titles and transcripts.

Technical bits that might interest this sub: it is a plain JS extension, workspace extension kind so it works over Remote-SSH and WSL, supports Restricted Mode in a limited way, and keeps memory bounded (the search index has a cap setting). No telemetry, no network calls of its own.

Free, MIT: https://github.com/vibeskoding/familiar-vscode
Marketplace: <MARKETPLACE_URL>

It needs the Claude Code CLI, and it is unofficial and not affiliated with Anthropic. Happy to answer questions and take bug reports.
```

Post only after reading the live rules, as a normal text post, and take part in other threads first.

### Reddit r/ClaudeAI

Title: `Showcase: Familiar, a free VS Code extension so Claude Code sessions keep working after you close the chat tab`

```
I'm the author, it's free and open source (MIT), no paid tier, no referral links.

The problem: closing a chat tab in VS Code ends the Claude Code session, including a step in progress.

What I built: Familiar moves the session to a background session under the same id and continues the interrupted step. One sidebar shows saved and background sessions, a colour per state, search over titles and prompts/replies, groups, archive, and a delete that moves files to ~/.claude/trash with a restore command.

How Claude helped: [OWNER: say truthfully whether and how Claude Code was used to build it, what worked, what did not.]

Try it: <MARKETPLACE_URL> / https://github.com/vibeskoding/familiar-vscode
It works with the Claude Code CLI (background sessions). Unofficial, not affiliated with Anthropic. Privacy: no telemetry, no network calls of its own; the CLI you run talks to Anthropic under your account as usual.
Feedback welcome, especially from Windows and Remote-SSH users.
```

If the account is under the karma threshold or the rules say so, use the showcase megathread instead.

### Show HN

Title: `Show HN: Familiar – VS Code extension that keeps Claude Code sessions alive after closing the tab`

```
Hi HN, I'm the author. Familiar is a free MIT-licensed VS Code extension.

Closing a Claude Code chat tab in VS Code ends the session, mid-step included. Familiar hands the session to a background session under the same id (claude --bg), lets you search all transcripts, group and archive sessions, and moves deleted sessions to a trash folder with a manifest so they can be restored.

How it works: it polls `claude agents --json --all`, reads ~/.claude/projects/*.jsonl for saved conversations and ~/.claude/jobs/*/state.json for summaries (undocumented, so rows degrade gracefully), and runs the local claude CLI. No telemetry, no network calls of its own. Core logic is in src/core without a vscode dependency, so it can be reused.

Limits: needs the Claude Code CLI with background sessions; not for virtual workspaces; Windows is less tested. [OWNER: confirm]

Repo: https://github.com/vibeskoding/familiar-vscode
Unofficial and not affiliated with Anthropic. I'll be here to answer questions.
```

Do not ask friends to upvote. HN requires that people can try it without registration; the Marketplace install and the repo meet that.

### dev.to article outline

Title: "Why my AI coding session died when I closed a tab, and how I fixed it"

1. The problem: window-bound sessions, a real example.
2. How Claude Code background sessions differ (`claude --bg`, `claude agents`).
3. Design: a sidebar over files and the CLI; no server, no network.
4. Hard parts: opening a running session (the panel refuses), which process belongs to which window, checking a pid before Kill, bounded memory.
5. Safe delete: plan first, move not erase, manifest, restore.
6. Privacy stance and what the CLI still sends.
7. What is next (core library, web, mobile) and how to help.
8. Disclaimer and links.

### 60-second video script

| Time | Visual | Voice-over |
|---|---|---|
| 0-8 | Closing a chat tab; session vanishes | "You start a long task with Claude Code in VS Code. You close the tab. It is gone." |
| 8-18 | Familiar sidebar opens | "Familiar fixes that. It is a free VS Code extension." |
| 18-30 | Close a tab; Background row spins | "Close the tab and the session moves to Background and keeps working." |
| 30-40 | Yellow bullet; notice with Open | "When it needs you, you get a notice. Click Open and you are back." |
| 40-48 | Search | "Search every session by title or transcript." |
| 48-54 | Delete plan, then Restore | "Delete moves files to a trash you can restore from." |
| 54-60 | End card with name and URL | "No telemetry, MIT. Search Familiar in the Marketplace. Unofficial, not affiliated with Anthropic." |

## 5. Replying about issue #75723

Read on 2026-12-19: https://github.com/anthropics/claude-code/issues/75723 ("VS Code extension: view/attach to background agents so conversations survive window close") was closed as not planned by the stale bot on 2026-09-21 and locked on 2026-11-21. It has no human comments and cannot take a comment.

Guidance:

- Do not open a new issue just to advertise Familiar.
- Engage only where a thread is open and Familiar genuinely answers the question.
- Disclose that you are the author, be brief, do not repeat it across threads.

Short draft for such a thread:

```
Disclosure: I'm the author. If it helps, I built a free, open source VS Code extension, Familiar, that does this on top of `claude --bg` / `claude agents`: closing a chat tab hands the session to a background session under the same id, and the sidebar lists and reopens it. It's unofficial and has no telemetry. https://github.com/vibeskoding/familiar-vscode — happy to take feedback there.
```

## 6. 30-day post-launch checklist

Dates assume the first publish on 2026-12-19; shift them with the actual date.

| Day | Date | Item | Done |
|---|---|---|---|
| 0 | 2026-12-19 | Replace `<<KOFI_URL>>`, `<<SAWERIA_URL>>`, `<<CONTACT_EMAIL>>` in the README, FUNDING.yml, CODE_OF_CONDUCT.md, SECURITY.md | [ ] |
| 0 | 2026-12-19 | One-time registry setup (details in CONTRIBUTING.md, "Releasing"): Marketplace publisher `vibeskoding` → **Trusted Publishing** → policy for repo `vibeskoding/familiar-vscode`, workflow `release.yml`, environment `marketplace`; Open VSX: claim the namespace `vibeskoding`, sign the Publisher Agreement, store an access token as secret `OVSX_PAT` for the first publish only; create the GitHub environment `marketplace` | [ ] |
| 0 | 2026-12-19 | First publish: `git tag v0.1.0 && git push origin v0.1.0`. The Marketplace publishes tokenless; Open VSX uses the `OVSX_PAT` fallback for this first version | [ ] |
| 0 | 2026-12-19 | After the first Open VSX version is live: register the trusted publisher at https://open-vsx.org/user-settings/trusted-publishers (namespace `vibeskoding`, GitHub Actions, repo `vibeskoding/familiar-vscode`, workflow `release.yml`, environment `marketplace`), then delete the `OVSX_PAT` secret | [ ] |
| 0 | 2026-12-19 | Verify the Marketplace page, the Open VSX page and the GitHub Release. Fallbacks if the workflow cannot publish: Marketplace, upload the `.vsix` on the publisher management page; Open VSX, `OVSX_PAT=<token> npx ovsx@1.5.0 publish <file>.vsix` (namespace `vibeskoding`, same as `publisher`) | [ ] |
| 0 | 2026-12-19 | Enable private vulnerability reporting and Discussions on the repository | [ ] |
| 1 | 2026-12-20 | Install from the Marketplace on a clean profile and run the getting-started tutorial | [ ] |
| 1 | 2026-12-20 | Post X, LinkedIn; add screenshots and the GIF to the README | [ ] |
| 2-3 | 2026-12-21 | Read live Reddit rules; post r/vscode and r/ClaudeAI (or the megathread); Show HN when you can answer for several hours | [ ] |
| 3 | 2026-12-22 | Apply for GitHub Sponsors for the organisation; keep `# github: [vibeskoding]` commented in `.github/FUNDING.yml` until approved | [ ] |
| 7 | 2026-12-26 | Triage issues and Q&A; answer within a week | [ ] |
| 7 | 2026-12-26 | Publish the dev.to article | [ ] |
| 14 | 2027-01-02 | Review install counts and feedback; plan 0.1.1 | [ ] |
| after approval | | Remove `# ` from the `github:` line; the `sponsor` field in `package.json` works only after approval, so check it then | [ ] |
| 30 | 2027-01-18 | Retrospective: issues closed, installs, top requests; update the roadmap | [ ] |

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
