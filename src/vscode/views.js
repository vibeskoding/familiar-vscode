'use strict';
// Tree views of Familiar: Search (while a search is active), Projects (with Chat Panel on top), Background, Archived.
const crypto = require('crypto');
const vscode = require('vscode');
const { grouping, model, text } = require('../core');
const tooltips = require('./tooltips');
const statusIcons = require('./status-icons');
const { uriOf } = require('./session-uri');
const { DrawnRows } = require('./views-drawn');
const { listSignature, unitSignaturesAsync, sameUnits } = require('./render-signature');
const { STALE, drain, drainAsync, mapSliced, sliceUsed } = require('./slices');

// Folders, Chat Panel and groups of Projects, Background and Archived always start collapsed, also after Reload Window; Expand All is the
// user's choice and lasts for the window session. Search results are a fresh user action: they start expanded (SearchProvider).
const DEFAULT_EXPANDED = false;
const EPOCH_BYTES = 6;
const MS_PER_MINUTE = 60000;
const KEY_SEPARATOR = '\u0000';
/** A random token per provider, so the node ids of one activation never repeat in the next (a Reload Window starts a new extension host). */
const newEpoch = () => crypto.randomBytes(EPOCH_BYTES).toString('base64url');

// `inPanel`, `inOtherWindow` and `continued` are written only as the boolean `true` by our own code (`core/sources.js`,
// `core/projects.js`), so the `src/vscode` files test them by truthiness; the strict rule (`model.isFlag`) governs the
// model, where a row from `claude agents --json` could carry any type. `pid` is different: it comes from the CLI, so every
// liveness decision in `src/vscode` uses `model.hasPid` (or `model.isRunningJob`, which adds the listed working state).

/** The tooltip row that says which window a chat-panel session is open in: for the Chat Panel group and for panel rows of Background. */
function windowRow(session, section) {
  const shown = section === 'active' || (section === 'background' && (session.inPanel || session.inOtherWindow));
  return shown ? [['Window', session.inPanel ? 'this one' : 'another VS Code window']] : [];
}

/**
 * The state word of a row's description. Colour must not carry a status alone (WCAG 1.4.1): needs input, failed, interrupted and
 * rewound have a word from the model; a job or conversation that stopped without failing gets `stopped`, so it is told from a
 * done one by more than the colour.
 */
const stateWordOf = (session) => model.stateWord(session) || (model.stateOf(session) === 'stopped' ? 'stopped' : '');

/** The word that marks a row whose session has a tab in Familiar's panel (the state colour icon stays; a word, so colour is not alone). */
const FAMILIAR_TAG = 'Familiar';

/**
 * One session row; `section` decides its context menu. `subpath` (the folder below its group's root) leads the description,
 * `root` is that group's root (a drop on the row means the group the user sees). A needs-input or failed session says so in
 * words, not by colour alone, and every row has a label for screen readers.
 */
class SessionItem extends vscode.TreeItem {
  constructor(session, section, folders, { opens = true, subpath = '', root, retry = false, familiar = false, archived = false, grouped = false, icons = statusIcons.fallback } = {}) {
    super(model.labelOf(session), vscode.TreeItemCollapsibleState.None);
    this.session = session;
    // Two running jobs can share a conversation: a background row's id carries its job id, so ids stay unique in the tree.
    this.id = `${section}:${model.keyOf(session)}${session.kind === 'background' && session.id ? `:${session.id}` : ''}`;
    // What a drop of the row in another window opens (session-editor.js). The bullet stays the icon.
    this.resourceUri = uriOf(session.sessionId);
    this.groupRoot = root;
    this.description = [subpath, [stateWordOf(session), model.describe(session)].filter(Boolean).join(' '), familiar ? FAMILIAR_TAG : ''].filter(Boolean).join(' ');
    this.accessibilityInformation = { label: model.accessibleLabel(session, { folders, subpath, familiar, archived }), role: 'treeitem' };
    this.tooltip = tooltips.session(session, { folders, archived, extra: [...windowRow(session, section), ...(familiar ? [['Familiar panel', 'open in this window']] : [])] });
    this.iconPath = icons(model.iconNameOf(session, { folders, archived }));
    this.contextValue = contextOf(session, section, folders, retry);
    // A Background row inside a user group (not Ungrouped): only such a row offers Remove from Group.
    if (grouped) this.contextValue = this.contextValue.replace('.groupable', '.groupable.grouped');
    if (opens) this.command = { command: 'familiar.open', title: 'Open', arguments: [this] };
  }
}

