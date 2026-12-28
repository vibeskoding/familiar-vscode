'use strict';
// Guard against a second copy of a rule of the UI standard (docs/ui-standard.md, "Implementation"). Static, no browser: it reads every
// stylesheet of the webviews, the page scripts and the token tables, and counts what a view declares itself instead of using the shared
// primitive (panel.css and diagram-viewer.css "UI primitives", src/webview/glyph.js, the ui-* tokens). What could not reach zero yet is in
// ui-reuse-baseline.json with its reason; a count may only go down, and the test says how to lower the baseline when it does.
// Complexity: O(total size of the files read); each check is one pass over the parsed rules or the source text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const baseline = require('./ui-reuse-baseline.json');

const ROOT = path.resolve(__dirname, '..', '..');
const rel = (file) => path.relative(ROOT, file).split(path.sep).join('/');
const walk = (dir, ext) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? [path.join(dir, e.name)] : []));
const read = (files) => files.map((file) => ({ file: rel(file), text: fs.readFileSync(file, 'utf8') }));

const SHEETS = read([...walk(path.join(ROOT, 'media', 'panel'), '.css'), ...walk(path.join(ROOT, 'src', 'webview', 'renderers'), '.css')]);
const SCRIPTS = read([...walk(path.join(ROOT, 'src', 'webview'), '.js'), ...['composer.js', 'history.js', 'cards.js'].map((f) => path.join(ROOT, 'media', 'panel', f))]);
const TOKEN_TABLES = fs.readdirSync(path.join(ROOT, 'src', 'core')).filter((f) => f.endsWith('-tokens.js')).map((f) => ({ file: `src/core/${f}`, ...require(path.join(ROOT, 'src', 'core', f)) }));
const { ALL } = require('../../src/core/panel-tokens');
/** The sheets that hold the UI primitives; the helper module that builds glyphs and close buttons. */
const PRIMITIVE_SHEETS = new Set(['media/panel/panel.css', 'media/panel/diagram-viewer.css']);
const HELPER = 'src/webview/glyph.js';

/** The token a `var(--familiar-x)` value finally names, following aliases (`x` itself when it is no alias); undefined for anything else. */
function tokenOf(value, all = ALL) {
  let name = (/^var\(--familiar-([a-z0-9-]+)\)$/.exec(String(value).trim()) || [])[1];
  for (let hops = 0; name && hops < 10; hops++) {
    const next = (/^var\(--familiar-([a-z0-9-]+)\)$/.exec(String(all[name] || '')) || [])[1];
    if (!next) break;
    name = next;
  }
  return name;
}

/** `selectors` split at top-level commas. O(length). */
function splitSelectors(head) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < head.length; i++) {
    if (head[i] === '(') depth++;
    else if (head[i] === ')') depth--;
    else if (head[i] === ',' && depth === 0) { out.push(head.slice(from, i).trim()); from = i + 1; }
  }
  out.push(head.slice(from).trim());
  return out.filter(Boolean);
}

/** The style rules of a sheet: `{ selectors, decls, line }`, comments dropped, rules inside at-rule blocks included. O(text). */
function rules(text) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const out = [];
  const stack = [];
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '{') {
      stack.push({ head: src.slice(start, i).trim(), at: i });
      start = i + 1;
    } else if (src[i] === '}') {
      const open = stack.pop();
      const body = open ? src.slice(open.at + 1, i) : '';
      if (open && !body.includes('{') && !open.head.startsWith('@')) {
        const decls = new Map();
        for (const part of body.split(';')) {
          const colon = part.indexOf(':');
          if (colon > 0) decls.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
        }
        out.push({ selectors: splitSelectors(open.head), decls, line: src.slice(0, open.at).split('\n').length });
      }
      start = i + 1;
    }
  }
  return out;
}

/** The last compound of a selector without its pseudo-classes and attributes: `.a > .b-title:hover` gives `.b-title`. */
const lastCompound = (selector) => selector.split(/[\s>+~]+/).pop().replace(/::?[a-z-]+(\([^)]*\))?|\[[^\]]*\]/g, '');
const isPrimitive = (r) => r.selectors.every((s) => /^\.ui-[a-z-]+/.test(s));
const TITLE_WEIGHTS = new Set(['600', '700', 'bold']);
const MONO_SIZES = new Set(['var(--familiar-tx-code-size)', 'var(--familiar-tx-inline-code-size)', 'min(var(--familiar-tx-code-size), var(--familiar-editor-font-size))']);

