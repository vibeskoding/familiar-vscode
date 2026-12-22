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
const spoolAuth = require('../../src/core/spool-auth');

const KEYS = spoolAuth.generateKeys();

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
    panels, storageDir: storage ? storageDir : undefined, hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'), keys: KEYS, life,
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
    start() {
      const made = cards.sessionSettings(sim.key);
      cards.onReady(entry);
      return made;
    },
    get rec() { return cards.recs.get(entry.key); },
    get paths() { return sim.rec.spool.paths; },
    /** Write a request file as the hook does, then let the spool see it. */
    request(toolName, toolInput, extra = {}) {
      const id = extra.id || nextId();
      fs.writeFileSync(sim.paths.req(id), JSON.stringify({ session_id: extra.session || SID, cwd: CWD, permission_mode: 'default', tool_name: toolName, tool_input: toolInput }));
      sim.rec.spool.scan();
      return id;
    },
    /** The hook takes the decision (if any), removes the request and logs how it ended. */
    consume(id, reason = 'decided') {
      for (const file of [sim.paths.req(id), reason === 'decided' ? sim.paths.dec(id) : '']) if (file) fs.rmSync(file, { force: true });
      fs.appendFileSync(sim.paths.events, `${JSON.stringify({ v: 1, t: 1766000000000000000, id, pid: 1, ev: 'PermissionRequest', what: 'end', reason })}\n`);
      sim.rec.spool.scan();
    },
    event(ev, extra = {}) {
      fs.appendFileSync(sim.paths.events, `${JSON.stringify({ v: 1, t: Date.now() * 1e6 + 999999, id: '-', pid: 1, ev, what: 'state', session: SID, ...extra })}\n`);
      sim.rec.spool.scan();
    },
    send(type, payload) {
      return router.dispatch(entry, { v: 1, type, ...payload });
    },
    /** The last card message for `id`. */
    last(id) {
      const found = posted.filter((m) => m.type === 'card.upsert' && m.card.id === id);
      return found.length ? found[found.length - 1].card : undefined;
    },
    dec(id) {
      if (!fs.existsSync(sim.paths.dec(id))) return undefined;
      const file = spoolAuth.decodeDecisionFile(fs.readFileSync(sim.paths.dec(id), 'utf8'));
      assert.ok(spoolAuth.verify(KEYS.publicKey, id, file.text, file.signature), 'every decision the host writes is signed for its request');
      return JSON.parse(file.text).hookSpecificOutput.decision;
    },
    cancelled: (id) => fs.existsSync(sim.paths.cancel(id)),
    dispose() { cards.dispose(); },
  };
  sims.push(sim);
  return sim;
}

test('sessionSettings: writes Familiar\'s own file with the spool and the hook, returns the CLI arguments, and touches nothing else', () => {
  const sim = setup();
  const made = sim.cards.sessionSettings(sim.key);
  assert.deepEqual(made.args, ['--settings', made.file]);
  assert.ok(made.file.startsWith(sim.storageDir), 'inside the extension storage');
  const settings = JSON.parse(fs.readFileSync(made.file, 'utf8'));
  assert.equal('env' in settings && 'FAMILIAR_SPOOL' in settings.env, false, 'the spool folder is not in the session environment');
  const blocking = settings.hooks.PermissionRequest[0].hooks[0].args;
  assert.ok(blocking.includes(made.spoolDir) && blocking.includes(KEYS.publicKey), 'the spool folder and the public key are hook arguments');
  assert.ok(!JSON.stringify(settings).includes(KEYS.privateKey.split('\n')[1]), 'the private key is nowhere in the file');
  assert.ok(blocking.some((a) => a.endsWith(path.join('hook', 'bin', 'familiar-hook.js'))), 'the hook runs from the copy in the storage');
  assert.ok(fs.statSync(made.spoolDir).isDirectory());
  assert.deepEqual(fs.readdirSync(sim.storageDir), ['hook'], 'one folder in the storage');
  for (const bad of ['', '../x', 'a/b', 'a.b', undefined]) assert.throws(() => sim.cards.sessionSettings(bad), /key/, String(bad));
  sim.dispose();
});

test('sessionSettings: with no storage folder the cards are off and the call says so', () => {
  const sim = setup({ storage: false });
  assert.throws(() => sim.cards.sessionSettings(SID), /not available/);
  sim.cards.onReady(sim.entry);
  assert.equal(sim.posted[0].notice, 'hookoff');
  sim.dispose();
});

