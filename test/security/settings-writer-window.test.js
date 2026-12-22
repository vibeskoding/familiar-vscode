'use strict';
// Independent security review, round 16 (feat/panel-int 0490d95): where the F-15 re-read before rename protects another writer of the user's
// settings file (a second extension host, the CLI) and where it does not. The other writer is injected at a fixed step of one write, so every
// result is deterministic. The F-15r test asserts the SECURE behaviour and FAILS until the compare runs after the temporary file is flushed.
// Only folders under .cache are used. No product code is changed here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const settings = require('../../src/core/claude-settings');
const { tempDir, cleanup } = require('../core/helpers');

test.after(cleanup);

const fresh = () => {
  const config = path.join(tempDir('test-settings-window-'), 'claude');
  fs.mkdirSync(config, { recursive: true });
  const file = path.join(config, 'settings.json');
  fs.writeFileSync(file, '{\n  "env": {}\n}\n');
  return { config, file };
};
/** What another writer does: read, add one deny rule, rename over the file. */
const otherWriter = (file, rule) => {
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  json.permissions = { deny: [...((json.permissions || {}).deny || []), rule] };
  fs.writeFileSync(`${file}.other`, `${JSON.stringify(json, null, 2)}\n`);
  fs.renameSync(`${file}.other`, file);
};
const denied = (file) => (JSON.parse(fs.readFileSync(file, 'utf8')).permissions || {}).deny || [];

/** Run `body` with `fs.promises[name]` replaced, then restore it. */
async function patched(name, replacement, body) {
  const real = fs.promises[name];
  fs.promises[name] = replacement(real.bind(fs.promises));
  try {
    return await body();
  } finally {
    fs.promises[name] = real;
  }
}

test('control: a write by another process between the read and the compare is kept, and ours is applied on the fresh text', async () => {
  const { config, file } = fresh();
  let once = false;
  const result = await patched('copyFile', (copy) => async (...args) => {
    if (!once) {
      once = true;
      otherWriter(file, 'Bash(rm *)');
    }
    return copy(...args);
  }, () => settings.write({ configDir: config, key: 'promptCacheTtl', value: '1h' }));
  assert.deepEqual(result, { ok: true, changed: true });
  assert.deepEqual(denied(file), ['Bash(rm *)']);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).promptCacheTtl, '1h');
});

test('control: a file that changes on every try ends as "changed": nothing of ours is written, the other rules stay, no temporary file stays', async () => {
  const { config, file } = fresh();
  let n = 0;
  const result = await patched('copyFile', (copy) => async (...args) => {
    n += 1;
    otherWriter(file, `rule-${n}`);
    return copy(...args);
  }, () => settings.write({ configDir: config, key: 'promptCacheTtl', value: '1h' }));
  assert.deepEqual(result, { ok: false, reason: 'changed' });
  assert.equal(denied(file).length, 3, 'three tries');
  assert.equal('promptCacheTtl' in JSON.parse(fs.readFileSync(file, 'utf8')), false);
  assert.deepEqual(fs.readdirSync(config).filter((name) => name.endsWith('.tmp')), []);
});

test('F-15r LOW: a write by another process while the temporary file is being flushed must not be lost', async () => {
  const { config, file } = fresh();
  let once = false;
  const result = await patched('open', (open) => async (...args) => {
    const handle = await open(...args);
    if (String(args[0]).endsWith('.tmp')) {
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        await sync();
        if (!once) {
          once = true;
          otherWriter(file, 'Bash(rm *)');
        }
      };
    }
    return handle;
  }, () => settings.write({ configDir: config, key: 'promptCacheTtl', value: '1h' }));
  assert.equal(once, true, 'the other writer ran');
  assert.ok(!result.ok || denied(file).includes('Bash(rm *)'), `the write reported ok and the deny rule added meanwhile is gone: ${fs.readFileSync(file, 'utf8').replace(/\s+/g, ' ')}`);
});
