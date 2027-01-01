'use strict';
// Feature tags of the chat panel suites. The epics of the chat panel land on `feat/panel-int` one after the other; a suite tagged with an
// epic is skipped, with the reason, until its code is in this build, and runs as soon as it is. Nothing is switched on by hand: each tag
// is a probe of the repository the window runs (a file, a manifest entry, a wiring line). `FAMILIAR_E2E_FEATURES` overrides the probes:
// `all` runs every tagged suite, `none` skips them, `e3,e4` runs only those (the final run uses `all`, so a missing epic fails, never skips).
//
// The probes name files and strings of the product, so they are the one place to fix when an epic names something differently.
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..', '..');
const read = (...parts) => {
  try {
    return fs.readFileSync(path.join(REPO, ...parts), 'utf8');
  } catch {
    return '';
  }
};
const exists = (...parts) => fs.existsSync(path.join(REPO, ...parts));
const listing = (...parts) => {
  try {
    return fs.readdirSync(path.join(REPO, ...parts));
  } catch {
    return [];
  }
};

/** epic -> { what: what the epic adds, probe(): true when this build has it }. */
const FEATURES = {
  e2: { what: 'the panel shell (header, pill, history, changes view)', probe: () => exists('src', 'vscode', 'panel.js') },
  e3: { what: 'the transcript', probe: () => exists('src', 'vscode', 'panel-transcript.js') },
  e4: { what: 'the composer and the input channel', probe: () => exists('src', 'vscode', 'panel-composer.js') && exists('src', 'vscode', 'input.js') },
  e5: { what: 'the approval, question and plan cards', probe: () => exists('src', 'vscode', 'panel-cards.js') },
  e6: { what: 'the diffs of edited files', probe: () => exists('src', 'vscode', 'panel-diffs.js') },
  e7: { what: 'new chat starts a session (the session starter is wired)', probe: () => /new ChatPanels\(\{[\s\S]*?\bstarter,/.test(read('src', 'vscode', 'extension.js')) },
  e7b: {
    what: 'the bookmarks pane',
    probe: () => ['src/vscode', 'media/panel', 'src/webview'].some((dir) => listing(...dir.split('/')).some((f) => /bookmark/i.test(f))),
  },
  polish: { what: 'the visual polish of the panel', probe: () => exists('src', 'vscode', 'panel-polish.js') },
  e8: {
    what: 'Open in the Familiar panel and the flags familiar.attachInTerminal.enabled and familiar.officialPanel.enabled',
    probe: () => {
      const props = JSON.parse(read('package.json') || '{}').contributes?.configuration?.properties || {};
      return 'familiar.attachInTerminal.enabled' in props && 'familiar.officialPanel.enabled' in props;
    },
  },
};

/** `{ on, why }` for the epic `name`: `why` says what is missing when it is off. */
function status(name) {
  const feature = FEATURES[name];
  if (!feature) throw new Error(`unknown feature tag "${name}" (known: ${Object.keys(FEATURES).join(', ')})`);
  const forced = (process.env.FAMILIAR_E2E_FEATURES || '').trim();
  if (forced === 'all') return { on: true };
  if (forced) {
    const named = new Set(forced === 'none' ? [] : forced.split(',').map((s) => s.trim()));
    return named.has(name) ? { on: true } : { on: false, why: `FAMILIAR_E2E_FEATURES=${forced} does not name ${name}` };
  }
  return feature.probe() ? { on: true } : { on: false, why: `epic ${name} (${feature.what}) is not in this build yet; skipped until it lands on feat/panel-int` };
}

/** The `describe` options for a suite that needs the epics in `names`: `{}` to run, `{ skip: reason }` to skip. */
function needs(...names) {
  const off = names.map(status).filter((s) => !s.on);
  return off.length ? { skip: off.map((s) => s.why).join('; ') } : {};
}

module.exports = { needs, status, FEATURES };
