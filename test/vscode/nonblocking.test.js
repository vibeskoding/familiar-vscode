'use strict';
// Owner rule "non-blocking" (wave 3): chat never freezes or waits on the CLI, the disk or a spawn. Evidence of the audit:
// .cache/20261222_chat-panel/reviews/nonblocking-audit.md (findings B1 to B15). Three groups:
//   NB-1x  the host keeps answering the page while the CLI hangs (listing, attach, send) - passes today at the panel seam;
//   NB-2x  the channel itself: the delivery state shows, a send ends within a bound, Stop is written at once while the CLI hangs
//          (B1 and B2; fix/attach-brief is in the head tested, so these run);
//   NB-3x  a source scan like no-inject's S1 to S3: no sync child_process anywhere, and sync fs only where listed with a reason; a
//          ratchet, so a new sync call on the chat path fails; B3 is checked by behaviour; B4 and B5 are skipped until fixed.
// No real CLI, no real ~/.claude: fakes only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const { setup, sid, DOCS } = require('./panel-fixture');
const { InputChannel } = require('../../src/core/input-channel');
const frames = require('../../src/core/input-frames');

test.after(cleanup);

/** Longest time the host may take to answer the page or write a key while the CLI hangs (the user must never feel it). */
const RESPONSIVE_MS = 250;
const SID = sid(1);

/** An input channel whose CLI work (`send`, `agentRow`, `commands`) hangs until `release()` runs. */
function hangingInput() {
  const calls = { send: [], stop: [], poll: 0 };
  const gates = [];
  const hang = () => new Promise((resolve) => gates.push(resolve));
  const input = {
    available: true, calls, tracking: false,
    release: () => gates.splice(0).forEach((resolve) => resolve(undefined)),
    agentRow: async () => { await hang(); return undefined; },
    records: async () => [],
    commands: async () => { await hang(); return undefined; },
    send: async (sessionId, text, options) => { calls.send.push([sessionId, text, options && options.clientId]); await hang(); return { status: 'sent' }; },
    stop: async (sessionId) => { calls.stop.push(sessionId); return 'stopped'; },
    retry: async () => ({ status: 'sent' }),
    pressMode: async () => 'sent',
    reveal: async () => 'shown',
    sendNow: async () => ({ status: 'sent' }),
    takeBack: async () => ({ status: 'nothing' }),
    rewind: async () => 'shown',
    addDir: async () => ({ status: 'sent' }),
    poll: async () => { calls.poll += 1; },
  };
  return input;
}

async function openHung() {
  const input = hangingInput();
  const t = setup({ input });
  const panel = await t.open(1);
  return { t, input, panel };
}

const within = async (what, predicate) => {
  const started = Date.now();
  await waitFor(predicate, what, RESPONSIVE_MS * 8);
  return Date.now() - started;
};

test('NB-10 a send that hangs in the CLI does not stop the host answering the page: the mention list, the next send and Stop all go through', async () => {
  const { t, input, panel } = await openHung();
  try {
    t.fake.vscode.workspace.findFiles = async () => [];
    panel.send({ v: 1, type: 'composer.send', text: 'first', clientId: 'c1', attachments: [] });
    await waitFor(() => input.calls.send.length === 1, 'the first send reaches the channel');
    panel.send({ v: 1, type: 'composer.mention', seq: 1, query: 'a' });
    const mention = await within('a mention answer while the first send hangs', () => panel.got('composer.mentions').length > 0);
    panel.send({ v: 1, type: 'composer.send', text: 'second', clientId: 'c2', attachments: [] });
    const second = await within('the second send reaches the channel while the first hangs', () => input.calls.send.length === 2);
    panel.send({ v: 1, type: 'composer.stop' });
    const stop = await within('Stop reaches the channel while a send hangs', () => input.calls.stop.length === 1);
    assert.ok(Math.max(mention, second, stop) < RESPONSIVE_MS * 8, `host answers (mention ${mention} ms, second send ${second} ms, stop ${stop} ms)`);
    assert.deepEqual(input.calls.send.map((c) => c[2]), ['c1', 'c2'], 'both messages, in the order typed');
  } finally {
    input.release();
    t.cleanup();
  }
});

