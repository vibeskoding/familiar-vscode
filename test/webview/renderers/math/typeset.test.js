'use strict';
// The size guards in front of Temml (appsec, 2026-12-23): a matrix whose rows Temml pads to the widest one made millions of cells from a few
// kilobytes (4,000 characters: 6 s; 8,000: out of memory), and macros produced 600,000 characters of output from one kilobyte in every way
// the text tests of earlier commits missed (`\\#1`, `\verb`, `\tag`). Checked with the same Temml build the page loads
// (dist/webview/temml.js is node_modules/temml/dist/temml.min.js), the way toMath calls it, budget (budget.js) included.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const { toMath, optionsFor, checkSize, tableCells, producedLimit, MAX_CELLS, MAX_PRODUCED, MAX_FORMULA } = require('../../../../src/webview/renderers/math/typeset');
const { install, withBudget, produced } = require('../../../../src/webview/renderers/math/budget');

/** What produced() charges a macro that is not a fixed built-in: its work (body plus pastes, times 1 + `#`), at least 1. */
const cost = (work) => Math.max(1, work);

const sandbox = {};
vm.runInNewContext(fs.readFileSync(require.resolve('temml/dist/temml.min.js'), 'utf8'), sandbox);
const temml = sandbox.temml;
const FACTOR = Number(process.env.FAMILIAR_BUDGET_FACTOR) || 1;

install(temml);

