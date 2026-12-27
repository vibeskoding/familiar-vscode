'use strict';
// The one rule of src/core/decided-calls.js, against a model of the CLI: an open request is NEVER settled. Equal calls run in series, in parallel or
// mixed, on the main thread and in two sub-agents; another hook, the card or the terminal decides each, or nobody does; records become readable with the
// delays measured in docs/chat-panel/spikes/decided-elsewhere.md. Seeded, so a failure names the seed that repeats it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { HookAsked } = require('../../src/core/hook-asked');
const { DecidedCalls, shellText } = require('../../src/core/decided-calls');

test.after(h.cleanup);

const SID = '11111111-1111-4111-8111-111111111111';
const START = 1798245300000;
const PID = 4242;
const COMMAND = 'npm test';
const SEEDS = 400;
const NEVER = Infinity;

/** mulberry32: a small seeded generator. */
function random(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  return { int, chance: (p) => next() < p, pick: (list) => list[int(0, list.length - 1)] };
}

/** The calls of one thread: when each was made, asked, decided and over. Times in ms after START. */
function plan(rnd, { shape, thread, deciders }) {
  const calls = [];
  let clock = rnd.int(0, 1500);
  let batch = 0;
  for (let n = rnd.int(1, 5); n > 0; n -= 1) {
    const parallel = calls.length > 0 && (shape === 'parallel' || (shape === 'mixed' && rnd.chance(0.5)));
    const before = calls[calls.length - 1];
    if (!parallel && before) {
      const over = Math.max(...calls.map((c) => c.ended));
      if (over === NEVER) break;
      clock = over + rnd.int(30, 1500);
      batch += 1;
    }
    const made = parallel ? before.made + rnd.int(0, 60) : clock;
    const asked = (parallel ? Math.max(made, before.asked) : made) + rnd.int(20, parallel ? 700 : 150);
    const by = rnd.pick(deciders);
    const wait = { hook: () => rnd.int(3, 900), card: () => rnd.int(900, 3000), terminal: () => rnd.int(400, 4000), nobody: () => NEVER }[by]();
    const decided = asked + wait;
    const refused = rnd.chance(0.15);
    calls.push({ id: `${thread}-${calls.length}`, thread, batch, made, asked, by, refused, decided, ended: decided + (refused ? 1 : rnd.pick([rnd.int(5, 300), rnd.int(1000, 9000)])) });
  }
  return calls;
}

/** The records of a thread as `{ at, record }`: when each can be read. Records of calls keep their order; a batch may be written only when its first call is over. */
function records(rnd, calls, side) {
  const out = [];
  const stamp = (ms) => new Date(START + ms).toISOString();
  const message = (type, role, content, ms) => ({ type, isSidechain: side, timestamp: stamp(ms), message: { role, content: [content] } });
  let last = 0;
  const lateBatches = new Set(calls.map((c) => c.batch).filter(() => rnd.chance(0.3)));
  for (const c of calls) {
    const batch = calls.filter((o) => o.batch === c.batch);
    const lag = c.made + rnd.int(100, 590);
    last = Math.max(last, batch.length > 1 && lateBatches.has(c.batch) ? Math.max(lag, batch[0].ended) : lag);
    c.written = last;
    out.push({ at: last, record: message('assistant', 'assistant', { type: 'tool_use', id: c.id, name: 'Bash', input: c.input }, c.made) });
  }
  for (const c of calls.filter((o) => o.decided !== NEVER)) {
    const over = Math.max(c.written, c.ended + rnd.int(50, 150));
    if (!side && !c.refused) out.push({ at: c.decided + rnd.int(8, 20), record: { type: 'call-started', timestamp: stamp(c.decided), toolUseId: c.id, name: 'Bash', input: c.input } });
    if (c.by !== 'terminal') out.push({ at: side ? over : Math.max(c.written, c.decided + rnd.int(100, 260)), record: { type: 'attachment', timestamp: stamp(c.decided), attachment: { type: 'hook_permission_decision', decision: c.refused ? 'deny' : 'allow', toolUseID: c.id, hookEvent: 'PermissionRequest' } } });
    out.push({ at: over, record: message('user', 'user', { type: 'tool_result', tool_use_id: c.id, content: 'x' }, c.ended) });
  }
  return out;
}

