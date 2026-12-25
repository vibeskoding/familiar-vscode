'use strict';
// The /hooks view (docs/command-views.md): whether all hooks are off and which file says so, then each hook of each settings file with its event,
// matcher, type and file; a hook opens the text of what it runs (redacted) and Remove. Add hook takes the event, the file, the matcher and the command
// in four steps and always asks first, naming all four; turning hooks back on asks unless the file already holds it. The CLI's own /hooks only
// shows hooks (hooks.md); these are the edits its docs tell users to make in the settings file.
const data = require('../../core/command-data');
const hooks = require('../../core/hook-list');
const { addHook, removeHook, setIn } = require('../../core/settings-edit');
const { copy } = require('../../core/panel-copy');
const { short } = require('../command-edits');

const SCOPES = Object.freeze(['local', 'project', 'user']);
const scopeChip = (scope) => ({ text: copy(`cmd.scope.short.${scope}`), tone: 'scope' });

async function list(cv, entry, saved, tone) {
  const { commands, edits } = cv;
  const at = await edits.place(entry);
  const files = await data.settingsFiles(at);
  const all = hooks.hooksOf(files);
  const off = hooks.allOff(files);
  const rows = all.map((h) => ({
    label: h.event, hint: h.matcher, icon: 'cv-hook', chips: [{ text: h.type }, scopeChip(h.scope)],
    ...(at.writable ? { go: () => detail(cv, entry, h, Boolean(h.key) && edits.writes(at, h.scope, h.file)) } : {}),
  }));
  const state = { label: copy('hooks.all'), value: copy(off.off ? 'hooks.all.off' : 'hooks.all.on'), hint: off.scope ? copy(`cmd.scope.${off.scope}`) : copy('hooks.all.default'), icon: 'cv-hook' };
  const toggle = (on) => {
    const pairs = [[['disableAllHooks'], !on]];
    return {
      label: copy(on ? 'hooks.turnOn' : 'hooks.turnOff'),
      go: async () => {
        const apply = () => edits.save(at, 'local', (json) => setIn(json, ['disableAllHooks'], !on), (note, t) => list(cv, entry, note, t), () => list(cv, entry));
        if (!on || edits.holds(at, files, 'local', pairs)) return apply();
        return edits.confirm({ change: copy('hooks.turnOn.what'), where: { file: edits.fileOf(at, 'local') }, label: copy('hooks.turnOn'), apply, back: () => list(cv, entry) });
      },
    };
  };
  return {
    note: saved || edits.readOnlyNote(at) || copy(rows.length ? 'hooks.note' : 'cmd.hooks.none'), ...(tone ? { tone } : {}),
    sections: [{ rows: [state] }, { heading: copy('hooks.list'), rows }],
    buttons: [
      ...(at.writable ? [{ label: copy('hooks.add'), primary: true, go: () => pickEvent(cv, entry) }, toggle(off.off)] : []),
      ...commands.openButtons(entry, at, files),
    ],
  };
}

/** One hook: what it runs as text, where it is, and Remove when its file is one a change writes and its event is plain. */
function detail(cv, entry, h, removable) {
  const back = () => list(cv, entry);
  const remove = async () => {
    const { edits } = cv;
    const at = await edits.place(entry);
    const edit = (json) => removeHook(json, h.key, h.group, h.index, hooks.still(h));
    return edits.save(at, h.scope, edit, (note, tone) => list(cv, entry, note, tone), () => detail(cv, entry, h, removable), { from: h.file, removal: true });
  };
  return {
    note: copy('hooks.detail'),
    sections: [{ heading: h.event, rows: [
      { label: h.runs || copy('hooks.nothing'), mono: true, icon: 'terminal' },
      ...(h.matcher ? [{ label: copy('hooks.matcher'), value: h.matcher, monoValue: true }] : []),
      { label: copy('hooks.type'), value: h.type },
      { label: copy('ce.confirm.file'), value: short(h.file), monoValue: true },
    ] }],
    buttons: [{ label: copy('ce.back'), go: back }, ...(removable ? [{ label: copy('hooks.remove'), go: remove }] : [])],
  };
}

function pickEvent(cv, entry) {
  return {
    note: copy('hooks.add.event'), sections: [{ rows: hooks.EVENTS.map((event) => ({ label: event, mono: true, go: () => pickScope(cv, entry, event) })) }],
    buttons: [{ label: copy('ce.back'), go: () => list(cv, entry) }],
  };
}

function pickScope(cv, entry, event) {
  return {
    note: copy('ce.scope.pick'), sections: [{ rows: SCOPES.map((scope) => ({ label: copy(`ce.scope.${scope}`), go: () => typeMatcher(cv, entry, event, scope) })) }],
    buttons: [{ label: copy('ce.back'), go: () => pickEvent(cv, entry) }],
  };
}

function typeMatcher(cv, entry, event, scope, value = '', refused) {
  return {
    note: refused || copy('hooks.add.matcher', { event }), ...(refused ? { tone: 'error' } : {}), input: { label: copy('hooks.matcher'), placeholder: 'Bash', value }, sections: [],
    buttons: [{ label: copy('ce.back'), go: () => pickScope(cv, entry, event) }, {
      label: copy('mcp.next'), primary: true,
      go: (text) => {
        const matcher = hooks.cleanMatcher(text);
        return matcher === undefined ? typeMatcher(cv, entry, event, scope, text, copy('hooks.add.badMatcher')) : typeCommand(cv, entry, { event, scope, matcher });
      },
    }],
  };
}

function typeCommand(cv, entry, spec, value = '', refused) {
  const back = () => typeCommand(cv, entry, spec, value);
  return {
    note: refused || copy('hooks.add.command'), ...(refused ? { tone: 'error' } : {}), input: { label: copy('hooks.command'), placeholder: './scripts/check.sh', value }, sections: [],
    buttons: [{ label: copy('ce.back'), go: () => typeMatcher(cv, entry, spec.event, spec.scope, spec.matcher) }, {
      label: copy('hooks.add'), primary: true,
      go: async (text) => {
        const command = hooks.cleanCommand(text);
        if (!command) return typeCommand(cv, entry, spec, text, copy('hooks.add.badCommand'));
        const { edits } = cv;
        const at = await edits.place(entry);
        const what = copy('hooks.add.what', { event: spec.event, matcher: spec.matcher || copy('hooks.every'), command });
        const apply = () => edits.save(at, spec.scope, (json) => addHook(json, spec.event, spec.matcher, command), (note, tone) => list(cv, entry, note, tone), () => typeCommand(cv, entry, spec, text));
        return edits.confirm({ change: what, where: { file: edits.fileOf(at, spec.scope) }, label: copy('hooks.add'), apply, back });
      },
    }],
  };
}

module.exports = { hooksView: (cv, entry) => list(cv, entry) };
