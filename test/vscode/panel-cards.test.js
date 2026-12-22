'use strict';
// The card host (src/vscode/panel-cards.js) against a real spool folder under <repo>/.cache: the hook is played by these tests (they write
// the request file the hook writes and consume the decision the way the hook does), so every race of FC-CRD-09 is driven deterministically.
// Timers are a fake: nothing here waits for a clock.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake } = require('./fake-vscode');
const h = require('../core/helpers');
const hook = require('../../src/core/hook-protocol');
const cardProtocol = require('../../src/core/card-protocol');

const fake = installFake(createFake({}));
const { PanelCards, SEND_TIMEOUT_MS, GONE_GRACE_MS } = require('../../src/vscode/panel-cards');
const { Router } = require('../../src/vscode/panel-router');

const sims = [];
test.after(() => {
  for (const sim of sims) sim.cards.dispose();
  fake.uninstall();
  h.cleanup();
});

const SID = '11111111-1111-4111-8111-111111111111';
const OTHER_SID = '22222222-2222-4222-8222-222222222222';
const CWD = path.resolve('/work/docs-sweep');
let counter = 0;
// A card id starts with the hook's start time; these are a second in the past, so a later event is "after" the card.
const nextId = () => `${Date.now() - 1000}${String((counter += 1)).padStart(6, '0')}-${2000 + counter}`;

class FakeLife {
  constructor() {
    this.timers = [];
  }

  setTimeout(fn, ms) {
    const timer = { fn, ms, cleared: false, fired: false };
    this.timers.push(timer);
    return timer;
  }

  clearTimeout(timer) {
    if (timer) timer.cleared = true;
  }

  /** Run every live timer armed with `ms`. */
  fire(ms) {
    for (const timer of this.timers.filter((t) => t.ms === ms && !t.cleared && !t.fired)) {
      timer.fired = true;
      timer.fn();
    }
  }

  get live() {
    return this.timers.filter((t) => !t.cleared && !t.fired).length;
  }
}

/** Lets the asynchronous file checks that follow a spool report finish (a few turns of the event loop). */
/** Polls `condition` for up to 3 s (a background file operation has no event to wait for). */
const until = async (condition) => { const end = Date.now() + 3000; while (!condition() && Date.now() < end) await new Promise((r) => setTimeout(r, 10)); };
const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };

function setup({ storage = true, sessionId = SID, draftId } = {}) {
  const storageDir = h.tempDir('test-cards-');
  const life = new FakeLife();
  const posted = [];
  const events = [];
  const listeners = [];
  const entries = new Map();
  const calls = { terminal: [], plan: [], text: [] };
  const panels = {
    entries, post: (entry, message) => posted.push(message), fire: (e) => events.push(e), onEmit: (l) => { listeners.push(l); return { dispose() { listeners.splice(listeners.indexOf(l), 1); } }; },
  };
  const cards = new PanelCards({
    panels, storageDir: storage ? storageDir : undefined, hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'), life,
    openTerminal: (id) => calls.terminal.push(id), openPlan: (md) => calls.plan.push(md), openText: (text) => calls.text.push(text), spoolOptions: { scanMs: 3600000, renewMs: 3600000 },
  });
  const router = new Router();
  cards.register(router);
  const entry = { key: sessionId || `draft:${draftId}`, state: { sessionId, draftId, cwd: CWD }, disposed: false };
  entries.set(entry.key, entry);
  const sim = {
    cards, router, entry, life, posted, events, calls, storageDir, listeners,
    key: sessionId || draftId,
    /** Make the folder `sessionSettings` makes, and start listening. */
    async start() {
      const made = await cards.sessionSettings(sim.key);
      await cards.onReady(entry);
      await sim.rec.ready();
      return made;
    },
    get rec() { return cards.recs.get(entry.key); },
    get paths() { return sim.rec.spool.paths; },
    /** Write a request file as the hook does, then let the spool see it. */
    async request(toolName, toolInput, extra = {}) {
      const id = extra.id || nextId();
      fs.writeFileSync(sim.paths.req(id), JSON.stringify({ session_id: extra.session || SID, cwd: CWD, permission_mode: 'default', tool_name: toolName, tool_input: toolInput }));
      await sim.rec.spool.scan();
      return id;
    },
    /** The hook takes the decision (if any), removes the request and logs how it ended. */
    async consume(id, reason = 'decided') {
      for (const file of [sim.paths.req(id), reason === 'decided' ? sim.paths.dec(id) : '']) if (file) fs.rmSync(file, { force: true });
      fs.appendFileSync(sim.paths.events, `${JSON.stringify({ v: 1, t: 1766000000000000000, id, pid: 1, ev: 'PermissionRequest', what: 'end', reason })}\n`);
      await sim.rec.spool.scan();
      await settle();
    },
    async event(ev, extra = {}) {
      fs.appendFileSync(sim.paths.events, `${JSON.stringify({ v: 1, t: Date.now() * 1e6 + 999999, id: '-', pid: 1, ev, what: 'state', session: SID, ...extra })}\n`);
      await sim.rec.spool.scan();
      await settle();
    },
    async send(type, payload) {
      const result = await router.dispatch(entry, { v: 1, type, ...payload });
      await settle();
      return result;
    },
    /** The last card message for `id`. */
    last(id) {
      const found = posted.filter((m) => m.type === 'card.upsert' && m.card.id === id);
      return found.length ? found[found.length - 1].card : undefined;
    },
    dec(id) {
      return fs.existsSync(sim.paths.dec(id)) ? JSON.parse(fs.readFileSync(sim.paths.dec(id), 'utf8')).hookSpecificOutput.decision : undefined;
    },
    cancelled: (id) => fs.existsSync(sim.paths.cancel(id)),
    dispose() { cards.dispose(); },
  };
  sims.push(sim);
  return sim;
}

