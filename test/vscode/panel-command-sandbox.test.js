'use strict';
// The /sandbox view (docs/command-views.md): mode and strict mode in effect with their file, the lists, missing programs on Linux, Windows; which
// picks ask first; what lands in the local file; an untrusted folder and a file that cannot be written.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { setup, readJson } = require('./command-edits-harness');
const { stateOf } = require('../../src/core/sandbox-state');

test.after(cleanup);

const found = async () => '/usr/bin/x';
const probe = (s, options = {}) => { s.commands.sandboxProbe = { platform: 'linux', find: found, ...options }; };
const local = (s) => path.join(s.cwd, '.claude', 'settings.local.json');

test('state: local over project over user, the default when nobody says, lists of every file with their scope, hostile text kept as text', () => {
  const files = [
    { scope: 'user', json: { sandbox: { enabled: true, autoAllowBashIfSandboxed: true, excludedCommands: ['docker *', 7], network: { allowedDomains: ['<b>x</b>.com'] } } } },
    { scope: 'project', json: { sandbox: { allowUnsandboxedCommands: false, filesystem: { allowWrite: ['/tmp/build'] } } } },
    { scope: 'local', json: { sandbox: { autoAllowBashIfSandboxed: false } } },
  ];
  const s = stateOf(files);
  assert.deepEqual([s.mode, s.modeFrom, s.strict, s.strictFrom], ['regular', 'user', true, 'project']);
  assert.deepEqual(s.lists, { excluded: [{ value: 'docker *', exact: true, scope: 'user' }], hosts: [{ value: '<b>x</b>.com', exact: true, scope: 'user' }], writable: [{ value: '/tmp/build', exact: true, scope: 'project' }] });
  assert.deepEqual(stateOf([]), { mode: 'off', modeFrom: undefined, strict: false, strictFrom: undefined, lists: { excluded: [], hosts: [], writable: [] } });
  assert.equal(stateOf([{ scope: 'user', json: { sandbox: 'on' } }, { scope: 'local', json: null }]).mode, 'off');
});

test('/sandbox: regular permissions is saved at once in the local file; auto-allow and no sandbox ask first, naming the keys and the file', async () => {
  const s = setup();
  probe(s);
  try {
    await s.commands.run(s.entry, 'sandbox');
    let v = s.view();
    assert.equal(v.heading, 'Sandbox');
    assert.deepEqual(v.sections[0].rows.map((r) => [r.label, r.value]), [['Mode', 'No sandbox'], ['Strict mode', 'Off']]);
    assert.deepEqual(v.buttons.filter((b) => b.current).map((b) => b.label), ['No sandbox', 'Off']);
    v = await s.click('Regular permissions');
    assert.match(v.note, /^Saved in/);
    assert.deepEqual(readJson(local(s)), { sandbox: { enabled: true, autoAllowBashIfSandboxed: false } });
    const confirm = await s.click('Auto-allow');
    assert.equal(confirm.sections[0].rows[0].label, 'sandbox.enabled: true, sandbox.autoAllowBashIfSandboxed: true');
    assert.match(confirm.sections[0].rows[1].label, /\.claude[\\/]settings\.local\.json$/);
    await s.click('Cancel');
    assert.deepEqual(readJson(local(s)), { sandbox: { enabled: true, autoAllowBashIfSandboxed: false } });
    await s.click((x) => x.group === 'Strict mode' && x.label === 'On');
    assert.equal(readJson(local(s)).sandbox.allowUnsandboxedCommands, false, 'strict on narrows: no question');
    const ask = await s.click((x) => x.group === 'Strict mode' && x.label === 'Off');
    assert.equal(ask.sections[0].rows[0].label, 'sandbox.allowUnsandboxedCommands: true');
    await s.click('Save');
    await s.click('No sandbox');
    await s.click('Save');
    assert.deepEqual(readJson(local(s)), { sandbox: { enabled: false, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: true } });
  } finally {
    s.done();
  }
});

