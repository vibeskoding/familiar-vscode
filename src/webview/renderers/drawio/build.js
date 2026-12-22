'use strict';
// What the build adds for this format (collected by esbuild.js): its own lazy script, bundled here because esbuild.js bundles only the
// page scripts, then copied into dist/webview like any format asset.
const path = require('path');
const esbuild = require('esbuild');

const out = path.join('.cache', 'renderers', 'drawio.js');
esbuild.buildSync({
  entryPoints: [path.join(__dirname, 'lib.js')], bundle: true, format: 'iife', platform: 'browser', target: 'chrome124', outfile: out,
  minify: process.argv.includes('--production'), legalComments: 'none', logLevel: 'warning',
});

module.exports = { copy: [[out, 'drawio.js']] };
