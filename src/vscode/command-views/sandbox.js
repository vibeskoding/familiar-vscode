'use strict';
// The /sandbox view (docs/command-views.md): the mode and strict mode in effect and where each comes from, the lists the CLI's Config tab shows,
// and on Linux whether the two programs the sandbox needs are found. A mode or strict-mode pick is saved in the local settings file, where the
// CLI's /sandbox saves it; auto-allow, no sandbox and strict mode off ask first unless the local file already holds exactly that value (what the view
// shows may come from a default or another file).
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

/** Every excluded command, allowed host and writable folder in effect, as `[{ list, value, exact, scope }]`. O(list entries). */
const limitsOf = (lists) => ['excluded', 'hosts', 'writable'].flatMap((list) => lists[list].map((item) => ({ list, ...item })));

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
  // Auto-allow runs commands without a question inside the limits the sandbox settings set, so its question shows strict mode and every limit as
  // written. Settings with a key it does not show, a value of the wrong type, or a value that would be masked or marked send the user to /sandbox
  // in a terminal; at the click the whole raw `sandbox` object of every file is compared with what was shown.
  const change = (pairs, what, widening, limited) => async () => {
    const files = await data.settingsFiles(at);
    const save = () => edits.save(at, 'local', setAll(pairs), (done) => view(cv, entry, done, options), back);
    if (!widening || edits.holds(at, files, 'local', pairs)) return save();
    const now = box.stateOf(files, { cliVersion: cv.commands.facts(entry).agentVersion });
    const shown = limitsOf(now.lists);
    if (limited && (!box.allShown(files) || shown.some((l) => !l.exact))) return edits.message(copy('sandbox.auto.inTerminal'), back, 'error');
    const seen = box.sandboxFingerprint(files);
    const apply = async () => (!limited || box.sandboxFingerprint(await data.settingsFiles(at)) === seen ? save() : edits.message(copy('sandbox.auto.changed'), back, 'error'));
    const strictRow = { label: copy(now.strict ? 'cmd.on' : 'cmd.off'), hint: copy('sandbox.strict') };
    const details = limited ? { heading: copy('sandbox.auto.limits'), rows: [strictRow, ...shown.map((l) => ({ label: l.value, hint: copy(`sandbox.${l.list}`), mono: true }))] } : undefined;
    return edits.confirm({ change: what, where: { file: edits.fileOf(at, 'local') }, label: copy('sandbox.apply'), apply, back, details });
  };
  const modeGroup = copy('sandbox.mode');
  const strictGroup = copy('sandbox.strict');
  const pairsText = (pairs) => pairs.map(([keys, value]) => `${keys.join('.')}: ${value}`).join(', ');
  return {
    note, sections,
    buttons: [
      ...Object.keys(box.MODES).map((mode) => ({
        label: copy(`sandbox.mode.${mode}`), group: modeGroup, current: mode === state.mode, go: change(box.modeKeys(mode), pairsText(box.modeKeys(mode)), box.WIDER.has(mode), mode === 'auto'),
      })),
      ...[true, false].map((strict) => {
        const pairs = [[['sandbox', 'allowUnsandboxedCommands'], !strict]];
        return { label: copy(strict ? 'cmd.on' : 'cmd.off'), group: strictGroup, current: strict === state.strict, go: change(pairs, pairsText(pairs), !strict) };
      }),
    ],
  };
}

module.exports = { sandboxView: (cv, entry, options) => view(cv, entry, undefined, options) };
