'use strict';
// Runs the dialog suite (test/e2e/dialog-suite) in this extension host and writes `dialog-done.json` into the run folder when it ends, so the
// launcher (run.js, runDialogSuite) knows when to close the window. Does nothing unless the launcher set FAMILIAR_E2E_DIALOG_RUN.
const fs = require('fs');
const path = require('path');

function activate() {
  if (process.env.FAMILIAR_E2E_DIALOG_RUN !== '1') return;
  const { root } = JSON.parse(process.env.FAMILIAR_E2E_FIXTURE);
  const done = (result) => fs.writeFileSync(path.join(root, 'dialog-done.json'), JSON.stringify(result));
  // After activation has returned: the suite opens the Familiar views and needs every extension activated.
  setImmediate(() => {
    require('../../suite/index').run().then(() => done({ ok: true }), (error) => done({ ok: false, error: String(error && error.message ? error.message : error) }));
  });
}

module.exports = { activate };
