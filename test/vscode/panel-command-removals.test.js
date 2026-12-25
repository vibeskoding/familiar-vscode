'use strict';
// Security review 2026-12-25: a removal edits the very file the entry was read from, and a removal that changed nothing is never reported as done.
// Checked for every editable view that removes or turns something off (docs/command-views.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { setup, readJson } = require('./command-edits-harness');

test.after(cleanup);

const userFile = (s) => path.join(s.configDir, 'settings.json');

test('/permissions: a rule read from a file the panel does not write (an older local file in the folder itself) offers no Remove', async () => {
  const s = setup({ nested: true, platform: 'linux', files: { 'work/sub/.claude/settings.local.json': { permissions: { deny: ['Read(./old)'] } }, 'work/.claude/settings.local.json': { permissions: { deny: ['Read(./new)'] } } } });
  try {
    await s.commands.run(s.entry, 'permissions');
    const deny = s.view().sections.find((x) => x.heading === 'Deny').rows.map((r) => r.label);
    assert.deepEqual(deny, ['Read(./old)', 'Read(./new)'], 'the older file first: the root\'s is read last, and wins');
    const old = await s.click('Read(./old)');
    assert.ok(!old.buttons.some((b) => b.label === 'Remove rule'), 'no Remove for a file a change would not reach');
    await s.click('Back');
    await s.click('Read(./new)');
    await s.click('Remove rule');
    await s.click((x) => x.primary === true);
    assert.deepEqual(readJson(path.join(s.repo, '.claude', 'settings.local.json')).permissions.deny, []);
    assert.deepEqual(readJson(path.join(s.cwd, '.claude', 'settings.local.json')).permissions.deny, ['Read(./old)']);
  } finally {
    s.done();
  }
});

test('/permissions: removing an allow or a deny rule that is gone meanwhile says it was not removed, with the list read anew', async () => {
  for (const kind of ['allow', 'deny']) {
    const s = setup({ files: { 'config/settings.json': { permissions: { [kind]: ['Edit'] } } } });
    try {
      await s.commands.run(s.entry, 'permissions');
      await s.click('Edit');
      fs.writeFileSync(userFile(s), JSON.stringify({ permissions: { [kind]: [] } }));
      const step = await s.click('Remove rule');
      const v = kind === 'deny' ? await s.click((x) => x.primary === true) : step;
      assert.equal(v.tone, 'error', kind);
      assert.match(v.note, /was not removed/, kind);
      assert.ok(!/Saved/.test(v.note), kind);
      assert.ok(v.buttons.some((b) => b.label === 'Add rule'), `${kind}: the list again`);
    } finally {
      s.done();
    }
  }
});
