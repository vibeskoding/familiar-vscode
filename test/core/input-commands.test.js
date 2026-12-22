'use strict';
// The command registry: the list from the init event, the classes, the "send only names from the session's own list" rule (the
// /access -> /access-review completion hazard), and the per-folder cache.
const test = require('node:test');
const assert = require('node:assert/strict');
const cmd = require('../../src/core/input-commands');

const init = (extra = {}) => JSON.stringify({ type: 'system', subtype: 'init', slash_commands: ['context', 'compact', '/add-dir', 'access-review', 'exit', 'bad name', 'a/b', 'ok:x', 'context'], ...extra });

test('parseInit reads slash_commands from the init event, drops slashes, bad names and duplicates', () => {
  const out = ['{"type":"system","subtype":"hook_started"}', 'not json', init({ terminal_slash_commands: ['doctor'] }), '{"type":"result"}'].join('\n');
  assert.deepEqual(cmd.parseInit(out), { names: ['context', 'compact', 'add-dir', 'access-review', 'exit', 'ok:x'], terminal: ['doctor'] });
});

test('parseInit returns undefined without an init event or without the field, and never throws on garbage', () => {
  for (const out of ['', 'garbage', '{"type":"system","subtype":"init"}', '{"type":"assistant","slash_commands":["x"]}', '{"slash_commands": [1,2]']) assert.equal(cmd.parseInit(out), undefined);
  assert.deepEqual(cmd.parseInit('{"type":"system","subtype":"init","slash_commands":[1,{},null]}'), { names: [], terminal: [] });
});

test('parseInit keeps at most MAX_COMMANDS names', () => {
  const names = Array.from({ length: cmd.MAX_COMMANDS + 50 }, (_, i) => `c${i}`);
  assert.equal(cmd.parseInit(JSON.stringify({ type: 'system', subtype: 'init', slash_commands: names })).names.length, cmd.MAX_COMMANDS);
});

test('classify: text, dialog, never, unavailable and everything else is a model turn', () => {
  assert.equal(cmd.classify('context'), cmd.CLASS.TEXT);
  assert.equal(cmd.classify('status'), cmd.CLASS.DIALOG);
  assert.equal(cmd.classify('exit'), cmd.CLASS.NEVER);
  assert.equal(cmd.classify('notifications'), cmd.CLASS.UNAVAILABLE);
  assert.equal(cmd.classify('security-review'), cmd.CLASS.MODEL);
  assert.equal(cmd.classify('constructor'), cmd.CLASS.MODEL);
});

test('check: plain text passes; a command must be in the session list and must not be a never-sent one', () => {
  const registry = new Set(['context', 'access-review', 'exit', 'clear', 'quit', 'status', 'notifications']);
  assert.deepEqual(cmd.check('hello /world', registry), { ok: true });
  assert.deepEqual(cmd.check('/context', registry), { ok: true, name: 'context', cls: 'text' });
  assert.deepEqual(cmd.check('/status now', registry), { ok: true, name: 'status', cls: 'dialog' });
  for (const name of ['exit', 'quit', 'clear', 'stop', 'fork', 'resume', 'background']) assert.equal(cmd.check(`/${name}`, registry).reason, 'blocked', name);
  assert.equal(cmd.check('/access', registry).reason, 'unknown');
  assert.equal(cmd.check('/access-review', registry).ok, true);
  assert.equal(cmd.check('/notifications', registry).reason, 'unavailable');
  assert.equal(cmd.check('/security-review', undefined).reason, 'unknown');
  assert.equal(cmd.check('/context', undefined).ok, true, 'a command that is not in the headless list but runs in an attached session is known');
});

test('isKnown: the session list, or a terminal-only command the headless list omits (/add-dir, /status); anything else is not known', () => {
  const registry = new Set(['security-review']);
  for (const name of ['security-review', 'add-dir', 'status', 'context', 'cost', 'fast', 'model']) assert.equal(cmd.isKnown(name, registry), true, name);
  for (const name of ['access', 'security', 'exit-plan', 'constructor', '']) assert.equal(cmd.isKnown(name, registry), false, name);
  assert.equal(cmd.isKnown('security-review', undefined), false);
});

test('registry: one run per folder, cached, refreshed after the lifetime, last good list kept on failure', async () => {
  let now = 1000;
  const calls = [];
  let fail = false;
  const runner = async (file, args, options) => {
    calls.push({ file, args, cwd: options.cwd, timeoutMs: options.timeoutMs });
    if (fail) throw new Error('boom');
    return init();
  };
  const registry = new cmd.CommandRegistry(() => '/usr/bin/claude', { runner, clock: () => now, ttlMs: 100 });
  const [a, b] = await Promise.all([registry.commands('/work/a'), registry.commands('/work/a')]);
  assert.equal(calls.length, 1);
  assert.equal(a, b);
  assert.ok(a.names.has('context'));
  assert.deepEqual(calls[0].args, ['-p', '/context', '--output-format', 'stream-json', '--verbose', '--no-session-persistence']);
  assert.ok(calls[0].timeoutMs > 0);
  await registry.commands('/work/a');
  assert.equal(calls.length, 1);
  await registry.commands('/work/b');
  assert.equal(calls.length, 2);
  now += 101;
  fail = true;
  assert.ok((await registry.commands('/work/a')).names.has('context'));
  await assert.rejects(registry.commands('/work/never'), /boom/);
});

test('registry: output without a list is an error with code ENOLIST', async () => {
  const registry = new cmd.CommandRegistry(() => 'claude', { runner: async () => '{"type":"result"}' });
  await assert.rejects(registry.commands('/w'), (err) => err.code === 'ENOLIST');
});