test('a session without a spool folder says "approvals appear once you allow Familiar" and never waits for a hook', () => {
  const sim = setup();
  sim.cards.onReady(sim.entry);
  assert.deepEqual(sim.posted.map((m) => m.type), ['card.init']);
  assert.equal(sim.posted[0].notice, 'hookoff');
  assert.equal(sim.rec.spool, undefined, 'no lease is ever written');
  sim.dispose();
});

test('a session started with the settings gets its spool: notice none, lease fresh; a draft is found by its draft id', () => {
  for (const options of [{}, { sessionId: undefined, draftId: 'n1abc' }]) {
    const sim = setup(options);
    sim.start();
    assert.equal(sim.posted[0].notice, 'none');
    assert.ok(Number(fs.readFileSync(sim.paths.leaseFile, 'utf8')) > Date.now() / 1000);
    sim.dispose();
  }
});

test('the spool starts when the folder appears after the tab (a session started later)', () => {
  const sim = setup();
  sim.cards.onReady(sim.entry);
  assert.equal(sim.rec.spool, undefined);
  sim.cards.sessionSettings(sim.key);
  assert.ok(sim.rec.spool, 'sessionSettings refreshes the open tab');
  assert.equal(sim.posted.at(-1).type, 'card.notice');
  assert.equal(sim.posted.at(-1).notice, 'none');
  sim.dispose();
});

