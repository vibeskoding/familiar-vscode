'use strict';
// The /sandbox view (docs/command-views.md): the mode and strict mode in effect and where each comes from, the lists the CLI's Config tab shows,
// and on Linux whether the two programs the sandbox needs are found. A mode or strict-mode pick is saved in the local settings file, where the
// CLI's /sandbox saves it; no sandbox and strict mode off ask first unless the local file already holds exactly that value (what the view shows may
// come from a default or another file). Auto-allow is turned on in the CLI's own /sandbox, which its segment opens in the session's terminal.
const host = require('../../core/host');
const data = require('../../core/command-data');
const box = require('../../core/sandbox-state');
const { setIn } = require('../../core/settings-edit');
const { copy } = require('../../core/panel-copy');

/** The programs the Linux and WSL2 sandbox needs (sandbox-setup.md, "Prerequisites"). */
const LINUX_NEEDS = Object.freeze(['bwrap', 'socat']);
const FIND_TIMEOUT_MS = 2000;

/** `json` with every `[keys, value]` of `pairs` set, or undefined when none changed. */
const setAll = (pairs) => (json) => {
  let out;
  for (const [keys, value] of pairs) {
    const next = setIn(out || json, keys, value);
    if (next && next.reason) return next;
    if (next) out = next;
  }
  return out;
};

const from = (scope) => (scope ? copy(`cmd.scope.${scope}`) : copy('sandbox.default'));

async function view(cv, entry, saved, options = {}) {
  const { platform = process.platform, find = host.resolveOnPathAsync } = options;
  const { edits } = cv;
  if (platform === 'win32') return { note: copy('sandbox.windows'), sections: [] };
  const at = await edits.place(entry);
  const files = await data.settingsFiles(at);
  const state = box.stateOf(files, { cliVersion: cv.commands.facts(entry).agentVersion });
  const missing = platform === 'linux' ? (await Promise.all(LINUX_NEEDS.map(async (name) => ((await find(name, { timeoutMs: FIND_TIMEOUT_MS }).catch(() => undefined)) ? undefined : name)))).filter(Boolean) : [];
  const listRows = (items) => items.map(({ value, scope }) => ({ label: value, mono: true, chips: [{ text: copy(`cmd.scope.short.${scope}`), tone: 'scope' }] }));
  const sections = [
    { rows: [
      { label: copy('sandbox.mode'), value: copy(`sandbox.mode.${state.mode}`), hint: from(state.modeFrom), icon: 'cv-lock' },
      { label: copy('sandbox.strict'), value: copy(state.strict ? 'cmd.on' : 'cmd.off'), hint: from(state.strictFrom), icon: 'shield-check' },
      ...missing.map((name) => ({ label: copy('sandbox.missing', { name }), icon: 'warning', tone: 'error' })),
    ] },
    { heading: copy('sandbox.excluded'), rows: listRows(state.lists.excluded) },
    { heading: copy('sandbox.hosts'), rows: listRows(state.lists.hosts) },
    { heading: copy('sandbox.writable'), rows: listRows(state.lists.writable) },
  ];
  const note = saved || edits.readOnlyNote(at) || copy('sandbox.note');
  if (!at.writable) return { note, sections };
  const back = () => view(cv, entry, undefined, options);
  // Whether a widening pick asks is decided at the click, from the files as they are then: another program may have changed them since the draw.
  const change = (pairs, what, widening) => async () => {
    const apply = () => edits.save(at, 'local', setAll(pairs), (done) => view(cv, entry, done, options), back);
    if (!widening || edits.holds(at, await data.settingsFiles(at), 'local', pairs)) return apply();
    return edits.confirm({ change: what, where: { file: edits.fileOf(at, 'local') }, label: copy('sandbox.apply'), apply, back });
  };
  // Auto-allow is turned on in the CLI's own /sandbox (owner, 2026-12-25): its segment opens the session's terminal there and writes nothing.
  const inCli = cv.commands.inTerminal(entry, 'sandbox');
  const pick = (mode) => (mode === 'auto' ? (inCli ? { run: inCli.run } : {}) : { go: change(box.modeKeys(mode), pairsText(box.modeKeys(mode)), box.WIDER.has(mode)) });
  const modeGroup = copy('sandbox.mode');
  const strictGroup = copy('sandbox.strict');
  const pairsText = (pairs) => pairs.map(([keys, value]) => `${keys.join('.')}: ${value}`).join(', ');
  return {
    note, sections,
    buttons: [
      ...Object.keys(box.MODES).map((mode) => ({
        label: copy(`sandbox.mode.${mode}`), group: modeGroup, current: mode === state.mode, ...pick(mode),
      })),
      ...[true, false].map((strict) => {
        const pairs = [[['sandbox', 'allowUnsandboxedCommands'], !strict]];
        return { label: copy(strict ? 'cmd.on' : 'cmd.off'), group: strictGroup, current: strict === state.strict, go: change(pairs, pairsText(pairs), !strict) };
      }),
    ],
  };
}

module.exports = { sandboxView: (cv, entry, options) => view(cv, entry, undefined, options) };
