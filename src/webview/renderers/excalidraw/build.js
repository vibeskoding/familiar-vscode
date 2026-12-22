'use strict';
// What the build adds for this format (collected by esbuild.js): its own lazy script (fonts embedded as data URLs), bundled here because
// esbuild.js bundles only the page scripts, and the licence texts of what it ships.
const path = require('path');
const esbuild = require('esbuild');

const out = path.join('.cache', 'renderers', 'excalidraw.js');
esbuild.buildSync({
  entryPoints: [path.join(__dirname, 'lib.js')], bundle: true, format: 'iife', platform: 'browser', target: 'chrome124', outfile: out,
  loader: { '.woff2': 'dataurl' }, minify: process.argv.includes('--production'), legalComments: 'none', logLevel: 'warning',
});

module.exports = {
  copy: [[out, 'excalidraw.js']],
  licenses: [
    ['roughjs', 'node_modules/roughjs/LICENSE'],
    ['perfect-freehand', 'node_modules/perfect-freehand/LICENSE'],
    ['Excalidraw behaviour and fonts', path.join(__dirname, 'fonts', 'LICENSES.txt')],
  ],
};
