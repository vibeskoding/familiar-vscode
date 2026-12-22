'use strict';
// Bundles src/vscode/extension.js and src/core into dist/extension.js (CommonJS, Node), `vscode` external, and the chat panel's page
// into dist/webview/: transcript.js (the page script with marked and highlight.js core), lang/<name>.js (one highlight.js language
// each, loaded on demand), diagram-viewer.js and image-viewer.js (the page scripts of the separate diagram and image panels), mermaid.js (the prebuilt @mermaid-js/tiny, copied; loaded on the first diagram only) and LICENSES.txt.
// Usage: node esbuild.js [--production] [--watch]
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const { LANGUAGES } = require('./src/webview/languages');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');
const WEBVIEW_OUT = path.join('dist', 'webview');
/** Chromium of the oldest supported Visual Studio Code (1.94, Electron 30). */
const WEBVIEW_TARGET = 'chrome124';
const LICENSE_FILES = [
  ['marked', 'node_modules/marked/LICENSE'],
  ['highlight.js', 'node_modules/highlight.js/LICENSE'],
  ['@mermaid-js/tiny', 'node_modules/@mermaid-js/tiny/LICENSE'],
  ['@mermaid-js/tiny, bundled packages', 'node_modules/@mermaid-js/tiny/THIRD_PARTY_NOTICES'],
];

const common = { logLevel: 'warning', minify: production, sourcemap: !production, sourcesContent: false };

/** One highlight.js language as a script that registers itself on the page's instance. */
const languageEntry = (name) => ({
  stdin: {
    contents: `import language from 'highlight.js/lib/languages/${name}';\nglobalThis.__familiarHljs.registerLanguage(${JSON.stringify(name)}, language);\n`,
    resolveDir: __dirname,
    sourcefile: `lang-${name}.js`,
  },
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: WEBVIEW_TARGET,
  outfile: path.join(WEBVIEW_OUT, 'lang', `${name}.js`),
  ...common,
  sourcemap: false,
});

/** The files copied as they are: the diagram library and the licence texts of what the page bundles. */
function copyAssets() {
  fs.mkdirSync(WEBVIEW_OUT, { recursive: true });
  fs.copyFileSync(path.join('node_modules', '@mermaid-js', 'tiny', 'dist', 'mermaid.tiny.js'), path.join(WEBVIEW_OUT, 'mermaid.js'));
  const text = LICENSE_FILES.map(([name, file]) => `===== ${name} =====\n${fs.readFileSync(file, 'utf8').trim()}\n`).join('\n');
  fs.writeFileSync(path.join(WEBVIEW_OUT, 'LICENSES.txt'), text);
}

async function main() {
  const configs = [
    {
      entryPoints: ['src/vscode/extension.js'], bundle: true, format: 'cjs', platform: 'node', target: 'node20', outfile: 'dist/extension.js', external: ['vscode'], ...common,
    },
    {
      entryPoints: ['src/webview/transcript.js'], bundle: true, format: 'iife', platform: 'browser', target: WEBVIEW_TARGET, outfile: path.join(WEBVIEW_OUT, 'transcript.js'), ...common,
    },
    {
      entryPoints: ['src/webview/report-page.js'], bundle: true, format: 'iife', platform: 'browser', target: WEBVIEW_TARGET, outfile: path.join(WEBVIEW_OUT, 'report.js'), ...common,
    },
    {
      entryPoints: ['src/webview/diagram-viewer.js'], bundle: true, format: 'iife', platform: 'browser', target: WEBVIEW_TARGET, outfile: path.join(WEBVIEW_OUT, 'diagram-viewer.js'), ...common,
    },
    {
      entryPoints: ['src/webview/image-viewer.js'], bundle: true, format: 'iife', platform: 'browser', target: WEBVIEW_TARGET, outfile: path.join(WEBVIEW_OUT, 'image-viewer.js'), ...common,
    },
    ...LANGUAGES.map(languageEntry),
  ];
  const contexts = await Promise.all(configs.map((config) => esbuild.context(config)));
  copyAssets();
  if (watch) {
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    return;
  }
  await Promise.all(contexts.map((ctx) => ctx.rebuild()));
  await Promise.all(contexts.map((ctx) => ctx.dispose()));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
