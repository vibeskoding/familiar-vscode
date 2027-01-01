# Stability policy

Familiar for Visual Studio Code follows [Semantic Versioning](https://semver.org/). This page says what the version number promises: which names you can rely on in your settings, keybindings, tasks, `when` clauses and theme colours, and which parts are internal.

The names listed under [The public interface](#the-public-interface) are the interface of versions 1 and 2. Version 2.0.0 removes and renames none of them; its major number marks changed default behaviour (see the CHANGELOG). A test (`test/vscode/public-interface.test.js`) compares `package.json` with the committed snapshot `test/fixtures/public-interface.json` and fails when a listed id is removed or renamed, or a setting stops accepting a value it accepted. The same test checks that this page and the snapshot list the same ids.

Before 1.0.0 the lists below are the planned 1.0 interface. A change to them during 0.x is a deliberate decision that the CHANGELOG states.

## The public interface

An id that is listed here is never removed or renamed in 2.x ([deprecation](#deprecation)). Everything listed uses the lowercase prefix `familiar`.

<!-- public-interface:start -->
### Commands

Command ids work in the Command Palette, keybindings, tasks and `command:` links. Their titles (labels) are not part of the interface and may change in a patch release.

| Area | Command ids |
|---|---|
| Sessions: start and open | `familiar.refresh`, `familiar.newSession`, `familiar.newSessionIn`, `familiar.open`, `familiar.openPanel`, `familiar.bookmarks`, `familiar.switchSession`, `familiar.panel.focusComposer`, `familiar.panel.history`, `familiar.panel.escape`, `familiar.panel.terminal`, `familiar.openTerminal`, `familiar.openDrawingPreview`, `familiar.openInChatPanel`, `familiar.attach`, `familiar.sendToBackground`, `familiar.rename`, `familiar.fork`, `familiar.logs`, `familiar.openAgentView` |
| Sessions: move between folders | `familiar.moveHere`, `familiar.moveToFolder`, `familiar.addDirectory`, `familiar.manageDirectory` |
| Sessions: lifecycle | `familiar.stop`, `familiar.kill`, `familiar.respawn`, `familiar.remove`, `familiar.archive`, `familiar.unarchive` |
| Sessions: trash | `familiar.deletePermanently`, `familiar.restoreDeleted` |
| Sessions: copy | `familiar.copyId`, `familiar.copyTitle`, `familiar.copyPath` |
| Chat panel: copy a link (webview context menu) | `familiar.copyLink`, `familiar.copyLinkPath`, `familiar.copyLinkRelativePath` |
| Groups and aliases | `familiar.moveToGroup`, `familiar.ungroup`, `familiar.newGroup`, `familiar.renameGroup`, `familiar.deleteGroup`, `familiar.renameAlias`, `familiar.resetAlias`, `familiar.groupByFolder.background`, `familiar.groupByCustom.background` |
| All sessions of a folder or group | `familiar.group.stop`, `familiar.group.kill`, `familiar.group.archive`, `familiar.group.unarchive`, `familiar.group.remove`, `familiar.group.removeArchived`, `familiar.group.delete`, `familiar.group.moveHere`, `familiar.group.moveToFolder` |
| Search, sort and tree | `familiar.search`, `familiar.clearSearch`, `familiar.sort`, `familiar.expandAll.projects`, `familiar.collapseAll.projects`, `familiar.expandAll.background`, `familiar.collapseAll.background`, `familiar.expandAll.search`, `familiar.collapseAll.search` |
| Settings and support | `familiar.openSettings`, `familiar.copyDiagnostics`, `familiar.clearSavedChats`, `familiar.reportIssue`, `familiar.stopTerminalCards`, `familiar.watchAll`, `familiar.stopWatchingAll` |
| Background sessions (agent view) off | `familiar.agentViewSetUp`, `familiar.agentViewTurnOn`, `familiar.agentViewKeepOff`, `familiar.agentViewOpenFile` |

The id of the trash command still says "permanently" although its label is **Delete…**; ids do not follow labels.

### Settings

A setting key keeps its type and keeps accepting every value in its set. Defaults are not part of the interface (`familiar.cards.keyAnswers` and `familiar.cards.terminalSessions` default to true). The scope of a setting (where a user can set it) is: `familiar.autoCompact` is `machine`, `familiar.claudePath` is `machine`, `familiar.digest.answerMode` is `machine`, `familiar.digest.enabled` is `machine`, `familiar.cards.keyAnswers` is `machine`, `familiar.cards.terminalSessions` is `machine`, `familiar.cards.watchAll` is `machine`, `familiar.reportIssue.enabled` is `machine`, `familiar.streaming.enabled` is `machine`, `familiar.move.addPreviousFolder` is `application`, `familiar.chatWidth` is `application`, every other setting is `window`; a scope is never narrowed in 2.x.

| Key | Type | Values |
|---|---|---|
| `familiar.archiveAfterDays` | number | any number from 0 (0 = never archive by age) |
| `familiar.attachInTerminal.enabled` | boolean | true or false |
| `familiar.composer.attachOpenFile` | boolean | true or false |
| `familiar.composer.attachSelection` | boolean | true or false |
| `familiar.chatWidth` | string | `normal`, `wide`, `full` |
| `familiar.chatLineHeight` | number | any number from 1.2 to 1.8 |
| `familiar.digest.answerMode` | string | `send` or `draft` |
| `familiar.digest.enabled` | boolean | true or false |
| `familiar.streaming.enabled` | boolean | true or false |
| `familiar.reportIssue.enabled` | boolean | true or false |
| `familiar.officialPanel.enabled` | boolean | true or false |
| `familiar.keepOnClose` | boolean | true or false |
| `familiar.autoCompact` | boolean | true or false |
| `familiar.contextRing.threshold` | number | any number from 0 to 100 |
| `familiar.continueOnClose` | boolean | true or false |
| `familiar.autoHandoff` | boolean | true or false |
| `familiar.notify` | boolean | true or false |
| `familiar.pollSeconds` | number | any number from 2 |
| `familiar.hiddenPollSeconds` | number | any number from 10 |
| `familiar.claudePath` | string | any path or program name |
| `familiar.cards.keyAnswers` | boolean | true or false |
| `familiar.cards.terminalSessions` | boolean | true or false |
| `familiar.cards.watchAll` | boolean | true or false |
| `familiar.otherFolderOpen` | string | `ask`, `currentWindow`, `folderWindow`, `move` |
| `familiar.move.addPreviousFolder` | boolean | true or false |
| `familiar.background.groupBy` | string | `folder`, `custom` |
| `familiar.sortBy` | string | `nameAsc`, `nameDesc`, `timeDesc`, `timeAsc`, `statusAsc`, `statusDesc` |
| `familiar.searchIndexMaxMB` | number | any number from 8 to 1024 |

Narrowing what a setting accepts, for example a higher minimum or a lower maximum, is a removal. Widening it is an addition. An unknown value of an enumerated setting is treated as its default, never as an error. `familiar.sortBy` also still accepts the values `name` and `lastActive` of earlier versions (they mean `nameAsc` and `timeDesc`); they are legacy aliases that stay.

### Views and containers

| Kind | Ids |
|---|---|
| View container (Activity Bar) | `familiar` |
| Views | `familiar.search`, `familiar.projects`, `familiar.background`, `familiar.archived` |

The ids work in `view == ...` clauses, and the container id in `workbench.view.extension.familiar`.

### Colours

Override them with `workbench.colorCustomizations`.

| Id | Used for |
|---|---|
| `familiar.activeSession` | The text of the session you are in, in the sidebar. Not drawn while `explorer.decorations.colors` is `false` |
| `familiar.otherFolder` | No longer used: the session bullets are images since the status shapes of 2026-12-22. Kept so existing settings stay valid |
| `familiar.needsInput` | No longer used: the session bullets are images since the status shapes of 2026-12-22. Kept so existing settings stay valid |
| `familiar.failed` | No longer used: the session bullets are images since the status shapes of 2026-12-22. Kept so existing settings stay valid |

### Context keys

Familiar sets these keys; you can read them in your own `when` clauses. A key keeps its meaning.

| Key | True when |
|---|---|
| `familiar.searching` | The Search view replaces the other views |
| `familiar.grouping.custom` | Background is grouped in the user's own groups |
| `familiar.expanded.projects` | The Projects view is in its expanded state (Collapse All shows) |
| `familiar.expanded.background` | The Background view is in its expanded state |
| `familiar.expanded.search` | The Search view is in its expanded state |
| `familiar.agentViewOff` | Claude Code's background sessions (agent view) are known to be off; unknown counts as on |
| `familiar.agentView` | Not a boolean: `unknown` (before the first listing), `on`, `offUser`, `offFile`, `offManaged`, `offUnknown`, `offEnv`, `old` or `gated`: what turns background sessions off |
| `familiar.agentViewKeptOff` | The user chose Keep It Off (Set Up undoes it) |
<!-- public-interface:end -->

## What is not public

These can change in any release, with a CHANGELOG line only when users see a difference.

| Not public | Why it is listed here |
|---|---|
| The `contextValue` string of a tree row (`projects.saved`, `background.bg.running.groupable`, `archived.running`, with flags such as `.elsewhere` and `.retry`) | Familiar's own menus match on them; they are not a supported way to attach menus to Familiar's rows. A suffix can be added or reordered |
| Menu ids (`familiar.background.thisProject`, `familiar.archived.thisProject`), menu groups and the order of buttons | Layout, not interface |
| Command titles, view names, setting descriptions, walkthrough ids and text, notification and dialog wording | Text that users read |
| The storage formats below, and any file or key not named on this page | Internal state; see [Persisted state](#persisted-state) for what is promised |
| The `claude` CLI's own files and output, which Familiar reads | They belong to Claude Code. Familiar degrades when they change; [SUPPORT.md](../SUPPORT.md) names the Claude Code versions it is tested with |
| Source files, the bundle `dist/extension.js` and its exports | The extension exposes no API object to other extensions |
| The test hook `FAMILIAR_RESTORE_WINDOW_MS` | Honoured only outside a production install |

## Deprecation

- An id in the lists above is never removed or renamed in 2.x.
- To retire one, a minor release deprecates it and names its replacement in the CHANGELOG (section "Deprecated") and in this page. A deprecated id keeps working exactly as before at least until the next major release.
  - A command stays registered. Its title may say it is deprecated and it may leave the Command Palette, but keybindings, tasks and `command:` links still run it.
  - A setting stays in the manifest with a `deprecationMessage` that names the replacement, and its value is still read. When both are set, the replacement wins.
  - An enumerated value stays accepted and maps to its replacement, as `name` and `lastActive` do for `familiar.sortBy`.
  - A colour, view or context key stays defined and keeps its meaning.
- Removal happens only in a major release, which lists every removed id under "Removed" in the CHANGELOG. The same commit edits the snapshot by hand; `--write` never removes.

## Persisted state

Familiar keeps state in VS Code's memento storage, in Claude Code's config folder and in VS Code's global storage folder. Data written by one version must stay readable by every other 1.x and 2.x version, also after a downgrade, so these rules hold in 2.x:

| Rule | Applies to |
|---|---|
| Only additive changes: a new key or field may appear; an existing one keeps its name, type and meaning | The trash `manifest.json` (except `items[].kind`, below), the memento keys, the `pending/` files, the `windows.json.d/` files |
| A reader ignores keys it does not know, and drops an entry that does not match the shape it knows instead of failing | The memento keys, the `pending/` files, the `windows.json.d/` files |
| `items[].kind` of the trash `manifest.json` is a closed set (`transcript`, `sessionDir`, `job`, `sessionEnv`, `fileHistory`, `tasks`). A new kind is not additive: it needs `manifest.json` `version: 2` and a major release. The trash reader fails closed: a manifest with an unknown kind, or another `version`, is rejected as a whole and its folder is not offered by Restore Deleted Session… (the files stay on disk) | The trash `manifest.json` |
| A removed feature's data is left in place and ignored, never deleted by an upgrade | Memento keys |

| State | Where | Format and version |
|---|---|---|
| Trash manifest | `trash/familiar-<UTC stamp>/manifest.json` in Claude Code's config folder | `{ version: 1, tool: "familiar", createdAt, sessionId, cwd, title, items: [{ kind, rel }] }`. `version` is 1 throughout 1.x and 2.x: additive fields do not change it, and a reader that sees another version treats the folder as not Familiar's (it is not restorable by that version). A change a 1.x or 2.x reader could not ignore needs a major release, and the new reader must keep reading `version: 1`. The entry that keeps a removed job's scratch files has one `job` item whose trash folder holds only `jobs/<id>/tmp` |
| Memento keys | VS Code global and workspace state | `familiar.groups`, `familiar.assign.<id>`, `familiar.archived.<id>`, `familiar.unarchivedAt.<id>`, `familiar.alias.<folder>`, `familiar.removal.<key>`, `familiar.removedHere`, `familiar.unresolvable`, `familiar.moveConfirmed`, `familiar.panelSeen`, `familiar.rewound`, `familiar.groupingMigrated`. Unversioned JSON values |
| Cross-window requests | `pending/` next to `windows.json` in the global storage folder | One JSON file per request, `<13 digits>-<12 hex>.json`. Unversioned |
| Window heartbeats | `windows.json.d/<pid>.json` in the global storage folder | One JSON file per window, `{ pid, startKey, at[, intervalMs] }`. Unversioned |

A format with no version stays without one: an additive change needs none, and a non-additive change is a major change that introduces a version field in the same release.

## What a version number means

`MAJOR.MINOR.PATCH` in `package.json`. The CHANGELOG entry of every release says which kind it is.

| Bump | When | Examples |
|---|---|---|
| Patch (x.y.Z) | A fix or text change that leaves the public interface and the persisted formats as they were | A bug fix, wording or label changes (a command title, a dialog), documentation, a faster scan, a dependency of the build |
| Minor (x.Y.0) | An addition, a deprecation, or a change in behaviour that users can see and that no listed id loses | A new command, setting, view, colour or context key; a new value of an enumerated setting; a widened range; a new optional field in a persisted file; a deprecation with its replacement; a changed default; a higher `engines.vscode` floor |
| Major (x.0.0) | Anything that can break a user's configuration, keybinding, task, theme or stored data | Removing or renaming a listed id; dropping a setting value or narrowing its range; changing a setting's type; a different meaning for a key or colour; a persisted change an older reader cannot ignore |

Pre-releases (`0.9.x` on the Marketplace pre-release channel, release candidates) carry no promise beyond the 1.0 lists above. Only the latest release is supported; there are no backports.

## Changing the interface

1. Add the id to `package.json`.
2. Run `node test/vscode/public-interface.js --write`. It adds the new ids and values to the snapshot and prints them.
3. List them on this page in the matching table. The test fails until the page and the snapshot agree.
4. Name them in the CHANGELOG.
