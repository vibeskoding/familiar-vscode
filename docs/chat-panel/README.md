# Familiar chat panel (Familiar for Visual Studio Code 2.0): plan and design

Familiar's own chat panel: a session's conversation, composer, approvals and changes in an editor tab, while the session
keeps running in the background. Work in progress; nothing here has shipped yet.

| Path | Holds |
|---|---|
| [`plan.md`](plan.md) | Outcome, route, architecture, spikes, epics E0 to E9 with sizes, risks |
| [`contract/`](contract/) | The released design contract (0.3.1): surface inventory, layout values, feature rules, parity rows, copy, icon map, copy resolution with Familiar for Mobile. `SHA256SUMS` pins it; `RELEASE.md` is its change record |
| [`spikes/`](spikes/) | Feasibility reports: `io` (input through `claude attach` in a hidden terminal), `cards` (approvals through hooks), `render` (webview transcript budgets), `cache` (prompt-cache clock) |

Build decisions made during implementation live in [`../chat-panel-decisions.md`](../chat-panel-decisions.md) once the
panel branches merge.

**Clean room.** The contract describes behaviour and layout in our own words and numbers. It holds no code, strings,
icons or images of the Claude Code extension, and the build works from the contract only. Paths in these files that
start with `.cache/` refer to local working folders that are not part of the repository.
