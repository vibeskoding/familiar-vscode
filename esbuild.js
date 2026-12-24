'use strict';
// Bundles src/vscode/extension.js and src/core into dist/extension.js (CommonJS, Node), `vscode` external, and the chat panel's page
// into dist/webview/: shared.js (marked, highlight.js core and the modules with no page side effect), transcript.js (the page script), lang/<name>.js (one highlight.js language
// each, loaded on demand), preview.js, image-viewer.js and plan-review.js (the page scripts of the preview, image and plan review tabs), what each format under src/webview/renderers/ asks for in its build.js (mermaid.js, loaded on the first diagram only),
// renderers.css and LICENSES.txt.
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
const FORMATS_DIR = path.join('src', 'webview', 'renderers');
const formatFolders = () => fs.readdirSync(FORMATS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
/**
 * What a format adds to the build, from its own build.js: `{ copy: [[from, name, rewrite?]], licenses: [[name, file]] }`, both optional.
 * `rewrite(text)` returns the text to write, or throws to fail the build.
 */
const formatBuilds = () => formatFolders().map((name) => path.resolve(FORMATS_DIR, name, 'build.js')).filter((file) => fs.existsSync(file)).map((file) => require(file));
const LICENSE_FILES = [
  ['marked', 'node_modules/marked/LICENSE'],
  ['highlight.js', 'node_modules/highlight.js/LICENSE'],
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

/** The shared style of the preview box, then each format's own `style.css`, as one sheet. */
function formatStyles() {
  const files = [path.join(FORMATS_DIR, 'shell.css'), ...formatFolders().map((name) => path.join(FORMATS_DIR, name, 'style.css'))];
  return files.filter((file) => fs.existsSync(file)).map((file) => fs.readFileSync(file, 'utf8')).join('\n');
}

/** The files made without bundling: the formats' libraries and style sheet, and the licence texts of what the page ships. */
function copyAssets() {
  fs.mkdirSync(WEBVIEW_OUT, { recursive: true });
  const builds = formatBuilds();
  for (const [from, name, rewrite] of builds.flatMap((b) => b.copy || [])) {
    const out = path.join(WEBVIEW_OUT, name);
    if (rewrite) fs.writeFileSync(out, rewrite(fs.readFileSync(from, 'utf8')));
    else fs.copyFileSync(from, out);
  }
  fs.writeFileSync(path.join(WEBVIEW_OUT, 'renderers.css'), formatStyles());
  const licenses = [...LICENSE_FILES, ...builds.flatMap((b) => b.licenses || [])];
  const text = licenses.map(([name, file]) => `===== ${name} =====\n${fs.readFileSync(file, 'utf8').trim()}\n`).join('\n');
  fs.writeFileSync(path.join(WEBVIEW_OUT, 'LICENSES.txt'), text);
}

/**
 * The modules of the chat panel page that have no page side effect, shipped as a script of their own before the page script: the browser
 * runs each script as a task of its own, and one bundle was a task of over 50 ms on the CI runners (SPK-P5: no long task while opening).
 */
const SHARED_MODULES = Object.freeze({
  marked: 'marked',
  hljs: 'highlight.js/lib/core',
  panelIcons: './src/core/panel-icons',
  composerIcons: './src/core/composer-icons',
  redact: './src/core/redact',
});
const SHARED_GLOBAL = 'globalThis.__familiarShared';

/** The browser loads its date data on the first use (about 12 ms): here, not inside the task that draws the first screen. */
const WARM_DATES = 'new Date(0).toLocaleTimeString(navigator.language, { hour: "numeric", minute: "2-digit" });\nnew Date(0).toLocaleString(navigator.language);';

/** Resolve every import of a shared module to the object `shared.js` left on the page. O(imports x shared modules). */
const useShared = {
  name: 'familiar-shared',
  setup(build) {
    const byPath = new Map(Object.entries(SHARED_MODULES).map(([key, id]) => [require.resolve(id), key]));
    build.onResolve({ filter: /(^marked|^highlight\.js\/lib\/core|panel-icons|composer-icons|redact)$/ }, (args) => {
      const key = byPath.get(require.resolve(args.path, { paths: [args.resolveDir] }));
      return key ? { path: key, namespace: 'familiar-shared' } : undefined;
    });
    build.onLoad({ filter: /.*/, namespace: 'familiar-shared' }, (args) => ({ contents: `module.exports = ${SHARED_GLOBAL}.${args.path};`, loader: 'js' }));
  },
};

const sharedEntry = () => ({
  stdin: {
    contents: `${SHARED_GLOBAL} = {\n${Object.entries(SHARED_MODULES).map(([key, id]) => `  ${key}: require(${JSON.stringify(id)}),`).join('\n')}\n};\n${WARM_DATES}\n`,
    resolveDir: __dirname,
    sourcefile: 'shared.js',
  },
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: WEBVIEW_TARGET,
  outfile: path.join(WEBVIEW_OUT, 'shared.js'),
  ...common,
});

async function main() {
  const configs = [
    {
      entryPoints: ['src/vscode/extension.js'], bundle: true, format: 'cjs', platform: 'node', target: 'node20', outfile: 'dist/extension.js', external: ['vscode'], ...common,
    },
    sharedEntry(),
    {
      entryPoints: ['src/webview/transcript.js'], bundle: true, format: 'iife', platform: 'browser', target: WEBVIEW_TARGET, outfile: path.join(WEBVIEW_OUT, 'transcript.js'), plugins: [useShared], ...common,
    },
    {
      entryPoints: ['src/webview/preview.js'], bundle: true, format: 'iife', platform: 'browser', target: WEBVIEW_TARGET, outfile: path.join(WEBVIEW_OUT, 'preview.js'), ...common,
    },
    {
      entryPoints: ['src/webview/report-page.js'], bundle: true, format: 'iife', platform: 'browser', target: WEBVIEW_TARGET, outfile: path.join(WEBVIEW_OUT, 'report.js'), ...common,
    },
    {
      entryPoints: ['src/webview/image-viewer.js'], bundle: true, format: 'iife', platform: 'browser', target: WEBVIEW_TARGET, outfile: path.join(WEBVIEW_OUT, 'image-viewer.js'), ...common,
    },
    {
      entryPoints: ['src/webview/plan-review.js'], bundle: true, format: 'iife', platform: 'browser', target: WEBVIEW_TARGET, outfile: path.join(WEBVIEW_OUT, 'plan-review.js'), ...common,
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
