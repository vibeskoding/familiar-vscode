'use strict';
// A bare slash command in the panel (core/command-routes.js): instead of a screen only the terminal shows, the panel opens its own control
// or a view built from what it can read. The page names a command or the number of an action it was shown; the host owns every action.
// Nothing is written and no key or command goes to the session except on the user's click of a row or button that says what it does; the
// editable views (command-views/, docs/command-views.md) ask first for a change that lets code run or widens permissions.
const path = require('path');
const os = require('os');
const vscode = require('vscode');
const protocol = require('../core/panel-protocol');
const host = require('../core/host');
const data = require('../core/command-data');
const { realpathNoShare } = require('../core/safe-path');
const menu = require('../core/composer-menu');
const { route } = require('../core/command-routes');
const { classify, CLASS } = require('../core/input-commands');
const { firstLine } = require('../core/rewind-screen');
const capabilities = require('../core/cli-capabilities');
const { copy, COPY } = require('../core/panel-copy');
const { shortTime, fullTime } = require('../core/chat-history');
const { isTrusted } = require('./cli');
const { revealFolder } = require('./reveal-folder');
const { CommandEdits } = require('./command-edits');
const { skillsView } = require('./command-views/skills');
const { pluginsView } = require('./command-views/plugins');
const { sandboxView } = require('./command-views/sandbox');

/** Views that are a control of the page itself. `/autocompact` opens the window choice of the context popover, which saves the size as the CLI does. */
const PAGE_TARGETS = Object.freeze({ model: 'model', effort: 'effort', focus: 'focus', context: 'context', compactWindow: 'window' });
const SHOWN_CHARS = 2000;
/** Views that act on a session that has run: a chat that is still starting says so instead. */
const NEEDS_SESSION = new Set(['agents', 'tasks', 'changes', 'export', 'addDir']);
/** The name and glyph of each view (command-view.js draws only glyphs it knows). */
const META = Object.freeze({
  rewind: ['rewind', 'cv-rewind'], mcp: ['mcp', 'cv-plug'], hooks: ['hooks', 'cv-hook'], config: ['config', 'cv-sliders'], permissions: ['permissions', 'shield-check'],
  skills: ['skills', 'lightbulb'], plugin: ['plugin', 'tools'], sandbox: ['sandbox', 'cv-lock'],
  usage: ['usage', 'cv-gauge'], status: ['status', 'cv-pulse'], help: ['help', 'cv-list'], memory: ['memory', 'file'],
  fast: ['fast', 'cv-forward'], copy: ['copy', 'copy'], context: ['context', 'cv-gauge'], terminal: ['terminal', 'terminal'],
});
/** A view that is not drawn this long after the command shows its frame with placeholder rows meanwhile (ms). */
const LOADING_AFTER_MS = 150;
const TONES = Object.freeze({ allow: 'ok', ask: 'warn', deny: 'error' });
const APPROVAL_TONES = Object.freeze({ approved: 'ok', rejected: 'error', pending: 'warn' });

const short = (file, home = os.homedir()) => (file === home || file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file);
const tokens = (n) => (n >= 1000000 && n % 100000 === 0 ? `${n / 1000000}m` : `${Math.round(n / 1000)}k`);
const cut = (text) => String(text).slice(0, SHOWN_CHARS);
const metaOf = (view) => (META[view] ? { heading: copy(`cmd.title.${META[view][0]}`), icon: META[view][1] } : {});
/** A permission mode by its name in the panel, or as the file writes it when the panel has no name for it. */
const modeName = (mode) => (Object.prototype.hasOwnProperty.call(COPY, `mode.${mode}`) ? copy(`mode.${mode}`) : mode);
/** The scope of a settings file as a badge of a row. */
const scopeChip = (scope) => ({ text: copy(`cmd.scope.short.${scope}`), tone: 'scope' });
/** The context row: the figures as text, and the meter the page draws from them. */
const contextRow = (usage) => (usage
  ? { label: copy('cmd.context.used'), value: copy('cmd.context.figures', { used: tokens(usage.used), limit: tokens(usage.limit) }), meter: { used: usage.used, limit: usage.limit } }
  : { label: copy('cmd.context.used'), value: copy('cmd.unknown') });