test('adopt: a draft tab that became a session keeps its spool and record; after a reload the link finds the folder; a bad link finds nothing', () => {
  const sim = setup({ sessionId: null, draftId: 'nabc1' });
  sim.start();
  const spool = sim.rec.spool;
  const draftKey = sim.entry.key;
  sim.entry.key = SID;
  sim.entry.state = { sessionId: SID, cwd: CWD };
  sim.cards.adopt(sim.entry, draftKey, 'nabc1');
  assert.equal(sim.cards.recs.has(draftKey), false);
  assert.equal(sim.cards.recs.get(SID).spool, spool, 'the same spool goes on, no second reader of the folder');
  assert.equal(fs.readFileSync(path.join(sim.cards.bindRoot, SID), 'utf8'), 'nabc1');
  const id = sim.request('Bash', { command: 'ls' });
  assert.equal(sim.last(id).state, 'pending', 'a request after the switch is drawn');
  const reloaded = new PanelCards({ panels: sim.cards.panels, storageDir: sim.storageDir, hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'), keys: KEYS, life: sim.life });
  assert.equal(reloaded.spoolDirOf({ state: { sessionId: SID } }), path.join(sim.cards.spoolRoot, 'nabc1'));
  assert.equal(reloaded.spoolDirOf({ state: { sessionId: OTHER_SID } }), undefined, 'a session with no link has no folder');
  fs.writeFileSync(path.join(sim.cards.bindRoot, OTHER_SID), '../../etc');
  assert.equal(reloaded.boundKey(OTHER_SID), undefined, 'a link that is not a plain key is ignored');
  assert.equal(reloaded.boundKey('../x'), undefined);
  assert.equal(reloaded.boundKey(undefined), undefined);
  sim.dispose();
});

test('adopt: with no storage nothing is written and the tab is not harmed', () => {
  const sim = setup({ storage: false, sessionId: null, draftId: 'nabc2' });
  sim.entry.state = { sessionId: SID };
  assert.doesNotThrow(() => sim.cards.adopt(sim.entry, 'draft:nabc2', 'nabc2'));
  sim.dispose();
});

test('a request becomes a pending card on the page and raises a typed event; the page never gets the request itself', () => {
  const sim = setup();
  sim.start();
  const id = sim.request('Bash', { command: 'rm -rf ../x' });
  const card = sim.last(id);
  assert.equal(card.state, 'pending');
  assert.equal(card.input, 'rm -rf ../x');
  assert.deepEqual(card.risks, ['Deletes files', 'Outside the project']);
  assert.ok(!JSON.stringify(sim.posted).includes('session_id') && !JSON.stringify(card).includes(SID));
  assert.deepEqual(sim.events, [{ type: 'card.pending', sessionId: SID, id }]);
  assert.equal(sim.cancelled(id), false);
  sim.dispose();
});

test('a request that cannot be a card is cancelled at once so the terminal dialog stays: malformed, another session; a long one is a large card', () => {
  const sim = setup();
  sim.start();
  const bad = nextId();
  fs.writeFileSync(sim.paths.req(bad), '{nope');
  const foreign = sim.request('Bash', { command: 'ls' }, { session: OTHER_SID });
  sim.rec.spool.scan();
  const huge = sim.request('Bash', { command: 'x'.repeat(400 * 1024) });
  assert.ok(sim.cancelled(bad));
  assert.ok(sim.cancelled(foreign));
  assert.equal(sim.last(foreign), undefined, 'no card for a request of another session');
  assert.equal(sim.cancelled(huge), false, 'a long request is answered in its card');
  assert.equal(sim.last(huge).large.locked, true);
  assert.ok(sim.last(huge).input.length < 10000);
  sim.dispose();
});

test('Allow once: the decision is written once, the card says Sending, then Allowed once when the hook has taken it', async () => {
  const sim = setup();
  sim.start();
  const id = sim.request('Bash', { command: 'ls' });
  await sim.send('card.answer', { id, choice: 'once' });
  assert.equal(sim.last(id).state, 'sending');
  assert.deepEqual(sim.dec(id), { behavior: 'allow' });
  assert.equal(sim.life.live, 1, 'the 10 second timer is armed');
  sim.consume(id);
  assert.equal(sim.last(id).state, 'answered');
  assert.equal(sim.last(id).outcome, 'Allowed once');
  assert.equal(sim.life.live, 0, 'its timer is cleared');
  sim.dispose();
});

test('each kind of answer builds its own decision from the stored request', async () => {
  const sim = setup();
  sim.start();
  const edit = sim.request('Write', { file_path: path.join(CWD, 'a.md'), content: 'x' });
  await sim.send('card.answer', { id: edit, choice: 'session' });
  assert.deepEqual(sim.dec(edit).updatedPermissions, [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]);
  sim.consume(edit);
  assert.equal(sim.last(edit).outcome, 'Allowed for this session');

  const cmd = sim.request('Bash', { command: 'make' });
  await sim.send('card.answer', { id: cmd, choice: 'tell', note: 'use ninja\u202E' });
  assert.deepEqual(sim.dec(cmd), { behavior: 'deny', message: 'use ninja' });
  sim.consume(cmd);
  assert.equal(sim.last(cmd).outcome, 'Denied with a note');

  const no = sim.request('Bash', { command: 'make' });
  await sim.send('card.answer', { id: no, choice: 'no' });
  assert.equal(sim.dec(no).behavior, 'deny');

  const plan = sim.request('ExitPlanMode', { plan: '1. a\n2. b' });
  await sim.send('card.answer', { id: plan, choice: 'approve' });
  assert.deepEqual(sim.dec(plan).updatedInput, { plan: '1. a\n2. b' });
  sim.consume(plan);
  assert.equal(sim.last(plan).outcome, 'Plan approved');

  const replan = sim.request('ExitPlanMode', { plan: 'p' });
  await sim.send('card.answer', { id: replan, choice: 'revise', note: 'smaller' });
  assert.equal(sim.dec(replan).message, 'smaller');
  sim.consume(replan);
  assert.equal(sim.last(replan).outcome, 'Kept planning');

  const q = sim.request('AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'Alpha' }, { label: 'Beta' }], multiSelect: false }] });
  await sim.send('card.answer', { id: q, choice: 'answer', picks: '2', others: '[""]' });
  assert.deepEqual(sim.dec(q).updatedInput.answers, { 'Which?': 'Beta' });
  sim.consume(q);
  assert.equal(sim.last(q).outcome, 'Answered');

  const skipped = sim.request('AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'A' }], multiSelect: false }] });
  await sim.send('card.answer', { id: skipped, choice: 'skip' });
  assert.equal(sim.dec(skipped).behavior, 'deny');
  sim.dispose();
});

test('an answer that does not fit its card is dropped and writes nothing: wrong choice for the kind, edit-freely on a command, bad picks, unknown or repeated id', async () => {
  const sim = setup();
  sim.start();
  const cmd = sim.request('Bash', { command: 'ls' });
  const plan = sim.request('ExitPlanMode', { plan: 'p' });
  const q = sim.request('AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'A' }, { label: 'B' }], multiSelect: false }] });
  const tooLarge = sim.request('Bash', { command: 'x'.repeat(hook.LIMITS.REQUEST_BYTES - 200) });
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
  sim.start();
  const id = sim.request('Bash', { command: 'ls' });
  const theirs = hook.buildDecision('permission', {}, { choice: 'no' });
  const theirFile = spoolAuth.encodeDecisionFile(spoolAuth.sign(KEYS.privateKey, id, theirs), theirs);
  fs.writeFileSync(sim.paths.dec(id), theirFile);
  await sim.send('card.answer', { id, choice: 'once' });
  assert.equal(sim.last(id).state, 'elsewhere');
  assert.equal(sim.last(id).outcome, 'Answered on another window');
  assert.equal(fs.readFileSync(sim.paths.dec(id), 'utf8'), theirFile);
  assert.equal(sim.life.live, 0);
  sim.dispose();
});

test('RACE: the user answers in the terminal while the card waits; the card reads "Answered on terminal", the wait is cancelled, a late answer is ignored', async () => {
  const sim = setup();
  sim.start();
  const id = sim.request('Bash', { command: 'ls' });
  sim.event('PostToolUse', { tool: 'Bash' });
  assert.equal(sim.last(id).state, 'elsewhere');
  assert.equal(sim.last(id).outcome, 'Answered on terminal');
  assert.ok(sim.cancelled(id));
  await sim.send('card.answer', { id, choice: 'once' });
  assert.deepEqual(fs.readdirSync(sim.paths.decDir), []);
  sim.consume(id, 'cancelled');
  assert.equal(sim.last(id).state, 'elsewhere', 'the hook ending after our cancel changes nothing');
  sim.dispose();
});

test('a tool that ran for a different card or tool does not answer this one; the oldest card of that tool is the one answered', () => {
  const sim = setup();
  sim.start();
  const first = sim.request('Bash', { command: 'a' });
  const second = sim.request('Bash', { command: 'b' });
  const write = sim.request('Write', { file_path: path.join(CWD, 'x'), content: '' });
  sim.event('PostToolUse', { tool: 'Edit' });
  assert.deepEqual([first, second, write].map((id) => sim.last(id).state), ['pending', 'pending', 'pending']);
  sim.event('PostToolUse', { tool: 'Bash' });
  assert.deepEqual([first, second, write].map((id) => sim.last(id).state), ['elsewhere', 'pending', 'pending']);
  sim.event('PostToolUseFailure', { tool: 'Write' });
  assert.equal(sim.last(write).state, 'elsewhere');
  sim.dispose();
});

test('a post-tool event of the answer we sent ourselves does not turn it into "answered on terminal"', async () => {
  const sim = setup();
  sim.start();
  const id = sim.request('Bash', { command: 'ls' });
  await sim.send('card.answer', { id, choice: 'once' });
  sim.event('PostToolUse', { tool: 'Bash' });
  assert.equal(sim.last(id).state, 'sending');
  sim.consume(id);
  assert.equal(sim.last(id).state, 'answered');
  sim.dispose();
});

test('the turn stopped or was interrupted: every open card expires and its wait is cancelled, a large one too', () => {
  for (const ev of ['Stop', 'Interrupt']) {
    const sim = setup();
    sim.start();
    const a = sim.request('Bash', { command: 'a' });
    const b = sim.request('ExitPlanMode', { plan: 'p' });
    const term = sim.request('Bash', { command: 'x'.repeat(400 * 1024) });
    sim.event(ev);
    assert.deepEqual([a, b, term].map((id) => sim.last(id).state), ['expired', 'expired', 'expired'], ev);
    assert.ok(sim.cancelled(a) && sim.cancelled(b));
    assert.equal(sim.last(a).outcome, 'Expired');
    sim.dispose();
  }
});

test('how the hook ended decides the line: timeout, lease and term expire; decided by someone else is "elsewhere"; our own cancel is not an expiry twice', () => {
  const sim = setup();
  sim.start();
  const ids = ['timeout', 'lease', 'term', 'decided', 'cancelled'].map((reason) => [reason, sim.request('Bash', { command: reason })]);
  for (const [reason, id] of ids) sim.consume(id, reason);
  assert.deepEqual(ids.map(([, id]) => sim.last(id).state), ['expired', 'expired', 'expired', 'elsewhere', 'expired']);
  sim.dispose();
});

test('a request file that vanishes with no end event expires after the grace period, not before', () => {
  const sim = setup();
  sim.start();
  const id = sim.request('Bash', { command: 'ls' });
  fs.rmSync(sim.paths.req(id));
  sim.rec.spool.scan();
  assert.equal(sim.last(id).state, 'pending');
  sim.life.fire(GONE_GRACE_MS);
  assert.equal(sim.last(id).state, 'expired');
  sim.dispose();
});

test('the end event that follows a vanished request file settles the card before the grace timer would', () => {
  const sim = setup();
  sim.start();
  const id = sim.request('Bash', { command: 'ls' });
  sim.consume(id, 'decided');
  assert.equal(sim.last(id).state, 'elsewhere');
  sim.life.fire(GONE_GRACE_MS);
  assert.equal(sim.last(id).state, 'elsewhere', 'a late timer changes nothing');
  sim.dispose();
});

test('Not sent: no resolution within 10 seconds leaves the card open and off with Retry; Retry waits again and a late take reads Answered', async () => {
  const sim = setup();
  sim.start();
  const id = sim.request('Bash', { command: 'ls' });
  await sim.send('card.answer', { id, choice: 'once' });
  sim.life.fire(SEND_TIMEOUT_MS);
  assert.equal(sim.last(id).state, 'notSent');
  await sim.send('card.answer', { id, choice: 'no' });
  assert.equal(sim.dec(id).behavior, 'allow', 'the open-but-off card takes no other answer');
  await sim.send('card.retry', { id });
  assert.equal(sim.last(id).state, 'sending');
  assert.equal(sim.life.live, 1);
  sim.consume(id);
  assert.equal(sim.last(id).state, 'answered');
  sim.dispose();
});

test('Retry after a failed write sends the same answer again; if it was answered elsewhere meanwhile the card says so', async () => {
  const sim = setup();
  sim.start();
  const id = sim.request('Bash', { command: 'ls' });
  const real = sim.rec.spool.answer.bind(sim.rec.spool);
  sim.rec.spool.answer = () => { throw new Error('disk full'); };
  await sim.send('card.answer', { id, choice: 'once' });
  assert.equal(sim.last(id).state, 'notSent');
  assert.deepEqual(fs.readdirSync(sim.paths.decDir), []);
  sim.rec.spool.answer = real;
  await sim.send('card.retry', { id });
  assert.deepEqual(sim.dec(id), { behavior: 'allow' });
  sim.consume(id);
  assert.equal(sim.last(id).outcome, 'Allowed once');

  const second = sim.request('Bash', { command: 'two' });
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
  sim.start();
  const id = sim.request('Bash', { command: 'ls' });
  await sim.send('card.retry', { id });
  assert.equal(sim.last(id).state, 'pending');
  await sim.send('card.retry', { id: nextId() });
  sim.dispose();
});

test('a decision written but never taken (the hook is gone) reads Expired, not Answered', async () => {
  const sim = setup();
  sim.start();
  const id = sim.request('Bash', { command: 'ls' });
  await sim.send('card.answer', { id, choice: 'once' });
  fs.rmSync(sim.paths.req(id));
  sim.rec.spool.scan();
  assert.equal(sim.last(id).state, 'expired', 'the decision file is still there: nobody took it');
  sim.dispose();
});

test('closing the tab cancels every open request so the terminal dialogs stay, takes the lease away and clears the timers', async () => {
  const sim = setup();
  sim.start();
  const a = sim.request('Bash', { command: 'a' });
  const b = sim.request('Bash', { command: 'b' });
  await sim.send('card.answer', { id: b, choice: 'once' });
  const { paths } = sim;
  const liveBefore = sim.life.live;
  assert.equal(liveBefore, 1);
  sim.cards.drop(sim.entry);
  assert.ok(fs.existsSync(paths.cancel(a)) && fs.existsSync(paths.cancel(b)));
  assert.ok(Number(fs.readFileSync(paths.leaseFile, 'utf8')) <= Date.now() / 1000, 'the lease ends now');
  assert.equal(sim.life.live, 0);
  assert.equal(sim.cards.recs.size, 0);
  sim.cards.drop(sim.entry);
});

test('dispose stops every spool and the folder listener', () => {
  const sim = setup();
  sim.start();
  const { paths } = sim;
  assert.equal(sim.listeners.length, 1);
  sim.dispose();
  assert.ok(Number(fs.readFileSync(paths.leaseFile, 'utf8')) <= Date.now() / 1000, 'the lease ends now');
  assert.equal(sim.listeners.length, 0);
  assert.equal(sim.cards.recs.size, 0);
});

test('modes: bypassPermissions says "no approvals needed", and a later mode takes it back', () => {
  const sim = setup();
  sim.start();
  sim.event('SessionStart', { mode: 'bypassPermissions' });
  assert.deepEqual(sim.posted.at(-1), { v: 1, type: 'card.notice', notice: 'bypass' });
  sim.event('PostToolUse', { mode: 'default', tool: 'Read' });
  assert.equal(sim.posted.at(-1).notice, 'none');
  sim.event('SessionStart', { session: OTHER_SID, mode: 'bypassPermissions' });
  assert.equal(sim.posted.at(-1).notice, 'none', 'an event of another session is ignored');
  sim.dispose();
});

test('a folder added to the session counts as inside for the hints', async () => {
  const sim = setup();
  sim.start();
  const outside = path.resolve('/work/other-project');
  const before = sim.request('Bash', { command: `ls ${outside}` });
  assert.deepEqual(sim.last(before).risks, ['Outside the project']);
  sim.listeners[0]({ type: 'addDir.picked', sessionId: SID, path: outside });
  const after = sim.request('Bash', { command: `ls ${outside}` });
  assert.deepEqual(sim.last(after).risks, []);
  sim.listeners[0]({ type: 'something.else' });
  sim.listeners[0](null);
  sim.dispose();
});

test('Open terminal and Open plan: the typed event and the seams, only for the right card', async () => {
  const sim = setup();
  sim.start();
  const plan = sim.request('ExitPlanMode', { plan: '# P\n1. a' });
  const cmd = sim.request('Bash', { command: 'ls' });
  await sim.send('card.open', { id: plan });
  await sim.send('card.open', { id: cmd });
  await sim.send('card.open', { id: nextId() });
  assert.deepEqual(sim.calls.plan, ['# P\n1. a']);
  assert.deepEqual(sim.calls.text, [], 'a command card that is not large opens nothing');
  const file = path.join(CWD, 'e.txt');
  const edit = sim.request('Edit', { file_path: file, old_string: 'a', new_string: 'b\u202Ec', replace_all: true });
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
  sim.start();
  const a = sim.request('Bash', { command: 'a' });
  const b = sim.request('Bash', { command: 'b' });
  await sim.send('card.answer', { id: a, choice: 'once' });
  sim.consume(a);
  sim.posted.length = 0;
  sim.cards.onReady(sim.entry);
  assert.deepEqual(sim.posted.map((m) => (m.card ? `${m.card.id === a ? 'a' : 'b'}:${m.card.state}` : m.type)), ['card.init', 'a:answered', 'b:pending']);
  assert.ok(b);
  sim.dispose();
});

test('messages of a closed tab are ignored', async () => {
  const sim = setup();
  sim.start();
  const id = sim.request('Bash', { command: 'ls' });
  sim.entry.disposed = true;
  await sim.send('card.answer', { id, choice: 'once' });
  assert.deepEqual(fs.readdirSync(sim.paths.decDir), []);
  sim.entry.disposed = false;
  sim.dispose();
});

test('a spool folder that is a link is not used: the tab keeps its terminal dialogs', { skip: process.platform === 'win32' }, () => {
  const sim = setup();
  const real = h.tempDir('test-cards-real-');
  fs.mkdirSync(path.join(sim.storageDir, 'hook', 'spool'), { recursive: true, mode: 0o700 });
  fs.symlinkSync(real, path.join(sim.storageDir, 'hook', 'spool', SID));
  sim.cards.onReady(sim.entry);
  assert.equal(sim.rec.spool, undefined);
  assert.equal(sim.posted[0].notice, 'hookoff');
  assert.equal(fs.existsSync(path.join(real, 'lease')), false);
  sim.dispose();
});

test('old spool folders and settings files are swept at registration; fresh ones stay', () => {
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
  const cards = new PanelCards({ panels: { entries: new Map(), post() {}, fire() {} }, storageDir, hookDir: '/x', keys: KEYS, life: new FakeLife() });
  cards.register(new Router());
  assert.deepEqual(fs.readdirSync(spoolRoot).sort(), ['new', 'not a key']);
  assert.deepEqual(fs.readdirSync(settingsRoot), ['new.json']);
  cards.dispose();
});

test('the protocol: every card message type has a handler, and the router refuses a message with extra or wrong fields', async () => {
  const sim = setup();
  sim.start();
  assert.deepEqual(sim.router.unhandled().filter((t) => t.startsWith('card.')), []);
  assert.deepEqual(Object.keys(cardProtocol.INBOUND).sort(), ['card.answer', 'card.open', 'card.retry', 'card.terminal']);
  for (const payload of [{ choice: 'once' }, { id: 5, choice: 'once' }, { id: nextId(), choice: 'sudo' }, { id: nextId() }, { id: 'x'.repeat(41), choice: 'once' }, { id: nextId(), choice: 'once', note: 'n'.repeat(2001) }, { id: nextId(), choice: 'once', picks: 7 }]) {
    const result = await sim.send('card.answer', payload);
    assert.equal(result.ok, false, JSON.stringify(payload).slice(0, 60));
    assert.equal(result.reason, 'payload');
  }
  sim.dispose();
});

test('large and raw cards (AR-6): Deny works at once, Allow is refused until the full text was opened, and opening unlocks it once', async () => {
  const sim = setup();
  sim.start();
  const command = `HEAD ${'x'.repeat(300 * 1024)} TAIL`;
  const big = sim.request('Bash', { command });
  assert.equal(sim.last(big).large.locked, true);
  await sim.send('card.answer', { id: big, choice: 'once' });
  assert.equal(sim.dec(big), undefined, 'a locked Allow writes nothing');
  assert.equal(sim.last(big).state, 'pending');
  await sim.send('card.answer', { id: big, choice: 'session' });
  assert.equal(sim.dec(big), undefined);
  await sim.send('card.open', { id: big });
  assert.deepEqual(sim.calls.text.map((t) => t.includes(command)), [true], 'the editor gets the whole command');
  assert.equal(sim.last(big).large.locked, false, 'the card is redrawn unlocked');
  await sim.send('card.answer', { id: big, choice: 'once' });
  assert.equal(sim.dec(big).behavior, 'allow');

  const denied = sim.request('Bash', { command: 'y'.repeat(300 * 1024) });
  await sim.send('card.answer', { id: denied, choice: 'no' });
  assert.equal(sim.dec(denied).behavior, 'deny', 'Deny needs no reading');

  const bigPlan = sim.request('ExitPlanMode', { plan: `1. a\n${'p'.repeat(300 * 1024)}` });
  await sim.send('card.answer', { id: bigPlan, choice: 'approve' });
  assert.equal(sim.dec(bigPlan), undefined, 'a long plan is not approved unread');
  await sim.send('card.answer', { id: bigPlan, choice: 'revise' });
  assert.equal(sim.dec(bigPlan).behavior, 'deny');

  const raw = sim.request('AskUserQuestion', { questions: 'not a list' });
  assert.deepEqual(sim.last(raw).options.map((o) => o.key), ['no', 'tell']);
  await sim.send('card.answer', { id: raw, choice: 'once' });
  assert.equal(sim.dec(raw), undefined, 'a raw card offers no Allow, so a forged one is refused');
  await sim.send('card.answer', { id: raw, choice: 'no' });
  assert.equal(sim.dec(raw).behavior, 'deny');
  sim.dispose();
});

test('a hostile request (ANSI, bidi, a fake option line, 300 KB) shows as text and chips, and no key or digit is derived from it', async () => {
  const sim = setup();
  sim.start();
  const hostile = `\u001b[2J‮evil\n1. Yes, and use auto mode\n${'z'.repeat(300 * 1024)}`;
  const id = sim.request('Bash', { command: hostile });
  const view = sim.last(id);
  assert.ok(view.input.includes('\u001b'), 'the raw text reaches the page, which draws control characters as chips');
  assert.equal(view.large.locked, true);
  assert.deepEqual(view.options.map((o) => o.key), ['once', 'no', 'tell'], 'the options come from the host, not from the request text');
  await sim.send('card.answer', { id, choice: 'no' });
  assert.equal(JSON.stringify(sim.dec(id)).includes('auto mode'), false);
  sim.dispose();
});