/** What toMath does, as a string: the table check, then Temml under the budget. */
function draw(tex) {
  const options = optionsFor(true);
  checkSize(temml, tex, options);
  return withBudget(producedLimit(tex), () => temml.renderToString(tex, options));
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
  // The budget's hooks sit on the expander of this very build: installing twice is a no-op, and another shape of Temml is refused.
  install(temml);
  assert.throws(() => install({ __parse: () => [] }), /no macro expander to budget/);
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

const REFUSED = /the formula's macros make more than \d+ characters, too many to draw/;
const chain = (define, prefix = '') => {
  let tex = '';
  for (let i = 0; i < 6; i++) tex += `${prefix}${define('abcdef'[i], i < 5 ? `\\zz${'abcdef'[i + 1]}{#1#1}` : '#1#1')}`;
  return `${tex}\\zza{${'x'.repeat(1000)}}`;
};

test('typeset: every macro blow-up found so far is stopped by the budget, at once', () => {
  const attacks = {
    // A long body copied a thousand times.
    'copied body': `\\def\\a{${'x'.repeat(4000)}}${'\\a'.repeat(1000)}`,
    // A parameter used twice at each of six levels (1,100 characters drew 640,000).
    'doubling #1': chain((n, body) => `\\def\\zz${n}#1{${body}}`),
    'one body, 500 copies': `\\def\\b#1{${'#1'.repeat(500)}}\\b{${'x'.repeat(2000)}}`,
    // `\\` is one control symbol, so `\\#1` is a line break and a parameter (1,216 characters drew 641,224).
    '\\\\#1 in \\newcommand': chain((n, body) => `\\newcommand{\\zz${n}}[1]{${body.replace(/#1/g, '\\\\#1')}}`),
    '\\let alias of \\def': `\\let\\zd\\def\\zd\\zz#1{${'#1'.repeat(200)}}\\zz{${'x'.repeat(2000)}}`,
    '\\edef doubling': `\\def\\za{xx}\\let\\ze\\edef${Array.from({ length: 20 }, (_, i) => `\\ze\\zy${'abcdefghijklmnopqrst'[i]}{${i ? `\\zy${'abcdefghijklmnopqrst'[i - 1]}` : '\\za'}${i ? `\\zy${'abcdefghijklmnopqrst'[i - 1]}` : '\\za'}}`).join('')}\\zyt`,
    // Temml ends `\verb\a\` at the second backslash, so `\def` follows (1,180 characters drew 640,330).
    '\\verb then \\def': chain((n, body) => `\\verb\\a\\\\def\\zz${n}#1{${body}}`),
    '\\verb* then \\def': chain((n, body) => `\\verb*\\a\\\\def\\zz${n}#1{${body}}`),
    // `\tag` defines `\df@tag` with no definer word in the text (4,113 characters drew 609,418).
    '\\tag then \\df@tag': `\\tag{${'x'.repeat(2000)}}${'\\df@tag'.repeat(300)}`,
    '\\tag* then \\df@tag': `\\tag*{${'y'.repeat(2000)}}${'\\df@tag '.repeat(500)}`,
  };
  for (const [name, tex] of Object.entries(attacks)) {
    const { error, ms } = timed(() => draw(tex));
    assert.match(String(error), new RegExp(`${REFUSED.source}|Too many expansions`), name);
    assert.ok(ms < 300 * FACTOR, `${name}: ${ms.toFixed(0)} ms`);
  }
});

test('typeset: ordinary macros, parameters, \\edef and the hash symbol draw again', () => {
  assert.match(draw('\\def\\R{\\mathbb{R}} \\R^n \\times \\R^m \\# x'), /ℝ/);
  assert.match(draw('\\newcommand{\\half}{\\frac12} \\half \\\\ \\half'), /<mfrac/);
  assert.match(draw('\\newcommand{\\f}[1]{#1#1}\\f{x}'), /<mi>x<\/mi><mi>x<\/mi>/);
  assert.match(draw('\\newcommand{\\zf}[1]{\\\\#1\\\\#1}\\zf{x}'), /x/);
  assert.match(draw('\\def\\a{xx}\\edef\\b{\\a\\a}\\edef\\c{\\b\\b}\\c'), /x/);
  assert.match(draw('\\def\\za{x}\\let\\zb\\za \\zb'), /x/);
  assert.match(draw('x = 1 \\tag{a} '), /a/);
  // Built-in macros up to Temml's own count of expansions (1,000) stay inside the budget.
  assert.match(draw('a \\ne b \\le c \\iff '.repeat(50)), /≠/);
});

test('typeset: the budget counts a body and each pasted argument, before Temml copies them', () => {
  const tok = (text) => ({ text });
  // `\def\a#1{x#1#1}` is stored reversed: 1 # 1 # x.
  const expansion = { tokens: ['1', '#', '1', '#', 'x'].map(tok), numArgs: 1 };
  assert.equal(produced(expansion, [[tok('a'), tok('b'), tok('c')]]), cost((5 + 3 + 3) * 3));
  // `##x` with an argument list: `##` is one `#`, so 2 characters; with no arguments Temml pushes all three tokens.
  assert.equal(produced({ tokens: ['x', '#', '#'].map(tok), numArgs: 1 }, [[tok('a')]]), cost(3 * 3));
  assert.equal(produced({ tokens: ['x', '#', '#'].map(tok), numArgs: 0 }, []), cost(3 * 3));
  assert.equal(produced({ tokens: [], numArgs: 0 }, []), 1);
  // (The body as written plus each pasted argument) times (1 + the `#` tokens of the body), at least 1.
  // At the limit and one past it.
  const at = (n) => withBudget(n, () => temml.__parse(`\\def\\a{${'x'.repeat(10)}}\\a`, {}));
  assert.doesNotThrow(() => at(10));
  assert.throws(() => at(9), REFUSED);
});

test('typeset: one long token (\\verb, \\verb*, a letter with combining marks) repeated by \\def, #1 or \\edef is charged by its length', () => {
  // Counted as one token each, these drew 2.7 million characters from 5,700 (\verb) or ran out of memory (combining marks).
  const tokens = { '\\verb': `\\verb|${'x'.repeat(3000)}|`, '\\verb*': `\\verb*|${'x'.repeat(3000)}|`, 'combining marks': `a${'́'.repeat(3000)}` };
  const routes = {
    '\\def body': (tok) => `\\def\\za{${tok}}${'\\za'.repeat(900)}`,
    '#1 argument': (tok) => `\\def\\zb#1{${'#1'.repeat(300)}}\\zb{${tok}}\\zb{${tok}}\\zb{${tok}}`,
    '\\edef body': (tok) => `\\def\\za{${tok}}\\edef\\zc{${'\\za'.repeat(300)}}\\zc\\zc\\zc`,
  };
  for (const [kind, tok] of Object.entries(tokens)) {
    for (const [route, make] of Object.entries(routes)) {
      const { error, ms } = timed(() => draw(make(tok)));
      // Temml itself refuses \verb inside \edef (an undefined control sequence there); every other pair is the budget's.
      const want = route === '\\edef body' && kind.startsWith('\\verb') ? /Undefined control sequence|too many to draw/ : REFUSED;
      assert.match(String(error), want, `${kind} through ${route}`);
      assert.ok(ms < 300 * FACTOR, `${kind} through ${route}: ${ms.toFixed(0)} ms`);
    }
  }
  // The same tokens used a few times draw.
  assert.match(draw(`\\def\\za{\\verb|${'x'.repeat(30)}|}\\za\\za`), /x{30}/);
  assert.match(draw(`\\def\\zb#1{#1#1}\\zb{a${'́'.repeat(5)}}`), /a/);
});

test('typeset: the budget is in characters: a long token in a body or an argument counts its length once per copy', () => {
  const tok = (text) => ({ text });
  const long = tok('\\verb|abcdefghij|');
  assert.equal(produced({ tokens: [long, tok('x')], numArgs: 0 }, []), cost(17 + 1));
  // `#1#1` with an argument of one 17-character token and one letter: twice 18.
  assert.equal(produced({ tokens: ['1', '#', '1', '#'].map(tok), numArgs: 1 }, [[long, tok('y')]]), cost((4 + 36) * 3));
});

test('typeset: `#` tokens in a body that takes no argument (\\edef) are charged as written, and every expandOnce branch is covered', () => {
  const tok = (text) => ({ text });
  // No arguments: `#1#1` is four literal tokens (it was charged as two missing arguments, 0).
  assert.equal(produced({ tokens: ['1', '#', '1', '#'].map(tok), numArgs: 0 }, []), cost(4 * 3));
  // With arguments: `#2` when only one argument came is its two literal tokens; `#` before a letter (Temml throws) is one character.
  assert.equal(produced({ tokens: ['2', '#', '1', '#'].map(tok), numArgs: 1 }, [[tok('abc')]]), cost((4 + 3) * 3));
  assert.equal(produced({ tokens: ['a', '#'].map(tok), numArgs: 1 }, [[tok('b')]]), cost(2 * 2));
  // A delimited argument is a token list like any other.
  assert.equal(produced({ tokens: ['1', '#'].map(tok), numArgs: 1 }, [[tok('x'), tok('\\verb|yy|')]]), cost((2 + 1 + 9) * 2));
  // Through Temml: an \edef body of 600 copies of a macro made of 1,500 `#1`, which was charged 0 and ran for half a second.
  const tex = `\\def\\za{${'#1'.repeat(1500)}}\\edef\\zb{${'\\za'.repeat(600)}}\\zb`;
  const start = process.hrtime.bigint();
  assert.throws(() => withBudget(producedLimit(tex), () => temml.__parse(tex, optionsFor(true))), REFUSED);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  assert.ok(ms < 100 * FACTOR, `${ms.toFixed(0)} ms`);
});

test('typeset: an expansion costs its whole body even when its arguments are empty', () => {
  // 3,000 placeholders filled with nothing, 990 times: charged as 0 before, 332 ms of work.
  const tex = `\\def\\zb#1{${'#1'.repeat(3000)}}${'\\zb{}'.repeat(990)}`;
  const start = process.hrtime.bigint();
  assert.throws(() => withBudget(producedLimit(tex), () => temml.__parse(tex, optionsFor(true))), REFUSED);
  assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 100 * FACTOR);
  const tok = (text) => ({ text });
  assert.equal(produced({ tokens: ['1', '#', '1', '#'].map(tok), numArgs: 1 }, [[]]), cost(4 * 3));
});

test('typeset: ordinary formulas with macros still draw under the budget', () => {
  const normal = [
    '\\newcommand{\\norm}[1]{\\left\\lVert #1 \\right\\rVert} \\norm{x} + \\norm{y} \\le \\norm{x + y}',
    '\\def\\R{\\mathbb{R}} \\def\\N{\\mathbb{N}} f: \\R^n \\to \\R, \; n \\in \\N',
    '\\newcommand{\\pd}[2]{\\frac{\\partial #1}{\\partial #2}} \\pd{f}{x} + \\pd{f}{y} + \\pd{^2 f}{x \\partial y}',
    '\\newcommand{\\abs}[1]{\\left|#1\\right|} \\sum_{i=1}^{n} \\abs{a_i}^2 \\ne \\abs{\\sum_{i=1}^{n} a_i}^2',
    '\\def\\vect#1{\\mathbf{#1}} \\vect{u} \\cdot \\vect{v} = \\sum_i u_i v_i \\tag{1}',
    '\\begin{pmatrix} \\cos\\theta & -\\sin\\theta \\\\ \\sin\\theta & \\cos\\theta \\end{pmatrix} \\iff \\det = 1',
    '\\begin{aligned} a &= b + c \\\\ &\\le d \\end{aligned} \\quad \\operatorname{sgn}(x) \\neq 0',
  ];
  for (const tex of normal) assert.match(draw(tex), /<math/, tex);
});

test('typeset: placeholders behind a long body cost their in-place fill: (body + pastes) x (1 + #) is charged', () => {
  // Temml fills each placeholder with a splice that moves the rest of the body: 10,000 empty `#1` behind 40,000 letters, charged 40,000.
  for (const [letters, placeholders] of [[20000, 5000], [40000, 10000]]) {
    const tex = `\\def\\zb#1{${'x'.repeat(letters)}${'#1'.repeat(placeholders)}}\\zb{}`;
    const start = process.hrtime.bigint();
    assert.throws(() => withBudget(producedLimit(tex), () => temml.__parse(tex, optionsFor(true))), REFUSED);
    assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 100 * FACTOR);
  }
});