class PanelCommands {
  /**
   * `post(entry, message)`; `composer` (PanelComposer), `rewind` (PanelRewind), `configDir`, `pickFolder(entry)` (the Add directory dialog) and
   * `canPickFolder(entry)` (whether it opens now), `openChanges(entry)`. `input` answers `agentRow(sessionId)` where it can. `claudePath()` is the CLI
   * the editable views run (`run` a seam for host.run).
   */
  constructor({ post, composer, rewind, input, configDir = host.configDir(), pickFolder = () => undefined, canPickFolder = () => true, openChanges = () => undefined, claudePath = () => undefined, run }) {
    Object.assign(this, { post, composer, rewinder: rewind, input, configDir, pickFolder, canPickFolder, openChanges });
    this.edits = new CommandEdits({ commands: this, claudePath, ...(run ? { run } : {}) });
    this.views = new WeakMap();
    this.seq = 0;
  }

  register(router) {
    router.on('command.run', (entry, msg) => this.run(entry, msg.name).catch(() => this.composer.note(entry, 'cmd.failed', 'error', { command: `/${msg.name}` })))
      .on('command.act', (entry, msg) => this.act(entry, msg).catch(() => this.composer.note(entry, 'cmd.failed', 'error', { command: '' })));
    return this;
  }

  /** Handle the bare command `name`; false when it is one that is typed into the session. */
  async run(entry, name, rest = '') {
    const found = route(name, rest);
    if (!found) return false;
    if (found.why) this.terminalOnly(entry, name, found.why);
    else await this.open(entry, name, found.view);
    return true;
  }

  facts(entry) {
    return this.composer.state(entry).facts || {};
  }

  /** A new chat whose session is still starting (or did not start). */
  starting(entry) {
    return this.composer.draft(entry);
  }

  async open(entry, name, view) {
    if (NEEDS_SESSION.has(view) && this.starting(entry)) return this.show(entry, name, { note: copy('cmd.starting'), icon: 'info' });
    if (view === 'context' && !this.facts(entry).tokens) return this.show(entry, name, { note: copy('cmd.context.none'), ...metaOf('context') });
    if (PAGE_TARGETS[view]) return this.post(entry, protocol.message('command.open', { target: PAGE_TARGETS[view] }));
    if (view === 'agents' || view === 'tasks') return this.composer.eventAction(entry, menu.find('agents'), 'agents', view === 'tasks' ? 'tasks' : '');
    // The list of every session (Switch Session): the chosen one opens in a chat tab. This chat's History holds only its own prompts.
    if (view === 'sessions') return vscode.commands.executeCommand('familiar.switchSession');
    if (view === 'changes') return this.openChanges(entry);
    if (view === 'export') return this.composer.exportSession(entry);
    if (view === 'addDir') return this.pickFolder(entry);
    if (view === 'copy') return this.show(entry, name, { note: copy('cmd.copy'), ...metaOf('copy') });
    return this.read(entry, name, view);
  }

  /**
   * Read the view `view` and show it. When the reading takes longer than LOADING_AFTER_MS the page shows the view's frame meanwhile; a reading
   * that fails then shows the failure in that frame, and otherwise goes to the caller (a note under the box, as before).
   */
  async read(entry, name, view) {
    this.seq += 1;
    const seq = this.seq;
    const meta = metaOf(view);
    let loading = false;
    const timer = setTimeout(() => {
      loading = true;
      this.post(entry, protocol.message('command.loading', { seq, title: `/${name}`, ...meta }));
    }, LOADING_AFTER_MS);
    let body;
    try {
      body = await this[view](entry);
    } catch (err) {
      if (!loading) throw err;
      body = { note: copy('cmd.failed', { command: `/${name}` }), tone: 'error' };
    } finally {
      clearTimeout(timer);
    }
    // A newer command was shown meanwhile: this one is not drawn over it.
    if (this.seq !== seq) return undefined;
    return this.show(entry, name, { ...meta, ...body }, seq);
  }

