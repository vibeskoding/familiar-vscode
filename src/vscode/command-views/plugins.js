'use strict';
// The /plugin view (docs/command-views.md): installed and built-in plugins and the marketplaces, read with `claude plugin list --json` and
// `claude plugin marketplace list --json`; enable, disable, uninstall, install from a search of the marketplaces, add and remove a marketplace,
// each one `claude plugin ... --json` call with an argument array; Reload plugins types `/reload-plugins` into the session. Install, enable,
// uninstall and both marketplace changes ask first, naming the command and the settings file the scope writes.
const plugins = require('../../core/plugin-list');
const data = require('../../core/command-data');
const { copy } = require('../../core/panel-copy');
const { INSTALL_TIMEOUT_MS, said, saidAll } = require('../command-edits');

/** Matches of a search drawn at once; Previous and Next draw the others. */
const PAGE_ROWS = 100;
const yieldTurn = () => new Promise((resolve) => setImmediate(resolve));

const SCOPE_CHIP = (scope) => ({ text: copy(['user', 'project', 'local'].includes(scope) ? `cmd.scope.short.${scope}` : 'plugin.scope.other', { scope }), tone: 'scope' });

/** The installed list and the marketplaces, read anew; a failure of either is said in the note. */
async function list(cv, entry, said0) {
  const { edits } = cv;
  const at = await edits.place(entry);
  const [installed, markets, files] = await Promise.all([edits.cli(at, ['plugin', 'list', '--json']), edits.cli(at, ['plugin', 'marketplace', 'list', '--json']), data.settingsFiles(at)]);
  if (!installed.ok) return edits.message(installed.reason, undefined, 'error');
  const all = plugins.listOf(installed.out).installed.map(plugins.shownInstalled);
  const row = (p) => ({
    label: p.name, hint: p.builtin ? p.summary : p.id, mono: !p.builtin,
    chips: [{ text: copy(p.enabled ? 'cmd.on' : 'cmd.off'), tone: p.enabled ? 'ok' : 'muted' }, ...(p.errors.length ? [{ text: copy('plugin.errors', { n: p.errors.length }), tone: 'error' }] : []), p.builtin ? { text: copy('plugin.builtin'), tone: 'scope' } : SCOPE_CHIP(p.scope)],
    go: () => detail(cv, entry, p),
  });
  const marketRows = (markets.ok ? plugins.marketplacesOf(markets.out) : []).map((m) => ({
    label: m.name, hint: m.source, icon: 'globe', chips: m.kind ? [{ text: m.kind }] : [],
    ...(at.writable ? { go: () => marketplace(cv, entry, m, plugins.declaringFiles(files, m.name).filter((d) => edits.writes(at, d.scope, d.file))) } : {}),
  }));
  const note = said0 || edits.readOnlyNote(at) || copy(all.length ? 'plugin.note' : 'plugin.none');
  return {
    note,
    sections: [
      { heading: copy('plugin.installed'), rows: all.filter((p) => !p.builtin).map(row) },
      { heading: copy('plugin.builtins'), rows: all.filter((p) => p.builtin).map(row) },
      { heading: copy('plugin.marketplaces'), rows: marketRows },
    ],
    buttons: [
      ...(at.writable ? [{ label: copy('plugin.discover'), primary: true, go: () => discover(cv, entry) }, { label: copy('plugin.addMarket'), go: () => addMarket(cv, entry) }] : []),
      ...(!cv.commands.starting(entry) ? [{ label: copy('plugin.reload'), run: () => edits.typed(entry, 'reload-plugins') }] : []),
    ],
  };
}

/**
 * Run one `claude plugin` action and draw the list again with what the CLI said; a refusal is drawn with Back. `ask` puts the confirmation first.
 */
