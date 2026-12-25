'use strict';
// The /skills view (docs/command-views.md): personal and project skills with their visibility; a skill opens its four states, and a pick is saved
// as `skillOverrides.<name>` in the local settings file, where the CLI's /skills saves it. A pick into a state the model sees asks first, unless the
// local file already holds that state.
const data = require('../../core/command-data');
const { skillsOf, STATES, SEEN_BY_MODEL } = require('../../core/skill-list');
const { setIn } = require('../../core/settings-edit');
const { copy } = require('../../core/panel-copy');

const SHOWN_CHARS = 2000;
const TONES = Object.freeze({ on: 'ok', 'name-only': 'info', 'user-invocable-only': 'muted', off: 'muted', unknown: 'warn' });
const cut = (text) => String(text).slice(0, SHOWN_CHARS);

/** The list, read anew each time it is drawn. */
async function list(edits, entry, saved) {
  const at = await edits.place(entry);
  const files = await data.settingsFiles(at);
  const skills = await skillsOf({ ...at, files });
  const stateChip = (s) => (s.fixed ? { text: copy('skills.fixed'), tone: 'muted', icon: 'cv-lock' } : { text: copy(`skills.state.${s.state}`), tone: TONES[s.state] });
  const rows = skills.map((s) => ({
    label: s.name, mono: true, hint: cut(s.description), chips: [stateChip(s), { text: copy(`skills.${s.source}`), tone: 'scope' }],
    ...(at.writable && !s.fixed ? { go: () => detail(edits, entry, s) } : {}),
  }));
  const note = saved || edits.readOnlyNote(at) || copy(rows.length ? 'skills.note' : 'skills.none');
  return { note, sections: [{ rows }] };
}

/** One skill: its description and the four states, the current one pressed. */
function detail(edits, entry, skill) {
  const back = () => list(edits, entry);
  const group = copy('skills.group');
  const pick = (state) => async () => {
    const at = await edits.place(entry);
    const apply = () => edits.save(at, 'local', (json) => setIn(json, ['skillOverrides', skill.name], state), (saved) => list(edits, entry, saved), back);
    // A state the model sees asks first unless the local file already holds it: the state shown may be the default or another file's.
    // Decided at the click, from the files as they are then.
    if (!SEEN_BY_MODEL.has(state) || edits.holds(at, await data.settingsFiles(at), 'local', [[['skillOverrides', skill.name], state]])) return apply();
    return edits.confirm({
      change: copy('skills.change', { name: skill.name, state }), where: { file: edits.fileOf(at, 'local') }, label: copy('skills.confirm', { name: skill.name }), apply, back: () => detail(edits, entry, skill),
    });
  };
  // The states explained; the pressed segment below is the one mark of the current state.
  const rows = STATES.map((state) => ({ label: copy(`skills.state.${state}`), hint: copy(`skills.state.hint.${state}`) }));
  return {
    note: cut(skill.description) || copy('skills.noDescription'),
    sections: [{ heading: skill.name, rows }],
    buttons: [{ label: copy('ce.back'), go: back }, ...STATES.map((state) => ({ label: copy(`skills.state.${state}`), group, current: state === skill.state, go: pick(state) }))],
  };
}

module.exports = { skillsView: (edits, entry) => list(edits, entry) };
