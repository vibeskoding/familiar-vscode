'use strict';
// Rename in every state (vscode/renaming.js): which route each state takes, what is typed or appended, and that a name that cannot be applied yet is
// shown, survives a reload and is applied once by itself. Synthetic rows, transcripts under .cache; no CLI and nothing of the real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SessionRenames, routeOf, writeTitle, currentTitle, nameIsAuto } = require('../../src/vscode/renaming');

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
function harness({ rows = [], store = new Map(), dir = scratch(), title = 'Old', ready = true, tabs = [], auto = new Set() } = {}) {
  const file = path.join(dir, `${SID}.jsonl`);
  if (title !== null && !fs.existsSync(file)) fs.writeFileSync(file, `${JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: SID })}\n`);
  const seen = { typed: [], woken: [], applied: [], replaced: [], failed: [] };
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
    tabTitles: () => tabs,
    replaced: (name) => seen.replaced.push(name),
    autoNamed: async (id) => auto.has(id),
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

test('a job that ended while its rename waited is not started again: the title is appended, the name stays shown, and it is typed once the job runs', async () => {
  const queued = async () => ({ status: 'queued' });
  for (const [name, row, send] of [['behind a card', job(card), undefined], ['typed but not taken yet', job({ state: 'working', status: 'busy' }), queued]]) {
    const rows = [row];
    const t = harness({ rows });
    try {
      const typed = t.cli.send;
      if (send) t.cli.send = send;
      await t.renames.request(session, 'New name');
      t.seen.typed.length = 0;
      Object.assign(rows[0], { pid: undefined, status: undefined, waitingFor: undefined, state: 'stopped' });
      await t.poll();
      rows[0].state = 'done';
      await t.poll();
      assert.deepEqual([t.seen.woken, t.seen.typed], [[], []], name);
      assert.equal(await currentTitle(t.file), 'New name', name);
      assert.equal(titleRecords(t.file).length, 3, `${name}: written once`);
      assert.equal(t.renames.overlay(t.listing())[0].name, 'New name', name);
      t.cli.send = typed;
      Object.assign(rows[0], { pid: 4242, status: 'idle' });
      await t.poll();
      assert.deepEqual([t.seen.typed, t.renames.pending()], [['/rename New name'], []], name);
    } finally {
      t.cleanup();
    }
  }
});

test('a wake that fails drops the name: one error, the old name back, and nothing is tried again', async () => {
  const rows = [stopped({ state: 'stopped' })];
  const t = harness({ rows });
  try {
    t.cli.wake = async () => { throw new Error('the folder no longer exists'); };
    await assert.rejects(t.renames.request(session, 'New name'), /no longer exists/);
    assert.deepEqual(t.renames.pending(), []);
    assert.equal(t.renames.overlay(t.listing())[0].name, 'Old');
    for (const state of ['done', 'stopped']) {
      rows[0].state = state;
      await t.poll();
    }
    assert.deepEqual([t.seen.woken, t.seen.failed], [['New name'], []]);

    // Woken only at a later try: the error is told once, there.
    t.cli.wake = async () => false;
    await t.renames.request(session, 'New name');
    t.cli.wake = async () => { throw new Error('the folder no longer exists'); };
    for (const state of ['done', 'stopped', 'done']) {
      rows[0].state = state;
      await t.poll();
    }
    assert.equal(t.seen.failed.length, 1);
    assert.deepEqual(t.renames.pending(), []);
  } finally {
    t.cleanup();
  }
});

test('the session is free again as soon as the CLI has the name, and the wait for it to show reads few listings', async () => {
  const t = harness({ rows: [job()] });
  try {
    let holding = 0;
    let listings = 0;
    const lockedWhile = [];
    const { rows, sleep } = t.renames.deps;
    Object.assign(t.renames.deps, {
      lock: async () => { holding += 1; return () => { holding -= 1; }; },
      rows: (id) => { listings += 1; return rows(id); },
      sleep: (ms) => { lockedWhile.push(holding); return sleep(ms); },
    });
    t.cli.send = async () => ({ status: 'sent' });
    assert.equal(await t.renames.request(session, 'New name'), 'pending');
    assert.ok(lockedWhile.length > 0 && lockedWhile.every((n) => n === 0), 'no wait under the lock');
    assert.ok(listings <= 11, `${listings} listings in 20 s`);
    assert.equal(holding, 0);
  } finally {
    t.cleanup();
  }
});

test('a name the CLI was given is not given again by another window until it had its time to show', async () => {
  for (const [name, row] of [['typed', job()], ['woken', stopped({ state: 'stopped' })]]) {
    const first = harness({ rows: [row] });
    const other = harness({ rows: first.rows, store: first.store, dir: first.dir });
    try {
      let meanwhile;
      first.cli.send = async () => ({ status: 'sent' });
      first.cli.wake = async () => true;
      const { sleep } = first.renames.deps;
      first.renames.deps.sleep = async (ms) => {
        meanwhile = meanwhile || [await other.renames.apply(SID), await other.poll()];
        return sleep(ms);
      };
      assert.equal(await first.renames.request(session, 'New name'), 'pending', name);
      assert.equal(meanwhile[0], 'pending', name);
      assert.deepEqual([other.seen.typed, other.seen.woken], [[], []], name);
      other.renames.now = () => 20000;
      await other.poll();
      assert.equal(other.seen.typed.length + other.seen.woken.length, 1, `${name}: tried once more after its time`);
      assert.deepEqual(first.renames.pending(), []);
    } finally {
      first.cleanup();
    }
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
    assert.deepEqual([t.seen.applied, t.seen.replaced], [[], ['New name']], 'it is not said to be renamed');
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

test('an idle job with a live terminal on the same session is not woken when typing fails; the listing is read again for it', async () => {
  for (const [name, arrives] of [['there from the start', false], ['opened while typing', true]]) {
    const rows = [job()];
    if (!arrives) rows.push(terminal());
    const t = harness({ rows });
    try {
      t.cli.send = async () => { if (arrives) rows.push(terminal()); return { status: 'failed', wrote: false }; };
      assert.equal(await t.renames.request(session, 'New name'), 'defer', name);
      assert.deepEqual(t.seen.woken, [], name);
    } finally {
      t.cleanup();
    }
  }
});

test('a second rename saved while the first one is checked or written is neither dropped nor overwritten', async () => {
  // The second lands inside the first one's work: while its /rename is typed, and before its `written` mark is saved.
  for (const [name, row] of [['typed', job()], ['held', terminal()]]) {
    const rows = [row];
    const t = harness({ rows });
    let second;
    const ask = () => { second = second || t.renames.request({ ...session, name: 'First' }, 'Second'); return second; };
    try {
      if (name === 'typed') {
        t.cli.send = async (line) => {
          if (line === '/rename First') await ask();
          rows[0].name = line.slice('/rename '.length);
          return { status: 'sent' };
        };
        assert.equal(await t.renames.request(session, 'First'), 'replaced', 'the first one is not said to be renamed');
        assert.deepEqual(t.seen.typed, ['/rename First', '/rename Second'], name);
      } else {
        const write = t.renames.write.bind(t.renames);
        t.renames.write = async (...args) => {
          const written = await write(...args);
          if (args[2].name === 'First') await ask();
          return written;
        };
        await t.renames.request(session, 'First');
        assert.equal(t.renames.get(SID).name, 'Second', name);
        assert.equal(await currentTitle(t.file), 'Second', name);
      }
      await second;
    } finally {
      t.cleanup();
    }
  }
});

test('a rename made elsewhere back to an earlier name, or too far back to be read, wins because the listing shows it', async () => {
  const bulk = `${JSON.stringify({ type: 'user', text: 'x'.repeat(300000) })}\n`;
  for (const [name, theirs, after] of [['back to an earlier name', 'Older', ''], ['further back than the title is read', 'Theirs', bulk]]) {
    const rows = [job(card)];
    const t = harness({ rows, title: 'Older' });
    try {
      fs.appendFileSync(t.file, `${JSON.stringify({ type: 'custom-title', customTitle: 'Old', sessionId: SID })}\n`);
      await t.renames.request({ ...session, name: 'Older' }, 'New name');
      fs.appendFileSync(t.file, `${JSON.stringify({ type: 'custom-title', customTitle: theirs, sessionId: SID })}\n${after}`);
      Object.assign(rows[0], { name: theirs, status: 'idle', waitingFor: undefined });
      await t.poll();
      assert.deepEqual(t.seen.typed, [], name);
      assert.deepEqual(t.renames.pending(), [], name);
    } finally {
      t.cleanup();
    }
  }
});

test('while a live process is in the middle of a line nothing is appended; it is appended once the line is closed', async () => {
  const t = harness({ rows: [terminal()] });
  try {
    fs.appendFileSync(t.file, '{"type":"assist');
    const before = fs.readFileSync(t.file, 'utf8');
    assert.equal(await t.renames.request(session, 'New name'), 'hold');
    await t.poll();
    assert.equal(fs.readFileSync(t.file, 'utf8'), before);
    fs.appendFileSync(t.file, 'ant"}\n');
    await t.poll();
    assert.equal(lines(t.file).at(-3).type, 'assistant', 'the record is whole');
    assert.equal(await currentTitle(t.file), 'New name');
  } finally {
    t.cleanup();
  }
});

test('a session a chat tab is titled after keeps its listed name, so the tab is still found', async () => {
  const tabs = ['Old'];
  const t = harness({ rows: [job(card)], tabs });
  try {
    await t.renames.request(session, 'New name');
    assert.equal(t.renames.overlay(t.listing())[0].name, 'Old');
    tabs.length = 0;
    assert.equal(t.renames.overlay(t.listing())[0].name, 'New name');
  } finally {
    t.cleanup();
  }
});

// A read-only file does not stop root.
test('a name that cannot be written is reported and no longer shown', { skip: process.getuid?.() === 0 }, async () => {
  for (const rows of [[], [terminal()]]) {
    const t = harness({ rows });
    try {
      fs.chmodSync(t.file, 0o444);
      await assert.rejects(t.renames.request(session, 'New name'), /EACCES|EPERM/);
      assert.deepEqual(t.renames.pending(), []);
      assert.equal(t.renames.overlay([job()])[0].name, 'Old');
    } finally {
      fs.chmodSync(t.file, 0o644);
      t.cleanup();
    }
  }
});

test('a second rename asked while the listing still lags behind the applied first one is not dropped when the listing catches up', async () => {
  const rows = [job()];
  const t = harness({ rows });
  try {
    t.cli.send = async () => ({ status: 'sent' });
    fs.appendFileSync(t.file, `${JSON.stringify({ type: 'custom-title', customTitle: 'First', sessionId: SID })}\n`);
    Object.assign(rows[0], card);
    assert.equal(await t.renames.request({ ...session, name: 'Old' }, 'Second'), 'defer');
    rows[0].name = 'First';
    await t.poll();
    assert.deepEqual(t.renames.pending(), [SID]);
    assert.deepEqual(t.seen.replaced, []);
  } finally {
    t.cleanup();
  }
});

test('a rename made in a terminal that ended unseen, too far back for the end of the file, is not overwritten', async () => {
  const rows = [terminal()];
  const t = harness({ rows });
  try {
    await t.renames.request(session, 'New name');
    const bulk = JSON.stringify({ type: 'user', text: 'x'.repeat(300000) });
    fs.appendFileSync(t.file, `${JSON.stringify({ type: 'custom-title', customTitle: 'Theirs', sessionId: SID })}\n${bulk}\n`);
    rows.length = 0;
    const before = fs.statSync(t.file).size;
    await t.poll();
    assert.equal(fs.statSync(t.file).size, before);
    assert.deepEqual([t.renames.pending(), t.seen.replaced], [[], ['New name']]);
  } finally {
    t.cleanup();
  }
});

test('a name the CLI gives a new job itself does not cancel the pending rename', async () => {
  const rows = [job({ ...card, name: 'paint the kitchen wall' })];
  const t = harness({ rows, title: null, auto: new Set(['ab12cd01']) });
  try {
    fs.writeFileSync(t.file, '');
    assert.equal(await t.renames.request({ ...session, name: 'paint the kitchen wall' }, 'New name'), 'defer');
    rows[0].name = 'Kitchen wall colour';
    await t.poll();
    assert.deepEqual(t.renames.pending(), [SID]);
    Object.assign(rows[0], { status: 'idle', waitingFor: undefined });
    await t.poll();
    assert.deepEqual(t.seen.typed, ['/rename New name']);
  } finally {
    t.cleanup();
  }
});

test('nameIsAuto reads the job state file: only the CLI\'s own naming counts', async () => {
  const dir = scratch();
  try {
    for (const [id, state, auto] of [['ab12cd01', { nameSource: 'auto' }, true], ['ab12cd02', { nameSource: 'user' }, false], ['ab12cd03', {}, false]]) {
      fs.mkdirSync(path.join(dir, 'jobs', id), { recursive: true });
      fs.writeFileSync(path.join(dir, 'jobs', id, 'state.json'), JSON.stringify(state));
      assert.equal(await nameIsAuto(dir, id), auto, id);
    }
    assert.equal(await nameIsAuto(dir, 'ffffffff'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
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