test('NB-11 while the CLI listing hangs, a page that reloads still gets the messages the host has not finished sending', async () => {
  const { t, input, panel } = await openHung();
  try {
    panel.send({ v: 1, type: 'composer.send', text: 'pending one', clientId: 'c1', attachments: [] });
    await waitFor(() => input.calls.send.length === 1, 'the send');
    panel.send({ v: 1, type: 'ready' });
    await within('the messages the host still holds', () => panel.got('input.pending').some((m) => m.items.some((i) => i.clientId === 'c1')));
  } finally {
    input.release();
    t.cleanup();
  }
});

// N1 is new in wave 3 QA (not in the audit): `refresh` awaits agentRow and records before it posts `composer.session`
// (src/vscode/panel-composer.js:203-234). The page starts with live:false and Send disabled (media/panel/composer.js:174), so with a hung
// CLI listing (30 s spawn timeout) the box takes typing but Send stays off until the listing times out. Kept as `todo`: it runs and
// reports, and does not fail the suite, until the host posts a first footer state without waiting for the CLI.
test('NB-12 N1: with the CLI listing hung, the page still gets its footer state (and so an enabled Send) within 250 ms of opening', { todo: 'N1: composer.session waits for the CLI listing' }, async () => {
  const { t, input, panel } = await openHung();
  try {
    await within('a first composer.session while the listing hangs', () => panel.got('composer.session').length > 0);
  } finally {
    input.release();
    t.cleanup();
  }
});

/** The real channel on fakes with real timers: a hung CLI listing, a hung attach. */
function realChannel({ hangRow = false, hangOpen = false } = {}) {
  const log = { writes: [], deliveries: [], at: [] };
  const started = Date.now();
  const gates = [];
  const hang = () => new Promise((resolve) => gates.push(resolve));
  const state = { hangRow, hangOpen };
  const terminal = {
    write(bytes) { log.writes.push(bytes); log.at.push(Date.now() - started); },
    show() {}, hide() {}, dispose() {}, isClosed: () => false,
  };
  const channel = new InputChannel({
    openTerminal: async () => { if (state.hangOpen) await hang(); return terminal; },
    probe: async () => (log.writes.length ? [{ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: state.lastText || 'hello' } }] : []),
    agentRow: async () => { if (state.hangRow) await hang(); return { jobId: 'aa000001', cwd: DOCS, state: 'working', waitingFor: undefined }; },
    onDelivery: (sessionId, clientId, deliveryState) => log.deliveries.push([clientId, deliveryState, Date.now() - started]),
  });
  return { channel, log, state, release: () => gates.splice(0).forEach((resolve) => resolve(undefined)) };
}

test('NB-20 B1: with the CLI listing hung, a send shows its Sending state within 250 ms and is never stuck without one', async () => {
  const { channel, log, release } = realChannel({ hangRow: true });
  try {
    const run = channel.send(SID, 'hello', { clientId: 'm1' });
    run.catch(() => undefined);
    await waitFor(() => log.deliveries.some(([id, state]) => id === 'm1' && state === 'sending'), 'the Sending state', RESPONSIVE_MS);
  } finally {
    release();
    channel.dispose();
  }
});

test('NB-21 B1: with the CLI listing hung, the send ends in Not sent (Retry) within 5 s, not 30 s', async () => {
  const { channel, log, release } = realChannel({ hangRow: true });
  try {
    const result = await Promise.race([channel.send(SID, 'hello', { clientId: 'm1' }), new Promise((resolve) => setTimeout(() => resolve({ status: 'timeout' }), 5000))]);
    assert.equal(result.status, 'failed');
    assert.ok(log.deliveries.some(([id, state]) => id === 'm1' && state === 'failed'));
  } finally {
    release();
    channel.dispose();
  }
});

/** Send once (the burst ends and the session's terminal is released), hang the listing, press Stop, and return how long Esc took. */
async function escDelayWithHungListing() {
  const { channel, log, state, release } = realChannel();
  try {
    await channel.send(SID, 'hello', { clientId: 'm1' });
    log.writes.length = 0;
    state.hangRow = true;
    const started = Date.now();
    channel.stop(SID).catch(() => undefined);
    await waitFor(() => log.writes.includes(frames.KEYS.escape), 'Esc written', 8000);
    return Date.now() - started;
  } finally {
    release();
    channel.dispose();
  }
}

