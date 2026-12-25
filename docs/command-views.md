# Editable command views

Design of the chat panel's views for `/skills`, `/plugin`, `/sandbox`, `/permissions`, `/mcp`, `/config` and `/hooks` (owner request,
2026-12-25). Each view shows what the CLI's own screen shows and lets the user change what that screen changes, as far as public
documentation and public CLI commands allow. Behaviour was checked against https://code.claude.com/docs (commands, skills, plugins
CLI reference, sandbox setup, MCP, hooks, settings; read 2026-12-25) and `claude -p "/config --help"` of CLI 2.1.357 run against an
empty, separate config folder (the real settings checksummed before and after).

## Shared rules

| Rule | How |
|---|---|
| Nothing is written without a click in the view | Every write is the `run` or `go` of a row or button the host put in the view (`command.act`); the page names only its number |
| A change that lets code run or widens permissions asks first | A confirmation view names the change and the file (or the CLI command) exactly; its primary button repeats the action. Which changes ask: the tables below, column "Asks". A widening control skips its question only when the file it writes already holds exactly that value; a value the view shows from a default or from another file never counts (`CommandEdits.holds`) |
| A removal edits the file it was read from | Each listed entry carries its file and place; Remove is offered only when that file is the one a change writes, the entry is checked against the text shown before it goes, and a removal that changed nothing is said as not removed, never as saved |
| Names act only as they are | A name from a file or listing becomes an argument or a typed command only when it is exactly the key in the file (the shown text is redacted and may drop an invisible character), is plain (no space, no leading `-`, no control character) and is not a reserved word (`/mcp ... all` acts on every server) |
| Project files are text | Names, rules, descriptions and hook commands reach the page as strings and are drawn with `textContent`; nothing read from a project is run, opened or followed |
| Trusted folders only | No action is offered unless the workspace is trusted and the session's folder is inside one of its folders (`folderTrusted`); the view then says so on its note line and stays read-only |
| Secrets stay out | MCP `env` and header values, URL paths and queries, plugin options and tokens never leave the host; hook commands and rules pass the report redaction (`redact.js`) |
| A question shows all of what it allows, or is not asked | A confirmation that lets code run or widens what runs shows every value it acts on exactly as written, each row whole (never clamped, spaces kept); a permission rule that is not printable ASCII or would be masked is changed in its settings file instead (`command-data.js` `shownExactly`) |
| The CLI's own dialog for two grants | Approving a project MCP server and turning on sandbox auto-allow are never done by the panel (owner, 2026-12-25): Approve opens the plain CLI in a new terminal in the session's folder (`PanelCommands.cliButton`), which asks to approve a pending server; Auto-allow types `/sandbox` into the session (`PanelCommands.inTerminal`, as Manage in a terminal does), whose screen shows the terminal and picks the mode (sandboxing.md: run `/sandbox` and choose a sandbox mode). The panel writes no `enabledMcpjsonServers`, `enableAllProjectMcpServers` or `autoAllowBashIfSandboxed: true` |
| Hidden characters are shown | Every value read from a file or listing marks controls, format, line-separator and default-ignorable characters (Unicode properties, `text.js` `showHidden`) as `<U+XXXX>` before it is masked, so the text shown is the text there; prose keeps an emoji's variation selector; a typed rule may not hold them |
| CLI calls | `host.run(file, [args])`, never a shell; every call has a timeout and runs in its own process group; `--json` results are parsed from the last line |
| Settings writes | `claude-settings.js` `edit`: one writer per file, atomic replace, compared again before the rename; the user file gets a copy on its first write (`.familiar-bak`, never replaced), a project or local file none (it would sit in the working tree, where it can be committed); a link, a file that is not plain JSON, a file over 1 MB, or a `.claude` folder that is a link is refused, never repaired |
| Live | After an action the view reads its sources again and is drawn anew; the composer stays usable while a view reads or a CLI call runs (Esc closes the view, the action finishes and reports in the chat when it fails) |
| One look | The command view of the panel (`command-view.js`): rows, chips, segmented choices, footer buttons; a typed value uses the filter field's slot and primitive; no new surface |

The local settings file is where the CLI keeps it: `.claude/settings.local.json` at the root of the git repository that holds the folder
(the main checkout for a worktree), or in the folder itself outside a repository, when the root is the home folder, on Windows, or when
the root, its `.git` or its `.claude` is not the user's (settings.md, "Where Claude Code keeps the local file"). A worktree's `.git` file is
followed only when its pointers prove each other (its gitdir is a direct child of `<common>/worktrees/` and names the `.git` file back), through
the bounded reader, and only in a trusted folder.

The sandbox's auto-allow defaults to false from CLI 2.1.324 and to true before (settings-reference.md, read 2026-12-25): an unset key is read as
false only for a CLI known to be 2.1.324 or newer.

## Per command

### /skills
| Shown | Changed | Mechanism | Asks |
|---|---|---|---|
| Personal (`~/.claude/skills`) and project (`.claude/skills`) skills: name, description, visibility (values `on`, `name-only`, `user-invocable-only` shown as User only, `off`; any other value shown as unknown) | Visibility of one skill | `skillOverrides.<name>` in the local settings file, as the CLI's Space and Esc save it | Moving to `on` or `name-only` (Claude may then load it by itself) |

