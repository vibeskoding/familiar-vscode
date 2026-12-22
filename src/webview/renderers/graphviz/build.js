'use strict';
// What the build copies into dist/webview for this format (collected by esbuild.js).
module.exports = {
  copy: [['node_modules/@viz-js/viz/dist/viz-global.js', 'graphviz.js']],
  licenses: [['@viz-js/viz, with Graphviz and Expat', 'src/webview/renderers/graphviz/THIRD-PARTY.txt']],
};