test('NB-22 B2: Stop with the CLI listing hung still writes Esc, within the listing bound plus the settle (3 s + 1 s) and a margin', async () => {
  const ms = await escDelayWithHungListing();
  assert.ok(ms <= 5000, `Esc after ${ms} ms`);
});

// R2 is new in wave 3 QA: after a send the terminal is released with the burst, so Stop reattaches from the last known row and waits for the
// 3 s listing bound (ROW_MS) and the 1 s settle: about 4 s to Esc with a hung CLI (measured 2026-12-22, 4.0 s). The owner rule says Stop never waits.
test('NB-24 R2: Stop writes Esc within 250 ms although the CLI listing hangs, also after a send ended (keep the terminal until idle, or skip the settle for Stop)', { todo: 'R2: about 4 s today' }, async () => {
  const ms = await escDelayWithHungListing();
  assert.ok(ms <= RESPONSIVE_MS, `Esc after ${ms} ms`);
});

test('NB-23 B2: a hung attach does not hold Stop for good: it ends within the 5 s open bound (OPEN_MS) plus 2 s', async () => {
  const { channel, release } = realChannel({ hangOpen: true });
  try {
    const result = await Promise.race([channel.stop(SID), new Promise((resolve) => setTimeout(() => resolve('timeout'), 7000))]);
    assert.notEqual(result, 'timeout');
  } finally {
    release();
    channel.dispose();
  }
});

// ---------- source scan (like no-inject S1 to S3) ----------

