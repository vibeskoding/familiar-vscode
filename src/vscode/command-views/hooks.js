'use strict';
// The /hooks view (docs/command-views.md, owner decision 2026-12-25): read only. Each hook's event, matcher and handler type, grouped by the settings
// file it comes from, with Open per file to see or change what it runs. No command, url, prompt or args is shown and nothing is edited here: after
// nineteen security findings, mostly a shown text that differed from what runs, the file in the editor is the one faithful view of a hook.
const data = require('../../core/command-data');
const { copy } = require('../../core/panel-copy');
const { short } = require('../command-edits');

async function hooksView(cv, entry) {
  const { commands, edits } = cv;
  const at = await edits.place(entry);
  const files = await data.settingsFiles(at);
  const hooks = data.hooksOf(files);
  const sections = files.map(({ scope, file }) => ({
    heading: copy('hooks.file', { scope: copy(`cmd.scope.${scope}`), file: short(file) }),
    rows: hooks.filter((h) => h.file === file).map((h) => ({ label: h.event, hint: h.matcher, icon: 'cv-hook', chips: [{ text: h.type }] })),
  }));
  // Open goes only to a settings file the view read, a known location, and is followed again on the click (panel-commands.js `openFile`).
  const withHooks = files.filter(({ file }) => hooks.some((h) => h.file === file));
  return { note: copy(hooks.length ? 'hooks.note' : 'cmd.hooks.none'), sections, buttons: commands.openButtons(entry, at, withHooks.length ? withHooks : files) };
}

module.exports = { hooksView };