test('sessionSettings: writes Familiar\'s own file with the spool and the hook, returns the CLI arguments, and touches nothing else', async () => {
  const sim = setup();
  const made = await sim.cards.sessionSettings(sim.key);
  assert.deepEqual(made.args, ['--settings', made.file]);
  assert.ok(made.file.startsWith(sim.storageDir), 'inside the extension storage');
  const settings = JSON.parse(fs.readFileSync(made.file, 'utf8'));
  assert.equal(settings.env.FAMILIAR_SPOOL, made.spoolDir);
  assert.ok(settings.hooks.PermissionRequest[0].hooks[0].args[0].endsWith(path.join('media', 'hook', process.platform === 'win32' ? 'familiar-hook.js' : 'familiar-hook.sh')));
  assert.ok(fs.statSync(made.spoolDir).isDirectory());
  assert.deepEqual(fs.readdirSync(sim.storageDir), ['hook'], 'one folder in the storage');
  for (const bad of ['', '../x', 'a/b', 'a.b', undefined]) await assert.rejects(() => sim.cards.sessionSettings(bad), /key/, String(bad));
  sim.dispose();
});

test('sessionSettings: with no storage folder the cards are off and the call says so', async () => {
  const sim = setup({ storage: false });
  await assert.rejects(() => sim.cards.sessionSettings(SID), /not available/);
  await sim.cards.onReady(sim.entry);
  assert.equal(sim.posted[0].notice, 'terminal');
  sim.dispose();
});

test('a session without a spool folder says "approvals appear in the terminal" and never waits for a hook', async () => {
  const sim = setup();
  await sim.cards.onReady(sim.entry);
  assert.deepEqual(sim.posted.map((m) => m.type), ['card.init']);
  assert.equal(sim.posted[0].notice, 'terminal');
  assert.equal(sim.rec.spool, undefined, 'no lease is ever written');
  sim.dispose();
});

test('a session started with the settings gets its spool: notice none, lease fresh; a draft is found by its draft id', async () => {
  for (const options of [{}, { sessionId: undefined, draftId: 'n1abc' }]) {
    const sim = setup(options);
    await sim.start();
    assert.equal(sim.posted[0].notice, 'none');
    assert.ok(Number(fs.readFileSync(sim.paths.lease, 'utf8')) > Date.now() / 1000);
    sim.dispose();
  }
});

test('the spool starts when the folder appears after the tab (a session started later)', async () => {
  const sim = setup();
  await sim.cards.onReady(sim.entry);
  assert.equal(sim.rec.spool, undefined);
  await sim.cards.sessionSettings(sim.key);
  assert.ok(sim.rec.spool, 'sessionSettings refreshes the open tab');
  assert.equal(sim.posted.at(-1).type, 'card.notice');
  assert.equal(sim.posted.at(-1).notice, 'none');
  sim.dispose();
});

