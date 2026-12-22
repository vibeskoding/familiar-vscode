'use strict';
// What the build copies into dist/webview for this format (collected by esbuild.js).
module.exports = {
  copy: [['node_modules/temml/dist/temml.min.js', 'temml.js']],
  licenses: [['temml (and the rules of Temml-Local.css)', 'node_modules/temml/LICENSE']],
};
