'use strict';
// Tree views of Familiar: Search (while a search is active), Projects (with Open in Chat on top), Background, Archived.
const vscode = require('vscode');
const { grouping, model, text } = require('../core');
const tooltips = require('./tooltips');

/**
 * One session row; `section` decides its context menu. `subpath` (the folder below its group's root) leads the description,
 * `root` is that group's root (a drop on the row means the group the user sees). A needs-input or failed session says so in
 * words, not by colour alone, and every row has a label for screen readers.
 */
class SessionItem extends vscode.TreeItem {
  constructor(session, section, folders, { opens = true, subpath = '', root } = {}) {
    super(model.labelOf(session), vscode.TreeItemCollapsibleState.None);
    const look = model.iconOf(session, folders);
    this.session = session;
    // Two running jobs can share a conversation: a background row's id carries its job id, so ids stay unique in the tree.
    this.id = `${section}:${model.keyOf(session)}${session.kind === 'background' && session.id ? `:${session.id}` : ''}`;
    this.groupRoot = root;
    this.description = [subpath, [model.stateWord(session), model.describe(session)].filter(Boolean).join(' ')].filter(Boolean).join(' ');
    this.accessibilityInformation = { label: model.accessibleLabel(session, { folders, subpath }), role: 'treeitem' };
    this.tooltip = tooltips.session(session, { extra: section === 'active' ? [['Window', session.inPanel ? 'this one' : 'another VS Code window']] : [] });
    this.iconPath = new vscode.ThemeIcon(look.icon, new vscode.ThemeColor(look.color));
    this.contextValue = contextOf(session, section, folders);
    if (opens) this.command = { command: 'familiar.open', title: 'Open', arguments: [this] };
  }
}

/**
 * Context value: `<section>.<kind>` plus flags the menus match on. A session that is saved or in the background and whose
 * folder is not exactly an open one ends in `.elsewhere` (the Move to This Window's Folder menu entry matches it).
 */
function contextOf(s, section, folders) {
  if (section === 'archived') return 'archived';
  if (s.inPanel) return `${section}.panelHere`;
  if (s.inOtherWindow) return `${section}.panelOther`;
  const kind = s.kind === 'background' ? `${section}.bg.${s.pid ? 'running' : 'stopped'}${section === 'background' ? '.groupable' : ''}` : `${section}.saved`;
  return model.isElsewhere(s, folders) ? `${kind}.elsewhere` : kind;
}

/**
 * Context value of a folder group: `folderGroup.<section>`, then `.unknown` for the group without a folder, else
 * `.elsewhere` when the folder is not one of this window's, then `.aliased` when the user renamed it; menus match on these.
 */
function folderGroupContext(section, group) {
  const running = group.items.some((i) => model.isRunningJob(i.session)) ? '.running' : '';
  if (group.unknown) return `folderGroup.${section}.unknown${running}`;
  return `folderGroup.${section}${group.workspace ? '' : '.elsewhere'}${group.aliased ? '.aliased' : ''}${running}`;
}

/** What a screen reader says for a folder group: label, whose folder it is, the sessions per state, the real path. */
function folderGroupLabel(group) {
  const whose = group.unknown ? 'unknown folder' : group.workspace ? 'this window\'s folder' : 'other folder';
  const counts = group.states.map(([noun, n]) => `${n} ${noun}`).join(', ');
  const sessions = `${group.count} session${group.count === 1 ? '' : 's'}${counts ? `: ${counts}` : ''}`;
  return [group.label, whose, sessions, group.path].filter(Boolean).join(', ');
}

/** Every session of a project tree node and of the folders below it. */
function allSessions(node) {
  return [...node.sessions, ...node.folders.flatMap(allSessions)];
}

/** A collapsible group or folder. */
class NodeItem extends vscode.TreeItem {
  constructor(id, label, description, children, context, icon, expanded = true) {
    super(label, expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
    this.id = id;
    this.description = description;
    this.children = children;
    this.contextValue = context;
    if (icon) this.iconPath = icon;
  }
}

/** One row with an error icon; its first line is the label, the whole text the tooltip. */
function errorRow(text) {
  const item = new vscode.TreeItem(text.split('\n')[0]);
  item.iconPath = new vscode.ThemeIcon('error');
  item.tooltip = text;
  item.accessibilityInformation = { label: `Error: ${item.label}`, role: 'treeitem' };
  return item;
}

/** The row shown before the first listing arrives, so an empty view is not mistaken for "nothing here". */
function loadingRow(what) {
  const item = new vscode.TreeItem(`Loading ${what}…`);
  item.iconPath = new vscode.ThemeIcon('loading~spin');
  item.accessibilityInformation = { label: `Loading ${what}`, role: 'treeitem' };
  return item;
}

/** Shared plumbing of the four views: change event, error row, children of nodes. */
class BaseProvider {
  constructor() {
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
    this.error = undefined;
    this.notice = undefined;
    this.expandMode = undefined;
    this.generation = 0;
  }

