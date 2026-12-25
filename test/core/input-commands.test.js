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

/** A registry whose folders carry the stamp `state.stamp`; a run waits for `state.gate` when there is one. */
function stamped() {
  const state = { now: 1000, stamp: 'a', names: ['one'], runs: 0, fail: false, gate: undefined };
  const runner = async () => {
    state.runs += 1;
    const names = [...state.names];
    if (state.gate) await state.gate;
    if (state.fail) throw new Error('boom');
    return JSON.stringify({ type: 'system', subtype: 'init', slash_commands: names });
  };
  const registry = new cmd.CommandRegistry(() => 'claude', { runner, clock: () => state.now, ttlMs: 100, stamp: async () => state.stamp });
  return { state, registry };
}

test('registry refresh: no run while the folders are unchanged and the list is young; a change or age reads it again, once for all who ask', async () => {
  const { state, registry } = stamped();
  assert.deepEqual([...(await registry.refresh('/w')).names], ['one']);
  await registry.refresh('/w');
  assert.equal(state.runs, 1);
  state.names = ['one', 'two'];
  state.stamp = 'b';
  const both = await Promise.all([registry.refresh('/w'), registry.refresh('/w')]);
  assert.ok(both.every((list) => list.names.has('two')));
  assert.equal(state.runs, 2);
  state.now += 100;
  await registry.refresh('/w');
  assert.equal(state.runs, 3);
});

test('registry refresh: a run that started before the change is followed by one more', async () => {
  const { state, registry } = stamped();
  await registry.commands('/w');
  let release;
  state.gate = new Promise((resolve) => { release = resolve; });
  state.now += 100;
  await registry.commands('/w'); // old: the held list at once, a run in the background with the folders as they were
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.runs, 2);
  state.names = ['one', 'two'];
  state.stamp = 'b';
  const asked = registry.refresh('/w');
  await new Promise((resolve) => setImmediate(resolve));
  state.gate = undefined;
  release();
  assert.ok((await asked).names.has('two'));
  assert.equal(state.runs, 3);
});

test('registry refresh: a failed read keeps the last list and is not run again at once', async () => {
  const { state, registry } = stamped();
  await registry.refresh('/w');
  state.stamp = 'b';
  state.fail = true;
  assert.deepEqual([...(await registry.refresh('/w')).names], ['one']);
  assert.deepEqual([...(await registry.refresh('/w')).names], ['one']);
  assert.equal(state.runs, 2);
});

test('registry refresh: menu openings that ask at once share one stamp of the folder (security review CS-1)', async () => {
  let stamps = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const stamp = async () => {
    stamps += 1;
    await gate;
    return 'a';
  };
  const runner = async () => JSON.stringify({ type: 'system', subtype: 'init', slash_commands: ['one'] });
  const registry = new cmd.CommandRegistry(() => 'claude', { runner, clock: () => 1000, ttlMs: 100, stamp });
  const first = registry.commands('/w');
  await new Promise((resolve) => setImmediate(resolve));
  release();
  await first;
  stamps = 0;
  const lists = await Promise.all(Array.from({ length: 5 }, () => registry.refresh('/w')));
  assert.equal(stamps, 1);
  assert.ok(lists.every((list) => list.names.has('one')));
  await registry.refresh('/x').catch(() => undefined);
  await registry.refresh('/w');
  assert.equal(stamps, 3, 'one per folder, and a later opening takes a new one');
});
