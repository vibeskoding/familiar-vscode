'use strict';
// docs/status-icons.md is the owner-final matrix (2026-12-22): its tables and the code must say the same.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { model } = require('../../src/core');
const { PALETTE, SHAPES } = require('../../tools/status-icons/generate');

const DOC = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'status-icons.md'), 'utf8');
const FOLDER = path.resolve(path.sep, 'w', 'repo');
const CWD = { root: FOLDER, inside: path.join(FOLDER, 'sub'), outside: path.resolve(path.sep, 'elsewhere') };
const job = (extra) => ({ kind: 'background', sessionId: 's', ...extra });
// One session per column of the table, in its order.
const STATE_ROWS = {
  idle: [{ sessionId: 's' }, false],
  running: [job({ state: 'working', pid: 2 }), false],
  input: [job({ state: 'blocked', pid: 2 }), false],
  done: [job({ state: 'done' }), false],
  killed: [job({ state: 'stopped' }), false],
  archived: [job({ state: 'done' }), true],
};

/** The rows of the table between `<!-- name:begin -->` and its end, header and separator apart, without backticks. */
function table(name) {
  const block = DOC.split(`<!-- ${name}:begin -->`)[1].split(`<!-- ${name}:end -->`)[0].trim();
  return block.split('\n').map((line) => line.split('|').slice(1, -1).map((cell) => cell.replace(/`/g, '').trim())).filter((_, i) => i !== 1);
}

const slug = (label) => label.toLowerCase().replace(' ', '-');

test('the documented matrix is the one the code draws: every location, fork and state', () => {
  const [header, ...rows] = table('matrix');
  assert.deepEqual(header.slice(1), Object.keys(STATE_ROWS).map((k) => model.STATUSES[k].label));
  assert.deepEqual(Object.keys(model.STATUSES), Object.keys(STATE_ROWS));
  assert.deepEqual(rows.map((r) => slug(r[0])), Object.keys(SHAPES));
  for (const [label, ...cells] of rows) {
    const [location, fork] = slug(label).split('-');
    Object.values(STATE_ROWS).forEach(([row, archived], i) => {
      const session = { ...row, cwd: CWD[location], ...(fork ? { forkedFrom: ['00000000-0000-4000-8000-000000000001'] } : {}) };
      assert.equal(model.iconNameOf(session, { folders: [FOLDER], archived }), cells[i], `${label} x ${header[i + 1]}`);
    });
  }
});

test('the documented colour tokens are the palette', () => {
  const [, ...rows] = table('colours');
  assert.deepEqual(rows.map((r) => r[0]), Object.keys(PALETTE.dark));
  for (const [token, state, , dark, light] of rows) {
    assert.deepEqual([state, dark, light], [model.STATUSES[token].label, PALETTE.dark[token], PALETTE.light[token]], token);
  }
});
