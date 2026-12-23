'use strict';
// A bare slash command in the panel (core/command-routes.js): instead of a screen only the terminal shows, the panel opens its own control
// or a view built from what it can read. The page names a command or the number of an action it was shown; the host owns every action.
// Views only read. A key or a command goes to the session only on the user's click of a button that says what it does.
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
const { copy } = require('../core/panel-copy');
const { isTrusted } = require('./cli');

/** The sizes the CLI's own /autocompact slider offers. */
const WINDOWS = Object.freeze(['auto', '100k', '200k', '400k', '600k', '800k', '1m']);
/** Views that are a control of the page itself. */
const PAGE_TARGETS = Object.freeze({ model: 'model', effort: 'effort', history: 'history', focus: 'focus', context: 'context' });
const SHOWN_CHARS = 2000;
/** Views that act on a session that has run: a chat that is still starting says so instead. */
const NEEDS_SESSION = new Set(['agents', 'tasks', 'changes', 'export', 'addDir']);

const short = (file, home = os.homedir()) => (file === home || file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file);
const tokens = (n) => (n >= 1000000 && n % 100000 === 0 ? `${n / 1000000}m` : `${Math.round(n / 1000)}k`);
const cut = (text) => String(text).slice(0, SHOWN_CHARS);

class PanelCommands {
  /**
   * `post(entry, message)`; `composer` (PanelComposer), `rewind` (PanelRewind), `configDir`, `pickFolder(entry)` (the Add directory dialog),
   * `openChanges(entry)`. `input` answers `agentRow(sessionId)` where it can.
   */
  constructor({ post, composer, rewind, input, configDir = host.configDir(), pickFolder = () => undefined, openChanges = () => undefined }) {
    Object.assign(this, { post, composer, rewinder: rewind, input, configDir, pickFolder, openChanges });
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
    if (NEEDS_SESSION.has(view) && this.starting(entry)) return this.show(entry, name, { note: copy('cmd.starting') });
    if (view === 'context' && !this.facts(entry).tokens) return this.show(entry, name, { note: copy('cmd.context.none') });
    if (PAGE_TARGETS[view]) return this.post(entry, protocol.message('command.open', { target: PAGE_TARGETS[view] }));
    if (view === 'agents' || view === 'tasks') return this.composer.eventAction(entry, menu.find('agents'), 'agents', view === 'tasks' ? 'tasks' : '');
    if (view === 'changes') return this.openChanges(entry);
    if (view === 'export') return this.composer.exportSession(entry);
    if (view === 'addDir') return this.pickFolder(entry);
    if (view === 'copy') return this.show(entry, name, { note: copy('cmd.copy') });
    return this.show(entry, name, await this[view](entry));
  }

  /** Post the view of `/name`: `{ note?, sections?, buttons? }`, where a row or a button may carry a `run` that the host keeps. */
  show(entry, name, { note, sections = [], buttons = [] }) {
    const actions = [];
    const keep = (thing) => {
      const { run, ...shown } = thing;
      if (!run) return shown;
      actions.push(run);
      return { ...shown, action: actions.length - 1 };
    };
    this.seq += 1;
    const message = { seq: this.seq, title: `/${name}`, sections: sections.filter((s) => s.rows.length).map((s) => ({ ...s, rows: s.rows.map(keep) })), buttons: buttons.filter(Boolean).map(keep), ...(note ? { note } : {}) };
    this.views.set(entry, { seq: this.seq, actions });
    this.post(entry, protocol.message('command.view', message));
  }