/**
 * Context value: `<section>.<kind>` plus flags the menus match on. A session that is saved or in the background and whose
 * folder is not exactly an open one adds `.elsewhere` (Move to This Project matches it); one the chat panel refused since
 * its last activity ends in `.retry` (Retry in Chat Panel matches it); a job waiting out its Dismiss restore window ends in
 * `.dismissing` (Dismiss does not match it again). An archived row is `archived`, or `archived.running`
 * while its process runs (Stop and Kill match that).
 */
function contextOf(s, section, folders, retry = false) {
  if (section === 'archived') return model.hasPid(s) ? 'archived.running' : 'archived';
  if (s.inPanel) return `${section}.panelHere`;
  if (s.inOtherWindow) return `${section}.panelOther`;
  const kind = s.kind === 'background' ? `${section}.bg.${model.hasPid(s) ? 'running' : 'stopped'}${section === 'background' ? '.groupable' : ''}` : `${section}.saved`;
  return `${model.isElsewhere(s, folders) ? `${kind}.elsewhere` : kind}${retry ? '.retry' : ''}${s.dismissing ? '.dismissing' : ''}`;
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

/**
 * What a screen reader says for a folder group: label, whose folder it is, the sessions per state, the real path. A folder below
 * one of this window's folders (`group.inside`) is not an "other folder".
 */
function folderGroupLabel(group) {
  const whose = group.unknown ? 'unknown folder' : group.workspace ? 'this window\'s folder' : group.inside ? 'inside this window\'s folder' : 'other folder';
  const counts = group.states.map(([noun, n]) => `${n} ${noun}`).join(', ');
  const sessions = `${group.count} session${group.count === 1 ? '' : 's'}${counts ? `: ${counts}` : ''}`;
  return [group.label, whose, sessions, group.path].filter(Boolean).join(', ');
}

// An error row's tooltip holds the whole message (a CLI error is at most 300 characters): up to six wrapped lines.
const ERROR_LINES = 6;

/** The description of a parent row: `· <count>`, in the style of a session row's `· <age>`. */
const countText = (n) => `· ${n}`;

const isBackgroundRow = (s) => s.kind === 'background';

/**
 * The rows of Background: its background rows plus the sessions open in a chat panel (this window and others), one row per
 * conversation. A job row of a conversation that any panel process holds is never shown; of the panel processes only the chats
 * (`model.isOpenChat`: they have a transcript) are. When a conversation has a panel row and a background job row, the panel row is shown, always: a second process next
 * to a chat panel is the fork case, and the panel row's menu is the safe one. Panel rows are never archived: the caller passes only
 * the rows that are not. O(n).
 */
function withPanelRows(live, panels) {
  const inPanel = new Set(panels.map((s) => s.sessionId).filter(Boolean));
  const open = new Map();
  for (const s of panels) if (model.isOpenChat(s) && !open.has(s.sessionId)) open.set(s.sessionId, s);
  return [...live.filter((s) => !(s.sessionId && inPanel.has(s.sessionId))), ...open.values()];
}

/**
 * Context value of a custom group of Background: `background.group` (`background.ungrouped` for the group without a user
 * name), plus `.running` when one of its sessions runs, so Stop All and Kill All match only then.
 */
function customGroupContext(name, sessions) {
  const running = sessions.some((s) => model.isRunningJob(s)) ? '.running' : '';
  return `${name === model.UNGROUPED ? 'background.ungrouped' : 'background.group'}${running}`;
}

/** Every session of a project tree node and of the folders below it. */
function allSessions(node) {
  return [...node.sessions, ...node.folders.flatMap(allSessions)];
}

/**
 * A collapsible group or folder. `childrenGen` is a generator function that builds its rows (and yields where it may pause, see slices.js):
 * `children()` builds them at once, `childrenAsync()` in time slices, once per row object (VS Code and the redraw check share the build).
 * `sessions` are all sessions below it: while it is closed it stands for the active one (active-session-mark.js).
 */
class NodeItem extends vscode.TreeItem {
  constructor(id, label, description, childrenGen, context, icon, expanded, sessions) {
    super(label, expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
    this.id = id;
    this.description = description;
    this.children = () => drain(childrenGen());
    let built;
    this.childrenAsync = () => {
      if (!built) built = drainAsync(childrenGen()).catch((e) => { built = undefined; throw e; });
      return built;
    };
    this.contextValue = context;
    this.sessionIds = sessions.map((s) => s.sessionId).filter(Boolean);
    if (icon) this.iconPath = icon;
  }
}

/** The sessions of `list` whose folder lies inside `root`; the answer is computed once per distinct folder. O(S) plus one path check per distinct folder. */
function insideOf(list, root) {
  const known = new Map();
  return list.filter((s) => {
    if (!known.has(s.cwd)) known.set(s.cwd, model.isInside(s.cwd, [root]));
    return known.get(s.cwd);
  });
}

const refIds = new WeakMap();
let nextRefId = 1;
/** A small number that names the object `o` for as long as it lives (0 for none); equal objects get equal numbers only when they are the same object. */
function refId(o) {
  if (!o || typeof o !== 'object') return 0;
  if (!refIds.has(o)) refIds.set(o, nextRefId++);
  return refIds.get(o);
}

/** One row with an error icon; its first line is the label, the whole text the tooltip. */
function errorRow(text) {
  const item = new vscode.TreeItem(text.split('\n')[0]);
  item.iconPath = new vscode.ThemeIcon('error');
  item.tooltip = tooltips.sentence(text, { maxLines: ERROR_LINES });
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

/** Shared plumbing of the four views: change event, error row, children of nodes, the redraw check and the row build. */
class BaseProvider {
  constructor() {
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
    /** The rows VS Code holds: which one may be revealed, and its parent. */
    this.drawn = new DrawnRows();
    this.error = undefined;
    this.notice = undefined;
    this.expandMode = undefined;
    this.defaultExpanded = DEFAULT_EXPANDED;
    this.epoch = newEpoch();
    this.generation = 0;
    /** True while the view is on screen (the extension sets it from the tree view); a hidden view is not compared, it just fires. */
    this.isVisible = () => false;
    /** Ids of the rows whose children VS Code has fetched: only these are hashed below the root list (see `changed`). */
    this.fetched = new Set();
    /** Fingerprints of the root list and of every fetched row's children as of the last fire; undefined until the first one, or after a fire while hidden. */
    this.units = undefined;
    /** The input key the fingerprints in `units` were taken at: a poll whose key is the same builds nothing. */
    this.firedKey = undefined;
    /** Counts `changed()` calls: a check whose number is no longer the latest was overtaken and is dropped. */
    this.seq = 0;
    /** The root rows built for `key`, and the build in flight for `inFlight.key` (one build serves the redraw check and VS Code's fetch). */
    this.memo = undefined;
    this.inFlight = undefined;
    /** The group and folder nodes of the latest build by id, with the round (`check`) that saw them: VS Code can hold older node objects (see `childrenOf`). */
    this.nodes = new Map();
    this.round = 0;
  }

  /** Expand-all (true) or collapse-all (false) once chosen, else the view's default (collapsed, except for search results). */
  expandedOr(fallback = this.defaultExpanded) {
    return this.expandMode === undefined ? fallback : this.expandMode;
  }

  /**
   * Node id per activation and expand generation. VS Code keeps the expansion state it remembers by id (also across Reload
   * Window), so an id that repeats would bring back an old expansion: the epoch makes every node of a new activation start at
   * its collapsible state, and each Expand All or Collapse All starts a new generation.
   */
  nodeId(id) {
    return `${id}#${this.epoch}.${this.generation}`;
  }

  /** Tell VS Code to fetch the rows again. */
  redraw() {
    this.drawn.outdate();
    this.emitter.fire();
  }

  /** Expand (true) or collapse (false) every node. */
  setExpanded(expanded) {
    this.expandMode = expanded;
    this.generation += 1;
    return this.changed();
  }

  /** What the rows depend on besides the sessions and projects; a provider adds its own (the search results). */
  extraKey() {
    return '';
  }

  /**
   * One string that changes whenever anything the rows are built from changes: the session and project lists (by identity: the extension
   * keeps the same array while the content is the same, see stable-rows.js), the extension's own state (`data.stateKey`: settings, store,
   * folders, removals, retry marks), the expand mode, the error and notice rows, and the minute (relative ages). Equal keys mean
   * equal rows, so the build and the comparison are skipped. O(store) per call.
   */
  inputKey() {
    const d = this.data;
    const state = typeof d.stateKey === 'function' ? d.stateKey() : JSON.stringify([d.store && d.store(), d.folders]);
    return [state, refId(d.sessions), refId(d.projects), d.agentsLoaded, d.projectsLoading, this.expandMode, this.generation, this.error, this.notice,
      Math.floor(Date.now() / MS_PER_MINUTE), statusIcons.highContrastLight(), this.extraKey()].join(KEY_SEPARATOR);
  }

  /**
   * Tell VS Code to rebuild the view, but only when what a row shows (or a command reads from it) changed since the last time: VS Code
   * rebuilds every row on a fire, and a click that lands in that moment loses its row. Only what VS Code has materialised is compared:
   * the root rows and the children of every row it asked children for (`getChildren`); the rows below a row it never expanded are neither built nor compared: when it expands one, its children are built then, from the node of the latest build with that id (`childrenOf`), so they show the current data even if no fire happened since.
   * A hidden view fires as before (VS Code ignores it and builds the view when it is shown); a failing build fires. The rows are built in
   * time slices (no block longer than about 20 ms) and shared with VS Code's own fetch; a newer call overtakes an older, still running one.
   * A check that finds nothing changed fires nothing, so VS Code keeps the node objects of the last fire: the nodes of the latest build are
   * remembered by id (`nodes`) and `childrenOf` builds the children of a held node from them.
   * Resolves when the check is over. Same key as at the last fire: O(store), nothing built. Otherwise O(rows built).
   */
  changed() {
    if (!this.isVisible()) {
      this.units = undefined;
      this.firedKey = undefined;
      this.redraw();
      return Promise.resolve();
    }
    const seq = this.seq + 1;
    this.seq = seq;
    return this.check(seq);
  }

  async check(seq) {
    const overtaken = () => seq !== this.seq;
    try {
      const key = this.inputKey();
      if (this.units && key === this.firedKey) return;
      const roots = await this.rootsFor(key, overtaken);
      if (roots === STALE || overtaken()) return;
      const round = this.round + 1;
      this.round = round;
      this.register(roots);
      const next = await unitSignaturesAsync(roots, this.fetched, { stale: overtaken, onRows: (rows) => this.register(rows) });
      if (next === STALE || overtaken()) return;
      for (const [id, entry] of this.nodes) if (entry.round < round) this.nodes.delete(id);
      this.fetched = new Set([...this.fetched].filter((id) => next.has(id)));
      this.firedKey = key;
      if (sameUnits(next, this.units)) return;
      this.units = next;
      this.redraw();
    } catch {
      this.units = undefined;
      this.firedKey = undefined;
      this.redraw();
    }
  }

  /**
   * The root rows for `key`: the memo, the build in flight for it, or a new build in time slices. `stale()` is asked after each pause of a
   * build this call starts; when it says true the build is dropped and `STALE` resolves (a caller that needs the rows asks again). A build
   * whose inputs changed while it ran is returned to its caller but not kept. Never two builds for one key.
   */
  rootsFor(key, stale) {
    if (this.memo && this.memo.key === key) return Promise.resolve(this.memo.rows);
    if (this.inFlight && this.inFlight.key === key) return this.inFlight.promise;
    const flight = { key };
    flight.promise = drainAsync(this.rootItemsGen(), { stale }).then((rows) => {
      if (rows !== STALE && this.inputKey() === key) {
        this.memo = { key, rows };
        this.register(rows);
      }
      return rows;
    }).finally(() => { if (this.inFlight === flight) this.inFlight = undefined; });
    this.inFlight = flight;
    return flight.promise;
  }

  /** Remember the group and folder nodes of `rows` (the latest build) by id. O(rows). */
  register(rows) {
    for (const row of rows) if (row.id !== undefined && typeof row.children === 'function') this.nodes.set(row.id, { node: row, round: this.round });
  }

  /** The root rows as VS Code asks for them: shared with the redraw check, never an overtaken build. */
  async rootItems() {
    for (;;) {
      const rows = await this.rootsFor(this.inputKey());
      if (rows !== STALE) return rows;
    }
  }

  /** The error row, the notice row and the root rows, as a generator (see slices.js); `rootItems` and `rootItemsSync` run it. */
  *rootItemsGen() {
    if (this.error) return [errorRow(this.error)];
    const rows = yield* this.rootsGen();
    return this.notice ? [errorRow(this.notice), ...rows] : rows;
  }

  /** The root rows built at once (no pauses). */
  roots() {
    return drain(this.rootsGen());
  }

  /** True when the chat panel refused `s` since its last activity (Retry in Chat Panel applies). */
  retryOf(s) {
    return Boolean(this.data.retryable && this.data.retryable(s));
  }

  /** True when `s` is open in a tab of this window's Familiar panel (the panel registry decides; it is not a state, see docs/chat-panel-decisions.md D-5). */
  inFamiliar(s) {
    return Boolean(this.data.inFamiliarPanel && this.data.inFamiliarPanel(s));
  }

  /** One session row of `section`: the image set, the tab mark and whether the session is archived come from the data. */
  sessionItem(session, section, options = {}, store = this.data.store()) {
    // Only background rows are ever archived (the Archived view lists no others).
    const archived = isBackgroundRow(session) && Boolean(this.data.archived && this.data.archived(session, store));
    return new SessionItem(session, section, this.data.folders, { icons: this.data.statusIcon, familiar: this.inFamiliar(session), archived, ...options });
  }

  /** One session row of `section` for a folder group's item. */
  groupRow(section, g, { session, subpath }) {
    return this.sessionItem(session, section, {
      opens: section !== 'archived', subpath, root: g.unknown ? undefined : g.root, retry: section !== 'archived' && this.retryOf(session),
    }, this.store);
  }

  /** The rows of folder group `g` in `section`: each shows its folder below the group's root first. A generator (time slices). */
  *groupRowsGen(g, section) {
    return yield* mapSliced(g.items, (item) => this.groupRow(section, g, item));
  }

  groupRows(g, section) {
    return drain(this.groupRowsGen(g, section));
  }

  /**
   * One node per folder group of `sessions` (Background and Archived grouped by folder; `aliases` = the user's labels).
   * A row shows its folder below the group's root first; the description of a node is `· <count>` (the path is in its
   * tooltip). `node.folder` carries what the commands and drops need: the root and the group's sessions.
   * In a window with one folder, that folder's own group has no node: its rows come first, at the top level (its batch
   * actions are in the view title's "This Project's Sessions" submenu). A generator (time slices).
   */
  *folderNodesGen(sessions, section, aliases) {
    const single = this.data.folders.length === 1;
    const out = [];
    for (const g of this.data.folderGroups(sessions, aliases)) {
      if (single && g.workspace) {
        out.push(...yield* this.groupRowsGen(g, section));
        continue;
      }
      const item = new NodeItem(this.nodeId(`folder:${section}:${g.key}`), g.label, countText(g.count),
        () => this.groupRowsGen(g, section),
        folderGroupContext(section, g), new vscode.ThemeIcon(g.workspace ? 'root-folder' : 'folder'), this.expandedOr(), g.items.map((i) => i.session));
      const states = section === 'archived' ? [[model.STATUSES.archived.label.toLowerCase(), g.count]] : g.states;
      item.tooltip = tooltips.folder({ label: g.label, path: g.path, states });
      item.accessibilityInformation = { label: folderGroupLabel({ ...g, states }), role: 'treeitem' };
      // The batch actions apply to background jobs only: a session open in a chat panel is never stopped, removed or moved by them.
      item.folder = { section, path: g.unknown ? undefined : g.root, key: g.key, label: g.label, unknown: g.unknown, sessions: g.items.map((i) => i.session).filter(isBackgroundRow) };
      out.push(item);
      if (sliceUsed()) yield;
    }
    return out;
  }

  folderNodes(sessions, section, aliases) {
    return drain(this.folderNodesGen(sessions, section, aliases));
  }

  dispose() {
    this.emitter.dispose();
    this.drawn.dispose();
  }

  getTreeItem(element) {
    return element;
  }

  /** The rows below `element` (VS Code expands it), or the root rows. Resolves in time slices; the rows of one element are built once. */
  async getChildren(element) {
    const parent = element && element.children ? element : undefined;
    const rows = await (parent ? this.childrenOf(parent) : this.rootItems());
    this.drawn.keep(parent, rows);
    return rows;
  }

  /** `TreeView.reveal` needs it; asked only for a drawn row. O(1). */
  getParent(element) {
    return this.drawn.parentOf(element);
  }

  /**
   * The children of `element`, remembering that VS Code fetched them (`fetched`). The first fetch of a row also records the fingerprint of
   * those children as their baseline, so expanding a row does not by itself make the next poll fire. A poll that changed nothing a root row
   * shows fires nothing, so VS Code can hold a node of an older build: its children come from the node of the latest build with the same
   * id (`nodes`), never from the data the held node captured; the held node is used only when its id is gone. O(children).
   */
  async childrenOf(element) {
    const latest = element.id !== undefined && this.nodes.get(element.id);
    const node = latest ? latest.node : element;
    const children = await (typeof node.childrenAsync === 'function' ? node.childrenAsync() : node.children());
    if (Array.isArray(children)) this.register(children);
    if (element.id !== undefined && !this.fetched.has(element.id)) {
      this.fetched.add(element.id);
      if (this.units && Array.isArray(children)) this.units.set(element.id, listSignature(children));
    }
    return children;
  }
}

/** Explorer-like tree of every saved conversation under the open folders, with its live state. */
class ProjectsProvider extends BaseProvider {
  constructor(data) {
    super();
    this.data = data;
  }

  *rootsGen() {
    if (this.data.projectsLoading && !this.data.projects.length) return [new vscode.TreeItem('Loading sessions…')];
    // One store snapshot per render, also for the rows of folders built later.
    this.store = this.data.store();
    this.aliases = this.store.alias;
    // Every listed row, also a job whose removal is waiting: until `claude rm` runs it is still a running job, and Open or Attach
    // on its row must go through the hand-off guard instead of starting a second process on the conversation.
    const byId = new Map(this.data.sessions.filter((s) => s.sessionId).map((s) => [s.sessionId, s]));
    // A conversation open in a chat panel (this window or another) is listed once, in the Chat Panel group on top, not again in
    // the folder tree; it returns to its folder when its panel closes. O(sessions + projects).
    const openChats = new Set(this.data.sessions.filter(model.isOpenChat).map((s) => s.sessionId));
    const merged = this.data.projects.filter((p) => !openChats.has(p.sessionId))
      .map((p) => (byId.has(p.sessionId) ? this.withJob(p, byId.get(p.sessionId)) : p));
    const roots = this.data.folders.map((root) => model.buildProjectTree(root, insideOf(merged, root), this.data.compare()));
    const tree = roots.length === 1 ? yield* this.childrenGen(roots[0]) : yield* mapSliced(roots, (r) => this.folderItem(r));
    const open = this.openGroup();
    return open ? [open, ...tree] : tree;
  }

  /** A saved row with its listed job's live fields; `dismissing` while that job waits out its Dismiss restore window. */
  withJob(saved, job) {
    const row = { ...saved, ...job, title: saved.title };
    return this.data.dismissing && this.data.dismissing(job) ? { ...row, dismissing: true } : row;
  }

  /**
   * Chat-panel sessions of every VS Code window on this host as a group on top, like Explorer's Open Editors: a group
   * inside this tree takes exactly its rows, where a separate view would keep VS Code's minimum pane height.
   */
  openGroup() {
    const open = this.data.sessions.filter(model.isOpenChat).sort(this.data.compare());
    if (!open.length) return undefined;
    const item = new NodeItem(this.nodeId('group:open'), 'Chat Panel', countText(open.length),
      () => mapSliced(open, (s) => this.sessionItem(s, 'active')), 'projects.openGroup',
      this.data.chatPanelIcon || new vscode.ThemeIcon('comment-discussion'), this.expandedOr(), open);
    item.tooltip = tooltips.sentence('Sessions open in a Claude Code chat panel, in this or another VS Code window');
    item.accessibilityInformation = { label: `Chat Panel, group, ${open.length} session${open.length === 1 ? '' : 's'} open in a chat panel`, role: 'treeitem' };
    return item;
  }

  /**
   * A folder's sub-folders first (by name; the sort never moves them), then its own sessions (in the view's sort), like the
   * Explorer: sessions right under the Chat Panel group would read as part of it.
   */
  *childrenGen(node) {
    const folders = yield* mapSliced(node.folders, (f) => this.folderItem(f));
    const sessions = yield* mapSliced(node.sessions, (s) => this.sessionItem(s, 'projects', { retry: this.retryOf(s) }, this.store));
    return [...folders, ...sessions];
  }

  children(node) {
    return drain(this.childrenGen(node));
  }

  /** Familiar's mark for a folder that holds a session with a tab in Familiar's panel, else the plain folder. */
  folderIcon(sessions) {
    return this.data.chatPanelIcon && sessions.some((s) => this.inFamiliar(s)) ? this.data.chatPanelIcon : new vscode.ThemeIcon('folder');
  }

  folderItem(node) {
    // A plain codicon, not the file-icon theme (resourceUri), so folder and session rows share one indent.
    const key = grouping.rootKey(node.path);
    const alias = text.cleanDisplay((this.aliases || {})[key]);
    const label = alias || text.cleanDisplay(node.name);
    // The batch actions of a folder apply to every session in it and in the folders below it; never to the folder on disk.
    const sessions = allSessions(node);
    const running = sessions.some((s) => model.isRunningJob(s)) ? '.running' : '';
    const item = new NodeItem(this.nodeId(`folder:${node.path}`), label, countText(model.countSessions(node)), () => this.childrenGen(node),
      `projects.folder${alias ? '.aliased' : ''}${running}`, this.folderIcon(sessions), this.expandedOr(), sessions);
    const states = model.stateCounts(sessions);
    item.tooltip = tooltips.folder({ label, path: node.path, states });
    item.accessibilityInformation = { label: folderGroupLabel({ label, workspace: this.data.folders.some((f) => model.sameFolder(f, node.path)), inside: model.isInside(node.path, this.data.folders), count: model.countSessions(node), states, path: text.cleanDisplay(node.path) }), role: 'treeitem' };
    item.folder = { section: 'projects', path: node.path, key, label, unknown: false, sessions };
    return item;
  }
}

/** Agent-view sessions and the sessions open in a chat panel, by folder, or by the user's own groups (Ungrouped last; a flat list while there is no group) in custom mode; archived ones left out. */
class BackgroundProvider extends BaseProvider {
  constructor(data) {
    super();
    this.data = data;
  }

  /** One store snapshot per render: O(keys + sessions), not their product. */
  *rootsGen() {
    if (!this.data.agentsLoaded) return [loadingRow('background sessions')];
    // Also the snapshot of the folder rows, built later.
    const store = this.data.store();
    this.store = store;
    const live = withPanelRows(this.data.background().filter((s) => !this.data.archived(s, store)), this.data.panelRows());
    if (this.data.groupBy() === 'folder') return yield* this.folderNodesGen(live, 'background', store.alias);
    // Without a group of the user's own there is nothing to tell apart: the sessions are listed directly, with no Ungrouped node.
    if (!(store.groups || []).length) return yield* mapSliced(live.sort(this.data.compare()), (s) => this.sessionItem(s, 'background', { retry: this.retryOf(s) }, store));
    return yield* mapSliced(model.groupBackground(live, store, this.data.compare()), (g) => {
      // The batch actions apply to background jobs only, as for a folder group; a group has no folder on disk, so no path.
      const jobs = g.sessions.filter(isBackgroundRow);
      const item = new NodeItem(
        this.nodeId(`group:${g.name}`), g.name, countText(g.sessions.length),
        () => mapSliced(g.sessions, (s) => this.sessionItem(s, 'background', { retry: this.retryOf(s), grouped: g.name !== model.UNGROUPED }, store)),
        customGroupContext(g.name, jobs), undefined, this.expandedOr(), g.sessions);
      item.accessibilityInformation = { label: `${g.name}, group, ${g.sessions.length} session${g.sessions.length === 1 ? '' : 's'}`, role: 'treeitem' };
      item.folder = { section: 'background', path: undefined, key: undefined, label: g.name, unknown: false, sessions: jobs };
      return item;
    });
  }
}

/** Archived agent-view sessions, by folder when Background is grouped by folder, else one flat list; Unarchive, and Stop, Kill and Delete for a row that runs. */
class ArchivedProvider extends BaseProvider {
  constructor(data) {
    super();
    this.data = data;
  }

  /** One store snapshot per render: O(keys + sessions), not their product. */
  *rootsGen() {
    if (!this.data.agentsLoaded) return [loadingRow('archived sessions')];
    // Also the snapshot of the folder rows, built later.
    const store = this.data.store();
    this.store = store;
    const archived = this.data.background().filter((s) => this.data.archived(s, store));
    if (this.data.groupBy() === 'folder') return yield* this.folderNodesGen(archived, 'archived', store.alias);
    return yield* mapSliced(archived.sort(this.data.compare()), (s) => this.sessionItem(s, 'archived', { opens: false }, store));
  }
}

/** Search results: each matching session with its matching sentences; clicking either opens the session. */
class SearchProvider extends BaseProvider {
  constructor(data) {
    super();
    this.data = data;
    this.defaultExpanded = true;
    this.results = [];
  }

  extraKey() {
    return String(refId(this.results));
  }

  *rootsGen() {
    const store = this.data.store();
    return yield* mapSliced(this.results, ({ session, hits, count }) => {
      const item = this.sessionItem(session, 'search', { retry: this.retryOf(session) }, store);
      item.id = this.nodeId(item.id);
      item.collapsibleState = !hits.length ? vscode.TreeItemCollapsibleState.None
        : (this.expandedOr() ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
      item.description = [model.describe(session), count ? `${count} match${count === 1 ? '' : 'es'}` : 'title'].filter(Boolean).join(' · ');
      // The visible match count is part of the row's accessible name too (WCAG 2.5.3).
      item.accessibilityInformation = { label: `${item.accessibilityInformation.label}, ${count ? `${count} match${count === 1 ? '' : 'es'}` : 'matches the title'}`, role: 'treeitem' };
      item.children = () => hits.map((h, i) => {
        const row = new vscode.TreeItem(h.sentence, vscode.TreeItemCollapsibleState.None);
        row.id = this.nodeId(`hit:${model.keyOf(session)}:${i}`);
        row.iconPath = new vscode.ThemeIcon(h.role === 'you' ? 'account' : 'comment');
        const speaker = h.role === 'you' ? 'You' : 'Assistant';
        row.tooltip = tooltips.sentence(`${speaker}: ${h.sentence}`);
        // The icon says who spoke; a screen reader needs it in words (WCAG 1.1.1, 1.3.1).
        row.accessibilityInformation = { label: `${speaker}: ${h.sentence}`, role: 'treeitem' };
        row.session = session;
        row.contextValue = 'search.hit';
        row.command = { command: 'familiar.open', title: 'Open', arguments: [row] };
        return row;
      });
      return item;
    });
  }
}

module.exports = { SessionItem, ProjectsProvider, BackgroundProvider, ArchivedProvider, SearchProvider, withPanelRows };