test('adopt: a draft tab that became a session keeps its spool and record; after a reload the link finds the folder; a bad link finds nothing', async () => {
  const sim = setup({ sessionId: null, draftId: 'nabc1' });
  await sim.start();
  const spool = sim.rec.spool;
  const draftKey = sim.entry.key;
  sim.entry.key = SID;
  sim.entry.state = { sessionId: SID, cwd: CWD };
  sim.cards.adopt(sim.entry, draftKey, 'nabc1');
  await settle();
  assert.equal(sim.cards.recs.has(draftKey), false);
  assert.equal(sim.cards.recs.get(SID).spool, spool, 'the same spool goes on, no second reader of the folder');
  await until(() => fs.existsSync(path.join(sim.cards.bindRoot, SID)) && fs.readFileSync(path.join(sim.cards.bindRoot, SID), 'utf8') === 'nabc1');
  assert.equal(fs.readFileSync(path.join(sim.cards.bindRoot, SID), 'utf8'), 'nabc1');
  const id = await sim.request('Bash', { command: 'ls' });
  assert.equal(sim.last(id).state, 'pending', 'a request after the switch is drawn');
  const reloaded = new PanelCards({ panels: sim.cards.panels, storageDir: sim.storageDir, hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'), life: sim.life });
  assert.equal(await reloaded.spoolDirOf({ state: { sessionId: SID } }), path.join(sim.cards.spoolRoot, 'nabc1'));
  assert.equal(await reloaded.spoolDirOf({ state: { sessionId: OTHER_SID } }), undefined, 'a session with no link has no folder');
  fs.writeFileSync(path.join(sim.cards.bindRoot, OTHER_SID), '../../etc');
  assert.equal(await reloaded.boundKey(OTHER_SID), undefined, 'a link that is not a plain key is ignored');
  assert.equal(await reloaded.boundKey('../x'), undefined);
  assert.equal(await reloaded.boundKey(undefined), undefined);
  sim.dispose();
});

test('adopt: with no storage nothing is written and the tab is not harmed', async () => {
  const sim = setup({ storage: false, sessionId: null, draftId: 'nabc2' });
  sim.entry.state = { sessionId: SID };
  assert.doesNotThrow(() => sim.cards.adopt(sim.entry, 'draft:nabc2', 'nabc2'));
  sim.dispose();
});

test('a request becomes a pending card on the page and raises a typed event; the page never gets the request itself', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'rm -rf ../x' });
  const card = sim.last(id);
  assert.equal(card.state, 'pending');
  assert.equal(card.input, 'rm -rf ../x');
  assert.deepEqual(card.risks, ['Deletes files', 'Outside the project']);
  assert.ok(!JSON.stringify(sim.posted).includes('session_id') && !JSON.stringify(card).includes(SID));
  assert.deepEqual(sim.events, [{ type: 'card.pending', sessionId: SID, id }]);
  assert.equal(sim.cancelled(id), false);
  sim.dispose();
});

test('a request that cannot be a card is cancelled at once so the terminal dialog stays: malformed, another session, too large to draw', async () => {
  const sim = setup();
  await sim.start();
  const bad = nextId();
  fs.writeFileSync(sim.paths.req(bad), '{nope');
  const foreign = await sim.request('Bash', { command: 'ls' }, { session: OTHER_SID });
  await sim.rec.spool.scan();
  await settle();
  const huge = await sim.request('Bash', { command: 'x'.repeat(hook.LIMITS.REQUEST_BYTES - 200) });
  assert.ok(sim.cancelled(bad));
  assert.ok(sim.cancelled(foreign));
  assert.equal(sim.last(foreign), undefined, 'no card for a request of another session');
  assert.ok(sim.cancelled(huge));
  assert.equal(sim.last(huge).terminalOnly, true, 'the card tells the user to use the terminal');
  sim.dispose();
});

test('Allow once: the decision is written once, the card says Sending, then Allowed once when the hook has taken it', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  await sim.send('card.answer', { id, choice: 'once' });
  assert.equal(sim.last(id).state, 'sending');
  assert.deepEqual(sim.dec(id), { behavior: 'allow' });
  assert.equal(sim.life.live, 1, 'the 10 second timer is armed');
  await sim.consume(id);
  assert.equal(sim.last(id).state, 'answered');
  assert.equal(sim.last(id).outcome, 'Allowed once');
  assert.equal(sim.life.live, 0, 'its timer is cleared');
  sim.dispose();
});