const ROOT = path.resolve(__dirname, '..', '..');
const SYNC_PROCESS = /\b(execSync|spawnSync|execFileSync|fork)\s*\(/;
const SYNC_FS = /\b(readFileSync|writeFileSync|appendFileSync|statSync|lstatSync|fstatSync|existsSync|readdirSync|openSync|readSync|closeSync|renameSync|mkdirSync|unlinkSync|rmSync|copyFileSync|accessSync|realpathSync|isDirectorySync)\b/g;
const SYNC_FS_ONE = new RegExp(SYNC_FS.source);

function sources() {
  const out = [];
  for (const dir of ['src/core', 'src/vscode', 'src/webview', 'media/panel']) {
    for (const name of fs.readdirSync(path.join(ROOT, dir))) {
      if (name.endsWith('.js')) out.push(`${dir}/${name}`);
    }
  }
  return out.sort();
}

/** Lines of `file` without comment-only lines, with their numbers. */
function codeLines(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n').map((text, i) => ({ text, n: i + 1 })).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l.text));
}

const syncFsCounts = () => {
  const counts = {};
  for (const file of sources()) {
    const n = codeLines(file).reduce((sum, l) => sum + (l.text.match(SYNC_FS) || []).length, 0);
    if (n) counts[file] = n;
  }
  return counts;
};

/**
 * Where a sync fs call is allowed today, with the most calls and the reason. `open` = an audit finding that still needs its fix (a skipped
 * test below turns on with it); `kept` = justified. A file not listed, or more calls than listed, fails NB-30: lower the number when a
 * fix lands, never raise it without the owner's reason.
 */
const SYNC_FS_ALLOWED = {
  'src/core/hook-spool.js': { max: 22, open: 'B4', why: 'spool scan every 250 ms on the extension host, per open tab' },
  'src/vscode/panel-cards.js': { max: 7, open: 'B4', why: 'bind and cleanup of the card spool folders when a tab starts' },
  'src/core/host.js': { max: 6, open: 'B3 and B5', why: 'resolveProgram default `exists` and isDirectorySync (PATH scan before every CLI call)' },
  'src/vscode/cli.js': { max: 2, open: 'B3 and B5', why: 'claudePath existsSync and jobCwd' },
  'src/vscode/input.js': { max: 1, open: 'B5', why: 'isDirectorySync(cwd) while creating the attach terminal' },
  'src/vscode/extension.js': { max: 1, open: 'B5', why: 'passes host.isDirectorySync to the channel' },
  'src/vscode/moving.js': { max: 2, open: 'B5', why: 'folder checks of Move, user-triggered, not the send path' },
  'src/vscode/terminals.js': { max: 1, open: 'B5', why: 'cwd check before a terminal opens, user-triggered' },
  'src/core/grouping.js': { max: 2, open: 'B12', why: 'repo-root walk of the sessions tree, 60 s TTL, not the chat path' },
  'src/core/target.js': { max: 1, kept: true, why: 'injected `fsApi.statSync` of the New chat folder check; one stat on a user action [UNVERIFIED: not traced to a call site]' },
  'src/core/hook-settings.js': { max: 2, kept: true, why: 'writes the hook settings file once before a session starts' },
};

test('NB-30 no synchronous child_process call anywhere in src or media/panel (execSync, spawnSync, execFileSync, fork)', () => {
  const hits = [];
  for (const file of sources()) for (const l of codeLines(file)) if (SYNC_PROCESS.test(l.text)) hits.push(`${file}:${l.n}: ${l.text.trim()}`);
  assert.deepEqual(hits, []);
});

test('NB-31 sync fs calls exist only in the listed files and never more than listed (a ratchet; the open findings are B3, B4, B5)', () => {
  const counts = syncFsCounts();
  const problems = [];
  for (const [file, n] of Object.entries(counts)) {
    const allowed = SYNC_FS_ALLOWED[file];
    if (!allowed) problems.push(`${file}: ${n} sync fs call(s), not in the allow-list`);
    else if (n > allowed.max) problems.push(`${file}: ${n} sync fs call(s), allowed ${allowed.max} (${allowed.why})`);
  }
  assert.deepEqual(problems, []);
});

test('NB-32 the chat transcript path (tail, session, index, panel-transcript) and the page code use no sync fs at all', () => {
  const chat = sources().filter((f) => /^(src\/core\/transcript-|src\/vscode\/panel-transcript|src\/webview\/|media\/panel\/)/.test(f));
  const hits = [];
  for (const file of chat) for (const l of codeLines(file)) if (SYNC_FS_ONE.test(l.text)) hits.push(`${file}:${l.n}`);
  assert.deepEqual(hits, []);
});

test('NB-33 B3: claudePath() called 50 times touches the disk and the PATH zero times (found once in the background)', async () => {
  const { createFake, installFake } = require('./fake-vscode');
  const hook = installFake(createFake({ folders: [DOCS] }));
  const calls = [];
  const names = ['existsSync', 'statSync', 'lstatSync', 'accessSync', 'readdirSync', 'realpathSync'];
  const original = Object.fromEntries(names.map((name) => [name, fs[name]]));
  try {
    const editor = require('../../src/vscode/editor');
    for (const name of names) fs[name] = (...args) => { calls.push(name); return original[name](...args); };
    for (let i = 0; i < 50; i += 1) { try { editor.claudePath(); } catch { /* a missing CLI is fine here */ } }
  } finally {
    for (const name of names) fs[name] = original[name];
    hook.uninstall();
  }
  assert.deepEqual(calls, []);
});

test('NB-34 B5: the attach terminal and the channel take no sync stat of the session folder', { skip: 'B5 (nonblocking-audit.md): input.js and extension.js use host.isDirectorySync; not fixed on any branch seen' }, () => {
  const left = ['src/vscode/input.js', 'src/vscode/extension.js', 'src/vscode/cli.js'].flatMap((file) => codeLines(file).filter((l) => /isDirectorySync/.test(l.text)).map((l) => `${file}:${l.n}`));
  assert.deepEqual(left, []);
});

test('NB-35 B4: the hook spool and the card spool poll with async fs only', { skip: 'B4 (nonblocking-audit.md): hook-spool.js scans with readdirSync and statSync every 250 ms; not fixed on any branch seen' }, () => {
  const left = ['src/core/hook-spool.js', 'src/vscode/panel-cards.js'].flatMap((file) => codeLines(file).filter((l) => /Sync\b/.test(l.text)).map((l) => `${file}:${l.n}`));
  assert.deepEqual(left, []);
});