  /**
   * Post the view of `/name`: `{ note?, sections?, buttons?, heading?, icon?, tone?, input? }`, where a row or a button may carry a `run` (an
   * action that closes the view) or a `go(text)` (the next step, drawn in the open view: it resolves the next body), both kept by the host.
   * `seq` is the number a loading frame of the same view already showed.
   */
  show(entry, name, { note, sections = [], buttons = [], heading, icon, tone, input }, seq) {
    const actions = [];
    const keep = (thing) => {
      const { run, go, ...shown } = thing;
      if (!run && !go) return shown;
      actions.push(go ? { go } : { run });
      return { ...shown, action: actions.length - 1, ...(go ? { next: true } : {}) };
    };
    if (seq === undefined) this.seq += 1;
    const id = seq === undefined ? this.seq : seq;
    const message = {
      seq: id, title: `/${name}`, sections: sections.filter((s) => s.rows.length).map((s) => ({ ...s, rows: s.rows.map(keep) })), buttons: buttons.filter(Boolean).map(keep),
      ...(note ? { note } : {}), ...(heading ? { heading } : {}), ...(icon ? { icon } : {}), ...(tone ? { tone } : {}), ...(input ? { input } : {}),
    };
    this.views.set(entry, { seq: id, actions, name, meta: { heading, icon } });
    this.post(entry, protocol.message('command.view', message));
  }

  /**
   * A click on a row or button of the view on the page: only one the host put there, and only once per view. A `go` step draws its result in the
   * same view (same number, so a view the user closed meanwhile stays closed); one that fails draws the failure there.
   */
  async act(entry, { seq, id, text }) {
    const view = this.views.get(entry);
    if (!view || view.seq !== seq || !view.actions[id]) return;
    this.views.delete(entry);
    const { run, go } = view.actions[id];
    if (run) {
      await run();
      return;
    }
    let body;
    try {
      body = await go(typeof text === 'string' ? text : '');
    } catch {
      body = { note: copy('cmd.failed', { command: `/${view.name}` }), tone: 'error', buttons: [] };
    }
    // Another command was opened meanwhile: this step is not drawn over it.
    if (this.seq !== seq) return;
    this.show(entry, view.name, { ...view.meta, ...body }, seq);
  }

  /** Show the terminal, then type the command into it: the user asked for exactly that. */
  inTerminal(entry, name, key = 'cmd.terminal.open') {
    // No session yet: there is no terminal to show.
    if (this.starting(entry)) return undefined;
    return {
      label: copy(key),
      primary: true,
      run: async () => {
        // A command with a screen shows its terminal itself, when the screen opens (queued ones too); another is typed into a shown one.
        if (classify(name) !== CLASS.DIALOG) await this.composer.terminal(entry);
        await this.composer.runCommand(entry, name);
      },
    };
  }

  terminalOnly(entry, name, why) {
    const note = this.starting(entry) ? `${copy(`cmd.why.${why}`)}. ${copy('cmd.starting')}` : copy(`cmd.why.${why}`);
    this.show(entry, name, { note, buttons: [this.inTerminal(entry, name)], ...metaOf('terminal') });
  }

  /** The folder the session works in now, and whether its project files may be read. */
  async folder(entry) {
    const sessionId = entry.state.sessionId;
    const row = sessionId && typeof this.input.agentRow === 'function' ? await this.input.agentRow(sessionId, { maxAgeMs: 2000 }).catch(() => undefined) : undefined;
    const cwd = (row && row.cwd) || entry.state.cwd;
    return { configDir: this.configDir, cwd, trusted: isTrusted() && this.composer.folderTrusted(cwd) };
  }

  /** Open `file` on a click. It is followed again first: what was safe when the view was made may since lead to a share (safe-path.js). */
  openFile(entry, at, file) {
    return async () => {
      const roots = [at.cwd, os.homedir(), at.configDir].filter(Boolean);
      if (!await realpathNoShare(file, roots).catch(() => undefined)) {
        this.composer.note(entry, 'cmd.open.refused', 'error');
        return;
      }
      await vscode.window.showTextDocument(vscode.Uri.file(file));
    };
  }

  /**
   * Show the folder `dir` on a click (in the Explorer or the file manager). It is followed again first, and only to the session's own folders and
   * the home: a folder that settings name and that leads to a share, or one that is gone, is not opened.
   */
  openFolder(entry, own, dir) {
    return async () => {
      if (!await realpathNoShare(dir, [...own, os.homedir()].filter(Boolean)).catch(() => undefined)) {
        this.composer.note(entry, 'cmd.open.dirRefused', 'error');
        return;
      }
      await revealFolder(dir);
    };
  }