test('each kind of answer builds its own decision from the stored request', async () => {
  const sim = setup();
  await sim.start();
  const edit = await sim.request('Write', { file_path: path.join(CWD, 'a.md'), content: 'x' });
  await sim.send('card.answer', { id: edit, choice: 'session' });
  assert.deepEqual(sim.dec(edit).updatedPermissions, [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]);
  await sim.consume(edit);
  assert.equal(sim.last(edit).outcome, 'Allowed for this session');

  const cmd = await sim.request('Bash', { command: 'make' });
  await sim.send('card.answer', { id: cmd, choice: 'tell', note: 'use ninja\u202E' });
  assert.deepEqual(sim.dec(cmd), { behavior: 'deny', message: 'use ninja' });
  await sim.consume(cmd);
  assert.equal(sim.last(cmd).outcome, 'Denied with a note');

  const no = await sim.request('Bash', { command: 'make' });
  await sim.send('card.answer', { id: no, choice: 'no' });
  assert.equal(sim.dec(no).behavior, 'deny');

  const plan = await sim.request('ExitPlanMode', { plan: '1. a\n2. b' });
  await sim.send('card.answer', { id: plan, choice: 'approve' });
  assert.deepEqual(sim.dec(plan).updatedInput, { plan: '1. a\n2. b' });
  await sim.consume(plan);
  assert.equal(sim.last(plan).outcome, 'Plan approved');

  const replan = await sim.request('ExitPlanMode', { plan: 'p' });
  await sim.send('card.answer', { id: replan, choice: 'revise', note: 'smaller' });
  assert.equal(sim.dec(replan).message, 'smaller');
  await sim.consume(replan);
  assert.equal(sim.last(replan).outcome, 'Kept planning');

  const q = await sim.request('AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'Alpha' }, { label: 'Beta' }], multiSelect: false }] });
  await sim.send('card.answer', { id: q, choice: 'answer', picks: '2', others: '[""]' });
  assert.deepEqual(sim.dec(q).updatedInput.answers, { 'Which?': 'Beta' });
  await sim.consume(q);
  assert.equal(sim.last(q).outcome, 'Answered');

  const skipped = await sim.request('AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'A' }], multiSelect: false }] });
  await sim.send('card.answer', { id: skipped, choice: 'skip' });
  assert.equal(sim.dec(skipped).behavior, 'deny');
  sim.dispose();
});

test('an answer that does not fit its card is dropped and writes nothing: wrong choice for the kind, edit-freely on a command, bad picks, unknown or repeated id', async () => {
  const sim = setup();
  await sim.start();
  const cmd = await sim.request('Bash', { command: 'ls' });
  const plan = await sim.request('ExitPlanMode', { plan: 'p' });
  const q = await sim.request('AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'A' }, { label: 'B' }], multiSelect: false }] });
  const tooLarge = await sim.request('Bash', { command: 'x'.repeat(hook.LIMITS.REQUEST_BYTES - 200) });
  const attempts = [
    [cmd, { choice: 'session' }], [cmd, { choice: 'approve' }], [cmd, { choice: 'answer' }], [cmd, { choice: 'skip' }],
    [plan, { choice: 'once' }], [plan, { choice: 'no' }], [q, { choice: 'once' }], [q, { choice: 'answer' }], [q, { choice: 'answer', picks: '3', others: '[""]' }],
    [q, { choice: 'answer', picks: '0', others: '[""]' }], [q, { choice: 'answer', picks: '1', others: '[""' }], [tooLarge, { choice: 'once' }],
    [nextId(), { choice: 'once' }], ['not-an-id', { choice: 'once' }],
  ];
  for (const [id, payload] of attempts) {
    const result = await sim.send('card.answer', { id: id.length > 40 ? 'x' : id, ...payload });
    assert.ok(result.ok || result.reason, JSON.stringify(payload));
    assert.deepEqual(fs.readdirSync(sim.paths.decDir), [], `${JSON.stringify(payload)} wrote a decision`);
  }
  assert.equal(sim.last(cmd).state, 'pending');
  // The first valid answer works; a second answer to the same card is ignored.
  await sim.send('card.answer', { id: cmd, choice: 'once' });
  await sim.send('card.answer', { id: cmd, choice: 'no' });
  assert.equal(sim.dec(cmd).behavior, 'allow');
  sim.dispose();
});

test('RACE: another client wrote the decision first; our write loses, the card reads "Answered on another window" and the file is theirs', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  const theirs = hook.buildDecision('permission', {}, { choice: 'no' });
  fs.writeFileSync(sim.paths.dec(id), theirs);
  await sim.send('card.answer', { id, choice: 'once' });
  assert.equal(sim.last(id).state, 'elsewhere');
  assert.equal(sim.last(id).outcome, 'Answered on another window');
  assert.equal(fs.readFileSync(sim.paths.dec(id), 'utf8'), theirs);
  assert.equal(sim.life.live, 0);
  sim.dispose();
});

test('RACE: the user answers in the terminal while the card waits; the card reads "Answered on terminal", the wait is cancelled, a late answer is ignored', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  await sim.event('PostToolUse', { tool: 'Bash' });
  assert.equal(sim.last(id).state, 'elsewhere');
  assert.equal(sim.last(id).outcome, 'Answered on terminal');
  assert.ok(sim.cancelled(id));
  await sim.send('card.answer', { id, choice: 'once' });
  assert.deepEqual(fs.readdirSync(sim.paths.decDir), []);
  await sim.consume(id, 'cancelled');
  assert.equal(sim.last(id).state, 'elsewhere', 'the hook ending after our cancel changes nothing');
  sim.dispose();
});

test('a tool that ran for a different card or tool does not answer this one; the oldest card of that tool is the one answered', async () => {
  const sim = setup();
  await sim.start();
  const first = await sim.request('Bash', { command: 'a' });
  const second = await sim.request('Bash', { command: 'b' });
  const write = await sim.request('Write', { file_path: path.join(CWD, 'x'), content: '' });
  await sim.event('PostToolUse', { tool: 'Edit' });
  assert.deepEqual([first, second, write].map((id) => sim.last(id).state), ['pending', 'pending', 'pending']);
  await sim.event('PostToolUse', { tool: 'Bash' });
  assert.deepEqual([first, second, write].map((id) => sim.last(id).state), ['elsewhere', 'pending', 'pending']);
  await sim.event('PostToolUseFailure', { tool: 'Write' });
  assert.equal(sim.last(write).state, 'elsewhere');
  sim.dispose();
});

test('a post-tool event of the answer we sent ourselves does not turn it into "answered on terminal"', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  await sim.send('card.answer', { id, choice: 'once' });
  await sim.event('PostToolUse', { tool: 'Bash' });
  assert.equal(sim.last(id).state, 'sending');
  await sim.consume(id);
  assert.equal(sim.last(id).state, 'answered');
  sim.dispose();
});

