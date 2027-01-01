# Session status icons

A bullet says two things: its **colour** is the session's state, its **shape** is where the session's folder lies and whether the conversation was forked. This matrix is final (owner decision 2026-12-22, see [decisions](chat-panel-decisions.md#status-bullets-owner-final-2026-12-22)); changing it needs the owner. A test (`test/core/status-icons-doc.test.js`) fails when the tables below and the code differ.

![Every shape in every state, in a dark and a light theme, at 38 px and at the 16 px of the sidebar](assets/status-icons.png)

## Matrix

Each cell is the image in `media/status/` (`<name>-light.svg` and `<name>-dark.svg`). Running is one full disc in the running orange for every location, standing still so that a working session does not redraw the window (owner, 2026-12-29).

<!-- matrix:begin -->
| Location | Idle | Running | Needs input | Done | Killed | Archived |
|---|---|---|---|---|---|---|
| Root | `root-idle` | `running` | `root-input` | `root-done` | `root-killed` | `root-archived` |
| Root fork | `root-fork-idle` | `running` | `root-fork-input` | `root-fork-done` | `root-fork-killed` | `root-fork-archived` |
| Inside | `inside-idle` | `running` | `inside-input` | `inside-done` | `inside-killed` | `inside-archived` |
| Inside fork | `inside-fork-idle` | `running` | `inside-fork-input` | `inside-fork-done` | `inside-fork-killed` | `inside-fork-archived` |
| Outside | `outside-idle` | `running` | `outside-input` | `outside-done` | `outside-killed` | `outside-archived` |
| Outside fork | `outside-fork-idle` | `running` | `outside-fork-input` | `outside-fork-done` | `outside-fork-killed` | `outside-fork-archived` |
<!-- matrix:end -->

## Colours

The tokens are the keys of `PALETTE` in `tools/status-icons/generate.js`, the one source of the images; after a change, `node tools/status-icons/sheet.js` draws the picture above again. Each value keeps at least 3:1 against the sidebar of the default themes. High Contrast uses the dark value, High Contrast Light the light one.

<!-- colours:begin -->
| Token | State | Colour | Dark theme | Light theme |
|---|---|---|---|---|
| `idle` | Idle | Purple | `#8B6CF0` | `#6A45D9` |
| `running` | Running | Orange | `#F27B21` | `#B85A00` |
| `input` | Needs input | Yellow | `#FFF000` | `#8F8A00` |
| `done` | Done | Green | `#40A34D` | `#1E7A32` |
| `killed` | Killed | Red | `#FF1F75` | `#B8006B` |
| `archived` | Archived | Grey | `#8E8E8E` | `#6B6B6B` |
<!-- colours:end -->

## Shapes

All shapes are small circles of the same outer diameter. In the 16 px icon box the glyph is 11 px wide and sits from 4 to 15 px, right of the middle, so that it stays 3 px clear of the indent guide VS Code draws on the first pixel of a grouped row. The diagonal runs from the upper left to the lower right.

| Location | Shape |
|---|---|
| Root | A solid disc |
| Root fork | A solid disc cut by a diagonal gap |
| Inside | A ring with its lower left half filled along the diagonal |
| Inside fork | The same, with two breaks in the unfilled part of the ring |
| Outside | A hollow ring |
| Outside fork | A ring with two breaks |
| Any, while running | A full disc in the running orange, with the centre and diameter of the other glyphs; it stands still |

## States

| State | When |
|---|---|
| Idle | A saved conversation, one whose last turn you stopped yourself (Esc), or a running process with nothing pending |
| Running | Claude is working |
| Needs input | A permission, question or plan waits for you |
| Done | The last turn completed |
| Killed | Stopped, killed or failed |
| Archived | An archived session, or a conversation that a newer one replaced (rewound, or continued after a compaction; a fork also marks its original this way while the fork is the newer one) |

A session open in the Claude Code panel shows its own state; the tooltip says it is open there.

**Sort Sessions…** by status uses this order: needs input, running, killed, done, idle, archived. The session you are in is the selected row, with its text in orange; its bullet does not change.

## Location and fork

- **Root:** the session's working folder is a folder open in this window.
- **Inside:** it is below an open folder.
- **Outside:** anywhere else, which includes a parent of an open folder, a session with no known folder, and a window with no folder open.
- **Fork:** the conversation was forked from another one, found in one of two ways:
  - its transcript holds `forkedFrom` records naming another session (Claude Code writes them for `/branch` and Rewind);
  - or its first message is that of a transcript in the same listing that was created before it. Claude Code also copies a conversation into a new session id without any mark (seen on CLI 2.1.330 to 2.1.353). This needs the file system to keep file creation times.
  A continuation after a compaction is not a fork.

## The blue rule

Blue marks one thing only: the dot on the **tab title of an open Familiar chat panel** whose session needs input. It appears and clears with the need, also while the tab is not in front. Everywhere else (sidebar, lists, quick picks, notifications, panel body) needs input is yellow. Interface controls that are blue by the theme (focus rings, links, toggles, VS Code's own count badge) are not status marks.

On the tab icon the dot's centre is at 5 o'clock (lower right) and overlaps the mascot's edge, with a thin gap cut around it. In this variant the mascot is drawn at 86 % of its size, so the dot covers neither eye and stays inside the icon (`media/chat-panel-needs-light.svg`, `media/chat-panel-needs-dark.svg`).