  /**
   * The Directories section of /permissions: the folder the session works in, then the ones added to it with where each comes from (the Manage
   * Directory list, so a project's settings count only in a trusted workspace). A click on one shows it. O(folders).
   */
  async dirsSection(entry, cwd) {
    const added = (await this.composer.addedDirs(entry)).filter((d) => d.path !== cwd);
    const own = [cwd, ...added.filter((d) => d.source === 'session').map((d) => d.path)];
    const chip = (d) => (d.source === 'session' ? { text: copy('dirs.session'), tone: 'info' } : scopeChip(d.scope));
    const row = (dir, chips) => ({ label: cut(short(dir)), mono: true, chips, run: this.openFolder(entry, own, dir) });
    const rows = [
      ...(cwd ? [row(cwd, [{ text: copy('cmd.permissions.working'), tone: 'info' }])] : []),
      ...added.map((d) => row(d.path, [chip(d)])),
    ];
    return { heading: copy('cmd.permissions.dirs'), rows };
  }

  openButtons(entry, at, files) {
    return files.map(({ scope, file }) => ({ label: copy(`cmd.open.${scope}`), run: this.openFile(entry, at, file) }));
  }

  // ---------- the views ----------

  async rewind(entry) {
    const tx = entry.tx;
    const prompts = tx && tx.inited ? await tx.session.prompts() : [];
    const { epoch } = tx ? tx.session : {};
    const now = Date.now();
    const rows = prompts.map(({ item, text, at }, k) => ({
      label: cut(firstLine(text)), n: prompts.length - k, ...(at ? { time: shortTime(at, now), tip: fullTime(at) } : {}), run: () => this.rewinder.ask(entry, { epoch, item }),
    }));
    // The point the conversation is at: where a rewind starts from, never a target.
    const current = { label: copy('cmd.rewind.now'), hint: copy('cmd.rewind.nowHint'), current: true, chips: [{ text: copy('cmd.rewind.current'), tone: 'info' }] };
    return { note: copy(rows.length ? 'cmd.rewind.pick' : 'cmd.rewind.none'), sections: [{ rows: rows.length ? [current, ...rows] : [] }] };
  }

  async fast(entry) {
    const { modelRaw } = this.facts(entry);
    const state = this.composer.switchFacts(this.composer.state(entry)).fast;
    const caps = capabilities.togglesOf(this.composer.snapshot(), modelRaw);
    const unavailable = caps && caps.fast && !caps.fast.available;
    const rows = [{ label: copy('menu.fast'), value: typeof state === 'boolean' ? copy(state ? 'cmd.on' : 'cmd.off') : copy('cmd.unknown') }];
    if (unavailable) return { note: copy(caps.fast.reason ? 'menu.fast.account' : 'menu.fast.model'), sections: [{ rows }] };
    const group = copy('menu.fast');
    return { sections: [{ rows }], buttons: ['on', 'off'].map((v) => ({ label: copy(`cmd.fast.${v}`), short: copy(`cmd.${v}`), group, current: typeof state === 'boolean' && state === (v === 'on'), run: () => this.composer.runCommand(entry, `fast ${v}`) })) };
  }

  async usage(entry) {
    const { tokens: usage, model } = this.facts(entry);
    const rows = [{ label: copy('cmd.model'), value: model || copy('cmd.unknown') }, contextRow(usage)];
    return { note: copy('cmd.usage.note'), sections: [{ rows }], buttons: [this.inTerminal(entry, 'usage', 'cmd.usage.open')] };
  }

  async status(entry) {
    const facts = this.facts(entry);
    const { cwd } = await this.folder(entry);
    const value = (v) => v || copy('cmd.unknown');
    const row = ([key, v, extra = {}]) => ({ label: copy(key), value: value(v), ...(v ? extra : {}) });
    const rows = [
      ['cmd.model', facts.model], ['cmd.effort', facts.effort], ['cmd.mode', facts.mode && copy(`mode.${facts.mode}`)],
    ].map(row).concat([contextRow(facts.tokens)], [
      ['cmd.folder', cwd && short(cwd), { monoValue: true }], ['cmd.session', entry.state.sessionId, { monoValue: true }], ['cmd.cli', facts.agentVersion, { monoValue: true }], ['cmd.extension', facts.version, { monoValue: true }],
    ].map(row));
    return { note: copy('cmd.status.note'), sections: [{ rows }], buttons: [this.inTerminal(entry, 'status', 'cmd.status.open')] };
  }

  async help() {
    const snapshot = this.composer.snapshot();
    const commands = snapshot ? snapshot.commands : [];
    const rows = commands.map((c) => ({ label: `/${c.name}`, hint: cut(c.description || ''), mono: true }));
    return { note: copy(rows.length ? 'cmd.help.note' : 'cmd.help.none'), sections: [{ rows }] };
  }