/** Each check gives the hits `{ line, what }` of one file. */
const CSS_CHECKS = {
  // G1: a ::-webkit-scrollbar rule of a view's own, or a page-wide one outside the primitive sheets.
  G1: (file, rs) => rs.flatMap((r) => r.selectors.filter((s) => s.includes('::-webkit-scrollbar')).filter((s) => s.indexOf('::-webkit-scrollbar') > 0 || !PRIMITIVE_SHEETS.has(file)).map((s) => ({ line: r.line, what: s }))),
  // G2: the Title role written on a title or head selector instead of .ui-title.
  G2: (file, rs) => rs.filter((r) => !r.selectors.includes('.ui-title') && r.selectors.some((s) => /-(title|head)$/.test(lastCompound(s))))
    .filter((r) => tokenOf(r.decls.get('font-size')) === 'ui-title-size' || TITLE_WEIGHTS.has(r.decls.get('font-weight')) || tokenOf(r.decls.get('font-weight')) === 'ui-title-weight')
    .map((r) => ({ line: r.line, what: r.selectors.join(', ') })),
  // G3 (CSS): an icon button sized to the standard's 24 outside .ui-icon-button.
  G3: (file, rs) => rs.filter((r) => !isPrimitive(r) && tokenOf(r.decls.get('width')) === 'ui-icon-button' && tokenOf(r.decls.get('height')) === 'ui-icon-button').map((r) => ({ line: r.line, what: r.selectors.join(', ') })),
  // G5: a mono rule off the Mono role.
  G5: (file, rs) => rs.filter((r) => r.decls.get('font-family') === 'var(--familiar-font-mono)')
    .filter((r) => (r.decls.has('font-size') && !MONO_SIZES.has(r.decls.get('font-size'))) || (r.decls.has('line-height') && r.decls.get('line-height') !== 'var(--familiar-tx-code-line)'))
    .map((r) => ({ line: r.line, what: r.selectors.join(', ') })),
};

