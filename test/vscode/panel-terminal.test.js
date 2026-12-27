'use strict';
// R4 (E5b B6d): the read-only card of a prompt that waits in a session Familiar cannot answer (src/vscode/panel-terminal.js). The card shows the
// request and says where it waits; it has no key, no button and no write path.
const test = require('node:test');
const assert = require('node:assert/strict');
const { TerminalCards } = require('../../src/vscode/panel-terminal');
const card = require('../../src/core/card-model');
const { fingerprint } = require('../../src/core/pending-call');
const { NO_APPROVAL_HOOK } = require('../core/helpers');

/** A test of the approval hook's cards: skipped on Windows, where Familiar builds no hook. */
const hookTest = (name, fn) => test(name, { skip: NO_APPROVAL_HOOK }, fn);

const SID = '00000000-0000-4000-8000-000000000001';
const BASH = { command: 'rm -rf build' };
const use = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const result = (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
const WAITING = { pid: 9, situation: 'permission', kind: 'interactive', entrypoint: 'cli' };

function setup({ records = [use('t1', 'Bash', BASH)], found = WAITING } = {}) {
  const world = { records: [...records], found, reads: 0, lookups: 0 };
  const pushed = [];
  const rec = { entry: { state: { cwd: '/w', sessionId: SID } }, store: new card.CardStore(), timers: new Map(), sessionId: SID, disposed: false };
  const terminal = new TerminalCards({
    files: { waitingOf: async () => { world.lookups += 1; return world.found; } },
    records: async () => { world.reads += 1; return world.records; },
    push: (r, item) => pushed.push({ id: item.id, state: item.state }),
    foldersOf: () => ['/w'], now: () => Date.parse('2026-12-22T10:00:00Z'),
  });
  return { world, rec, terminal, pushed };
}

test('a session that waits for a permission gets a read-only card with the full request, no keys and no source of answers', async () => {
  const { rec, terminal, pushed } = setup();
  await terminal.consider(rec, []);
  const [item] = rec.store.all();
  assert.equal(item.source, 'terminal');
  assert.equal(item.state, 'pending');
  assert.deepEqual(item.keys, []);
  assert.equal(item.callId, 't1');
  assert.equal(item.fingerprint, fingerprint('Bash', BASH));
  const page = card.present(item);
  assert.deepEqual([page.source, page.keys, page.srcLine, page.input], ['terminal', [], 'This request is waiting in the terminal where the session started', 'rm -rf build']);
  assert.deepEqual(pushed.map((p) => p.state), ['pending']);
});

test('a question gets the card too, with its questions for reading', async () => {
  const q = { questions: [{ question: 'Which one?', header: 'Pick', options: [{ label: 'A', description: 'a' }, { label: 'B', description: 'b' }], multiSelect: false }] };
  const { rec, terminal } = setup({ records: [use('q1', 'AskUserQuestion', q)], found: { ...WAITING, situation: 'question' } });
  await terminal.consider(rec, []);
  const page = card.present(rec.store.all()[0]);
  assert.equal(page.kind, 'question');
  assert.equal(page.questions[0].question, 'Which one?');
});

test('a waiting file with no single call gets one read-only card that lists what is open', async () => {
  const cases = {
    'no call': [{ records: [] }, undefined],
    'call already answered': [{ records: [use('t1', 'Bash', BASH), result('t1')] }, undefined],
    'two calls': [{ records: [use('t1', 'Bash', BASH), use('t2', 'Bash', { command: 'ls' })] }, 'Bash: rm -rf build\n\nBash: ls'],
  };
  for (const [name, [options, input]] of Object.entries(cases)) {
    const { rec, terminal } = setup(options);
    await terminal.consider(rec, []);
    assert.equal(rec.store.all().length, 1, name);
    const page = card.present(rec.store.all()[0]);
    assert.deepEqual([page.kind, page.keys, page.input], ['notice', [], input], name);
  }
});

test('no card: the file does not say waiting, a background job, a hook card is open', async () => {
  const idle = setup({ found: null });
  await idle.terminal.consider(idle.rec, []);
  assert.deepEqual([idle.rec.store.all().length, idle.pushed.length], [0, 0]);
  const job = setup();
  await job.terminal.consider(job.rec, [{ kind: 'background', pid: 3, status: 'waiting', waitingFor: 'permission prompt' }]);
  assert.equal(job.rec.store.all().length, 0, 'a background job is answered by the key route');
  assert.equal(job.world.lookups, 0, 'and its session files are not even read');
  const hooked = setup();
  hooked.rec.store.add(Object.assign(card.build({ id: '1766000000000000000-5', request: { sessionId: SID, cwd: '/w', toolName: 'Bash', toolInput: BASH }, folders: [] }), { source: undefined }));
  await hooked.terminal.consider(hooked.rec, []);
  assert.equal(hooked.rec.store.all().length, 1, 'a hook card explains the prompt: no second card');
  assert.equal(hooked.world.lookups, 0);
});

test('one card per call: a second look draws nothing new, a new call retires the old card and draws one', async () => {
  const { world, rec, terminal } = setup();
  await terminal.consider(rec, []);
  await terminal.consider(rec, []);
  assert.equal(rec.store.all().length, 1);
  world.records = [use('t1', 'Bash', BASH), result('t1'), use('t2', 'Bash', { command: 'ls -la' })];
  await terminal.consider(rec, []);
  assert.deepEqual(rec.store.all().map((c) => [c.callId, c.state]), [['t1', 'gone'], ['t2', 'pending']]);
});

test('the card is retired when the file stops saying waiting: gone when the call has a result, stale otherwise', async () => {
  for (const [records, state] of [[[use('t1', 'Bash', BASH), result('t1')], 'gone'], [[use('t1', 'Bash', BASH)], 'stale']]) {
    const { world, rec, terminal, pushed } = setup();
    await terminal.consider(rec, []);
    world.found = null;
    world.records = records;
    await terminal.consider(rec, []);
    assert.equal(rec.store.all()[0].state, state);
    assert.deepEqual(pushed.map((p) => p.state), ['pending', state]);
  }
});

test('no row for a request that is still open or that was never named: the same call drawn again replaces its card, a notice closes without one', async () => {
  const { world, rec, terminal, pushed } = setup();
  await terminal.consider(rec, []);
  world.records.push({ ...use('t2', 'Bash', { command: 'ls' }), isSidechain: false });
  world.found = null;
  await terminal.consider(rec, []);
  assert.equal(rec.store.all()[0].state, 'stale', 'the named request closed: one row');
  const notice = setup({ records: [] });
  for (let turn = 0; turn < 3; turn += 1) {
    notice.world.found = WAITING;
    await notice.terminal.consider(notice.rec, []);
    notice.world.found = null;
    await notice.terminal.consider(notice.rec, []);
  }
  assert.deepEqual(notice.rec.store.all(), []);
  assert.equal(notice.pushed.at(-1).state, 'dropped');
  assert.equal(pushed.filter((p) => p.state === 'dropped').length, 0);
});

test('a failed read changes nothing: no card is drawn, an open card stays, and nothing throws', async () => {
  const { world, rec, terminal } = setup();
  await terminal.consider(rec, []);
  const failing = new TerminalCards({ files: { waitingOf: async () => { throw new Error('boom'); } }, records: async () => { throw new Error('boom'); }, push: () => undefined, foldersOf: () => [] });
  await failing.consider(rec, []);
  assert.equal(rec.store.all()[0].state, 'pending');
  world.records = undefined;
  await terminal.consider(rec, []);
  assert.ok(rec.store.all().length >= 1);
});

test('two looks at once do not draw two cards, and a disposed tab draws none', async () => {
  const { rec, terminal } = setup();
  await Promise.all([terminal.consider(rec, []), terminal.consider(rec, [])]);
  assert.equal(rec.store.all().length, 1);
  const gone = setup();
  gone.rec.disposed = true;
  await gone.terminal.consider(gone.rec, []);
  assert.equal(gone.rec.store.all().length, 0);
});

test('a hostile request is drawn exactly as a hook card would draw it: the page shows control and bidi characters as chips, the host never strips or runs them', async () => {
  const hostile = { command: 'echo \u202eevil \u001b[31mred\u0000' };
  const { rec, terminal } = setup({ records: [use('t1', 'Bash', hostile)] });
  await terminal.consider(rec, []);
  const viaHook = card.present(card.build({ id: '1766000000000000000-5', request: { sessionId: SID, cwd: '/w', toolName: 'Bash', toolInput: hostile }, folders: ['/w'] }));
  const page = card.present(rec.store.all()[0]);
  assert.equal(page.input, viaHook.input);
  assert.equal(page.title, viaHook.title);
});

test('a session without an id draws nothing and reads nothing', async () => {
  const { world, rec, terminal } = setup();
  rec.sessionId = undefined;
  rec.entry.state.sessionId = undefined;
  await terminal.consider(rec, []);
  assert.deepEqual([rec.store.all().length, world.lookups, world.reads], [0, 0, 0]);
});

hookTest('in the panel: a session of a terminal that waits gets the card in its own tab, and an answer from the page writes nothing anywhere', async () => {
  const fs = require('fs');
  const path = require('path');
  const { waitFor } = require('./harness');
  const { setup, sid } = require('./panel-fixture');
  const { tempDir, cleanup } = require('../core/helpers');
  const config = path.join(tempDir('test-terminal-card-'), 'claude');
  fs.mkdirSync(path.join(config, 'sessions'), { recursive: true });
  // The process of the file is this test run, so the liveness check (kill 0) is real.
  fs.writeFileSync(path.join(config, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid(1), cwd: '/w', kind: 'interactive', entrypoint: 'cli', status: 'waiting', waitingFor: 'permission prompt' }));
  const gateway = { check: async () => { throw new Error('the key route must not be asked'); }, answer: async () => { throw new Error('nothing may be answered'); } };
  const t = setup({ configDir: config, input: { available: true, addDir: async () => ({ status: 'sent' }), answers: { gateway, records: async () => [use('t1', 'Bash', BASH)], enabled: () => true } } });
  try {
    await t.panels.cards.ready;
    const { spoolDir } = await t.panels.cards.sessionSettings(sid(9));
    const panel = await t.open(1);
    await waitFor(() => {
      t.panels.sync();
      return panel.got('card.upsert').some((m) => m.card.source === 'terminal');
    }, 'the read-only card');
    const shown = panel.got('card.upsert').find((m) => m.card.source === 'terminal').card;
    assert.deepEqual([shown.state, shown.keys, shown.input], ['pending', [], 'rm -rf build']);
    panel.send({ v: 1, type: 'card.answer', id: shown.id, choice: 'once' });
    panel.send({ v: 1, type: 'card.retry', id: shown.id });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(fs.readdirSync(path.join(spoolDir, 'dec')), [], 'no decision file');
    assert.equal(panel.got('card.upsert').filter((m) => m.card.id === shown.id).every((m) => m.card.state === 'pending'), true, 'the card did not change');
  } finally {
    t.cleanup();
    cleanup();
  }
});

test('a call whose hook request is held gets no read-only card; another call does', async () => {
  for (const [command, cards] of [[BASH.command, 0], ['something else', 1]]) {
    const { rec, terminal } = setup();
    terminal.held = () => new Set([fingerprint('Bash', { command })]);
    await terminal.consider(rec, []);
    assert.equal(rec.store.all().length, cards, command);
  }
});
