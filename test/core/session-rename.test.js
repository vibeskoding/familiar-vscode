'use strict';
// Rename in every state (core/session-rename.js): which route each state takes, what is typed or appended, and that a name that cannot be applied yet is
// shown, survives a reload and is applied once by itself. Synthetic rows, transcripts under .cache; no CLI and nothing of the real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SessionRenames, routeOf, writeTitle, currentTitle } = require('../../src/core/session-rename');

const SID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e01';
const job = (over = {}) => ({ kind: 'background', id: 'ab12cd01', sessionId: SID, name: 'Old', state: 'done', status: 'idle', pid: 4242, ...over });
const stopped = (over = {}) => job({ pid: undefined, status: undefined, ...over });
const terminal = (over = {}) => ({ kind: 'interactive', sessionId: SID, name: 'Old', status: 'idle', pid: 4343, ...over });
const card = { status: 'waiting', waitingFor: 'permission prompt', state: 'blocked' };

const ROUTES = [
  ['an idle job', [job()], 'type'],
  ['a working job', [job({ state: 'working', status: 'busy' })], 'type'],
  ['the idle job the CLI lists as blocked', [job({ state: 'blocked' })], 'type'],
  ['a job with a permission card', [job(card)], 'defer'],
  ['a job with a dialog open', [job({ waitingFor: 'dialog open' })], 'defer'],
  ['a waiting and an idle job of one conversation', [job(card), job({ id: 'ab12cd02' })], 'type'],
  ['a working job next to a terminal', [terminal(), job({ state: 'working', status: 'busy' })], 'type'],
  ['a stopped job', [stopped({ state: 'stopped' })], 'wake'],
  ['a finished job', [stopped()], 'wake'],
  ['a blocked job whose process ended', [stopped({ state: 'blocked' })], 'wake'],
  ['a waiting job without a process', [stopped(card)], 'defer'],
  ['a working job without a process', [stopped({ state: 'working' })], 'defer'],
  ['a terminal session', [terminal()], 'hold'],
  ['a chat of another window', [terminal({ inOtherWindow: true })], 'hold'],
  ['a chat of this window', [terminal({ inPanel: true })], 'hold'],
  ['a stopped job next to a terminal (waking it would fork)', [stopped(), terminal()], 'hold'],
  ['a saved conversation', [], 'write'],
];

test('each state has its route', () => {
  for (const [name, rows, route] of ROUTES) assert.equal(routeOf(rows), route, name);
});

function scratch() {
  const base = path.join(__dirname, '..', '..', '.cache');
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, 'rename-'));
}

const lines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const titleRecords = (file) => lines(file).filter((r) => r.type === 'custom-title' || r.type === 'agent-name');

/**
 * A SessionRenames over a fake CLI: `rows` (mutable) is the listing, `typed` what was typed, `woken` the wakes. By default a typed or woken name shows at
 * once on the job and in the transcript, as the CLI does; `cli.send` and `cli.wake` replace that. A new object over the same `store` is a reload.
 */