test('/sandbox: missing programs on Linux are said; Windows says where it runs; an untrusted folder offers no pick; a file in the way is refused', async () => {
  const s = setup();
  probe(s, { find: async (name) => (name === 'socat' ? '/usr/bin/socat' : undefined) });
  try {
    await s.commands.run(s.entry, 'sandbox');
    assert.deepEqual(s.view().sections[0].rows.filter((r) => r.tone === 'error').map((r) => r.label), ['bwrap is not installed: the CLI runs commands outside the sandbox until it is']);
  } finally {
    s.done();
  }
  const win = setup();
  probe(win, { platform: 'win32' });
  try {
    await win.commands.run(win.entry, 'sandbox');
    assert.match(win.view().note, /not on Windows/);
    assert.deepEqual(win.view().buttons, []);
  } finally {
    win.done();
  }
  const untrusted = setup({ trusted: false, files: { 'config/settings.json': { sandbox: { enabled: true } } } });
  probe(untrusted);
  try {
    await untrusted.commands.run(untrusted.entry, 'sandbox');
    assert.equal(untrusted.view().sections[0].rows[0].value, 'Auto-allow', 'auto-allow unset and the CLI version not known: the wider reading');
    assert.deepEqual(untrusted.view().buttons, []);
    assert.match(untrusted.view().note, /^Read only/);
  } finally {
    untrusted.done();
  }
  const current = setup({ trusted: false, facts: { agentVersion: '2.1.357' }, files: { 'config/settings.json': { sandbox: { enabled: true } } } });
  probe(current);
  try {
    await current.commands.run(current.entry, 'sandbox');
    assert.equal(current.view().sections[0].rows[0].value, 'Regular permissions');
  } finally {
    current.done();
  }
  const blocked = setup({ files: { 'work/.claude/settings.local.json': { sandbox: true } } });
  probe(blocked);
  try {
    await blocked.commands.run(blocked.entry, 'sandbox');
    const v = await blocked.click('Regular permissions');
    assert.equal(v.tone, 'error');
    assert.equal(fs.readFileSync(local(blocked), 'utf8'), JSON.stringify({ sandbox: true }, null, 2));
  } finally {
    blocked.done();
  }
});

// Security review 2026-12-25: an unset autoAllowBashIfSandboxed is false only from CLI 2.1.324 on (settings-reference.md, read 2026-12-25);
// before, it was true. A view must never say commands are asked about when they run without a question.
test('state: enabled with auto-allow unset is regular from 2.1.324, auto before it and when the version is not known', () => {
  const files = [{ scope: 'user', json: { sandbox: { enabled: true } } }];
  assert.equal(stateOf(files, { cliVersion: '2.1.357' }).mode, 'regular');
  assert.equal(stateOf(files, { cliVersion: '2.1.324' }).mode, 'regular');
  assert.equal(stateOf(files, { cliVersion: '2.1.323' }).mode, 'auto');
  assert.equal(stateOf(files, { cliVersion: undefined }).mode, 'auto');
  assert.equal(stateOf(files).mode, 'auto');
  assert.equal(stateOf([{ scope: 'user', json: { sandbox: { enabled: true, autoAllowBashIfSandboxed: false } } }], { cliVersion: '2.1.300' }).mode, 'regular', 'a value in a file wins over the default');
});

// Security review 2026-12-25 (fourth finding): a value read from a default never stands for one set in the file. Auto-allow on a CLI of unknown
// version with the key unset is shown as in effect, yet a click on it still asks, because the local file does not hold it.
test('/sandbox: a widening pick asks unless the local file already holds exactly that value', async () => {
  const s = setup({ files: { 'work/.claude/settings.local.json': { sandbox: { enabled: true } } } });
  probe(s);
  try {
    await s.commands.run(s.entry, 'sandbox');
    assert.equal(s.view().sections[0].rows[0].value, 'Auto-allow');
    const ask = await s.click('Auto-allow');
    assert.equal(ask.sections[0].rows[0].label, 'sandbox.enabled: true, sandbox.autoAllowBashIfSandboxed: true');
    assert.deepEqual(readJson(local(s)), { sandbox: { enabled: true } }, 'nothing written yet');
    await s.click('Cancel');
    const strictOff = await s.click((x) => x.group === 'Strict mode' && x.label === 'Off');
    assert.equal(strictOff.sections[0].rows[0].label, 'sandbox.allowUnsandboxedCommands: true', 'the default is not the file\'s value');
  } finally {
    s.done();
  }
  const held = setup({ files: { 'work/.claude/settings.local.json': { sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: true } } } });
  probe(held);
  try {
    await held.commands.run(held.entry, 'sandbox');
    const v = await held.click('Auto-allow');
    assert.match(v.note, /already holds this: nothing changed$/, 'the file already holds it: no question, and no claim of a change');
  } finally {
    held.done();
  }
});
