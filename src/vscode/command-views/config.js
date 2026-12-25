'use strict';
// The /config view (docs/command-views.md): the `/config` options with the value in effect where a file names it, then the keys of each settings file
// as before. An option opens its values; a pick types `/config key=value` into the session, so the CLI checks it and saves it where its own menu does.
// The picks that let more run without a question ask first. Nothing here writes a file itself.
const data = require('../../core/command-data');
const options = require('../../core/config-options');
const { copy } = require('../../core/panel-copy');

const GLOBAL_KEYS = Object.freeze(options.OPTIONS.filter((o) => o.where === 'global').map((o) => o.setting));
const whereText = (scope) => (scope === 'global' ? copy('config.global') : copy(`cmd.scope.${scope}`));

async function list(cv, entry, saved, tone) {
  const { commands, edits } = cv;
  const at = await edits.place(entry);
  const files = await data.settingsFiles(at);
  const valueOf = options.valuesOf(files, await data.globalValues({ configDir: at.configDir, keys: GLOBAL_KEYS }));
  const rows = options.OPTIONS.map((o) => {
    const found = valueOf(o);
    return { label: o.key, mono: true, value: found ? found.value : copy('config.default'), ...(found ? { hint: whereText(found.scope) } : {}), ...(at.writable ? { go: () => detail(cv, entry, o, found) } : {}) };
  });
  const hidden = { text: copy('cmd.config.hidden'), icon: 'cv-lock', tone: 'muted' };
  const fileSections = data.configOf(files).map(({ scope, keys }) => ({
    heading: copy(`cmd.scope.${scope}`),
    rows: keys ? keys.map(({ key, value }) => (value === null ? { label: key, mono: true, chips: [hidden] } : { label: key, mono: true, value })) : [{ label: copy('cmd.config.unreadable'), icon: 'error', tone: 'error' }],
  }));
  return {
    note: saved || edits.readOnlyNote(at) || copy('config.note'), ...(tone ? { tone } : {}),
    sections: [{ heading: copy('config.options'), rows }, ...fileSections],
    buttons: commands.openButtons(entry, at, files),
  };
}

/** One option: its values as rows, the one in effect checked once; a pick types the command, asking first for a widening one. */
function detail(cv, entry, o, found) {
  const back = () => list(cv, entry);
  const here = () => detail(cv, entry, o, found);
  const pick = (value) => () => {
    const line = options.lineOf(o.key, value);
    if (!line) return back();
    const apply = async () => {
      const { note, tone } = await cv.edits.typed(entry, line);
      return list(cv, entry, note, tone);
    };
    if (!options.WIDENING.has(`${o.key}=${value}`)) return apply();
    return cv.edits.confirm({ change: copy(`config.widen.${o.key}`), where: { command: `/${line}` }, label: copy('config.apply'), apply, back: here });
  };
  return {
    note: copy(cv.commands.starting(entry) ? 'config.detail.starting' : 'config.detail'),
    sections: [{ heading: o.key, rows: o.values.map((value) => ({ label: value, mono: true, ...(found && found.value === value ? { icon: 'check' } : {}), go: pick(value) })) }],
    buttons: [{ label: copy('ce.back'), go: back }],
  };
}

module.exports = { configView: (cv, entry) => list(cv, entry) };
