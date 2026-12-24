'use strict';
// What the build copies into dist/webview for this format (collected by esbuild.js).
const { notices } = require('./notices');
const { refuseAliases } = require('./no-alias');

module.exports = {
  copy: [['node_modules/mermaid/dist/mermaid.min.js', 'mermaid.js', refuseAliases]],
  licenses: [
    ['mermaid', 'node_modules/mermaid/LICENSE'],
    ['mermaid, ported code', 'node_modules/mermaid/THIRD_PARTY_NOTICES'],
    ...notices(),
    ['elkjs, source code', 'src/webview/renderers/mermaid/licenses/elkjs-source.txt'],
  ],
};
