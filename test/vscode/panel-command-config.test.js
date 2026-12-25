'use strict';
// The editable /config view (docs/command-views.md): the /config options with the value in effect, a pick typed as /config key=value, the widening
// picks asking first, only the table's pairs ever typed, secrets of the files still hidden, and an untrusted folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { setup } = require('./command-edits-harness');
const options = require('../../src/core/config-options');

test.after(cleanup);

const SECRET = ['xoxb', '-', '1234567890', '-', 'abcdefghijABCDEFGHIJ'].join('');

test('options: only the table\'s pairs make a line; values in effect from settings (later file wins) and from the global config', () => {
  assert.equal(options.lineOf('verbose', 'true'), 'config verbose=true');
  for (const [k, v] of [['verbose', 'maybe'], ['model', 'opus'], ['permissionMode', 'auto'], ['theme', 'dark; rm -rf ~'], ['__proto__', 'true']]) assert.equal(options.lineOf(k, v), undefined, `${k}=${v}`);
  const valueOf = options.valuesOf([{ scope: 'user', json: { verbose: true, editorMode: 'vim', theme: 7 } }, { scope: 'local', json: { verbose: false } }], { copyOnSelect: false });
  const by = (key) => valueOf(options.OPTIONS.find((o) => o.key === key));
  assert.deepEqual(by('verbose'), { value: 'false', scope: 'local' });
  assert.deepEqual(by('editor'), { value: 'vim', scope: 'user' });
  assert.equal(by('theme'), undefined, 'a value the option does not take is not shown as in effect');
  assert.deepEqual(by('copyOnSelect'), { value: 'false', scope: 'global' });
  assert.equal(by('recap'), undefined);
  assert.ok(!options.OPTIONS.some((o) => ['model', 'permissionMode', 'switchModelsOnFlag', 'language'].includes(o.key)));
});

test('/config: options first with the value in effect; a pick is typed; a widening pick asks first; the file sections keep secrets hidden', async () => {
  const s = setup({ files: { 'config/settings.json': { verbose: true, env: { TOKEN: SECRET }, apiKeyHelper: `echo ${SECRET}` } } });
  try {
    fs.writeFileSync(path.join(s.configDir, '.claude.json'), JSON.stringify({ copyOnSelect: true, oauthAccount: { token: SECRET } }));
    await s.commands.run(s.entry, 'config');
    const v = s.view();
    assert.equal(v.sections[0].heading, 'Options');
    const row = (key) => v.sections[0].rows.find((r) => r.label === key);
    assert.deepEqual([row('verbose').value, row('verbose').hint], ['true', 'User settings']);
    assert.deepEqual([row('copyOnSelect').value, row('copyOnSelect').hint], ['true', 'The CLI’s own config file']);
    assert.equal(row('recap').value, 'Default');
    assert.ok(!JSON.stringify(s.posted).includes(SECRET));
    const detail = await s.click('verbose');
    assert.deepEqual(detail.sections[0].rows.map((r) => [r.label, r.icon]), [['true', 'check'], ['false', undefined]], 'the value in effect is marked once');
    await s.click('false');
    assert.deepEqual(s.typed, ['config verbose=false']);
    assert.match(s.view().note, /^Typed \/config verbose=false/);
    await s.click('workflows');
    const ask = await s.click('true');
    assert.deepEqual(ask.sections[0].rows.map((r) => r.label), ['Turn on workflows: scripts that run steps without asking for each', '/config workflows=true']);
    assert.equal(s.typed.length, 1, 'nothing typed before the confirmation');
    await s.click('Type it');
    assert.deepEqual(s.typed, ['config verbose=false', 'config workflows=true']);
    await s.click('workflows');
    await s.click('false');
    assert.equal(s.typed[2], 'config workflows=false', 'turning it off does not ask');
  } finally {
    s.done();
  }
});

test('/config in an untrusted folder or with no settings file: options listed, nothing to pick; a file that is not JSON says so', async () => {
  const s = setup({ trusted: false, files: { 'config/settings.json': '{ not json' } });
  try {
    await s.commands.run(s.entry, 'config');
    const v = s.view();
    assert.ok(v.sections[0].rows.every((r) => r.action === undefined));
    assert.match(v.note, /^Read only/);
    assert.equal(v.sections[1].rows[0].label, 'This file cannot be read');
  } finally {
    s.done();
  }
});
