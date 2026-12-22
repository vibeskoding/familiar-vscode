'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { drawScene, BUDGET } = require('../../../../src/webview/renderers/excalidraw/svg');
const { detect } = require('../../../../src/webview/renderers/detect');
const s = require('./sample');

const scene = (elements, more = {}) => JSON.stringify({ type: 'excalidraw', elements, ...more });
const finiteSvg = (svg) => assert.doesNotMatch(svg, /NaN|Infinity|undefined/);

test('every element type draws finite SVG; deleted elements are left out', () => {
  const { svg, width } = drawScene(s.SCENE);
  finiteSvg(svg);
  assert.ok(width < 800, `the deleted 5000 px box does not count: ${width}`);
  for (const text of ['Browser', 'Ünïcode 図', 'Привет', 'second line', 'Login flow']) assert.ok(svg.includes(text), text);
  assert.match(svg, /<image id="i0" href="data:image\/png/);
  assert.match(svg, /<mask /);
  assert.match(svg, /stroke-dasharray="8 10"/);
  assert.match(svg, /rotate\(22\.92 60 30\)/);
});

test('the same scene draws the same strokes (seeded)', () => {
  assert.equal(drawScene(s.SCENE).svg, drawScene(s.SCENE).svg);
});

test('all arrow heads, stroke styles, fill styles and roundness kinds', () => {
  const heads = ['arrow', 'bar', 'dot', 'circle', 'circle_outline', 'triangle', 'triangle_outline', 'diamond', 'diamond_outline', 'crowfoot_one', 'crowfoot_many', 'crowfoot_one_or_many', 'unknown', null];
  const elements = heads.map((head, i) => s.base(`a${i}`, 'arrow', 0, i * 40, 100, 0, { points: [[0, 0], [100, 0]], startArrowhead: head, endArrowhead: head }));
  elements.push(...['solid', 'hachure', 'cross-hatch', 'zigzag', 'nonsense'].map((fillStyle, i) => s.base(`f${i}`, 'diamond', i * 120, 700, 100, 80, { fillStyle, backgroundColor: '#eee', strokeStyle: 'dotted', roundness: { type: i % 2 ? 2 : 3 } })));
  finiteSvg(drawScene(scene(elements)).svg);
});

test('empty, degenerate, clipboard and huge scenes', () => {
  finiteSvg(drawScene(scene([])).svg);
  finiteSvg(drawScene(scene([s.base('a', 'arrow', 0, 0, 0, 0, { points: [] }), s.base('f', 'freedraw', 0, 0, 0, 0, { points: [] }), s.base('e', 'ellipse', 0, 0, 0, 0), { type: 'text' }, null, 7, { type: 'selection' }])).svg);
  finiteSvg(drawScene(JSON.stringify({ type: 'excalidraw/clipboard', elements: [] })).svg);
  const huge = s.base('h', 'rectangle', 0, 0, 1e7, 1e7, { backgroundColor: '#000000', strokeWidth: 1 });
  assert.ok(drawScene(scene([huge])).svg.length < 2e6, 'hatch lines are bounded');
  const many = Array.from({ length: 5000 }, (_, i) => s.base(`r${i}`, 'rectangle', i % 100 * 30, Math.floor(i / 100) * 30, 20, 20));
  const t = Date.now();
  drawScene(scene(many));
  assert.ok(Date.now() - t < 10000);
});

test('not a scene: throws SyntaxError or TypeError', () => {
  for (const bad of ['', '{', 'null', '[]', '{"type":"excalidraw"}', '{"type":"excalidrawlib","elements":[]}']) {
    assert.throws(() => drawScene(bad), (e) => e instanceof SyntaxError || e instanceof TypeError, bad);
  }
});

test('hostile content: no markup, script, link or remote address reaches the drawing', () => {
  const evil = '"/><script>alert(1)</script>';
  const { svg } = drawScene(scene([
    s.words('t', evil, 0, 0, 100, { fontFamily: evil, strokeColor: evil, textAlign: evil }),
    s.base('r', 'rectangle', 0, 50, 100, 50, { strokeColor: 'url(http://evil/x)', backgroundColor: evil, fillStyle: evil, link: 'javascript:alert(1)' }),
    s.base('i', 'image', 0, 120, 10, 10, { fileId: 'x' }),
    s.base('j', 'image', 20, 120, 10, 10, { fileId: 'y' }),
    s.base('e', 'embeddable', 0, 150, 100, 50, { link: 'https://evil.example' }),
    s.base('f', 'frame', 0, 210, 100, 50, { name: evil }),
  ], { appState: { viewBackgroundColor: evil }, files: { x: { dataURL: 'http://evil/a.png' }, y: { dataURL: 'data:text/html,<script>' } } }));
  assert.doesNotMatch(svg, /<script|javascript:|evil\.example|http:\/\/evil|data:text|<a[\s>]|<foreignObject/i);
  assert.equal(svg.match(/<image/g), null);
});

test('a dark page inverts the paper and turns photographs back', () => {
  const { svg } = drawScene(s.SCENE, { dark: true });
  assert.equal(svg.match(/filter="url\(#dark\)"/g).length, 2);
  assert.doesNotMatch(drawScene(s.SCENE).svg, /filter=/);
});

test('only the fonts in use are embedded', () => {
  const fonts = [{ family: 'virgil', url: 'data:v', range: 'U+20-7e' }, { family: 'nunito', url: 'data:n' }];
  const { svg } = drawScene(scene([s.words('t', 'a', 0, 0, 10, { fontFamily: 1 })]), { fonts });
  assert.match(svg, /font-family:"Virgil";src:url\(data:v\) format\("woff2"\);unicode-range:U\+20-7e/);
  assert.doesNotMatch(svg, /data:n/);
});

test('detection: the fence, the file name and a scene inside json', () => {
  assert.equal(detect({ lang: 'excalidraw' }).kind, 'excalidraw');
  assert.equal(detect({ name: 'a.excalidraw' }).kind, 'excalidraw');
  assert.equal(detect({ lang: 'json', head: s.SCENE }).kind, 'excalidraw');
});

/** Each sample of the security review (2026-12-23); the time bound is generous for a loaded machine. */
const bounded = (elements) => {
  const started = Date.now();
  const { svg } = drawScene(scene(elements));
  assert.ok(Date.now() - started < 8000, `${Date.now() - started} ms`);
  assert.ok(svg.length < 3e7, `${svg.length} characters`);
  finiteSvg(svg);
  return svg;
};

test('guard: an ellipse 1e308 wide', () => {
  const svg = bounded([{ type: 'ellipse', width: 1e308, height: 1e308 }]);
  assert.doesNotMatch(svg, /e\+308/);
  bounded([{ type: 'ellipse', width: 1e308, height: 1e308, backgroundColor: '#ff0000', strokeWidth: 1e-9, roughness: 1e308 }]);
});

test('guard: a closed filled line with no width or height and points far out', () => {
  bounded([{ type: 'line', width: 0, height: 0, backgroundColor: '#ff0000', strokeWidth: 0, points: [[0, 0], [4e6, 0], [4e6, 4e6], [0, 4e6], [0, 0]] }]);
});

test('guard: many filled shapes and a many-cornered one share a bounded number of hatch lines', () => {
  bounded(Array.from({ length: 2000 }, (_, i) => s.base(`w${i}`, 'rectangle', 0, 0, 1e6, 1e6, { backgroundColor: '#eee' })));
  bounded(Array.from({ length: 3000 }, (_, i) => s.base(`h${i}`, 'rectangle', 0, 0, 9000, 9000, { backgroundColor: '#eee', fillStyle: 'cross-hatch', strokeWidth: 0.1 })));
  const corners = Array.from({ length: 20000 }, (_, i) => [(i % 2) * 1e6, i * 50]);
  bounded([s.base('p', 'line', 0, 0, 0, 0, { backgroundColor: '#eee', points: [...corners, [0, 0]] })]);
});

test('guard: values that name object members are ignored', () => {
  bounded([s.base('a', 'arrow', 0, 0, 100, 0, { points: [[0, 0], [100, 0]], endArrowhead: 'constructor' }), s.words('t', 'x', 0, 20, 50, { fontFamily: 'constructor', textAlign: 'toString' })]);
});

test('guard: thousands of huge dashed cross-hatched ellipses trip the output budget quickly (K-5)', () => {
  const ellipses = Array.from({ length: 2000 }, (_, i) => s.base(`e${i}`, 'ellipse', 0, 0, 1e6, 1e6, { strokeStyle: 'dashed', fillStyle: 'cross-hatch', backgroundColor: '#eee' }));
  const started = Date.now();
  assert.throws(() => drawScene(scene(ellipses)), { code: 'TOO_LARGE' });
  assert.ok(Date.now() - started < 4000, `${Date.now() - started} ms`);
});

test('the output budget leaves a big normal drawing and long pictures alone', () => {
  const shapes = Array.from({ length: 2000 }, (_, i) => s.base(`n${i}`, ['rectangle', 'ellipse', 'diamond'][i % 3], (i % 50) * 250, Math.floor(i / 50) * 150, 200, 100, { backgroundColor: '#eee', fillStyle: 'solid' }));
  assert.match(drawScene(scene(shapes)).svg, /<svg/);
  const big = `data:image/png;base64,${'A'.repeat(BUDGET.chars + 1)}`;
  assert.match(drawScene(scene([s.base('i', 'image', 0, 0, 10, 10, { fileId: 'f' })], { files: { f: { dataURL: big } } })).svg, /<image/);
});

test('a picture used many times is written once', () => {
  const href = `data:image/png;base64,${'A'.repeat(1e6)}`;
  const elements = Array.from({ length: 2000 }, (_, i) => s.base(`i${i}`, 'image', i, 0, 10, 10, { fileId: 'f', crop: i % 2 ? { x: 0, y: 0, width: 5, height: 5, naturalWidth: 10, naturalHeight: 10 } : null }));
  const source = scene(elements, { files: { f: { dataURL: href } } });
  const { svg } = drawScene(source);
  assert.equal(svg.split(href).length, 2);
  assert.equal(svg.match(/<use /g).length, 2000);
  assert.ok(svg.length < source.length + 1e6, `${svg.length} of ${source.length}`);
});

test('guard: text that multiplies into markup trips the budget before it is all built', () => {
  for (const text of ['\n'.repeat(3e6), `${'&'.repeat(1000)}\n`.repeat(8000)]) {
    const started = Date.now();
    assert.throws(() => drawScene(scene([s.words('t', text, 0, 0, 10)])), { code: 'TOO_LARGE' });
    assert.ok(Date.now() - started < 4000, `${Date.now() - started} ms`);
  }
  const many = Array.from({ length: 3000 }, (_, i) => s.words(`t${i}`, '\n'.repeat(100), 0, 0, 10));
  assert.throws(() => drawScene(scene(many)), { code: 'TOO_LARGE' });
});

test('long ordinary text is drawn: its own length is not charged', () => {
  const line = 'word '.repeat(2e6);
  assert.ok(drawScene(scene([s.words('t', line, 0, 0, 10)])).svg.length > line.length);
});
