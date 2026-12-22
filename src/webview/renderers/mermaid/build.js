'use strict';
// What the build copies into dist/webview for this format (collected by esbuild.js).
module.exports = {
  copy: [['node_modules/@mermaid-js/tiny/dist/mermaid.tiny.js', 'mermaid.js']],
  licenses: [
    ['@mermaid-js/tiny', 'node_modules/@mermaid-js/tiny/LICENSE'],
    ['@mermaid-js/tiny, bundled packages', 'node_modules/@mermaid-js/tiny/THIRD_PARTY_NOTICES'],
  ],
};
