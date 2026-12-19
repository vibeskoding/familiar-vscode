'use strict';
// Stand-in for the chat panel extension in the end-to-end window. Familiar only looks the extension up by its public
// identifier and sends it a `vscode://anthropic.claude-code/open?...` URI to open a session; the stand-in records every
// URI it receives (one per line in FAMILIAR_E2E_PANEL_LOG) and opens nothing, so a test can tell whether a session was
// sent to the panel. It contains no code of the real extension.
const fs = require('fs');
const vscode = require('vscode');

exports.activate = (context) => {
  context.subscriptions.push(vscode.window.registerUriHandler({
    handleUri(uri) {
      if (process.env.FAMILIAR_E2E_PANEL_LOG) fs.appendFileSync(process.env.FAMILIAR_E2E_PANEL_LOG, `${uri.toString()}\n`);
    },
  }));
};