function harness({ rows = [], store = new Map(), dir = scratch(), title = 'Old', ready = true } = {}) {
  const file = path.join(dir, `${SID}.jsonl`);
  if (title !== null && !fs.existsSync(file)) fs.writeFileSync(file, `${JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: SID })}\n`);
  const seen = { typed: [], woken: [], applied: [], failed: [] };
  const rename = (name) => {
    for (const r of rows) if (r.kind === 'background') r.name = name;
    fs.appendFileSync(file, `${JSON.stringify({ type: 'custom-title', customTitle: name, sessionId: SID })}\n`);
  };
  const cli = { send: async (line) => { rename(line.slice('/rename '.length)); return { status: 'sent' }; }, wake: async (name) => { rename(name); return true; }, listFails: false, held: false };
  let time = 0;
  const renames = new SessionRenames({
    memento: { get: (k) => store.get(k), keys: () => [...store.keys()], update: async (k, v) => (v === undefined ? store.delete(k) : store.set(k, v)) },
    rows: async () => { if (cli.listFails) throw new Error('no listing'); return rows.map((r) => ({ ...r })); },
    locate: async () => (fs.existsSync(file) ? file : undefined),
    send: async (id, line) => { seen.typed.push(line); return cli.send(line); },
    wake: async (request) => { seen.woken.push(request.name); return cli.wake(request.name); },
    lock: async () => (cli.held ? undefined : () => undefined),
    ready: () => ready,
    applied: (name) => seen.applied.push(name),
    failed: (e) => seen.failed.push(e.message),
    sleep: async (ms) => { time += ms; },
    now: () => time,
  });
  const listing = () => rows.map((r) => ({ ...r }));
  return { renames, rows, store, dir, file, seen, cli, listing, poll: () => renames.observe(listing()), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const session = { sessionId: SID, name: 'Old' };

for (const [name, row] of [['idle', job()], ['working', job({ state: 'working', status: 'busy' })]]) {
  test(`a job that is ${name} gets one typed /rename and nothing else`, async () => {
    const t = harness({ rows: [row] });
    try {
      assert.equal(await t.renames.request(session, 'New name'), 'done');
      assert.deepEqual(t.seen.typed, ['/rename New name']);
      assert.deepEqual(t.seen.woken, []);
      assert.deepEqual(t.renames.pending(), []);
      assert.equal(titleRecords(t.file).length, 2, 'Familiar wrote no record of its own');
    } finally {
      t.cleanup();
    }
  });
}

test('with a card waiting nothing is typed or written; the name is shown, survives a reload and is typed once the card is gone', async () => {
  const rows = [job(card)];
  const first = harness({ rows });
  try {
    assert.equal(await first.renames.request(session, 'New name'), 'defer');
    assert.deepEqual(first.seen.typed, []);
    assert.equal(titleRecords(first.file).length, 1);
    assert.equal(first.renames.overlay(first.listing())[0].name, 'New name');
    assert.equal(rows[0].name, 'Old', 'the listed row itself is not changed');

    const reloaded = harness({ rows, store: first.store, dir: first.dir });
    await reloaded.poll();
    assert.deepEqual(reloaded.seen.typed, [], 'still waiting');
    Object.assign(rows[0], { status: 'busy', waitingFor: undefined, state: 'working' });
    await reloaded.poll();
    await reloaded.poll();
    assert.deepEqual(reloaded.seen.typed, ['/rename New name']);
    assert.deepEqual(reloaded.seen.applied, ['New name']);
    assert.deepEqual(reloaded.renames.pending(), []);
  } finally {
    first.cleanup();
  }
});

test('a queued /rename that does not show yet is not typed again until the session changes', async () => {
  const rows = [job({ state: 'working', status: 'busy' })];
  const t = harness({ rows });
  try {
    t.cli.send = async () => ({ status: 'queued' });
    assert.equal(await t.renames.request(session, 'New name'), 'pending');
    await t.poll();
    await t.poll();
    assert.equal(t.seen.typed.length, 1);
    rows[0].name = 'New name';
    await t.poll();
    assert.equal(t.seen.typed.length, 1);
    assert.deepEqual(t.renames.pending(), []);
  } finally {
    t.cleanup();
  }
});

test('a stopped job is woken with the name; a wake that is not possible now keeps the name pending', async () => {
  const t = harness({ rows: [stopped({ state: 'stopped' })] });
  try {
    t.cli.wake = async () => false;
    assert.equal(await t.renames.request(session, 'New name'), 'defer');
    assert.equal(t.renames.overlay(t.listing())[0].name, 'New name');
    t.cli.wake = async () => { t.rows[0].name = 'New name'; return true; };
    t.rows[0].state = 'done';
    await t.poll();
    assert.deepEqual(t.seen.woken, ['New name', 'New name']);
    assert.deepEqual(t.seen.typed, []);
    assert.deepEqual(t.renames.pending(), []);
  } finally {
    t.cleanup();
  }
});

test('a saved conversation gets both title records appended, with no CLI run; a last line without a newline is closed first', async () => {
  const t = harness();
  try {
    fs.appendFileSync(t.file, '{"type":"torn"');
    assert.equal(await t.renames.request(session, 'New "quoted" name'), 'done');
    const all = fs.readFileSync(t.file, 'utf8').split('\n').filter(Boolean);
    assert.deepEqual(all.slice(-2).map((l) => JSON.parse(l)), [
      { type: 'custom-title', customTitle: 'New "quoted" name', sessionId: SID },
      { type: 'agent-name', agentName: 'New "quoted" name', sessionId: SID },
    ]);
    assert.equal(all.at(-3), '{"type":"torn"');
    assert.equal(await currentTitle(t.file), 'New "quoted" name');
    assert.deepEqual([t.seen.typed, t.seen.woken], [[], []]);
  } finally {
    t.cleanup();
  }
});

test('a terminal session is appended to at once, shown, and appended to once more when it has ended', async () => {
  const rows = [terminal()];
  const t = harness({ rows });
  try {
    assert.equal(await t.renames.request(session, 'New name'), 'hold');
    assert.equal(titleRecords(t.file).length, 3);
    assert.equal(t.renames.overlay(t.listing())[0].name, 'New name');
    rows[0].status = 'busy';
    await t.poll();
    assert.equal(titleRecords(t.file).length, 3, 'nothing more while the title stands');
    // The running CLI writes its own older agent-name back; the append after it ended wins again.
    fs.appendFileSync(t.file, `${JSON.stringify({ type: 'agent-name', agentName: 'Old', sessionId: SID })}\n`);
    rows.length = 0;
    await t.poll();
    assert.deepEqual(titleRecords(t.file).at(-1), { type: 'agent-name', agentName: 'New name', sessionId: SID });
    assert.deepEqual(t.renames.pending(), []);
    assert.deepEqual([t.seen.typed, t.seen.woken], [[], []]);
  } finally {
    t.cleanup();
  }
});

test('a later rename made elsewhere wins: the pending name is dropped and never typed', async () => {
  const rows = [job(card)];
  const t = harness({ rows });
  try {
    await t.renames.request(session, 'New name');
    fs.appendFileSync(t.file, `${JSON.stringify({ type: 'custom-title', customTitle: 'Theirs', sessionId: SID })}\n`);
    Object.assign(rows[0], { name: 'Theirs', status: 'idle', waitingFor: undefined });
    await t.poll();
    assert.deepEqual(t.seen.typed, []);
    assert.deepEqual(t.renames.pending(), []);
  } finally {
    t.cleanup();
  }
});

test('a second rename before the first was applied: only the newer name is typed', async () => {
  const rows = [job(card)];
  const t = harness({ rows });
  try {
    await t.renames.request(session, 'First');
    await t.renames.request({ ...session, name: 'First' }, 'Second');
    Object.assign(rows[0], { status: 'idle', waitingFor: undefined });
    await t.poll();
    assert.deepEqual(t.seen.typed, ['/rename Second']);
  } finally {
    t.cleanup();
  }
});

test('a job that cannot be typed into is renamed the other way only when it is idle', async () => {
  for (const [row, woken] of [[job(), ['New name']], [job({ state: 'working', status: 'busy' }), []]]) {
    const t = harness({ rows: [row] });
    try {
      t.cli.send = async () => ({ status: 'failed', wrote: false });
      await t.renames.request(session, 'New name');
      assert.deepEqual(t.seen.woken, woken, row.state);
    } finally {
      t.cleanup();
    }
  }
});

test('refused by the channel (a card opened meanwhile): nothing else is tried', async () => {
  const t = harness({ rows: [job()] });
  try {
    t.cli.send = async () => ({ status: 'refused', reason: 'waiting' });
    assert.equal(await t.renames.request(session, 'New name'), 'defer');
    assert.deepEqual(t.seen.woken, []);
  } finally {
    t.cleanup();
  }
});

test('with no listing only the append is made: nothing is typed or woken', async () => {
  const t = harness({ rows: [job()] });
  try {
    t.cli.listFails = true;
    assert.equal(await t.renames.request(session, 'New name'), 'hold');
    assert.equal(await currentTitle(t.file), 'New name');
    assert.deepEqual([t.seen.typed, t.seen.woken], [[], []]);
  } finally {
    t.cleanup();
  }
});

test('in an untrusted workspace the CLI is not run; another window holding the session makes this one wait', async () => {
  const untrusted = harness({ rows: [job()], ready: false });
  const held = harness({ rows: [job()] });
  try {
    assert.equal(await untrusted.renames.request(session, 'New name'), 'defer');
    assert.deepEqual(untrusted.seen.typed, []);
    held.cli.held = true;
    assert.equal(await held.renames.request(session, 'New name'), 'busy');
    assert.deepEqual(held.seen.typed, []);
    held.cli.held = false;
    await held.poll();
    assert.deepEqual(held.seen.typed, ['/rename New name']);
  } finally {
    untrusted.cleanup();
    held.cleanup();
  }
});

test('a session that is gone, with no file and no row, is forgotten and said to be gone', async () => {
  const t = harness({ title: null });
  try {
    assert.equal(await t.renames.request(session, 'New name'), 'gone');
    assert.deepEqual(t.renames.pending(), []);
    assert.equal(fs.existsSync(t.file), false);
  } finally {
    t.cleanup();
  }
});

test('writeTitle does not follow a link and creates nothing', { skip: process.platform === 'win32' }, async () => {
  const dir = scratch();
  try {
    const real = path.join(dir, 'real');
    fs.writeFileSync(real, 'x\n');
    fs.symlinkSync(real, path.join(dir, 'link'));
    await assert.rejects(writeTitle(path.join(dir, 'link'), SID, 'n'));
    await assert.rejects(writeTitle(path.join(dir, 'missing'), SID, 'n'));
    assert.equal(fs.readFileSync(real, 'utf8'), 'x\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