async function act(cv, entry, { action, args, ask, label, button, scope, back, shownArgs }) {
  const { edits } = cv;
  const at = await edits.place(entry);
  if (!at.writable) return edits.message(edits.readOnlyNote(at), back, 'error');
  const apply = async () => {
    const result = await edits.cli(at, args, { timeoutMs: action === 'install' || action === 'marketplace-add' ? INSTALL_TIMEOUT_MS : undefined });
    if (!result.ok) {
      // A marketplace that runs a command to install asks `Run this command now?` on a terminal: the panel never answers it for the user.
      const shown = result.json && result.json.shownCommand;
      return edits.message(shown ? copy('plugin.needsTerminal') : result.reason, back, 'error');
    }
    // Install and enable also act on the plugin's dependencies, which the CLI's message lists (plugins/install.md): all of it is shown.
    const told = action === 'install' || action === 'enable' ? saidAll : said;
    return list(cv, entry, told(result.json && result.json.message) || copy('ce.done'));
  };
  if (!ask) return apply();
  return edits.confirm({ change: label, where: { command: plugins.commandLine(shownArgs || args), ...(scope ? { file: edits.fileOf(at, scope) } : {}) }, label: button || label, apply, back });
}

/** One installed plugin: its facts and errors; enable or disable, and uninstall for a marketplace plugin. */
function detail(cv, entry, p) {
  const back = () => list(cv, entry);
  const here = () => detail(cv, entry, p);
  const scope = plugins.SCOPES.includes(p.scope) ? p.scope : undefined;
  const rows = [
    { label: copy('plugin.id'), value: p.id, monoValue: true },
    ...(p.version ? [{ label: copy('plugin.version'), value: p.version, monoValue: true }] : []),
    { label: copy('plugin.scope'), value: p.builtin ? copy('plugin.builtin') : p.scope },
    ...p.errors.map((e) => ({ label: e, icon: 'error', tone: 'error' })),
  ];
  const step = (action, ask) => {
    const args = plugins.argsOf(action, { id: p.id, scope });
    return args && { label: copy(`plugin.${action}`), go: () => act(cv, entry, { action, args, ask, label: copy(`plugin.${action}.what`, { id: p.id }), button: copy(`plugin.${action}`), scope, back: here }) };
  };
  return {
    note: p.summary || copy('plugin.detail'),
    sections: [{ heading: p.name, rows }],
    buttons: [
      { label: copy('ce.back'), go: back },
      // Turning a plugin off can take away a check (a built-in privacy or flag guard), so it asks too.
      ...(scope ? [p.enabled ? step('disable', true) : step('enable', true), ...(p.builtin ? [] : [step('uninstall', true)])] : []),
    ].filter(Boolean),
  };
}

/** The search of every marketplace's plugins: a field, then the first page of the matches. Nothing is redacted here but what that page draws. */
async function discover(cv, entry, query = '') {
  const { edits } = cv;
  const at = await edits.place(entry);
  const back = () => list(cv, entry);
  const result = await edits.cli(at, ['plugin', 'list', '--json', '--available']);
  if (!result.ok) return edits.message(result.reason, back, 'error');
  const { available } = plugins.listOf(result.out);
  const found = plugins.search(available, query);
  const markets = new Set(available.map((p) => p.raw.marketplaceName)).size;
  return results(cv, entry, { query, found, unasked: copy('plugin.search.note', { n: available.length, markets }) }, 0);
}

/** What the search found, in one line; `unasked` when nothing was typed. */
function foundNote({ query, found, unasked }, from, to) {
  const asked = query.trim();
  if (!asked) return unasked;
  if (!found.length) return copy('plugin.foundNone', { query: asked });
  return copy(found.length > PAGE_ROWS ? 'plugin.foundPage' : 'plugin.found', { n: found.length, query: asked, from: from + 1, to });
}

/**
 * The matches of `search` from number `from` on, PAGE_ROWS at most; a match opens its install step, whose Back returns to this page. Each row's
 * texts are redacted here, with a turn of the event loop after each, so no page holds the extension host. O(PAGE_ROWS).
 */