test('the turn stopped or was interrupted: every open card expires and its wait is cancelled; a terminal-only card is left alone', async () => {
  for (const ev of ['Stop', 'Interrupt']) {
    const sim = setup();
    await sim.start();
    const a = await sim.request('Bash', { command: 'a' });
    const b = await sim.request('ExitPlanMode', { plan: 'p' });
    const term = await sim.request('Bash', { command: 'x'.repeat(hook.LIMITS.REQUEST_BYTES - 200) });
    await sim.event(ev);
    assert.deepEqual([a, b].map((id) => sim.last(id).state), ['expired', 'expired'], ev);
    assert.ok(sim.cancelled(a) && sim.cancelled(b));
    assert.equal(sim.last(a).outcome, 'Expired');
    assert.equal(sim.last(term).state, 'pending', 'it is answered in the terminal');
    sim.dispose();
  }
});

test('how the hook ended decides the line: timeout, lease and term expire; decided by someone else is "elsewhere"; our own cancel is not an expiry twice', async () => {
  const sim = setup();
  await sim.start();
  const ids = [];
  for (const reason of ['timeout', 'lease', 'term', 'decided', 'cancelled']) ids.push([reason, await sim.request('Bash', { command: reason })]);
  for (const [reason, id] of ids) await sim.consume(id, reason);
  assert.deepEqual(ids.map(([, id]) => sim.last(id).state), ['expired', 'expired', 'expired', 'elsewhere', 'expired']);
  sim.dispose();
});

