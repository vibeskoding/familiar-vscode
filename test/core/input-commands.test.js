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

test('parseInit keeps every command name, however many', () => {
  const names = Array.from({ length: 5000 }, (_, i) => `c${i}`);
  assert.equal(cmd.parseInit(JSON.stringify({ type: 'system', subtype: 'init', slash_commands: names })).names.length, 5000);
});

test('a stale list is returned at once and refreshed in the background; the first read is awaited; forget drops a list', async () => {
  let now = 0;
  let runs = 0;
  let release;
  const runner = async () => {
    runs += 1;
    if (runs > 1) await new Promise((resolve) => { release = resolve; });
    return init();
  };
  const registry = new cmd.CommandRegistry(() => 'claude', { runner, clock: () => now, ttlMs: 100 });
  assert.ok((await registry.commands('/w')).names.has('context'));
  now = 500;
  const started = Date.now();
  assert.ok((await registry.commands('/w')).names.has('context'), 'answered from the stale list');
  assert.ok(Date.now() - started < 200, 'did not wait for the new run');
  assert.equal(runs, 2);
  await registry.commands('/w');
  assert.equal(runs, 2, 'one run per folder at a time');
  release();
  registry.forget('/w');
  assert.equal(registry.byFolder.has('/w'), false);
});

test('classify: detach for /exit and /quit, dialog, text, and everything else is a model turn', () => {
  assert.equal(cmd.classify('exit'), cmd.CLASS.DETACH);
  assert.equal(cmd.classify('quit'), cmd.CLASS.DETACH);
  assert.equal(cmd.classify('status'), cmd.CLASS.DIALOG);
  assert.equal(cmd.classify('context'), cmd.CLASS.TEXT);
  for (const name of ['clear', 'stop', 'security-review', 'constructor', 'notifications']) assert.equal(cmd.classify(name), cmd.CLASS.MODEL, name);
});

test('check refuses nothing: text passes, a command passes with its class, a leading blank does not hide it, a shell command is not a command', () => {
  assert.deepEqual(cmd.check('hello /world'), { ok: true });
  assert.deepEqual(cmd.check('  /context  '), { ok: true, name: 'context', cls: 'text' });
  assert.deepEqual(cmd.check('\t/exit'), { ok: true, name: 'exit', cls: 'detach' });
  assert.deepEqual(cmd.check('/clear'), { ok: true, name: 'clear', cls: 'model' });
  assert.deepEqual(cmd.check('/access'), { ok: true, name: 'access', cls: 'model' });
  assert.deepEqual(cmd.check('!ls'), { ok: true });
  assert.deepEqual(cmd.check('! /exit'), { ok: true });
});

test('registry: one run per folder, cached, refreshed after the lifetime, last good list kept on failure', async () => {
  let now = 1000;
  const calls = [];
  let fail = false;
  const runner = async (file, args, options) => {
    calls.push({ file, args, cwd: options.cwd, timeoutMs: options.timeoutMs, group: options.group, maxBuffer: options.maxBuffer });
    if (fail) throw new Error('boom');
    return init();
  };
  const registry = new cmd.CommandRegistry(() => '/usr/bin/claude', { runner, clock: () => now, ttlMs: 100 });
  const [a, b] = await Promise.all([registry.commands('/work/a'), registry.commands('/work/a')]);
  assert.equal(calls.length, 1);
  assert.equal(a, b);
  assert.ok(a.names.has('context'));
  assert.deepEqual(calls[0].args, ['-p', '/context', '--output-format', 'stream-json', '--verbose', '--no-session-persistence']);
  assert.equal(calls[0].group, true, 'the whole process group is ended on a timeout');
  assert.ok(calls[0].maxBuffer <= 1024 * 1024);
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

test('registry: a failed read is tried again after LIST_RETRY_MS and not before, for each folder; forget allows it at once', async () => {
  let now = 1000;
  let runs = 0;
  let fail = true;
  const runner = async () => {
    runs += 1;
    if (fail) throw new Error('boom');
    return init();
  };
  const registry = new cmd.CommandRegistry(() => 'claude', { runner, clock: () => now });
  await assert.rejects(registry.commands('/w'), /boom/);
  now += cmd.LIST_RETRY_MS - 1;
  await assert.rejects(registry.commands('/w'), /boom/);
  assert.equal(runs, 1, 'no second run for the folder, however many chats ask');
  await assert.rejects(registry.commands('/other'), /boom/);
  assert.equal(runs, 2);
  fail = false;
  now += 1;
  assert.ok((await registry.commands('/w')).names.has('context'));
  assert.equal(runs, 3);
  fail = true;
  await assert.rejects(registry.commands('/x'), /boom/);
  fail = false;
  registry.forget('/x');
  assert.ok((await registry.commands('/x')).names.has('context'));
});