/** Run one seed; resolves `{ wrong, settled, decided }`: the open requests that were settled, and how many decided ones were. */
async function run(seed, options = {}) {
  const rnd = random(seed);
  const { shape = rnd.pick(['serial', 'parallel', 'mixed']), threads = rnd.pick([['main'], ['ag1'], ['main', 'ag1'], ['ag1', 'ag2']]), deciders = ['hook', 'hook', 'card', 'terminal', 'nobody'] } = options;
  const dir = h.tempDir('test-fuzz-');
  const main = path.join(dir, `${SID}.jsonl`);
  const fileOf = (thread) => (thread === 'main' ? main : path.join(dir, SID, 'subagents', `agent-${thread}.jsonl`));
  h.writeJsonl(main, []);
  let now = 0;
  const events = [];
  const calls = [];
  for (const thread of threads) {
    h.writeJsonl(fileOf(thread), []);
    const own = plan(rnd, { shape, thread, deciders });
    for (const c of own) c.input = { command: COMMAND, description: threads.length > 1 && rnd.chance(0.5) ? `Run ${thread}` : 'Run' };
    calls.push(...own);
    for (const { at, record } of records(rnd, own, thread !== 'main')) events.push({ at, run: () => fs.appendFileSync(fileOf(thread), `${JSON.stringify(record)}\n`) });
  }
  const asked = new HookAsked({ now: () => START + now });
  const shells = () => calls.filter((c) => !c.refused && c.decided <= now && now < c.ended)
    .map((c) => ` ${PID} 00:${String(Math.floor((now - c.decided) / 1000)).padStart(2, '0')} zsh -c ${shellText(COMMAND)}< /dev/null\n`).join('');
  const decided = new DecidedCalls({ configDir: dir, asked, locate: async () => main, files: { filesOf: async () => [{ pid: PID }] }, run: async () => shells(), now: () => START + now });
  const watched = new Map();
  let serial = 0;
  for (const call of calls) {
    // Our hook starts up to 250 ms after the CLI asked; a session with two of them asks twice.
    const since = call.asked + rnd.int(1, 250);
    for (const start of rnd.chance(0.25) ? [since, since + rnd.int(0, 100)] : [since]) {
      const id = `${START + start}000000-${serial += 1}`;
      const request = { sessionId: SID, toolName: 'Bash', toolInput: call.input, agentId: call.thread === 'main' ? undefined : call.thread };
      const seen = start + rnd.int(1, 40);
      events.push({ at: seen, run: () => { asked.asked(id, request); watched.set(id, { call, request }); } });
      if (call.by === 'card') events.push({ at: Math.max(seen, call.decided) + rnd.int(0, 250), run: () => { asked.ended(id, 'decided'); watched.delete(id); } });
    }
  }
  const wrong = [];
  const settled = new Set();
  const look = async () => {
    for (const [id, { call, request }] of [...watched]) {
      const found = await decided.look(id, request);
      if (!found.by) continue;
      if (!(call.decided <= now)) wrong.push(`seed ${seed}: at ${now} ${JSON.stringify(found)} for ${JSON.stringify(call)} of ${JSON.stringify(calls)}`);
      settled.add(call.id);
      asked.settle(id, found.callId);
      watched.delete(id);
    }
  };
  // A look after every change, at the moments a change can mislead, and once at the end.
  for (const event of events.sort((a, b) => a.at - b.at)) {
    now = event.at;
    event.run();
    if (rnd.chance(0.8)) await look();
    now += rnd.int(0, 3);
  }
  now += 60000;
  await look();
  return { wrong, settled: settled.size, decided: calls.filter((c) => c.decided !== NEVER && c.by !== 'card').length };
}

test(`FUZZ: no open request is ever settled (${SEEDS} seeds: series, parallel and mixed; hook, card, terminal, nobody)`, async () => {
  let settled = 0;
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const result = await run(seed);
    assert.deepEqual(result.wrong, []);
    settled += result.settled;
  }
  assert.ok(settled > SEEDS / 2, `the rule still settles: ${settled}`);
});

test('FUZZ: a command that is repeated in series is settled each time, unless it was over before our hook had started', async () => {
  let settled = 0;
  let decided = 0;
  for (let seed = 1; seed <= 100; seed += 1) {
    const result = await run(seed, { shape: 'serial', threads: ['main'], deciders: ['hook', 'terminal'] });
    assert.deepEqual(result.wrong, []);
    settled += result.settled;
    decided += result.decided;
  }
  assert.ok(settled >= decided * 0.9, `${settled} of ${decided}`);
});