test('a request file that vanishes with no end event expires after the grace period, not before', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  fs.rmSync(sim.paths.req(id));
  await sim.rec.spool.scan();
  await settle();
  assert.equal(sim.last(id).state, 'pending');
  sim.life.fire(GONE_GRACE_MS);
  assert.equal(sim.last(id).state, 'expired');
  sim.dispose();
});

test('the end event that follows a vanished request file settles the card before the grace timer would', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  await sim.consume(id, 'decided');
  assert.equal(sim.last(id).state, 'elsewhere');
  sim.life.fire(GONE_GRACE_MS);
  assert.equal(sim.last(id).state, 'elsewhere', 'a late timer changes nothing');
  sim.dispose();
});

test('Not sent: no resolution within 10 seconds leaves the card open and off with Retry; Retry waits again and a late take reads Answered', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  await sim.send('card.answer', { id, choice: 'once' });
  sim.life.fire(SEND_TIMEOUT_MS);
  assert.equal(sim.last(id).state, 'notSent');
  await sim.send('card.answer', { id, choice: 'no' });
  assert.equal(sim.dec(id).behavior, 'allow', 'the open-but-off card takes no other answer');
  await sim.send('card.retry', { id });
  assert.equal(sim.last(id).state, 'sending');
  assert.equal(sim.life.live, 1);
  await sim.consume(id);
  assert.equal(sim.last(id).state, 'answered');
  sim.dispose();
});

test('Retry after a failed write sends the same answer again; if it was answered elsewhere meanwhile the card says so', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  const real = sim.rec.spool.answer.bind(sim.rec.spool);
  sim.rec.spool.answer = () => { throw new Error('disk full'); };
  await sim.send('card.answer', { id, choice: 'once' });
  assert.equal(sim.last(id).state, 'notSent');
  assert.deepEqual(fs.readdirSync(sim.paths.decDir), []);
  sim.rec.spool.answer = real;
  await sim.send('card.retry', { id });
  assert.deepEqual(sim.dec(id), { behavior: 'allow' });
  await sim.consume(id);
  assert.equal(sim.last(id).outcome, 'Allowed once');

  const second = await sim.request('Bash', { command: 'two' });
  sim.rec.spool.answer = () => { throw new Error('disk full'); };
  await sim.send('card.answer', { id: second, choice: 'once' });
  sim.rec.spool.answer = real;
  fs.writeFileSync(sim.paths.dec(second), hook.buildDecision('permission', {}, { choice: 'no' }));
  await sim.send('card.retry', { id: second });
  assert.equal(sim.last(second).state, 'elsewhere');
  sim.dispose();
});

test('Retry on a card that is not "not sent" does nothing', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  await sim.send('card.retry', { id });
  assert.equal(sim.last(id).state, 'pending');
  await sim.send('card.retry', { id: nextId() });
  sim.dispose();
});

test('a decision written but never taken (the hook is gone) reads Expired, not Answered', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  await sim.send('card.answer', { id, choice: 'once' });
  fs.rmSync(sim.paths.req(id));
  await sim.rec.spool.scan();
  await settle();
  assert.equal(sim.last(id).state, 'expired', 'the decision file is still there: nobody took it');
  sim.dispose();
});

test('closing the tab cancels every open request so the terminal dialogs stay, takes the lease away and clears the timers', async () => {
  const sim = setup();
  await sim.start();
  const a = await sim.request('Bash', { command: 'a' });
  const b = await sim.request('Bash', { command: 'b' });
  await sim.send('card.answer', { id: b, choice: 'once' });
  const { paths } = sim;
  const liveBefore = sim.life.live;
  assert.equal(liveBefore, 1);
  sim.cards.drop(sim.entry);
  assert.ok(fs.existsSync(paths.cancel(a)) && fs.existsSync(paths.cancel(b)));
  assert.equal(fs.existsSync(paths.lease), false);
  assert.equal(sim.life.live, 0);
  assert.equal(sim.cards.recs.size, 0);
  sim.cards.drop(sim.entry);
});

