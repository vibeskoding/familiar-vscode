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
  assert.equal(cmd.check('/context', undefined).ok, true, 'a command that is not in the headless list but runs in an attached session is known when no list was read');
});

test('isKnown with the session list: the list, its terminal-only names and the commands the panel emits pass; other static names do not', () => {
  const registry = new Set(['security-review']);
  const terminal = new Set(['doctor']);
  for (const name of ['security-review', 'doctor', 'add-dir', 'status', 'compact', 'model', 'effort', 'fast', 'mcp']) assert.equal(cmd.isKnown(name, registry, terminal), true, name);
  for (const name of ['access', 'security', 'cost', 'stats', 'theme', 'context', 'exit-plan', 'constructor', '']) assert.equal(cmd.isKnown(name, registry, terminal), false, name);
});

test('isKnown without a list (not trusted, or the run failed): the static text and dialog commands stand in; skills are not known', () => {
  for (const name of ['add-dir', 'status', 'cost', 'context', 'compact']) assert.equal(cmd.isKnown(name, undefined), true, name);
  for (const name of ['security-review', 'access', 'doctor']) assert.equal(cmd.isKnown(name, undefined), false, name);
});

test('check trims first: a leading blank cannot hide a command, and the never-send list wins over every list', () => {
  const registry = new Set(['exit', 'clear', 'context']);
  for (const text of ['/exit', ' /exit', '\t/clear', '\n /quit']) assert.equal(cmd.check(text, registry, new Set(['exit'])).reason, 'blocked', JSON.stringify(text));
  assert.deepEqual(cmd.check('  /context  ', registry), { ok: true, name: 'context', cls: 'text' });
  assert.deepEqual(cmd.check('!ls', registry), { ok: true }, 'a shell command is not a slash command');
  assert.deepEqual(cmd.check('! /exit', registry), { ok: true });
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
