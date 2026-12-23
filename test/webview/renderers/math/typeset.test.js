'use strict';
// The size guard in front of Temml (appsec, 2026-12-23): a matrix whose rows Temml pads to the widest one, or macros that copy a long body,
// made millions of nodes from a few kilobytes (4,000 characters: 6 s; 8,000: out of memory). Checked with the same Temml build the page
// loads (dist/webview/temml.js is node_modules/temml/dist/temml.min.js), the way toMath calls it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const { optionsFor, checkSize, tableCells, MAX_CELLS } = require('../../../../src/webview/renderers/math/typeset');

const sandbox = {};
vm.runInNewContext(fs.readFileSync(require.resolve('temml/dist/temml.min.js'), 'utf8'), sandbox);
const temml = sandbox.temml;
const FACTOR = Number(process.env.FAMILIAR_BUDGET_FACTOR) || 1;

/** What toMath does, as a string: the guard, then Temml. */
function draw(tex) {
  const options = optionsFor(tex, true);
  checkSize(temml, tex, options);
  return temml.renderToString(tex, options);
}
const timed = (fn) => {
  const start = process.hrtime.bigint();
  let error;
  try {
    fn();
  } catch (e) {
    error = e;
  }
  return { error, ms: Number(process.hrtime.bigint() - start) / 1e6 };
};
const matrix = (body) => `\\begin{matrix}${body}\\end{matrix}`;

test('typeset: the page build of Temml has the parser the guard reads', () => {
  assert.equal(typeof temml.__parse, 'function');
  assert.equal(tableCells(temml.__parse(matrix('a&b\\\\c&d&e'), {})), 6);
});

test('typeset: a padded matrix is refused at once, a full one is drawn', () => {
  const padded = timed(() => draw(matrix(`${'a&'.repeat(1000)}${'\\\\'.repeat(1000)}`)));
  assert.match(String(padded.error), /1001000 cells, too many to draw/);
  assert.ok(padded.ms < 300 * FACTOR, `${padded.ms.toFixed(0)} ms`);
  // 100 by 100, every cell written: content, drawn.
  assert.match(draw(matrix(`${'a&'.repeat(99)}a\\\\`.repeat(100))), /<mtable/);
});

test('typeset: the cell limit, its boundary and nested tables', () => {
  // Temml drops an empty last row, so the last one holds a letter.
  const rows = (n) => matrix(`${'a&'.repeat(99)}a${'\\\\'.repeat(n - 1)}b`);
  assert.equal(100 * 100, MAX_CELLS);
  assert.match(draw(rows(100)), /<mtable/);
  assert.throws(() => draw(rows(101)), /10100 cells/);
  // A matrix in every cell of a matrix counts every inner one.
  const inner = matrix('a&b\\\\c&d');
  assert.equal(tableCells(temml.__parse(matrix(`${inner}&${inner}`), {})), 2 + 4 + 4);
});

test('typeset: macros that copy a long body are stopped early; ordinary macros work', () => {
  const bomb = timed(() => draw(`\\def\\a{${'x'.repeat(4000)}}${'\\a'.repeat(1000)}`));
  assert.match(String(bomb.error), /Too many expansions/);
  assert.ok(bomb.ms < 300 * FACTOR, `${bomb.ms.toFixed(0)} ms`);
  assert.match(draw('\\def\\R{\\mathbb{R}} \\R^n \\times \\R^m'), /ℝ/);
  assert.match(draw('\\newcommand{\\half}{\\frac12} \\half + \\half'), /<mfrac/);
  // No macro of its own: Temml's default limit, so a long ordinary formula is unaffected.
  assert.equal(optionsFor('x+'.repeat(20000), false).maxExpand, 1000);
  assert.equal(optionsFor(`\\def\\a{x}${'x'.repeat(20000)}`, false).maxExpand, 4);
});

