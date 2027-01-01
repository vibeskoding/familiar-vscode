'use strict';
// `npm run test:related` (unit and page) and `npm run test:related:e2e`: only the tests of what changed and of the code around it (owner,
// 2026-12-25). `npm test` stays the full run.
//
// The base: FAMILIAR_TEST_BASE (CI; set but empty means unknown), else the merge base with origin/main. Everything runs when the base is
// unknown, or dependencies, the lockfile, the build or the test runner changed (`fullReason`).
//   unit: tests that load a changed file (require, or a path they name), or read it or its folder.
//   page: the changed page test, its harness, what it requires itself; a changed webview file runs the page tests that carry its name plus
//         the page guards, and every page test when it is the page shell or no test carries its name.
//   e2e:  the suites whose name matches the changed file (SUITE_RULES), plus panel-smoke for any product change.
// FAMILIAR_TEST_PART (CI) runs one part of the unit and page run: `unit`, or `page 2/3`, every third page test from the second on. The page
// tests drive Chrome one file at a time, so several machines share them. Unset: both, whole.
// `base --release` prints `test_base=<sha>`: the newest published v* release behind HEAD.
// No dependency. Time O(tests × files each loads), space O(total size of the files).
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { localClosure } = require('../release/local-closure');
const { sameButVersion, gitCli } = require('../release/rc-to-final');
const { compareVersions } = require('../release/channel');
const { plan } = require('./unit');

const ROOT = path.resolve(__dirname, '..', '..');
const GIT_TIMEOUT_MS = 30000;
const PASS_TIMEOUT_MS = 35 * 60 * 1000;
const MAX_RELEASE_CHECKS = 5;

const DEPENDENCY_KEYS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'engines', 'main', 'type'];
const RUNNER_SCRIPTS = ['build', 'vscode:prepublish', 'test', 'test:unit', 'test:page', 'test:e2e'];
const BUILD_OR_RUNNER = /^(esbuild\.js|tools\/test\/unit\.js|src\/webview\/renderers\/[^/]+\/build\.js)$/;
const DELIVERY = /^(\.github\/workflows\/|tools\/test\/related\.js$)/;
const DOCS = /\.md$|^docs\/|^reviews\/|^LICENSE$|^\.gitignore$/;
const PRODUCT = /^(src|media)\/(?!.*\.md$)/;
const GENERIC_NAMES = new Set(['index.js', 'style.css', 'package.json']);
const SELF_TEST = 'test/tools/related.test.js';
const WHOLE_TREE = new Set(['.', '..', 'test', '.cache']);
const HOST_SURFACE = /^media\/panel\/|^src\/core\/(render-strings\/|render-csp\.js$|[\w-]+-(html|tokens|copy|icons)\.js$)/;
const PAGE_SHELL = new Set(['panel', 'panel-html', 'transcript', 'motion', 'render', 'render-csp', 'render-copy']);
const PAGE_GUARDS = ['page', 'boot', 'ui-standard', 'a11y'].map((name) => `test/page/${name}.test.js`);
/** A changed product file (its path below src/<part>/ or media/<part>/) → the suites that drive it. */
const SUITE_RULES = [
  [/card|approval|permission|answer|hook|spool|waiting|pending|plan/, ['panel-cards']],
  [/composer|input|send|queue|deliver|attach|recall/, ['panel-send']],
  [/slash|command|skill/, ['panel-slash']],
  [/diff/, ['panel-diffs', 'panel-changes']],
  [/change|git/, ['panel-changes']],
  [/digest/, ['panel-digest']],
  [/bookmark/, ['panel-bookmarks']],
  [/compact/, ['panel-compact']],
  [/model|effort|mode/, ['panel-model']],
  [/lifecycle|stop|rewind|resume|claim|hold/, ['panel-lifecycle', 'panel-stop-keys']],
  [/find|quote|selection/, ['panel-find']],
  [/focus/, ['panel-focus']],
  [/folder|dir|project/, ['panel-folder']],
  [/guard|trust|safe|inject/, ['panel-guard', 'no-inject']],
  [/flag|config|setting|switch/, ['panel-flags']],
  [/active-session|views/, ['active-session']],
  [/session(?!-state)|history|picker/, ['panel-sessions']],
  [/mov|target/, ['moving']],
  [/remov|trash|delet/, ['remove-restore', 'sync-delete']],
  [/state|status|badge|notice|notif/, ['states']],
  [/agent/, ['agent-view']],
  [/tree|views|store|extension|search|group/, ['familiar']],
  [/open|tabs|handoff|editor/, ['open-flow']],
  [/a11y|access|tooltip|html/, ['accessibility']],
  [/transcript|markdown|render|list|chat/, ['panel-transcript']],
  [/\.css$|token|motion|polish/, ['panel-polish', 'accessibility']],
  [/inline|action|menu|dragdrop|batch/, ['inline-actions']],
  [/idle|heartbeat/, ['panel-idle']],
  [/load|boot/, ['panel-loads']],
  [/composer|mode-screen/, ['panel-mode']],
  [/plugin-panel|screen-reply|panel-stream/, ['panel-plugin']],
  [/panel-menu|session-menu|terminal/, ['panel-terminal']],
  [/extension|heartbeat|^panel\.js$/, ['reload']],
];