test('dispose stops every spool and the folder listener', async () => {
  const sim = setup();
  await sim.start();
  const { paths } = sim;
  assert.equal(sim.listeners.length, 1);
  sim.dispose();
  await until(() => !fs.existsSync(paths.lease));
  assert.equal(fs.existsSync(paths.lease), false);
  assert.equal(sim.listeners.length, 0);
  assert.equal(sim.cards.recs.size, 0);
});

test('modes: bypassPermissions says "no approvals needed", and a later mode takes it back', async () => {
  const sim = setup();
  await sim.start();
  await sim.event('SessionStart', { mode: 'bypassPermissions' });
  assert.deepEqual(sim.posted.at(-1), { v: 1, type: 'card.notice', notice: 'bypass' });
  await sim.event('PostToolUse', { mode: 'default', tool: 'Read' });
  assert.equal(sim.posted.at(-1).notice, 'none');
  await sim.event('SessionStart', { session: OTHER_SID, mode: 'bypassPermissions' });
  assert.equal(sim.posted.at(-1).notice, 'none', 'an event of another session is ignored');
  sim.dispose();
});

test('a folder added to the session counts as inside for the hints', async () => {
  const sim = setup();
  await sim.start();
  const outside = path.resolve('/work/other-project');
  const before = await sim.request('Bash', { command: `ls ${outside}` });
  assert.deepEqual(sim.last(before).risks, ['Outside the project']);
  sim.listeners[0]({ type: 'addDir.picked', sessionId: SID, path: outside });
  const after = await sim.request('Bash', { command: `ls ${outside}` });
  assert.deepEqual(sim.last(after).risks, []);
  sim.listeners[0]({ type: 'something.else' });
  sim.listeners[0](null);
  sim.dispose();
});

test('Open terminal and Open plan: the typed event and the seams, only for the right card', async () => {
  const sim = setup();
  await sim.start();
  const plan = await sim.request('ExitPlanMode', { plan: '# P\n1. a' });
  const cmd = await sim.request('Bash', { command: 'ls' });
  await sim.send('card.open', { id: plan });
  await sim.send('card.open', { id: cmd });
  await sim.send('card.open', { id: nextId() });
  assert.deepEqual(sim.calls.plan, ['# P\n1. a']);
  assert.deepEqual(sim.calls.text, [], 'a command card opens nothing');
  const file = path.join(CWD, 'e.txt');
  const edit = await sim.request('Edit', { file_path: file, old_string: 'a', new_string: 'b\u202Ec', replace_all: true });
  await sim.send('card.open', { id: edit });
  assert.deepEqual(sim.calls.text, [`Edit ${file}\n\n--- edit: replace\na\n--- with\nb⟦U+202E⟧c\n\n\n--- replace_all\ntrue`], 'the whole change, built from the stored request');
  assert.deepEqual(sim.calls.plan, ['# P\n1. a'], 'an edit is not opened as a plan');
  await sim.send('card.terminal', { id: cmd });
  await sim.send('card.terminal', { id: nextId() });
  assert.deepEqual(sim.calls.terminal, [SID]);
  assert.ok(sim.events.some((e) => e.type === 'card.openTerminal' && e.sessionId === SID));
  sim.dispose();
});

test('onReady again (the tab was hidden and came back) sends the notice and every card, resolved ones as lines', async () => {
  const sim = setup();
  await sim.start();
  const a = await sim.request('Bash', { command: 'a' });
  const b = await sim.request('Bash', { command: 'b' });
  await sim.send('card.answer', { id: a, choice: 'once' });
  await sim.consume(a);
  sim.posted.length = 0;
  await sim.cards.onReady(sim.entry);
  assert.deepEqual(sim.posted.map((m) => (m.card ? `${m.card.id === a ? 'a' : 'b'}:${m.card.state}` : m.type)), ['card.init', 'a:answered', 'b:pending']);
  assert.ok(b);
  sim.dispose();
});

test('messages of a closed tab are ignored', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  sim.entry.disposed = true;
  await sim.send('card.answer', { id, choice: 'once' });
  assert.deepEqual(fs.readdirSync(sim.paths.decDir), []);
  sim.entry.disposed = false;
  sim.dispose();
});