  /** Expand-all (true) or collapse-all (false) once chosen, else the node's default. */
  expandedOr(fallback) {
    return this.expandMode === undefined ? fallback : this.expandMode;
  }

  /** Node id per expand generation, so VS Code applies a new collapsible state instead of the remembered one. */
  nodeId(id) {
    return this.generation ? `${id}#${this.generation}` : id;
  }

  /** Expand (true) or collapse (false) every node. */
  setExpanded(expanded) {
    this.expandMode = expanded;
    this.generation += 1;
    this.changed();
  }

  changed() {
    this.emitter.fire();
  }

  /**
   * One node per folder group of `sessions` (Background and Archived grouped by folder; `aliases` = the user's labels).
   * A row shows its folder below the group's root first, so nothing is ambiguous; the description of a node is its count,
   * then the folder that holds it. `node.folder` carries what the commands and drops need: the root and the group's sessions.
   */
  folderNodes(sessions, section, aliases) {
    return this.data.folderGroups(sessions, aliases).map((g) => {
      const description = [String(g.count), g.description].filter(Boolean).join(' · ');
      const item = new NodeItem(this.nodeId(`folder:${section}:${g.key}`), g.label, description,
        () => g.items.map(({ session, subpath }) => new SessionItem(session, section, this.data.folders, { opens: section !== 'archived', subpath, root: g.unknown ? undefined : g.root })),
        folderGroupContext(section, g), new vscode.ThemeIcon(g.workspace ? 'root-folder' : 'folder'), this.expandedOr(true));
      item.tooltip = tooltips.folder({ label: g.label, path: g.path, states: g.states });
      item.accessibilityInformation = { label: folderGroupLabel(g), role: 'treeitem' };
      item.folder = { section, path: g.unknown ? undefined : g.root, key: g.key, label: g.label, unknown: g.unknown, sessions: g.items.map((i) => i.session) };
      return item;
    });
  }

  dispose() {
    this.emitter.dispose();
  }

  getTreeItem(element) {
    return element;
  }

  getChildren(element) {
    if (element && element.children) return element.children();
    if (this.error) return [errorRow(this.error)];
    return this.notice ? [errorRow(this.notice), ...this.roots()] : this.roots();
  }
}

/** Explorer-like tree of every saved conversation under the open folders, with its live state. */
class ProjectsProvider extends BaseProvider {
  constructor(data) {
    super();
    this.data = data;
  }

  roots() {
    if (this.data.projectsLoading && !this.data.projects.length) return [new vscode.TreeItem('Loading sessions…')];
    this.aliases = this.data.store().alias;
    const byId = new Map(this.data.sessions.filter((s) => s.sessionId).map((s) => [s.sessionId, s]));
    const merged = this.data.projects.map((p) => (byId.has(p.sessionId) ? { ...p, ...byId.get(p.sessionId), title: p.title } : p));
    const roots = this.data.folders.map((root) => model.buildProjectTree(root, merged.filter((s) => model.isInside(s.cwd, [root])), this.data.compare()));
    const tree = roots.length === 1 ? this.children(roots[0]) : roots.map((r) => this.folderItem(r));
    const open = this.openGroup();
    return open ? [open, ...tree] : tree;
  }

  /**
   * Chat-panel sessions of every VS Code window on this host as a group on top, like Explorer's Open Editors: a group
   * inside this tree takes exactly its rows, where a separate view would keep VS Code's minimum pane height.
   */
  openGroup() {
    const open = this.data.sessions.filter((s) => s.inPanel || s.inOtherWindow).sort(this.data.compare());
    if (!open.length) return undefined;
    const item = new NodeItem(this.nodeId('group:open'), 'Open in Chat', String(open.length),
      () => open.map((s) => new SessionItem(s, 'active', this.data.folders)), 'projects.openGroup',
      new vscode.ThemeIcon('comment-discussion'), this.expandedOr(true));
    item.tooltip = tooltips.sentence('Sessions open in a Claude Code chat panel, in this or another VS Code window');
    return item;
  }