test('typeset: macros with parameters or \\edef, which grow without bound, are refused at once', () => {
  const names = 'abcdef';
  let doubling = '';
  for (let i = 0; i < 6; i++) doubling += `\\def\\${names[i]}#1{${i < 5 ? `\\${names[i + 1]}{#1#1}` : '#1#1'}}`;
  doubling += `\\a{${'x'.repeat(1000)}}`;
  const copies = `\\def\\b#1{${'#1'.repeat(500)}}\\b{${'x'.repeat(2000)}}`;
  const edef = '\\def\\a{xx}\\edef\\b{\\a\\a}\\edef\\c{\\b\\b}\\c';
  const newcommand = '\\newcommand{\\f}[1]{#1#1}\\f{x}';
  for (const tex of [doubling, copies, edef, newcommand]) {
    const { error, ms } = timed(() => draw(tex));
    assert.match(String(error), /macros with parameters or \\edef are not drawn/, tex.slice(0, 40));
    assert.ok(ms < 50 * FACTOR, `${ms.toFixed(0)} ms`);
  }
  // Fails closed: with a definer, even the hash symbol `\\#` is refused (rare; the source stays); without one it is drawn.
  assert.throws(() => draw('\\def\\R{\\mathbb{R}} \\# \\R'), /not drawn/);
  assert.match(draw('\\mathbb{R} \\# x'), /ℝ/);
});

test('typeset: macros are read as Temml lexes them, so `\\\\#1` and aliases of a definer are caught', () => {
  // `\\` is one control symbol (a line break), so the `#1` after it is a parameter: 1,216 characters drew 641,224 before this.
  const names = 'abcdef';
  let escaped = '';
  for (let i = 0; i < 6; i++) escaped += `\\newcommand{\\zz${names[i]}}[1]{${i < 5 ? `\\zz${names[i + 1]}{\\\\#1\\\\#1}` : '\\\\#1\\\\#1'}}`;
  escaped += `\\zza{${'x'.repeat(1000)}}`;
  const aliased = `\\let\\zd\\def\\zd\\zz#1{\\\\#1\\\\#1\\\\#1\\\\#1}\\zz{${'x'.repeat(2000)}}`;
  const aliasedEdef = '\\def\\za{xx}\\let\\ze\\edef\\ze\\zb{\\za\\za}\\ze\\zc{\\zb\\zb}\\zc';
  const starred = '\\newcommand*{\\zf}[1]{\\\\#1\\\\#1}\\zf{x}';
  for (const tex of [escaped, aliased, aliasedEdef, starred]) {
    const { error, ms } = timed(() => draw(tex));
    assert.match(String(error), /macros with parameters or \\edef are not drawn/, tex.slice(0, 40));
    assert.ok(ms < 50 * FACTOR, `${ms.toFixed(0)} ms`);
  }
  // A line break and a plain macro together are still drawn.
  assert.match(draw('\\def\\R{\\mathbb{R}} a \\\\ b \\R'), /ℝ/);
});

test('typeset: a definer hidden behind \\verb or \\verb* is refused all the same (substring tests, no lexer imitation)', () => {
  // Temml ends `\verb\a\` at the second backslash, so `\def` follows: 1,180 characters drew 640,330 before this.
  const names = 'abcdef';
  for (const verb of ['\\verb', '\\verb*']) {
    let tex = '';
    for (let i = 0; i < 6; i++) tex += `${verb}\\a\\\\def\\zz${names[i]}#1{${i < 5 ? `\\zz${names[i + 1]}{#1#1}` : '#1#1'}}`;
    tex += `\\zza{${'x'.repeat(1000)}}`;
    const { error, ms } = timed(() => draw(tex));
    assert.match(String(error), /macros with parameters or \\edef are not drawn/, verb);
    assert.ok(ms < 50 * FACTOR, `${ms.toFixed(0)} ms`);
  }
  // Failing closed: a `\let` with a definer is refused even without a parameter; a definer alone with plain macros is drawn.
  assert.throws(() => draw('\\def\\za{x}\\let\\zb\\za \\zb'), /not drawn/);
  assert.match(draw('\\newcommand{\\half}{\\frac12} \\half \\\\ \\half'), /<mfrac/);
});