Terminal-only: plugin skills (the CLI manages them in `/plugin`), skills whose frontmatter sets `disable-model-invocation: true`, and
skills with a managed or `--settings` override (the CLI does not cycle them either); the token-count sort (needs the CLI's counts).

### /plugin
| Shown | Changed | Mechanism | Asks |
|---|---|---|---|
| Installed plugins (id, version, scope, enabled, errors), built-in plugins, marketplaces | Enable, disable, uninstall; install from a marketplace at a chosen scope; add or remove a marketplace; reload plugins in the session | `claude plugin list --json --available`, `claude plugin marketplace list --json`, `claude plugin enable\|disable\|install\|uninstall <id> --scope <s> --json`, `claude plugin marketplace add\|remove ... --json`; `/reload-plugins` typed into the session | Install, enable, disable (a plugin can be a check), uninstall, marketplace add and remove |

Terminal-only: a plugin whose marketplace runs an install command (`shownCommand`: the CLI asks `Run this command now?` and needs a
TTY; the panel never passes `-y`), plugin options (`/plugin configure`: options can be secrets), `update`, `validate`, `tag`, the Errors
and Stats tabs.

Discover searches the names, ids, marketplaces and descriptions of every plugin as the marketplaces wrote them and draws the matches 100 at a
time (**Previous**, **Next**). Only what is drawn passes the redaction, each text up to a bound, so its cost does not grow with the marketplaces.

### /sandbox
| Shown | Changed | Mechanism | Asks |
|---|---|---|---|
| Mode in effect and the file it comes from; strict mode; excluded commands, allowed hosts and writable folders (read only); on Linux whether `bwrap` and `socat` are found | Mode: regular permissions, no sandbox; strict sandbox mode on or off. Auto-allow opens `/sandbox` in the session's terminal | `sandbox.enabled` and `sandbox.autoAllowBashIfSandboxed: false`, `sandbox.allowUnsandboxedCommands` in the local settings file, where `/sandbox` saves them | No sandbox, strict mode off |

Terminal-only: Windows (the CLI has no sandbox there; WSL2 has), editing the folder, host and credential lists (the CLI's Config tab
only shows them; the docs point to the settings files), installing the dependencies.

### /permissions
| Shown | Changed | Mechanism | Asks |
|---|---|---|---|
| Mode, default modes, directories (as before), allow, ask and deny rules with their file | Add a rule to user, project or local settings; remove a rule | `permissions.allow\|ask\|deny` arrays | Adding an allow rule; removing an ask or deny rule |

Adding an allow rule, or removing an ask or deny rule, is offered only for a rule in printable ASCII with nothing masked; any other is changed in its settings file.

Terminal-only: the Auto mode tab (classifier rules), recent auto-mode denials (only the running CLI has them), rules added during a
session; removing a directory.

### /mcp
| Shown | Changed | Mechanism | Asks |
|---|---|---|---|
| Servers of user, local and project scope with transport, host or program name, approval, enabled state | Enable, disable, reconnect; reject a project server; remove a server; add an HTTP server. Approve opens the plain CLI in a new terminal in the session's folder | `/mcp enable\|disable\|reconnect <name>` typed into the session; `disabledMcpjsonServers` in the local settings file; `claude mcp remove <name> --scope <s>`; `claude mcp add --transport http --scope <s> <name> <url>` | Enable, remove, add |

Approve is shown for a pending or rejected project server that no other file rejects. A pending server is approved by running `claude` in the
project folder and approving when asked (mcp.md, "Server status", read 2026-12-25; `/mcp` does not approve it), so Approve opens a new terminal
that runs the plain CLI in the session's folder (`Terminals.open` with no arguments: no prompt, no flag) and says: approve when asked, then `/exit`.
For a server you rejected the line names `claude mcp reset-project-choices` (it resets your choices for all of the project's servers), which the
panel never runs. Reject narrows and is written to the local settings file at once.

Terminal-only: adding a stdio server or any server with `env` or headers (values are secrets and a command line), OAuth sign-in and
clearing it, servers from plugins and from the account (the panel cannot read them).

### /config
| Shown | Changed | Mechanism | Asks |
|---|---|---|---|
| The settings files and their keys (as before); the `/config` options of CLI 2.1.357 with the value in effect where a file names it | One option, from its fixed values | `/config key=value` typed into the session: the CLI checks the value and saves it where `/config` saves it | `useAutoModeDuringPlan=true`, `workflows=true`, `workflowKeywordTriggerEnabled=true`, `checkpoints=false` |

Terminal-only: `model`, `permissionMode` and `switchModelsOnFlag` (the panel's pickers and mode menu), `language` (free text), options a
newer CLI adds (shown by the CLI's own `/config`).

### /hooks
| Shown | Changed | Mechanism | Asks |
|---|---|---|---|
| Each hook's event, matcher and handler type, grouped by the settings file it comes from | Nothing | Open per file, to a settings file the view read | - |

Read only by owner decision (2026-12-25): the CLI's own `/hooks` is a read-only browser (hooks.md), and the editable version drew nineteen
Medium security findings, most of them a shown text that differed from what runs (masking that hid a line, a field shown while another ran, a
removal that matched masked text). No text of a hook can be shown so that it never hides an executed line and never shows a secret, so the
panel shows no command, url, prompt or args and edits nothing; the settings file in the editor is the faithful view. Adding, removing and
turning hooks off are done there or with the CLI.