  /** A click on a row or button of the view on the page: only one the host put there, and only once per view. */
  async act(entry, { seq, id }) {
    const view = this.views.get(entry);
    if (!view || view.seq !== seq || !view.actions[id]) return;
    this.views.delete(entry);
    await view.actions[id]();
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
    this.show(entry, name, { note, buttons: [this.inTerminal(entry, name)] });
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

  openButtons(entry, at, files) {
    return files.map(({ scope, file }) => ({ label: copy(`cmd.open.${scope}`), run: this.openFile(entry, at, file) }));
  }

  // ---------- the views ----------

  async rewind(entry) {
    const tx = entry.tx;
    const prompts = tx && tx.inited ? await tx.session.prompts() : [];
    const { epoch } = tx ? tx.session : {};
    const rows = prompts.map(({ item, text }) => ({ label: cut(firstLine(text)), run: () => this.rewinder.ask(entry, { epoch, item }) }));
    return { note: copy(rows.length ? 'cmd.rewind.pick' : 'cmd.rewind.none'), sections: [{ rows }] };
  }

  async autocompact(entry) {
    const { modelRaw, tokens: usage, model } = this.facts(entry);
    const held = data.autocompactOf(await data.settingsFiles(await this.folder(entry)), modelRaw);
    const window = (value) => (value === undefined ? copy('cmd.autocompact.auto') : tokens(value));
    const rows = [
      { label: model ? copy('cmd.autocompact.model', { model }) : copy('cmd.autocompact.thisModel'), value: window(held.model !== undefined ? held.model : held.all) },
      ...(held.all === undefined ? [] : [{ label: copy('cmd.autocompact.all'), value: tokens(held.all) }]),
      ...(usage ? [{ label: copy('cmd.context.used'), value: copy('cmd.context.figures', { used: tokens(usage.used), limit: tokens(usage.limit) }) }] : []),
    ];
    return {
      note: copy('cmd.autocompact.note'),
      sections: [{ rows }],
      buttons: WINDOWS.map((size) => ({ label: size === 'auto' ? copy('cmd.autocompact.setAuto') : copy('cmd.autocompact.set', { size }), run: () => this.composer.runCommand(entry, `autocompact ${size}`) })),
    };
  }

  async fast(entry) {
    const { modelRaw } = this.facts(entry);
    const state = this.composer.switchFacts(this.composer.state(entry)).fast;
    const caps = capabilities.togglesOf(this.composer.snapshot(), modelRaw);
    const unavailable = caps && caps.fast && !caps.fast.available;
    const rows = [{ label: copy('menu.fast'), value: typeof state === 'boolean' ? copy(state ? 'cmd.on' : 'cmd.off') : copy('cmd.unknown') }];
    if (unavailable) return { note: copy(caps.fast.reason ? 'menu.fast.account' : 'menu.fast.model'), sections: [{ rows }] };
    return { sections: [{ rows }], buttons: ['on', 'off'].map((v) => ({ label: copy(`cmd.fast.${v}`), run: () => this.composer.runCommand(entry, `fast ${v}`) })) };
  }

  async usage(entry) {
    const { tokens: usage, model } = this.facts(entry);
    const rows = [
      { label: copy('cmd.model'), value: model || copy('cmd.unknown') },
      { label: copy('cmd.context.used'), value: usage ? copy('cmd.context.figures', { used: tokens(usage.used), limit: tokens(usage.limit) }) : copy('cmd.unknown') },
    ];
    return { note: copy('cmd.usage.note'), sections: [{ rows }], buttons: [this.inTerminal(entry, 'usage', 'cmd.usage.open')] };
  }

  async status(entry) {
    const facts = this.facts(entry);
    const { cwd } = await this.folder(entry);
    const value = (v) => v || copy('cmd.unknown');
    const rows = [
      ['cmd.model', facts.model], ['cmd.effort', facts.effort], ['cmd.mode', facts.mode && copy(`mode.${facts.mode}`)],
      ['cmd.context.used', facts.tokens && copy('cmd.context.figures', { used: tokens(facts.tokens.used), limit: tokens(facts.tokens.limit) })],
      ['cmd.folder', cwd && short(cwd)], ['cmd.session', entry.state.sessionId], ['cmd.cli', facts.agentVersion], ['cmd.extension', facts.version],
    ].map(([key, v]) => ({ label: copy(key), value: value(v) }));
    return { note: copy('cmd.status.note'), sections: [{ rows }], buttons: [this.inTerminal(entry, 'status', 'cmd.status.open')] };
  }

  async help() {
    const snapshot = this.composer.snapshot();
    const commands = snapshot ? snapshot.commands : [];
    const rows = commands.map((c) => ({ label: `/${c.name}`, hint: cut(c.description || '') }));
    return { note: copy(rows.length ? 'cmd.help.note' : 'cmd.help.none'), sections: [{ rows }] };
  }

  async permissions(entry) {
    const at = await this.folder(entry);
    const files = await data.settingsFiles(at);
    const { rules, modes } = data.permissionsOf(files);
    const { mode } = this.facts(entry);
    const now = [{ label: copy('cmd.mode'), value: mode ? copy(`mode.${mode}`) : copy('cmd.unknown') }, ...modes.map((m) => ({ label: copy('cmd.permissions.default', { scope: copy(`cmd.scope.${m.scope}`) }), value: m.mode }))];
    const sections = ['allow', 'ask', 'deny'].map((kind) => ({ heading: copy(`cmd.permissions.${kind}`), rows: rules.filter((r) => r.kind === kind).map((r) => ({ label: cut(r.rule), value: copy(`cmd.scope.${r.scope}`) })) }));
    return {
      note: copy(rules.length ? 'cmd.permissions.note' : 'cmd.permissions.none'),
      sections: [{ rows: now }, ...sections],
      buttons: [this.starting(entry) ? undefined : { label: copy('cmd.permissions.mode'), primary: true, run: () => this.post(entry, protocol.message('command.open', { target: 'mode' })) }, ...this.openButtons(entry, at, files)],
    };
  }

  async memory(entry) {
    const at = await this.folder(entry);
    const files = await data.memoryFiles(at);
    const rows = files.map(({ kind, file }) => ({ label: short(file), hint: copy(`cmd.memory.${kind}`), run: this.openFile(entry, at, file) }));
    return { note: copy(rows.length ? 'cmd.memory.note' : 'cmd.memory.none'), sections: [{ rows }] };
  }

  async mcp(entry) {
    const servers = await data.mcpServers(await this.folder(entry));
    const rows = servers.map((s) => ({ label: s.name, value: s.transport, hint: [copy(`cmd.scope.${s.scope}`), s.target].filter(Boolean).join(' · ') }));
    return { note: copy(rows.length ? 'cmd.mcp.note' : 'cmd.mcp.none'), sections: [{ rows }], buttons: [this.inTerminal(entry, 'mcp', 'cmd.mcp.open')] };
  }

  async hooks(entry) {
    const at = await this.folder(entry);
    const files = await data.settingsFiles(at);
    const rows = data.hooksOf(files).map((h) => ({ label: h.event, value: h.types.join(', '), hint: [copy(`cmd.scope.${h.scope}`), h.matcher].filter(Boolean).join(' · ') }));
    return { note: copy(rows.length ? 'cmd.hooks.note' : 'cmd.hooks.none'), sections: [{ rows }], buttons: this.openButtons(entry, at, files) };
  }

  async config(entry) {
    const at = await this.folder(entry);
    const files = await data.settingsFiles(at);
    const sections = data.configOf(files).map(({ scope, keys }) => ({
      heading: copy(`cmd.scope.${scope}`),
      rows: keys ? keys.map(({ key, value }) => ({ label: key, value: value === null ? copy('cmd.config.hidden') : value })) : [{ label: copy('cmd.config.unreadable') }],
    }));
    return { note: copy(files.length ? 'cmd.config.note' : 'cmd.config.none'), sections, buttons: this.openButtons(entry, at, files) };
  }
}

module.exports = { PanelCommands, WINDOWS };
