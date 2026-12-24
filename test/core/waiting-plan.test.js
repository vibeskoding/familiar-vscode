'use strict';
// The plan file of a session, found by the slug of its transcript records (src/core/waiting-plan.js). Fake config folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitingPlan } = require('../../src/core/waiting-plan');
const { MAX_LINE_BYTES } = require('../../src/core/util');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

test('the newest slug of the records names the plan file; anything that is not a plain slug, a link or an empty file gives nothing', async () => {
  const configDir = tempDir('test-waiting-plan-');
  fs.mkdirSync(path.join(configDir, 'plans'));
  fs.writeFileSync(path.join(configDir, 'plans', 'old-one.md'), '# Old');
  fs.writeFileSync(path.join(configDir, 'plans', 'new-plan.md'), '# New');
  fs.writeFileSync(path.join(configDir, 'plans', 'empty.md'), '\n');
  fs.writeFileSync(path.join(configDir, 'secret.md'), 'no');
  assert.equal(await waitingPlan([{ slug: 'old-one' }, { slug: 'new-plan' }, { type: 'api-request' }], configDir), '# New');
  for (const records of [undefined, [], [{ type: 'user' }], [{ slug: '../secret' }], [{ slug: 'empty' }], [{ slug: 'missing' }]]) {
    assert.equal(await waitingPlan(records, configDir), undefined, JSON.stringify(records));
  }
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(configDir, 'secret.md'), path.join(configDir, 'plans', 'linked.md'));
    assert.equal(await waitingPlan([{ slug: 'linked' }], configDir), undefined);
  }
});

test('a plan file that grows after it was opened is never read past the bound', async () => {
  let read = 0;
  const handle = {
    stat: async () => ({ isFile: () => true, size: 1024 }),
    // More comes than the size said: 2 MiB.
    read: async (buffer, offset, length) => {
      const n = Math.min(length, 2 * MAX_LINE_BYTES - read);
      buffer.fill('a', offset, offset + n);
      read += n;
      return { bytesRead: n };
    },
    readFile: async () => 'a'.repeat(2 * MAX_LINE_BYTES),
    close: async () => undefined,
  };
  assert.equal(await waitingPlan([{ slug: 'grows' }], '/cfg', { promises: { open: async () => handle } }), undefined);
  assert.ok(read <= MAX_LINE_BYTES + 1, `${read} bytes read`);
});