async function results(cv, entry, search, from) {
  const { query, found } = search;
  const to = Math.min(from + PAGE_ROWS, found.length);
  const page = (at) => () => results(cv, entry, search, at);
  const rows = [];
  for (const match of found.slice(from, to)) {
    const p = plugins.shownAvailable(match);
    rows.push({ label: p.name || p.id, hint: p.description, chips: [{ text: p.marketplace, tone: 'scope' }], go: () => install(cv, entry, p, page(from)) });
    await yieldTurn();
  }
  return {
    note: foundNote(search, from, to), input: { label: copy('plugin.search'), placeholder: copy('plugin.search.hint'), value: query },
    sections: [{ rows }],
    buttons: [
      { label: copy('ce.back'), go: () => list(cv, entry) },
      ...(from > 0 ? [{ label: copy('plugin.page.prev'), go: page(from - PAGE_ROWS) }] : []),
      ...(to < found.length ? [{ label: copy('plugin.page.next'), go: page(to) }] : []),
      { label: copy('plugin.search.go'), primary: true, go: (text) => discover(cv, entry, text) },
    ],
  };
}

/** Install one plugin: its description, then the scope, then the confirmation. */
function install(cv, entry, p, back) {
  const here = () => install(cv, entry, p, back);
  const choice = copy('ce.scope.pick');
  const scoped = (scope) => {
    const args = plugins.argsOf('install', { id: p.id, scope });
    return args && { label: copy(`ce.scope.${scope}`), short: copy(`cmd.scope.short.${scope}`), group: choice, go: () => act(cv, entry, { action: 'install', args, ask: true, label: copy('plugin.install.what', { id: p.id }), button: copy('plugin.install'), scope, back: here }) };
  };
  return {
    note: p.description || copy('plugin.detail'),
    sections: [{ heading: p.name || p.id, rows: [{ label: copy('plugin.id'), value: p.id, monoValue: true }, ...(p.version ? [{ label: copy('plugin.version'), value: p.version, monoValue: true }] : [])] }],
    buttons: [{ label: copy('ce.back'), go: back }, ...plugins.SCOPES.map(scoped).filter(Boolean)],
  };
}

/**
 * One marketplace: Remove from each settings file that declares it, with that scope. The CLI uninstalls every plugin installed from it, and deletes
 * their saved options and data, when it goes from the last scope that declares it (plugins/cli-reference.md, read 2026-12-25): the question says so.
 * A marketplace no settings file the panel can change declares offers no Remove.
 */
function marketplace(cv, entry, m, declared) {
  const back = () => list(cv, entry);
  const here = () => marketplace(cv, entry, m, declared);
  const remove = ({ scope }) => {
    const args = plugins.argsOf('marketplace-remove', { id: m.name, scope });
    const last = declared.length === 1;
    const label = copy(last ? 'plugin.market.remove.last' : 'plugin.market.remove.what', { name: m.name });
    return args && { label: copy('plugin.market.removeFrom', { scope: copy(`cmd.scope.${scope}`) }), go: () => act(cv, entry, { action: 'marketplace-remove', args, ask: true, label, scope, back: here }) };
  };
  return {
    note: copy(declared.length ? 'plugin.market.note' : 'plugin.market.undeclared'),
    sections: [{ heading: m.name, rows: [{ label: copy('plugin.market.source'), value: m.source || m.kind }] }],
    buttons: [{ label: copy('ce.back'), go: back }, ...declared.map(remove).filter(Boolean)],
  };
}

/** Add a marketplace: a field for its source, then the confirmation. */
function addMarket(cv, entry, value = '', refused) {
  const back = () => list(cv, entry);
  return {
    note: refused || copy('plugin.market.add.note'), ...(refused ? { tone: 'error' } : {}),
    input: { label: copy('plugin.market.source'), placeholder: copy('plugin.market.add.hint'), value },
    sections: [],
    buttons: [{ label: copy('ce.back'), go: back }, {
      label: copy('plugin.market.add'), primary: true,
      go: (text) => {
        const args = plugins.argsOf('marketplace-add', { source: text });
        if (!args) return addMarket(cv, entry, text, copy('plugin.market.add.bad'));
        const shown = plugins.shownSource(args[3]);
        const label = copy(shown.hidden ? 'plugin.market.add.whatHidden' : 'plugin.market.add.what', { source: shown.text });
        return act(cv, entry, { action: 'marketplace-add', args, ask: true, label, shownArgs: [...args.slice(0, 3), shown.text, ...args.slice(4)], scope: 'user', back: () => addMarket(cv, entry, text) });
      },
    }],
  };
}

module.exports = { pluginsView: (cv, entry) => list(cv, entry) };
