'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { panelCase, fakeApi } = require('../../tools/release/dialog-contract-panel');
const { recordProblems, codeDigest, passes, RECORD_FILE, KINDS, COVERED } = require('../../tools/release/dialog-contract-record');

const BASE = path.resolve(__dirname, '..', '..', '.cache', `panel-case-${process.pid}`);
const DIR = path.join(BASE, `panel-${process.pid}`);
const POSIX = { skip: process.platform === 'win32' ? 'the contract test runs on Linux and macOS only' : false };
const SKIPPED = 'skipped: CLI 2.1.348 has no plugin panel';

test.after(() => fs.rmSync(BASE, { recursive: true, force: true }));

/** A program in the CLI's place: a shell script with `body`. */
function fakeCli(name, body) {
  fs.mkdirSync(BASE, { recursive: true });
  const file = path.join(BASE, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
  return file;
}

const runCase = (bin) => panelCase({ bin, version: '2.1.348', base: BASE, attach: () => assert.fail('nothing to attach to'), until: async (read) => read(), ranOn: () => undefined });

test('only the panel may be skipped, and only with its reason', () => {
  assert.equal(passes('panel', 'pass'), true);
  assert.equal(passes('panel', SKIPPED), true);
  assert.equal(passes('bash', SKIPPED), false);
  assert.equal(passes('panel', 'the click did not press the button'), false);
  assert.equal(passes('panel', undefined), false);
  const record = (kinds) => {
    const root = path.join('/', 'r');
    const code = codeDigest(root, () => 'a');
    const read = (file) => (file === path.join(root, RECORD_FILE) ? JSON.stringify({ '2.1.348': { code, kinds } }) : 'a');
    return recordProblems({ root, read, versions: ['2.1.348'] });
  };
  const all = Object.fromEntries(KINDS.map((kind) => [kind, 'pass']));
  assert.deepEqual(record({ ...all, panel: SKIPPED }), []);
  assert.match(record({ ...all, panel: 'the click did not press the button' })[0], /did not pass for: panel/);
});

test('the digest of a run covers the panel case, its reader and its plugin', () => {
  for (const file of ['tools/release/dialog-contract-panel.js', 'src/core/plugin-panel.js', 'src/core/input-frames.js', 'test/fixtures/plugin-panel-mod/hooks/register.jsx']) {
    assert.ok(COVERED.includes(file), file);
  }
});

test('a CLI that names no hook of the plugin is skipped with the reason, and nothing is left', POSIX, async () => {
  const bin = fakeCli('no-panel', `if [ "$1" = agents ]; then echo '[]'; else echo "unknown command"; exit 1; fi`);
  assert.match(await runCase(bin), /^skipped: CLI 2\.1\.348 has no plugin panel/);
  assert.equal(fs.existsSync(DIR), false);
});

test('a session that does not start fails the case, keeps its folder and has nothing of the caller in its environment', POSIX, async () => {
  const bin = fakeCli('no-start', `case "$1" in
plugin) echo 'hooks: ui.render' ;;
agents) echo '[]' ;;
*) env > "$HOME/../env.txt"; echo refused; exit 1 ;;
esac`);
  const before = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'the-callers-token';
  try {
    assert.match(await runCase(bin), /^the session did not start: refused/);
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
    else process.env.CLAUDE_CODE_OAUTH_TOKEN = before;
  }
  const env = fs.readFileSync(path.join(DIR, 'env.txt'), 'utf8');
  assert.doesNotMatch(env, /the-callers-token|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY/);
  assert.match(env, /^ANTHROPIC_BASE_URL=http:\/\/127\.0\.0\.1:\d+$/m);
  assert.ok(env.includes(`HOME=${path.join(DIR, 'home')}\n`));
});

test('the API of the case answers a prompt at once and leaves the held one open until it closes', async () => {
  const api = await fakeApi();
  const ask = (content, url = '/v1/messages?beta=true') => fetch(`${api.url}${url}`, { method: 'POST', body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content }] }) });
  try {
    assert.match(await (await ask('hello')).text(), /famspike ready[\s\S]*event: message_stop/);
    assert.deepEqual(await (await ask('hello', '/v1/messages/count_tokens')).json(), { input_tokens: 1 });
    assert.equal(api.held(), 0);
    const held = await ask('famspike-hold');
    assert.equal(api.held(), 1);
    const body = held.text();
    api.close();
    assert.match(await body, /event: message_stop/);
  } finally {
    api.close();
  }
});