const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const matches = (text, re) => [...text.matchAll(re)].map((m) => ({ line: lineAt(text, m.index), what: m[0] }));
const JS_CHECKS = {
  // G3 (JS): a close glyph put in a button by hand instead of closeButton().
  G3: (file, text) => (file === HELPER ? [] : matches(text, /\b(?:svg|icon|use|glyph)\(\s*['"]close['"]\s*\)/g)),
  // G4: a glyph span written out, or a local icon or glyph helper.
  G4: (file, text) => (file === HELPER ? [] : [...matches(text, /h\(\s*'span',\s*\{\s*class:\s*['"`]glyph\b[^}]*'aria-hidden':\s*'true'/g), ...matches(text, /\b(?:const|let|var)\s+(?:icon|glyph)\s*=\s*\(|\bfunction\s+(?:icon|glyph)\s*\(/g)]),
};

/**
 * G9: a control built with an expanded state, or a box that takes a click, whose class is not the shared click area `ui-hit` (docs/ui-standard.md
 * section 5). A menu button, a text field and a plain icon or text button are as small as what they show and need none.
 */
const OWN_SIZE = /aria-haspopup|role: '(?:combobox|treeitem)'|(?:icon|link|mini)-button|dgs-link|quote-more|notice-toggle/;
const hitAreas = (text) => text.split('\n').flatMap((code, i) => (
  (/\bh\('button',.*'aria-expanded'/.test(code) && !/\bui-hit\b/.test(code) && !OWN_SIZE.test(code)) || /\bh\('(?:div|span)', \{(?![^}]*\bui-hit\b)[^}]*'data-act'/.test(code)
    ? [{ line: i + 1, what: code.trim().slice(0, 120) }] : []));

const SIZE_KEY = /-(size|line|weight|radius|height|width)$/;
/** G6: tokens of a surface that hold a literal copy of a ui-* value of the same kind (a `-radius` equal to a ui-*-radius, and so on). */
function privateCopies(tables) {
  const kind = (k) => (SIZE_KEY.exec(k) || [])[1];
  const ui = new Set(tables.flatMap((t) => Object.entries(t.SIZES || {})).filter(([k, v]) => k.startsWith('ui-') && kind(k) && /^\d+(\.\d+)?(px)?$/.test(v)).map(([k, v]) => `${kind(k)} ${v}`));
  return tables.flatMap((t) => Object.entries(t.SIZES || {}).filter(([k, v]) => !k.startsWith('ui-') && kind(k) && ui.has(`${kind(k)} ${v}`)).map(([k]) => k));
}
/** G7: colour tokens that name a button colour of the theme besides the ui-btn-* ones. */
const BUTTON_COLOUR = /var\(--vscode-button-(?:background|foreground|hoverBackground|secondaryBackground|secondaryForeground|secondaryHoverBackground)\b/;
const buttonColours = (tables) => tables.flatMap((t) => Object.entries(t.COLOURS || {}).filter(([k, v]) => !k.startsWith('ui-btn-') && BUTTON_COLOUR.test(v)).map(([k]) => k));
/** G8: the segmented-control classes of the sheets. */
const segmented = (sheets) => [...new Set(sheets.flatMap(({ text }) => [...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.([a-z0-9-]+-(?:seg|segs|choices))(?![a-z0-9-])/g)].map((m) => m[1])))];

/** Hits per file of check `id` over the real files: `{ file: [hits] }` for the files with hits. */
function countsOf(id) {
  const out = {};
  const add = (file, hits) => { if (hits.length) out[file] = hits; };
  if (CSS_CHECKS[id]) for (const { file, text } of SHEETS) add(file, CSS_CHECKS[id](file, rules(text)));
  if (JS_CHECKS[id]) for (const { file, text } of SCRIPTS) add(file, [...(out[file] || []), ...JS_CHECKS[id](file, text)]);
  return out;
}

const describe = (hits) => hits.map((h) => `  line ${h.line}: ${h.what}`).join('\n');
for (const id of ['G1', 'G2', 'G3', 'G4', 'G5']) {
  test(`${id}: no view declares its own copy beyond the baseline (${baseline.counts[id].rule})`, () => {
    const found = countsOf(id);
    const allowed = baseline.counts[id].files;
    const problems = [];
    for (const [file, hits] of Object.entries(found)) {
      const limit = allowed[file] ? allowed[file][0] : 0;
      if (hits.length > limit) problems.push(`${file}: ${hits.length} found, ${limit} allowed. Use the shared primitive instead:\n${describe(hits)}`);
    }
    for (const [file, [limit]] of Object.entries(allowed)) {
      const n = (found[file] || []).length;
      if (n < limit) problems.push(`${file}: only ${n} left of ${limit}; lower test/core/ui-reuse-baseline.json counts.${id}.files["${file}"] to ${n}${n ? '' : ' (remove the entry)'}`);
    }
    assert.deepEqual(problems, [], `${id}:\n${problems.join('\n')}`);
  });
}

for (const [id, list] of [['G6', () => privateCopies(TOKEN_TABLES)], ['G7', () => buttonColours(TOKEN_TABLES)], ['G8', () => segmented(SHEETS)]]) {
  test(`${id}: no new name beyond the baseline (${baseline.names[id].rule})`, () => {
    const found = new Set(list());
    const allowed = baseline.names[id].names;
    const extra = [...found].filter((n) => !(n in allowed));
    assert.deepEqual(extra, [], `${id}: new names; use the shared ui-* token or primitive instead`);
    const gone = Object.keys(allowed).filter((n) => !found.has(n));
    assert.deepEqual(gone, [], `${id}: these are gone; remove them from test/core/ui-reuse-baseline.json names.${id}.names`);
  });
}

test('G9: a row that opens and closes takes the pointer through the shared click area only', () => {
  const problems = SCRIPTS.filter(({ file }) => file !== 'src/webview/dom.js').flatMap(({ file, text }) => hitAreas(text).map((hit) => `${file}:${hit.line}: ${hit.what}`));
  assert.deepEqual(problems, [], 'use hitArea() of src/webview/dom.js, or the class ui-hit on the button');
});

test('every baseline entry gives its reason', () => {
  for (const { files } of Object.values(baseline.counts)) for (const [file, [n, why]] of Object.entries(files)) assert.ok(n > 0 && typeof why === 'string' && why.length > 10, file);
  for (const { names } of Object.values(baseline.names)) for (const [name, why] of Object.entries(names)) assert.ok(typeof why === 'string' && why.length > 10, name);
});

test('seeded positives and negatives: each check finds the copy it is for and nothing in a clean sheet', () => {
  const css = (id, text, file = 'media/panel/x.css') => CSS_CHECKS[id](file, rules(text)).length;
  assert.equal(css('G2', '.x-title { font-weight: 600 }'), 1);
  assert.equal(css('G2', '.x-head:hover { font-weight: bold; }'), 1);
  assert.equal(css('G2', '.x-title { font-size: var(--familiar-ui-title-size) }'), 1);
  assert.equal(css('G2', '.md h2 { font-weight: 600 }'), 0, 'a markdown heading is not a title row');
  assert.equal(css('G2', '.ui-title { font-weight: var(--familiar-ui-title-weight) }'), 0, 'the primitive itself');
  assert.equal(css('G2', '.x-title { font-weight: 400 }'), 0);
  assert.equal(css('G1', '.x::-webkit-scrollbar {}'), 1);
  assert.equal(css('G1', '::-webkit-scrollbar { width: 5px }'), 1, 'a page-wide bar outside the primitive sheets');
  assert.equal(css('G1', '::-webkit-scrollbar { width: 5px }', 'media/panel/panel.css'), 0, 'the primitive block');
  assert.equal(css('G1', '@media (forced-colors: active) { .x::-webkit-scrollbar-thumb { background: CanvasText } }'), 1, 'inside an at-rule too');
  assert.equal(css('G3', '.x-close { width: var(--familiar-ui-icon-button); height: var(--familiar-ui-icon-button) }'), 1);
  assert.equal(css('G3', '.x-close { width: var(--familiar-ui-icon-button) }'), 0, 'one side only is not an icon button');
  assert.equal(css('G5', '.x { font-family: var(--familiar-font-mono); font-size: 13px; }'), 1);
  assert.equal(css('G5', '.x { font-family: var(--familiar-font-mono); line-height: 16px; }'), 1);
  assert.equal(css('G5', '.x { font-family: var(--familiar-font-mono); font-size: var(--familiar-tx-code-size); line-height: var(--familiar-tx-code-line) }'), 0);
  for (const id of Object.keys(CSS_CHECKS)) assert.equal(css(id, ''), 0, `${id}: an empty sheet`);
  assert.equal(JS_CHECKS.G3('src/webview/x.js', "h('button', {}, svg('close'))").length, 1);
  assert.equal(JS_CHECKS.G3(HELPER, "h('button', {}, glyph('close'))").length, 0, 'the helper itself');
  assert.equal(JS_CHECKS.G4('src/webview/x.js', "const icon = (name) => markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg(name));").length, 2);
  assert.equal(JS_CHECKS.G4('src/webview/x.js', "const { glyph } = require('./glyph'); glyph('info');").length, 0);
  assert.deepEqual(privateCopies([{ SIZES: { 'ui-small-size': '12px', 'x-small-size': '12px' } }]), ['x-small-size']);
  assert.deepEqual(privateCopies([{ SIZES: { 'ui-small-size': '12px', 'x-small-size': 'var(--familiar-ui-small-size)', 'x-gap': '12px' } }]), []);
  assert.deepEqual(buttonColours([{ COLOURS: { 'ui-btn-bg': 'var(--vscode-button-secondaryBackground)', 'x-bg': 'var(--vscode-button-background)', 'x-border': 'var(--vscode-button-border)' } }]), ['x-bg']);
  assert.deepEqual(segmented([{ text: '.x-seg {} .x-segment {} /* .y-seg */ .z-choices:hover {}' }]), ['x-seg', 'z-choices']);
  assert.equal(hitAreas("h('button', { class: 'x-row', 'data-act': 'x', 'aria-expanded': String(open) })").length, 1);
  assert.equal(hitAreas("h('button', { class: 'x-row ui-hit', 'data-act': 'x', 'aria-expanded': String(open) })").length, 0);
  assert.equal(hitAreas("h('button', { class: 'icon-button', 'aria-expanded': 'false' })").length, 0, 'an icon button is its own size');
  assert.equal(hitAreas("h('div', { class: 'x-line', 'data-act': 'x' })").length, 1, 'a box that takes the click of its whole line');
  assert.equal(hitAreas("h('div', { class: 'x-line ui-hit', 'data-act': 'x' })").length, 0);
  assert.equal(hitAreas("h('div', { class: 'x-line' }, h('button', { 'data-act': 'x' }))").length, 0, 'the button inside takes it');
  assert.equal(tokenOf('var(--familiar-a)', { a: 'var(--familiar-b)', b: '4px' }), 'b', 'an alias is followed to the token it names');
});