const isFile = (file) => fs.existsSync(file) && fs.statSync(file).isFile();
const isDir = (dir) => fs.existsSync(dir) && fs.statSync(dir).isDirectory();
const glob = (root, pattern) => fs.globSync(pattern, { cwd: root }).map((f) => f.split(path.sep).join('/')).sort();
const relativeRequire = (from, to) => `require('./${path.posix.relative(path.posix.dirname(from), to)}')`;
const PATH_REQUIRE = /require\(\s*path\.(?:join|resolve)\(\s*([\w.]+)\s*((?:,\s*'[^'\n]*'\s*)+)\)\s*\)/g;
const STRING_RUN = /(?:'[^'\n]*'|"[^"\n]*")(?:\s*,\s*(?:'[^'\n]*'|"[^"\n]*"))*/g;

/** The paths a test-side file names in its strings (`path.join` parts joined), as written from the root and from its own folder. */
function namedPaths(file, text) {
  const out = { paths: new Set(), names: new Set() };
  for (const [run] of text.matchAll(STRING_RUN)) {
    const parts = [...run.matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)].map((m) => m[1] ?? m[2]).filter(Boolean);
    for (const written of [parts.join('/'), ...parts]) {
      if (/^[\w./-]+$/.test(written)) {
        out.paths.add(path.posix.normalize(written).replace(/\/$/, ''));
        out.paths.add(path.posix.join(path.posix.dirname(file), written).replace(/\/$/, ''));
      }
    }
    parts.filter((p) => /^[\w-][\w.-]*\.\w+$/.test(p)).forEach((p) => out.names.add(p));
  }
  return out;
}

/** The text of a file, cached; in test and tool files, `require(path.join(…))` and named scripts also count as requires. */
function reader(root) {
  const cache = new Map();
  return (absolute) => {
    if (cache.has(absolute)) return cache.get(absolute);
    let text = isFile(absolute) ? fs.readFileSync(absolute, 'utf8') : undefined;
    const file = path.relative(root, absolute).split(path.sep).join('/');
    if (text !== undefined && /^(test|tools)\/.*\.js$/.test(file)) {
      const literal = text.replace(PATH_REQUIRE, (whole, from, args) => {
        const parts = [...args.matchAll(/'([^'\n]*)'/g)].map((m) => m[1]);
        return relativeRequire(file, path.posix.join(from === '__dirname' ? path.posix.dirname(file) : '.', ...parts));
      });
      const scripts = [...namedPaths(file, text).paths].filter((p) => /^(src|test|tools|media)\/.*\.js$/.test(p) && isFile(path.join(root, p)));
      text = [literal, ...scripts.map((p) => relativeRequire(file, p))].join('\n');
    }
    cache.set(absolute, text);
    return text;
  };
}

/** What one test depends on: `files` it loads or names, `dirs` it reads, `names` of files it mentions by name. */
function dependencies(root, test, read, ownOnly) {
  let files = localClosure([test], { root, read });
  if (ownOnly) {
    const direct = localClosure([test], { root, read: (a) => (a === path.join(root, test) ? read(a) : read(a) === undefined ? undefined : '') });
    files = [...files.filter((f) => f.startsWith('test/')), ...direct];
  }
  const info = { files: new Set(files), dirs: [], names: new Set() };
  for (const file of ownOnly ? [test] : files.filter((f) => /^(test|tools)\//.test(f))) {
    const text = isFile(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8') : '';
    const lists = /readdirSync|readdir\(|globSync/.test(text);
    const { paths, names } = namedPaths(file, text);
    names.forEach((n) => info.names.add(n));
    for (const p of paths) {
      info.files.add(p);
      const data = /^(media|test\/fixtures)\//.test(p);
      if (!WHOLE_TREE.has(p) && !p.startsWith('..') && (data || (lists && !p.startsWith('test/'))) && isDir(path.join(root, p))) info.dirs.push(p);
    }
  }
  return info;
}

const touches = (info, file) => info.files.has(file) || info.dirs.some((d) => file.startsWith(`${d}/`))
  || (!file.startsWith('test/') && !GENERIC_NAMES.has(path.posix.basename(file)) && info.names.has(path.posix.basename(file)));

const stem = (word) => word.replace(/s$/, '');

/** The page tests of a changed webview file. O(page tests). */
function pagesFor(file, pages) {
  const format = /^src\/webview\/renderers\/([^/]+)\//.exec(file);
  const name = format ? format[1] : path.posix.basename(file).replace(/\.\w+$/, '');
  if (PAGE_SHELL.has(name)) return pages;
  const token = stem(name.split('-')[0]);
  const named = pages.filter((p) => path.posix.basename(p, '.test.js').split('-').map(stem).includes(token));
  return named.length ? [...named, ...PAGE_GUARDS] : pages;
}

/** The end-to-end names (suite, `reload`, `dialog`, or `all`) of one changed file; `smoke` marks the check every product change gets. */
function suitesFor(file, root, read) {
  const suite = /^test\/e2e\/suite\/(.+)\.e2e\.js$/.exec(file);
  if (suite) return { own: [suite[1]] };
  if (file === 'test/e2e/reload-check.js') return { own: ['reload'] };
  if (file.startsWith('test/e2e/fixtures/')) return { own: ['all'] };
  if (file.startsWith('test/')) {
    if (localClosure(['test/e2e/run.js', 'test/e2e/suite/index.js'], { root, read }).includes(file)) return { own: ['all'] };
    const users = glob(root, 'test/e2e/suite/*.e2e.js').filter((s) => localClosure([s], { root, read }).includes(file));
    return { own: users.map((s) => path.posix.basename(s, '.e2e.js')) };
  }
  if (!PRODUCT.test(file)) return { own: [] };
  const below = file.replace(/^(src|media)\/([^/]+\/)?/, '');
  const own = SUITE_RULES.filter(([pattern]) => pattern.test(below)).flatMap(([, names]) => names);
  return { own, smoke: own.length ? ['panel-smoke'] : ['panel-smoke', 'familiar'] };
}

/** How package.json or the lockfile changed: `full` (dependencies or runner), `quiet` (version or other scripts), or `content`. */
function manifestChange(root, file, was) {
  const now = fs.readFileSync(path.join(root, file), 'utf8');
  if (was === undefined) return 'full';
  if (file === 'package-lock.json') return sameButVersion(was, now) ? 'quiet' : 'full';
  const [a, b] = [was, now].map((text) => JSON.parse(text));
  const differs = (x, y) => JSON.stringify(x) !== JSON.stringify(y);
  if (DEPENDENCY_KEYS.some((k) => differs(a[k], b[k])) || RUNNER_SCRIPTS.some((k) => differs(a.scripts?.[k], b.scripts?.[k]))) return 'full';
  for (const m of [a, b]) { delete m.version; delete m.scripts; }
  return differs(a, b) ? 'content' : 'quiet';
}

/**
 * The tests of `changed` (repository paths; null: unknown base). `before(file)` is the file's text at the base.
 * Returns `{ full, unit, page, e2e, unmapped }`; `e2e` is `'all'` or names.
 */
function select({ changed, before = () => undefined, root = ROOT }) {
  const { shared, alone } = plan(root);
  const unitTests = [...shared, ...alone].sort();
  const pageTests = glob(root, 'test/page/*.test.js');
  const everything = (full) => ({ full, unit: unitTests, page: pageTests, e2e: 'all', unmapped: [] });
  if (!changed) return everything('the base commit cannot be determined');

  const manifests = new Map(changed.filter((f) => f === 'package.json' || f === 'package-lock.json').map((f) => [f, manifestChange(root, f, before(f))]));
  const forced = changed.find((f) => BUILD_OR_RUNNER.test(f) || manifests.get(f) === 'full');
  if (forced) return everything(`${forced} changes the dependencies, the build or the test runner`);

  const read = reader(root);
  // The selector's own test names files as sample input, not as something it loads: only its requires count.
  const units = new Map(unitTests.map((t) => [t, t === SELF_TEST ? { files: new Set(localClosure([t], { root })), dirs: [], names: new Set() } : dependencies(root, t, read, false)]));
  const pages = new Map(pageTests.map((t) => [t, dependencies(root, t, read, true)]));
  const bundle = new Set(localClosure(glob(root, 'src/webview/**/*.js'), { root, read }));
  const picked = { unit: new Set(), page: new Set(), e2e: new Set() };
  const unmapped = [];
  const add = (set, names) => names.forEach((n) => set.add(n));

  for (const file of changed) {
    if (manifests.get(file) === 'quiet') {
      add(picked.unit, unitTests.filter((t) => fs.readFileSync(path.join(root, t), 'utf8').includes(file)));
      continue;
    }
    const unit = unitTests.filter((t) => touches(units.get(t), file));
    if (DELIVERY.test(file)) unit.push(...unitTests.filter((t) => t.startsWith('test/release/') || t === SELF_TEST));
    // A page test never depends on a document; a file name inside its sample text is not a read.
    const page = DOCS.test(file) ? [] : pageTests.filter((t) => touches(pages.get(t), file));
    if (bundle.has(file) || HOST_SURFACE.test(file)) page.push(...pagesFor(file, pageTests));
    const e2e = manifests.get(file) === 'content' ? { own: ['familiar', 'inline-actions'], smoke: ['panel-smoke'] } : suitesFor(file, root, read);
    if (!unit.length && !page.length && !e2e.own.length && !DOCS.test(file)) unmapped.push(file);
    add(picked.unit, unit);
    add(picked.page, page);
    add(picked.e2e, [...e2e.own, ...(e2e.smoke || [])]);
    // The smoke tests load the built extension: any product change can break it.
    if (PRODUCT.test(file)) add(picked.unit, unitTests.filter((t) => t.startsWith('test/smoke/')));
  }
  const sorted = (set) => [...set].sort();
  return { full: undefined, unit: sorted(picked.unit), page: sorted(picked.page), e2e: picked.e2e.has('all') ? 'all' : sorted(picked.e2e), unmapped };
}

const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

/** The commit to compare with, or null when it cannot be known. `given`: FAMILIAR_TEST_BASE (undefined: unset). */
function resolveBase({ root = ROOT, given }) {
  const rev = given === undefined ? 'origin/main' : given;
  if (!rev || /^0+$/.test(rev) || rev.startsWith('-')) return null;
  try {
    return git(root, ['merge-base', rev, 'HEAD']).trim();
  } catch {
    return null;
  }
}

/** The commit of the newest published v* release strictly behind HEAD, or null. A tag whose release was refused does not count. */
function releaseBase({ root = ROOT, published }) {
  const releases = gitCli(root);
  const isPublished = published || ((tag) => releases.releasePublished(tag) || releases.candidatePublished(tag));
  try {
    const head = new Set(git(root, ['tag', '--points-at', 'HEAD']).split('\n'));
    const tags = git(root, ['tag', '--list', 'v*', '--merged', 'HEAD']).split('\n').filter((t) => /^v\d+\.\d+\.\d+$/.test(t) && !head.has(t));
    tags.sort((a, b) => compareVersions(b.slice(1), a.slice(1)));
    const tag = tags.slice(0, MAX_RELEASE_CHECKS).find(isPublished);
    return tag ? git(root, ['rev-parse', `refs/tags/${tag}^{commit}`]).trim() : null;
  } catch (e) {
    console.error(`no release to compare with: ${e.message.split('\n')[0]}`);
    return null;
  }
}

/** Committed, uncommitted and new files since `base`. */
const changedSince = (root, base) => [...new Set([['diff', '--name-only', '--no-renames', '-z', base], ['ls-files', '--others', '--exclude-standard', '-z']]
  .flatMap((args) => git(root, args).split('\0')).filter(Boolean))].sort();

function node(args, env) {
  return spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit', timeout: PASS_TIMEOUT_MS, env: { ...process.env, ...env } }).status === 0;
}

/** The files of one part of the run (FAMILIAR_TEST_PART). A part that is not understood is an error: it would pass without a test. */
function partOf({ unit, page }, part) {
  if (!part) return { unit, page };
  if (part === 'unit') return { unit, page: [] };
  const [, nth, of] = (/^page ([1-9])\/([1-9])$/.exec(part) || []).map(Number);
  if (!nth || nth > of) throw new Error(`FAMILIAR_TEST_PART is "unit" or "page <n>/<of>", not "${part}"`);
  return { unit: [], page: page.filter((_, i) => i % of === nth - 1) };
}

/** Unit tests in the two passes of unit.js, then the page tests as `npm run test:page` runs them. */
function runTests(unit, page) {
  const { shared, alone } = plan();
  const wanted = new Set(unit);
  const passes = [
    [shared.filter((f) => wanted.has(f)), []],
    [alone.filter((f) => wanted.has(f)), ['--test-concurrency=1']],
    [page, ['--test-concurrency=1', '--test-timeout=300000']],
  ];
  return passes.map(([files, flags]) => !files.length || node(['--test', ...flags, ...files])).every(Boolean);
}

function runEndToEnd(names) {
  const chosen = names === 'all' ? '' : names.map((n) => (n === 'reload' ? n : `${n}.e2e`)).join(',');
  const only = process.env.FAMILIAR_E2E_ONLY || chosen;
  if (names !== 'all' && !only) return true;
  return node(['esbuild.js', '--production']) && node(['test/e2e/run.js'], { FAMILIAR_E2E_ONLY: only });
}

function main(argv) {
  if (argv[0] === 'base') {
    console.log(`test_base=${releaseBase({}) || ''}`);
    return;
  }
  const base = resolveBase({ given: process.env.FAMILIAR_TEST_BASE });
  const changed = base ? changedSince(ROOT, base) : null;
  const before = (file) => {
    try {
      return git(ROOT, ['show', `${base}:${file}`]);
    } catch {
      return undefined;
    }
  };
  const got = select({ changed, before });
  const e2e = argv.includes('e2e');
  console.log(`related tests: base ${base || 'unknown'}, ${changed ? changed.length : '?'} changed file(s)${got.full ? `; FULL run: ${got.full}` : ''}`);
  if (e2e) console.log(`end-to-end: ${got.e2e === 'all' ? 'all' : got.e2e.join(', ') || 'none'}`);
  const mine = partOf(got, process.env.FAMILIAR_TEST_PART);
  if (!e2e) console.log([`unit: ${mine.unit.length} file(s)`, `page: ${mine.page.length} of ${got.page.length} file(s)`, ...mine.unit, ...mine.page].join('\n'));
  if (got.unmapped.length) console.log(`changed files that map to no test: ${got.unmapped.join(', ')}`);
  if (argv.includes('--list')) return;
  process.exitCode = (e2e ? runEndToEnd(got.e2e) : runTests(mine.unit, mine.page)) ? 0 : 1;
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { select, partOf, resolveBase, releaseBase };