test('typeset: the budget is 20,000 characters plus the formula, and a formula over 32,000 characters keeps its source', () => {
  assert.equal(producedLimit('x'.repeat(1000)), MAX_PRODUCED + 1000);
  assert.equal(MAX_PRODUCED, 20000);
  // Just under the old budget (100,000 plus twice the length) this drew a million characters of output in 366 ms; now it is refused.
  const plain = `\\def\\za{${'x'.repeat(100)}}${'\\za'.repeat(1000)}`;
  assert.throws(() => draw(plain), REFUSED);
  // A fixed built-in (`\iff`, `\;`) is charged only what it pastes: thirty `\iff` with `\;` and `\implies` draw.
  const tok = (text) => ({ text });
  assert.equal(produced({ tokens: ['1', '#', 'x'].map(tok), numArgs: 1 }, [[tok('ab')]], true), 2);
  assert.match(draw('a \\iff b \\; c \\implies d '.repeat(30)), /⟺/);
  // The length check comes first, before Temml is loaded or asked anything.
  assert.throws(() => toMath('x'.repeat(MAX_FORMULA + 1), true), /the formula has 32001 characters, more than the 32000 drawn/);
});

/** The smallest budget under which `tex` parses: what the budget charged for it. Binary search. */
function charged(tex) {
  let lo = 0;
  let hi = 1e7;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    try {
      withBudget(mid, () => temml.__parse(tex, optionsFor(true)));
      hi = mid;
    } catch (error) {
      if (!REFUSED.test(String(error))) throw error;
      lo = mid + 1;
    }
  }
  return lo;
}