  async permissions(entry) {
    const at = await this.folder(entry);
    const files = await data.settingsFiles(at);
    const { rules, modes } = data.permissionsOf(files);
    const { mode } = this.facts(entry);
    const now = [
      { label: copy('cmd.mode'), value: mode ? copy(`mode.${mode}`) : copy('cmd.unknown'), icon: 'shield-check' },
      ...modes.map((m) => ({ label: copy('cmd.permissions.default', { scope: copy(`cmd.scope.${m.scope}`) }), value: modeName(m.mode) })),
    ];
    const sections = ['allow', 'ask', 'deny'].map((kind) => ({
      heading: copy(`cmd.permissions.${kind}`), tone: TONES[kind], rows: rules.filter((r) => r.kind === kind).map((r) => ({ label: cut(r.rule), mono: true, chips: [scopeChip(r.scope)] })),
    }));
    const started = !this.starting(entry);
    return {
      note: copy(rules.length ? 'cmd.permissions.note' : 'cmd.permissions.none'),
      sections: [{ rows: now }, await this.dirsSection(entry, at.cwd), ...sections],
      buttons: [
        started ? { label: copy('cmd.permissions.mode'), primary: true, run: () => this.post(entry, protocol.message('command.open', { target: 'mode' })) } : undefined,
        started && this.canPickFolder(entry) ? { label: copy('cmd.permissions.addDir'), run: () => this.pickFolder(entry) } : undefined,
        ...this.openButtons(entry, at, files),
      ],
    };
  }

  skills(entry) {
    return skillsView(this.edits, entry);
  }

  plugin(entry) {
    return pluginsView({ commands: this, edits: this.edits }, entry);
  }

  /** `sandboxProbe` (`{ platform, find }`) is a test seam for the platform and the program lookup. */
  sandbox(entry) {
    return sandboxView({ commands: this, edits: this.edits }, entry, this.sandboxProbe);
  }

  async memory(entry) {
    const at = await this.folder(entry);
    const files = await data.memoryFiles(at);
    const rows = files.map(({ kind, file }) => ({ label: short(file), hint: copy(`cmd.memory.${kind}`), icon: 'file', mono: true, run: this.openFile(entry, at, file) }));
    return { note: copy(rows.length ? 'cmd.memory.note' : 'cmd.memory.none'), sections: [{ rows }] };
  }

  async mcp(entry) {
    const at = await this.folder(entry);
    const servers = await data.mcpServers({ ...at, files: await data.settingsFiles(at) });
    const rows = servers.map((s) => ({
      label: s.name, hint: s.target, icon: s.transport === 'stdio' ? 'cv-server' : 'globe',
      chips: [{ text: s.transport }, ...(s.approval ? [{ text: copy(`cmd.mcp.${s.approval}`), tone: APPROVAL_TONES[s.approval] }] : []), scopeChip(s.scope)],
    }));
    return { note: copy(rows.length ? 'cmd.mcp.note' : 'cmd.mcp.none'), sections: [{ rows }], buttons: [this.inTerminal(entry, 'mcp', 'cmd.mcp.open')] };
  }

  async hooks(entry) {
    const at = await this.folder(entry);
    const files = await data.settingsFiles(at);
    const rows = data.hooksOf(files).map((h) => ({ label: h.event, hint: h.matcher, icon: 'cv-hook', chips: [...h.types.map((type) => ({ text: type })), scopeChip(h.scope)] }));
    return { note: copy(rows.length ? 'cmd.hooks.note' : 'cmd.hooks.none'), sections: [{ rows }], buttons: this.openButtons(entry, at, files) };
  }

  async config(entry) {
    const at = await this.folder(entry);
    const files = await data.settingsFiles(at);
    const hidden = { text: copy('cmd.config.hidden'), icon: 'cv-lock', tone: 'muted' };
    const sections = data.configOf(files).map(({ scope, keys }) => ({
      heading: copy(`cmd.scope.${scope}`),
      rows: keys ? keys.map(({ key, value }) => (value === null ? { label: key, mono: true, chips: [hidden] } : { label: key, mono: true, value })) : [{ label: copy('cmd.config.unreadable'), icon: 'error', tone: 'error' }],
    }));
    return { note: copy(files.length ? 'cmd.config.note' : 'cmd.config.none'), sections, buttons: this.openButtons(entry, at, files) };
  }
}

module.exports = { PanelCommands };
