'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseNotebook } = require('../../../../src/webview/renderers/notebook/model');

const nb = (cells, metadata = {}) => JSON.stringify({ nbformat: 4, metadata, cells });
const code = (outputs) => ({ cell_type: 'code', source: ['a\n', 'b'], execution_count: 3, outputs });
const first = (data) => parseNotebook(nb([code([{ output_type: 'display_data', data }])])).cells[0].outputs[0];

test('notebook: cells, joined lines, the language and streams', () => {
  const out = parseNotebook(nb([{ cell_type: 'markdown', source: '# é' }, code([{ output_type: 'stream', name: 'stderr', text: ['x\n'] }, { output_type: 'error', ename: 'E', evalue: 'v', traceback: ['t1', 't2'] }]), { cell_type: 'raw', source: 'r' }], { language_info: { name: 'Julia' } }));
  assert.equal(out.language, 'julia');
  assert.deepEqual(out.cells.map((c) => c.type), ['markdown', 'code', 'raw']);
  assert.equal(out.cells[1].source, 'a\nb');
  assert.equal(out.cells[1].count, 3);
  assert.deepEqual(out.cells[1].outputs, [{ type: 'text', text: 'x\n', stderr: true }, { type: 'text', text: 't1\nt2', stderr: true }]);
});

test('notebook: images become data URLs only, and only from valid content', () => {
  assert.deepEqual(first({ 'image/png': 'iVBO\nRw0=\n', 'text/plain': 'p' }), { type: 'image', url: 'data:image/png;base64,iVBORw0=' });
  assert.match(first({ 'image/svg+xml': ['<svg>', '</svg>'] }).url, /^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
  assert.deepEqual(first({ 'image/png': 'https://evil.example/a.png', 'text/plain': 'p' }), { type: 'text', text: 'p' });
});

test('notebook: HTML and scripts are never a form of their own to draw', () => {
  assert.deepEqual(first({ 'text/html': '<b>x</b>', 'text/plain': 'x' }), { type: 'text', text: 'x' });
  assert.deepEqual(first({ 'text/html': ['<script>x</script>'] }), { type: 'text', text: '<script>x</script>' });
  assert.deepEqual(first({ 'application/javascript': 'alert(1)' }), { type: 'text', text: 'alert(1)' });
  assert.deepEqual(first({ 'application/json': { a: 1 } }), { type: 'text', text: '{\n  "a": 1\n}' });
  assert.equal(first({ 'text/latex': '$x$' }).type, 'latex');
  assert.equal(first({}), undefined);
});

test('notebook: empty, hostile shapes and non-notebooks', () => {
  assert.deepEqual(parseNotebook(nb([])).cells, []);
  assert.deepEqual(parseNotebook(nb([null, 3, { cell_type: 'code', source: 5, outputs: 'no' }])).cells, [{ type: 'code', source: '', count: undefined, outputs: [] }]);
  for (const bad of ['', '{', '[]', '{"worksheets":[]}', 'null']) assert.throws(() => parseNotebook(bad), bad);
});