test('typeset: Temml\'s function macros that return a body from the formula cannot be nested for free', () => {
  // 600 levels around 20,000 characters parsed in 380 to 530 ms, charged 0.
  const nest = (open, close, inner) => `${open.repeat(600)}${inner}${close.repeat(600)}`;
  const attacks = {
    '\\@firstoftwo': nest('\\@firstoftwo{', '}{}', 'x'.repeat(20000)),
    '\\TextOrMath': nest('\\TextOrMath{}{', '}', 'x'.repeat(20000)),
    '\\@ifnextchar': nest('\\@ifnextchar x{}{', '}', 'y'.repeat(20000)),
  };
  for (const [name, tex] of Object.entries(attacks)) {
    const { error, ms } = timed(() => draw(tex));
    assert.match(String(error), REFUSED, name);
    assert.ok(ms < 100 * FACTOR, `${name}: ${ms.toFixed(0)} ms`);
  }
});

test('typeset: every kind of macro Temml has is charged (fixed-string built-ins pay their pastes, everything else the full rule)', () => {
  const long = 'x'.repeat(100);
  const kinds = {
    'a \\def body': `\\def\\za{${long}}\\za`,
    'a \\def parameter': `\\def\\za#1{#1}\\za{${long}}`,
    '\\newcommand with an argument': `\\newcommand{\\za}[1]{#1}\\za{${long}}`,
    '\\renewcommand / \\providecommand': `\\providecommand{\\za}{${long}}\\za`,
    '\\global\\def': `\\global\\def\\za{${long}}\\za`,
    '\\edef body': `\\def\\za{${long}}\\edef\\zb{\\za}\\zb`,
    '\\xdef body': `\\def\\za{${long}}\\xdef\\zb{\\za}\\zb`,
    '\\let alias of a macro': `\\def\\za{${long}}\\let\\zb\\za\\zb`,
    '\\futurelet alias': `\\def\\za{${long}}\\futurelet\\zb\\relax\\za\\zb`,
    '\\let alias of a function built-in': `\\let\\zf\\@firstoftwo\\zf{${long}}{}`,
    'static built-in with a parameter (\\pmod)': `\\pmod{${long}}`,
    'function built-in \\@firstoftwo': `\\@firstoftwo{${long}}{}`,
    'function built-in \\@secondoftwo': `\\@secondoftwo{}{${long}}`,
    'function built-in \\TextOrMath': `\\TextOrMath{}{${long}}`,
    'function built-in \\@ifnextchar': `\\@ifnextchar x{}{${long}}`,
    'function built-in \\@ifstar': `\\@ifstar{}{${long}}`,
    '\\tag then \\df@tag': `\\tag{${long}}\\df@tag`,
  };
  for (const [kind, tex] of Object.entries(kinds)) assert.ok(charged(tex) >= 100, `${kind}: charged ${charged(tex)}`);
  // Short expansions (`~`, `\expandafter`, `\noexpand`, `\char`, the fixed operators) cost little but not nothing beyond their pastes.
  assert.ok(charged('a~b \\expandafter x \\noexpand y \\char65 \\iff \\;') <= 100);
});

test('typeset: operators, matrices and a long aligned block still draw', () => {
  assert.match(draw('a \\iff b \; c \\implies d \\impliedby e \\, f \\! g \\quad h \\qquad i'), /⟺/);
  assert.match(draw(`\\begin{pmatrix}${'a & b & c \\\\ '.repeat(40)}\\end{pmatrix}`), /<mtable/);
  assert.match(draw(`\\begin{bmatrix}${`${'x_{ij} & '.repeat(19)}x \\\\ `.repeat(20)}\\end{bmatrix}`), /<mtable/);
  const aligned = Array.from({ length: 60 }, (_, i) => `f_{${i}}(x) &= \\sum_{k=0}^{${i}} \\binom{${i}}{k} x^k \; \\iff \; g_{${i}} \\le \\operatorname{sgn}(x)`).join(' \\\\ ');
  assert.match(draw(`\\begin{aligned}${aligned}\\end{aligned}`), /<mtable/);
});