  children(node) {
    return [...node.folders.map((f) => this.folderItem(f)), ...node.sessions.map((s) => new SessionItem(s, 'projects', this.data.folders))];
  }

  folderItem(node) {
    // A plain codicon, not the file-icon theme (resourceUri), so folder and session rows share one indent.
    const key = grouping.rootKey(node.path);
    const alias = text.cleanDisplay((this.aliases || {})[key]);
    const label = alias || text.cleanDisplay(node.name);
    const item = new NodeItem(this.nodeId(`folder:${node.path}`), label, String(model.countSessions(node)), () => this.children(node),
      alias ? 'projects.folder.aliased' : 'projects.folder', new vscode.ThemeIcon('folder'), this.expandedOr(false));
    const states = model.stateCounts(allSessions(node));
    item.tooltip = tooltips.folder({ label, path: node.path, states });
    item.accessibilityInformation = { label: folderGroupLabel({ label, workspace: this.data.folders.some((f) => model.sameFolder(f, node.path)), count: model.countSessions(node), states, path: text.cleanDisplay(node.path) }), role: 'treeitem' };
    item.folder = { section: 'projects', path: node.path, key, label, unknown: false, sessions: [] };
    return item;
  }
}

/** Agent-view sessions by folder, or by the user's own groups (Ungrouped last) in custom mode; archived ones left out. */
class BackgroundProvider extends BaseProvider {
  constructor(data) {
    super();
    this.data = data;
  }

  /** One store snapshot per render: O(keys + sessions), not their product. */
  roots() {
    if (!this.data.agentsLoaded) return [loadingRow('background sessions')];
    const store = this.data.store();
    const live = this.data.background().filter((s) => !this.data.archived(s, store));
    if (this.data.groupBy() === 'folder') return this.folderNodes(live, 'background', store.alias);
    return model.groupBackground(live, store, this.data.compare()).map((g) => {
      const item = new NodeItem(
        this.nodeId(`group:${g.name}`), g.name, String(g.sessions.length),
        () => g.sessions.map((s) => new SessionItem(s, 'background', this.data.folders)),
        g.name === model.UNGROUPED ? 'background.ungrouped' : 'background.group', undefined, this.expandedOr(true));
      item.accessibilityInformation = { label: `${g.name}, group, ${g.sessions.length} session${g.sessions.length === 1 ? '' : 's'}`, role: 'treeitem' };
      return item;
    });
  }
}

/** Archived agent-view sessions, by folder when Background is grouped by folder, else one flat list; their only action is Unarchive. */
class ArchivedProvider extends BaseProvider {
  constructor(data) {
    super();
    this.data = data;
  }

  /** One store snapshot per render: O(keys + sessions), not their product. */
  roots() {
    if (!this.data.agentsLoaded) return [loadingRow('archived sessions')];
    const store = this.data.store();
    const archived = this.data.background().filter((s) => this.data.archived(s, store));
    if (this.data.groupBy() === 'folder') return this.folderNodes(archived, 'archived', store.alias);
    return archived.sort(this.data.compare())
      .map((s) => new SessionItem(s, 'archived', this.data.folders, { opens: false }));
  }
}

/** Search results: each matching session with its matching sentences; clicking either opens the session. */
class SearchProvider extends BaseProvider {
  constructor(data) {
    super();
    this.data = data;
    this.results = [];
  }

  roots() {
    return this.results.map(({ session, hits, count }) => {
      const item = new SessionItem(session, 'search', this.data.folders);
      item.id = this.nodeId(item.id);
      item.collapsibleState = !hits.length ? vscode.TreeItemCollapsibleState.None
        : (this.expandedOr(true) ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
      item.description = [model.describe(session), count ? `${count} match${count === 1 ? '' : 'es'}` : 'title'].filter(Boolean).join(' · ');
      item.children = () => hits.map((h, i) => {
        const row = new vscode.TreeItem(h.sentence, vscode.TreeItemCollapsibleState.None);
        row.id = this.nodeId(`hit:${model.keyOf(session)}:${i}`);
        row.iconPath = new vscode.ThemeIcon(h.role === 'you' ? 'account' : 'comment');
        row.tooltip = `${h.role === 'you' ? 'You' : 'Assistant'}: ${h.sentence}`;
        row.session = session;
        row.contextValue = 'search.hit';
        row.command = { command: 'familiar.open', title: 'Open', arguments: [row] };
        return row;
      });
      return item;
    });
  }
}

module.exports = { ProjectsProvider, BackgroundProvider, ArchivedProvider, SearchProvider };