test('a spool folder that is a link is not used: the tab keeps its terminal dialogs', { skip: process.platform === 'win32' }, async () => {
  const sim = setup();
  const real = h.tempDir('test-cards-real-');
  fs.mkdirSync(path.join(sim.storageDir, 'hook', 'spool'), { recursive: true, mode: 0o700 });
  fs.symlinkSync(real, path.join(sim.storageDir, 'hook', 'spool', SID));
  await sim.cards.onReady(sim.entry);
  await sim.rec.ready();
  assert.equal(sim.rec.spool, undefined);
  assert.equal(sim.posted[0].notice, 'terminal');
  assert.equal(fs.existsSync(path.join(real, 'lease')), false);
  sim.dispose();
});

test('old spool folders and settings files are swept at registration; fresh ones stay', async () => {
  const storageDir = h.tempDir('test-cards-');
  const spoolRoot = path.join(storageDir, 'hook', 'spool');
  const settingsRoot = path.join(storageDir, 'hook', 'settings');
  fs.mkdirSync(path.join(spoolRoot, 'old'), { recursive: true });
  fs.mkdirSync(path.join(spoolRoot, 'new'), { recursive: true });
  fs.mkdirSync(settingsRoot, { recursive: true });
  fs.writeFileSync(path.join(settingsRoot, 'old.json'), '{}');
  fs.writeFileSync(path.join(settingsRoot, 'new.json'), '{}');
  fs.mkdirSync(path.join(spoolRoot, 'not a key'));
  const past = (Date.now() - 15 * 24 * 3600 * 1000) / 1000;
  for (const old of [path.join(spoolRoot, 'old'), path.join(settingsRoot, 'old.json'), path.join(spoolRoot, 'not a key')]) fs.utimesSync(old, past, past);
  const cards = new PanelCards({ panels: { entries: new Map(), post() {}, fire() {} }, storageDir, hookDir: '/x', life: new FakeLife() });
  cards.register(new Router());
  await until(() => fs.readdirSync(spoolRoot).length === 2 && fs.readdirSync(settingsRoot).length === 1);
  assert.deepEqual(fs.readdirSync(spoolRoot).sort(), ['new', 'not a key']);
  assert.deepEqual(fs.readdirSync(settingsRoot), ['new.json']);
  cards.dispose();
});

test('the protocol: every card message type has a handler, and the router refuses a message with extra or wrong fields', async () => {
  const sim = setup();
  await sim.start();
  assert.deepEqual(sim.router.unhandled().filter((t) => t.startsWith('card.')), []);
  assert.deepEqual(Object.keys(cardProtocol.INBOUND).sort(), ['card.answer', 'card.open', 'card.retry', 'card.terminal']);
  for (const payload of [{ choice: 'once' }, { id: 5, choice: 'once' }, { id: nextId(), choice: 'sudo' }, { id: nextId() }, { id: 'x'.repeat(41), choice: 'once' }, { id: nextId(), choice: 'once', note: 'n'.repeat(2001) }, { id: nextId(), choice: 'once', picks: 7 }]) {
    const result = await sim.send('card.answer', payload);
    assert.equal(result.ok, false, JSON.stringify(payload).slice(0, 60));
    assert.equal(result.reason, 'payload');
  }
  sim.dispose();
});

test('the tab never waits for the disk: onReady returns a promise at once, and the first card state already shows the running spool when it was quick to start', async () => {
  const sim = setup();
  sim.cards.panels.entries.delete(sim.entry.key);
  await sim.cards.sessionSettings(sim.key);
  sim.cards.panels.entries.set(sim.entry.key, sim.entry);
  const started = Date.now();
  const ready = sim.cards.onReady(sim.entry);
  sim.cards.refresh(sim.entry);
  assert.ok(Date.now() - started < 50, 'nothing blocked the caller');
  assert.equal(sim.rec.spool, undefined, 'not found yet');
  await ready;
  assert.ok(sim.rec.spool, 'found and started');
  assert.equal(sim.posted.find((m) => m.type === 'card.init').notice, 'none');
  sim.dispose();
});

test('a spool folder made while the tab is looking for one is not missed (one more look is owed)', async () => {
  const sim = setup();
  const ready = sim.cards.onReady(sim.entry);
  assert.ok(sim.rec.finding, 'a look is in flight');
  await sim.cards.sessionSettings(sim.key);
  await ready;
  await sim.rec.ready();
  assert.ok(sim.rec.spool, 'the second look found the folder');
  sim.dispose();
});
