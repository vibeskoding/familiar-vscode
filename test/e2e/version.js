'use strict';
// The VS Code build the end-to-end tests are written against. Read by the launcher (run.js) and by CI, which keys its
// download cache on it: change it here only, after running the suite on the new build.
const PINNED_VSCODE = '1.151.1';

module.exports = { PINNED_VSCODE };
