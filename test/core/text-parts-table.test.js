'use strict';
// A table cut between the parts of a long message (src/core/text-parts.js): every piece names the whole table, for "Copy table".
const test = require('node:test');
const assert = require('node:assert/strict');
const { splitText } = require('../../src/core/text-parts');

test('every part of a cut table names the whole table; text around it and a second table do not mix in', () => {
  const rows = Array.from({ length: 200 }, (_, i) => `| row ${i} | value |\n`).join('');
  const table = `| a | b |\n| - | - |\n${rows}`;
  const other = '| x |\n| - |\n| 1 |\n';
  const parts = splitText(`before\n\n${table}\nafter\n\n${other}`, { target: 200 });
  assert.ok(parts.length > 3);
  const named = parts.flatMap((p) => [p.head, p.tail]).filter(Boolean);
  assert.ok(named.length >= 4);
  assert.deepEqual([...new Set(named)], [table.trim()]);
  for (let i = 0; i + 1 < parts.length; i += 1) assert.equal(parts[i].tail, parts[i + 1].head, `parts ${i} and ${i + 1}`);
});
