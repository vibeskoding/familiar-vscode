'use strict';
// The plan file of a session, found by the slug of its transcript records (src/core/waiting-plan.js). Fake config folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitingPlan } = require('../../src/core/waiting-plan');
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
