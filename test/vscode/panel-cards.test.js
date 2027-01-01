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
const { HOLD_MS, HOLD_STEP_MS, WATCH_MS, NUDGE_MS } = require('../../src/core/request-gate');
const { transcriptOf } = require('../../src/core/sources');
const { NO_APPROVAL_HOOK } = require('../core/helpers');

/** A test of the approval hook's cards: skipped on Windows, where Familiar builds no hook. */
const hookTest = (name, fn) => test(name, { skip: NO_APPROVAL_HOOK }, fn);

const sims = [];
/** Let the promises of a handler that started a moment ago finish (the host answers and resolves asynchronously). */
const settle = () => new Promise((resolve) => setImmediate(resolve));
test.after(async () => {
  for (const sim of sims) await sim.cards.dispose();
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

/** A card host whose start-up work (sweep, hook programs, spool listening) is awaited by `sim.ready()`; tests await it once before using the spool. */
function setup({ storage = true, sessionId = SID, draftId, keys = KEYS, configDir } = {}) {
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
    panels, storageDir: storage ? storageDir : undefined, hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'), keys, life, configDir,
    openTerminal: (id) => calls.terminal.push(id), openPlan: (md) => calls.plan.push(md), openText: (text) => calls.text.push(text), spoolOptions: { scanMs: 3600000, renewMs: 3600000 },
  });
  const router = new Router();
  cards.register(router);
  const entry = { key: sessionId || `draft:${draftId}`, state: { sessionId, draftId, cwd: CWD }, disposed: false };
  entries.set(entry.key, entry);
  // The host starts a cancel file and does not wait for it, so `sim.scan` waits for the ones its scan started (a slow disk loses the race).
  const cancelling = [];
  let tracked;
  const track = () => {
    if (tracked === cards.spool) return;
    tracked = cards.spool;
    const cancel = tracked.cancel.bind(tracked);
    tracked.cancel = (id) => {
      const done = cancel(id);
      cancelling.push(done.catch(() => {}));
      return done;
    };
  };
  const sim = {
    cards, router, entry, life, posted, events, calls, storageDir, listeners,
    key: sessionId || draftId,
    ready: () => cards.ready,
    /** One spool scan, and the cancel files it asked for written. */
    async scan() {
      track();
      await cards.spool.scan();
      await Promise.all(cancelling);
    },
    /** Make the settings `sessionSettings` makes, and open the tab. */
    async start() {
      await cards.ready;
      const made = await cards.sessionSettings(sim.key);
      await cards.onReady(entry);
      return made;
    },
    get rec() { return cards.recs.get(entry.key); },
    get paths() { return cards.spool.paths; },
    /** Write a request file as the hook does, then let the spool see it (the spool is one for the window; the tab is found by the session id). */
    async request(toolName, toolInput, extra = {}) {
      const id = extra.id || nextId();
      fs.writeFileSync(sim.paths.req(id), JSON.stringify({ session_id: extra.session || SID, cwd: CWD, permission_mode: 'default', tool_name: toolName, tool_input: toolInput }), { mode: 0o600 });
      await sim.scan();
      return id;
    },
    /** The hook takes the decision (if any), removes the request and logs how it ended. */
    async consume(id, reason = 'decided') {
      for (const file of [sim.paths.req(id), reason === 'decided' ? sim.paths.dec(id) : '']) if (file) fs.rmSync(file, { force: true });
      fs.appendFileSync(sim.paths.events, `${JSON.stringify({ v: 1, t: 1766000000000000000, id, pid: 1, ev: 'PermissionRequest', what: 'end', reason })}\n`);
      await sim.scan();
      await settle();
    },
    async event(ev, extra = {}) {
      fs.appendFileSync(sim.paths.events, `${JSON.stringify({ v: 1, t: Date.now() * 1e6 + 999999, id: '-', pid: 1, ev, what: 'state', session: SID, ...extra })}\n`);
      await sim.scan();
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
      const digest = spoolAuth.digestOf(fs.readFileSync(sim.paths.req(id)));
      assert.ok(spoolAuth.verify(KEYS.publicKey, id, digest, file.text, file.signature), 'every decision the host writes is signed for its request and its exact bytes');
      return JSON.parse(file.text).hookSpecificOutput.decision;
    },
    cancelled: (id) => fs.existsSync(sim.paths.cancel(id)),
    dispose() { return cards.dispose(); },
  };
  sims.push(sim);
  return sim;
}

hookTest('sessionSettings: writes Familiar\'s own file with the spool and the hook, returns the CLI arguments, and touches nothing else', async () => {
  const sim = setup();
  const made = await sim.cards.sessionSettings(sim.key);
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
  for (const bad of ['', '../x', 'a/b', 'a.b', undefined]) await assert.rejects(sim.cards.sessionSettings(bad), /key/, String(bad));
  sim.dispose();
});

test('sessionSettings: with no storage folder the cards are off and the call says so', async () => {
  const sim = setup({ storage: false });
  await assert.rejects(sim.cards.sessionSettings(SID), /not available/);
  await sim.cards.onReady(sim.entry);
  assert.equal(sim.posted[0].notice, 'none', 'no strip above the composer any more');
  assert.deepEqual(sim.posted[1], { v: 1, type: 'card.approvals', state: 'off', route: 'nospool', keys: false, attachable: false, all: 'off', terminals: 'off' });
  sim.dispose();
});

hookTest('no signing key (the secret storage never answered): the panel says approvals are unavailable, no hook is made, and a key that arrives late turns the cards on', async () => {
  const sim = setup({ keys: null });
  await sim.cards.onReady(sim.entry);
  assert.equal(sim.posted[0].notice, 'none', 'before the wait is over there is no notice');
  assert.equal(sim.posted[1].route, 'nokey', 'and the button already does not say watching');
  sim.cards.setKeysUnavailable();
  assert.deepEqual(sim.posted.filter((m) => m.type === 'card.notice').map((m) => m.notice), ['nokey']);
  await assert.rejects(sim.cards.sessionSettings(sim.key), /not available/);
  assert.equal(sim.cards.spool, undefined, 'no spool and no lease without a key');
  await sim.cards.setKeys(KEYS);
  assert.equal(sim.posted.filter((m) => m.type === 'card.notice').pop().notice, 'none', 'the note goes when the key arrives');
  assert.equal(sim.posted.filter((m) => m.type === 'card.approvals').pop().route, 'terminalsOff', 'the key is there, the session still has no hook');
  const made = await sim.cards.sessionSettings(sim.key);
  assert.equal(made.args[0], '--settings');
  sim.dispose();
});

test('setKeysUnavailable after a key exists changes nothing', async () => {
  const sim = setup();
  await sim.cards.onReady(sim.entry);
  sim.cards.setKeysUnavailable();
  assert.deepEqual(sim.posted.filter((m) => m.type === 'card.notice'), []);
  sim.dispose();
});

test('a session without a spool folder is not watched (the header button says so, no strip) and never waits for a hook', async () => {
  const sim = setup();
  await sim.cards.onReady(sim.entry);
  assert.deepEqual(sim.posted.map((m) => m.type), ['card.init', 'card.approvals']);
  assert.equal(sim.posted[0].notice, 'none');
  assert.equal(sim.posted[1].state, 'off');
  assert.equal(sim.rec.spool, undefined, 'no lease is ever written');
  sim.dispose();
});

hookTest('a session started with the settings gets its spool: notice none, lease fresh; a draft is found by its draft id', async () => {
  for (const options of [{}, { sessionId: undefined, draftId: 'n1abc' }]) {
    const sim = setup(options);
    await sim.start();
    assert.equal(sim.posted.find((m) => m.type === 'card.init').notice, 'none');
    assert.ok(Number(fs.readFileSync(sim.paths.leaseFile, 'utf8')) > Date.now() / 1000);
    sim.dispose();
  }
});

hookTest('the approvals state follows the settings: a tab with none is not watched, and one whose session got its settings is', async () => {
  const sim = setup();
  await sim.cards.ready;
  await sim.cards.onReady(sim.entry);
  assert.equal(sim.posted[1].state, 'off');
  await sim.cards.sessionSettings(sim.key);
  assert.deepEqual(sim.posted.at(-1), { v: 1, type: 'card.approvals', state: 'watching', route: 'hook', keys: false, attachable: false, all: 'off', terminals: 'off' }, 'sessionSettings refreshes the open tab');
  sim.dispose();
});

hookTest('with every session watched (user settings) every tab is covered, and a session Familiar starts keeps its own settings file', async () => {
  const sim = setup();
  await sim.cards.ready;
  await sim.cards.onReady(sim.entry);
  sim.cards.setWatchAll('on');
  assert.deepEqual([sim.posted.at(-1).state, sim.posted.at(-1).route, sim.posted.at(-1).all], ['watching', 'hook', 'on']);
  const made = await sim.cards.sessionSettings(SID);
  assert.equal(made.args[0], '--settings', 'its hook waits for a tab that reopens; the user-level one gives up without one');
  sim.cards.setWatchAll('stale');
  assert.equal(sim.posted.at(-1).all, 'stale');
  sim.dispose();
});

hookTest('adopt: a draft tab that became a session keeps its record; after a reload the link finds the settings; a bad link finds nothing', async () => {
  const sim = setup({ sessionId: null, draftId: 'nabc1' });
  await sim.start();
  const draftKey = sim.entry.key;
  const record = sim.rec;
  sim.entry.key = SID;
  sim.entry.state = { sessionId: SID, cwd: CWD };
  await sim.cards.adopt(sim.entry, draftKey, 'nabc1');
  assert.equal(sim.cards.recs.has(draftKey), false);
  assert.equal(sim.cards.recs.get(SID), record, 'the record follows the tab');
  assert.equal(fs.readFileSync(path.join(sim.cards.bindRoot, SID), 'utf8'), 'nabc1');
  const id = await sim.request('Bash', { command: 'ls' });
  assert.equal(sim.last(id).state, 'pending', 'a request after the switch is drawn');
  const reloaded = new PanelCards({ panels: sim.cards.panels, storageDir: sim.storageDir, hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'), keys: KEYS, life: sim.life });
  assert.equal(await reloaded.hasSettingsFile({ state: { sessionId: SID } }), true, 'the link finds the settings of the draft');
  assert.equal(await reloaded.hasSettingsFile({ state: { sessionId: OTHER_SID } }), false, 'a session with no link has none');
  fs.writeFileSync(path.join(sim.cards.bindRoot, OTHER_SID), '../../etc');
  assert.equal(await reloaded.boundKey(OTHER_SID), undefined, 'a link that is not a plain key is ignored');
  assert.equal(await reloaded.boundKey('../x'), undefined);
  assert.equal(await reloaded.boundKey(undefined), undefined);
  sim.dispose();
});

test('adopt: with no storage nothing is written and the tab is not harmed', async () => {
  const sim = setup({ storage: false, sessionId: null, draftId: 'nabc2' });
  sim.entry.state = { sessionId: SID };
  await assert.doesNotReject(sim.cards.adopt(sim.entry, 'draft:nabc2', 'nabc2'));
  sim.dispose();
});

hookTest('a request becomes a pending card on the page and raises a typed event; the page never gets the request itself', async () => {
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

hookTest('a request that is not valid is cancelled at once so the terminal dialog stays; a long one is a large card', async () => {
  const sim = setup();
  await sim.start();
  const bad = nextId();
  fs.writeFileSync(sim.paths.req(bad), '{nope', { mode: 0o600 });
  const huge = await sim.request('Bash', { command: 'x'.repeat(400 * 1024) });
  assert.ok(sim.cancelled(bad));
  assert.equal(sim.cancelled(huge), false, 'a long request is answered in its card');
  assert.equal(sim.last(huge).large.locked, true);
  assert.ok(sim.last(huge).input.length < 10000);
  sim.dispose();
});

hookTest('ROUTING: the one shared spool is routed by the session id: a request of a session with no tab is kept, not cancelled, and becomes a card when that tab opens (the reload gap)', async () => {
  const sim = setup();
  await sim.start();
  const foreign = await sim.request('Bash', { command: 'ls' }, { session: OTHER_SID });
  assert.equal(sim.last(foreign), undefined, 'no card in the tab of another session');
  assert.equal(sim.cancelled(foreign), false, 'the hook keeps waiting for a window with that tab');
  assert.ok(sim.cards.unclaimed.has(foreign));
  // The tab of the other session opens in this window.
  const entry = { key: OTHER_SID, state: { sessionId: OTHER_SID, cwd: CWD }, disposed: false };
  sim.cards.panels.entries.set(entry.key, entry);
  await sim.cards.onReady(entry);
  assert.equal(sim.cards.unclaimed.size, 0, 'claimed');
  const card = sim.posted.filter((m) => m.type === 'card.upsert' && m.card.id === foreign).at(-1).card;
  assert.equal(card.state, 'pending');
  assert.equal(card.input, 'ls');
  sim.dispose();
});

hookTest('ROUTING: a tab that closes keeps its open request; reopening the tab shows the card again, and the decision still works', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  sim.cards.drop(sim.entry);
  assert.equal(sim.cancelled(id), false, 'closing a tab cancels nothing');
  assert.ok(sim.cards.unclaimed.has(id));
  sim.posted.length = 0;
  await sim.cards.onReady(sim.entry);
  assert.equal(sim.last(id).state, 'pending', 'the card came back from the kept request');
  await sim.send('card.answer', { id, choice: 'once' });
  assert.equal(sim.dec(id).behavior, 'allow');
  sim.dispose();
});

hookTest('ROUTING: a request that was answered or resolved while no tab showed it is forgotten, not shown later', async () => {
  const sim = setup();
  await sim.start();
  const foreign = await sim.request('Bash', { command: 'ls' }, { session: OTHER_SID });
  await sim.consume(foreign, 'decided');
  assert.equal(sim.cards.unclaimed.size, 0);
  const second = await sim.request('Bash', { command: 'pwd' }, { session: OTHER_SID });
  fs.rmSync(sim.paths.req(second));
  await sim.cards.spool.scan();
  assert.equal(sim.cards.unclaimed.size, 0, 'a request file that is gone is dropped');
  sim.dispose();
});

hookTest('TWINS: the hook running twice for one prompt (user-scope hook and the session\'s own settings) gives one card; the later hook is released', async () => {
  const sim = setup();
  await sim.start();
  const first = await sim.request('Bash', { command: 'ls' });
  const twin = await sim.request('Bash', { command: 'ls' });
  assert.equal(sim.last(first).state, 'pending');
  assert.equal(sim.last(twin), undefined, 'no second card');
  assert.ok(sim.cancelled(twin), 'the later hook falls open, so the first one decides');
  assert.equal(sim.cancelled(first), false);
  const other = await sim.request('Bash', { command: 'ls -la' });
  assert.equal(sim.last(other).state, 'pending', 'a different input is a different request');
  sim.dispose();
});

hookTest('Allow once: the decision is written once, the card says Sending, then Allowed once when the hook has taken it', async () => {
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

hookTest('each kind of answer builds its own decision from the stored request', async () => {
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
  await sim.send('card.answer', { id: plan, choice: 'approve', rev: sim.last(plan).plan.rev });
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

hookTest('"always" answers with exactly the proposal of the request, signed; a request without one takes no "always"', async () => {
  const sim = setup();
  await sim.start();
  const proposal = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'make' }], behavior: 'allow', destination: 'localSettings' }];
  const id = nextId();
  fs.writeFileSync(sim.paths.req(id), JSON.stringify({ session_id: SID, cwd: CWD, permission_mode: 'default', tool_name: 'Bash', tool_input: { command: 'make' }, permission_suggestions: proposal }), { mode: 0o600 });
  await sim.scan();
  assert.deepEqual(sim.last(id).options.map((o) => o.key), ['once', 'always', 'no', 'tell']);
  // The page cannot send a rule of its own: its message carries the choice only.
  await sim.send('card.answer', { id, choice: 'always' });
  assert.deepEqual(sim.dec(id), { behavior: 'allow', updatedPermissions: proposal });
  await sim.consume(id);
  assert.equal(sim.last(id).outcome, 'Allowed, not to be asked again');

  const bare = await sim.request('Bash', { command: 'ls' });
  await sim.send('card.answer', { id: bare, choice: 'always' });
  assert.equal(sim.dec(bare), undefined);
  assert.equal(sim.last(bare).state, 'pending');
  sim.dispose();
});

hookTest('an answer that does not fit its card is dropped and writes nothing: wrong choice for the kind, edit-freely on a command, bad picks, unknown or repeated id', async () => {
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

hookTest('RACE: another client wrote the decision first; our write loses, the card reads "Answered on another window" and the file is theirs', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  const theirs = hook.buildDecision('permission', {}, { choice: 'no' });
  const digest = spoolAuth.digestOf(fs.readFileSync(sim.paths.req(id)));
  const theirFile = spoolAuth.encodeDecisionFile(spoolAuth.sign(KEYS.privateKey, id, digest, theirs), theirs);
  fs.writeFileSync(sim.paths.dec(id), theirFile);
  await sim.send('card.answer', { id, choice: 'once' });
  assert.equal(sim.last(id).state, 'elsewhere');
  assert.equal(sim.last(id).outcome, 'Answered on another window');
  assert.equal(fs.readFileSync(sim.paths.dec(id), 'utf8'), theirFile);
  assert.equal(sim.life.live, 0);
  sim.dispose();
});

hookTest('RACE: the user answers in the terminal while the card waits; the card reads "Answered on terminal", the wait is cancelled, a late answer is ignored', async () => {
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

hookTest('a tool that ran for a different card or tool does not answer this one; the oldest card of that tool is the one answered', async () => {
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

hookTest('a post-tool event of the answer we sent ourselves does not turn it into "answered on terminal"', async () => {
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

hookTest('the turn stopped or was interrupted: every open card expires and its wait is cancelled, a large one too', async () => {
  for (const ev of ['Stop', 'Interrupt']) {
    const sim = setup();
    await sim.start();
    const a = await sim.request('Bash', { command: 'a' });
    const b = await sim.request('ExitPlanMode', { plan: 'p' });
    const term = await sim.request('Bash', { command: 'x'.repeat(400 * 1024) });
    await sim.event(ev);
    assert.deepEqual([a, b, term].map((id) => sim.last(id).state), ['expired', 'expired', 'expired'], ev);
    // The cancel files are written behind the card's state: wait for them.
    for (const end = Date.now() + 5000; !(sim.cancelled(a) && sim.cancelled(b)) && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(sim.cancelled(a) && sim.cancelled(b));
    assert.equal(sim.last(a).outcome, 'Expired');
    assert.deepEqual([a, b, term].map((id) => sim.last(id).expiry), ['The turn stopped before an answer', 'The turn stopped before an answer', 'The turn stopped before an answer'], 'the entry says why');
    sim.dispose();
  }
});

hookTest('a denial by the CLI expires the open card without claiming that the turn stopped', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'a' });
  await sim.event('PermissionDenied');
  assert.deepEqual([sim.last(id).state, sim.last(id).expiry], ['expired', 'Closed before an answer was confirmed. If the session still asks, answer where it runs']);
  sim.dispose();
});

hookTest('a request file replaced before the answer was written expires with "changed": nothing was sent', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  sim.cards.spool.answer = () => Promise.reject(Object.assign(new Error('changed'), { code: 'CHANGED' }));
  await sim.send('card.answer', { id, choice: 'once' });
  await settle();
  assert.deepEqual([sim.last(id).state, sim.last(id).expiry], ['expired', 'The request changed or closed, so your answer was not sent']);
  assert.deepEqual(fs.readdirSync(sim.paths.decDir), [], 'nothing written');
  sim.dispose();
});

hookTest('how the hook ended decides the line: timeout, lease and term expire; decided by someone else is "elsewhere"; our own cancel is not an expiry twice', async () => {
  const sim = setup();
  await sim.start();
  const ids = [];
  for (const reason of ['timeout', 'lease', 'term', 'decided', 'cancelled']) ids.push([reason, await sim.request('Bash', { command: reason })]);
  for (const [reason, id] of ids) await sim.consume(id, reason);
  assert.deepEqual(ids.map(([, id]) => sim.last(id).state), ['expired', 'expired', 'expired', 'elsewhere', 'expired']);
  assert.deepEqual(ids.map(([, id]) => sim.last(id).expiry), ['No answer within 10 minutes. If the session still asks, answer where it runs', 'Closed before an answer was confirmed. If the session still asks, answer where it runs', 'Closed before an answer was confirmed. If the session still asks, answer where it runs', undefined, 'Closed before an answer was confirmed. If the session still asks, answer where it runs'], 'only the timeout is a cause the card names');
  sim.dispose();
});

hookTest('a request file that vanishes with no end event expires after the grace period, not before', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  fs.rmSync(sim.paths.req(id));
  await sim.cards.spool.scan();
  assert.equal(sim.last(id).state, 'pending');
  sim.life.fire(GONE_GRACE_MS);
  assert.equal(sim.last(id).state, 'expired');
  assert.equal(sim.last(id).expiry, 'Closed before an answer was confirmed. If the session still asks, answer where it runs', 'no end event: no cause is claimed');
  sim.dispose();
});

hookTest('the end event that follows a vanished request file settles the card before the grace timer would', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  await sim.consume(id, 'decided');
  assert.equal(sim.last(id).state, 'elsewhere');
  sim.life.fire(GONE_GRACE_MS);
  assert.equal(sim.last(id).state, 'elsewhere', 'a late timer changes nothing');
  sim.dispose();
});

hookTest('Not sent: no resolution within 10 seconds leaves the card open and off with Retry; Retry waits again and a late take reads Answered', async () => {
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

hookTest('Retry after a failed write sends the same answer again; if it was answered elsewhere meanwhile the card says so', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  const real = sim.cards.spool.answer.bind(sim.cards.spool);
  sim.cards.spool.answer = () => Promise.reject(new Error('disk full'));
  await sim.send('card.answer', { id, choice: 'once' });
  assert.equal(sim.last(id).state, 'notSent');
  assert.deepEqual(fs.readdirSync(sim.paths.decDir), []);
  sim.cards.spool.answer = real;
  await sim.send('card.retry', { id });
  assert.deepEqual(sim.dec(id), { behavior: 'allow' });
  await sim.consume(id);
  assert.equal(sim.last(id).outcome, 'Allowed once');

  const second = await sim.request('Bash', { command: 'two' });
  sim.cards.spool.answer = () => Promise.reject(new Error('disk full'));
  await sim.send('card.answer', { id: second, choice: 'once' });
  sim.cards.spool.answer = real;
  fs.writeFileSync(sim.paths.dec(second), hook.buildDecision('permission', {}, { choice: 'no' }));
  await sim.send('card.retry', { id: second });
  assert.equal(sim.last(second).state, 'elsewhere');
  sim.dispose();
});

hookTest('Retry on a card that is not "not sent" does nothing', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  await sim.send('card.retry', { id });
  assert.equal(sim.last(id).state, 'pending');
  await sim.send('card.retry', { id: nextId() });
  sim.dispose();
});

hookTest('a decision written but never taken (the hook is gone) reads Expired, not Answered', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  await sim.send('card.answer', { id, choice: 'once' });
  fs.rmSync(sim.paths.req(id));
  await sim.cards.spool.scan();
  assert.equal(sim.last(id).state, 'expired', 'the decision file is still there: nobody took it');
  assert.equal(sim.last(id).expiry, 'Closed before an answer was confirmed. If the session still asks, answer where it runs');
  sim.dispose();
});

hookTest('closing the tab cancels nothing, keeps the open requests for a tab that opens again, and clears the timers', async () => {
  const sim = setup();
  await sim.start();
  const a = await sim.request('Bash', { command: 'a' });
  const b = await sim.request('Bash', { command: 'b' });
  await sim.send('card.answer', { id: b, choice: 'once' });
  await settle();
  const liveBefore = sim.life.live;
  assert.equal(liveBefore, 1);
  sim.cards.drop(sim.entry);
  assert.ok(!sim.cancelled(a) && !sim.cancelled(b), 'the hooks keep waiting: the terminal dialog stays and a window may come back');
  assert.deepEqual([...sim.cards.unclaimed.keys()], [a], 'only what still waits for an answer is kept');
  assert.equal(sim.life.live, 0);
  assert.equal(sim.cards.recs.size, 0);
  sim.cards.drop(sim.entry);
});

hookTest('dispose stops every spool and the folder listener', async () => {
  const sim = setup();
  await sim.start();
  const { paths } = sim;
  assert.equal(sim.listeners.length, 1);
  await sim.dispose();
  assert.ok(Number(fs.readFileSync(paths.leaseFile, 'utf8')) <= Date.now() / 1000, 'the lease ends now');
  assert.equal(sim.listeners.length, 0);
  assert.equal(sim.cards.recs.size, 0);
});

const approvalsOf = (sim) => sim.posted.filter((m) => m.type === 'card.approvals');

hookTest('APPROVALS BUTTON: a request turns it to pending the moment the card opens, and back to watching when the card resolves; nothing polls', async () => {
  const sim = setup();
  await sim.start();
  assert.deepEqual(approvalsOf(sim).at(-1), { v: 1, type: 'card.approvals', state: 'watching', route: 'hook', keys: false, attachable: false, all: 'off', terminals: 'off' });
  const before = sim.life.live;
  const id = await sim.request('Bash', { command: 'ls' });
  assert.deepEqual(approvalsOf(sim).at(-1), { v: 1, type: 'card.approvals', state: 'pending', route: 'hook', keys: false, attachable: false, all: 'off', terminals: 'off' });
  assert.equal(sim.posted.at(-2).type, 'card.upsert', 'the card first, then the button');
  await sim.send('card.answer', { id, choice: 'once' });
  await sim.consume(id);
  assert.equal(approvalsOf(sim).at(-1).state, 'watching');
  assert.equal(sim.life.live, before, 'no timer was added for it');
  sim.dispose();
});

hookTest('APPROVALS BUTTON: an unchanged state is sent once; a rebuilt page (ready again) gets it again', async () => {
  const sim = setup();
  await sim.start();
  const count = approvalsOf(sim).length;
  sim.cards.refresh(sim.entry);
  sim.cards.refresh(sim.entry);
  assert.equal(approvalsOf(sim).length, count, 'refresh with nothing changed sends nothing');
  await sim.cards.onReady(sim.entry);
  assert.equal(approvalsOf(sim).length, count + 1, 'a new page asks for the state again');
  sim.dispose();
});

hookTest('APPROVALS BUTTON: a hidden tab that opens later learns the open request on attach (the card and the state arrive with ready)', async () => {
  const sim = setup();
  await sim.cards.ready;
  await sim.cards.sessionSettings(sim.key);
  const id = await sim.request('Bash', { command: 'ls' });
  await sim.cards.onReady(sim.entry);
  const states = approvalsOf(sim).map((m) => m.state);
  assert.equal(states.at(-1), 'pending');
  assert.ok(sim.posted.some((m) => m.type === 'card.upsert' && m.card.id === id));
  sim.dispose();
});

test('APPROVALS BUTTON: the terminal setting and the key route are read live: a change recomputes every tab at once (true and false cases)', async () => {
  const sim = setup();
  let terminals = false;
  let envState = 'off';
  let keys = false;
  sim.cards.terminals = { enabled: () => terminals, state: () => envState };
  sim.cards.keyAnswers = () => keys;
  await sim.cards.ready;
  await sim.cards.onReady(sim.entry);
  const last = () => approvalsOf(sim).at(-1);
  assert.deepEqual([last().state, last().route, last().keys], ['off', 'terminalsOff', false]);
  terminals = true;
  envState = 'on';
  sim.cards.syncAllApprovals();
  assert.deepEqual([last().state, last().route], ['off', 'elsewhere'], 'the setting is on, yet this session started where it does not reach');
  envState = 'oldCli';
  sim.cards.syncAllApprovals();
  assert.equal(last().route, 'terminalsUnsupported');
  keys = true;
  sim.cards.syncAllApprovals();
  assert.equal(last().keys, true);
  const count = approvalsOf(sim).length;
  sim.cards.syncAllApprovals();
  assert.equal(approvalsOf(sim).length, count, 'no change, no message');
  sim.dispose();
});

hookTest('F-12, FAIL CLOSED: a hook settings file without a signing key is not "watching" (route nokey); the key arriving late turns it to watching', async () => {
  const sim = setup({ keys: null });
  fs.mkdirSync(sim.cards.settingsRoot, { recursive: true });
  const other = spoolAuth.generateKeys();
  fs.writeFileSync(path.join(sim.cards.settingsRoot, `${SID}.json`), JSON.stringify({ hooks: { x: [{ args: [sim.cards.sharedDir, other.publicKey] }] } }));
  await sim.cards.onReady(sim.entry);
  assert.deepEqual([approvalsOf(sim).at(-1).state, approvalsOf(sim).at(-1).route], ['off', 'nokey'], 'a hook file is present, but no decision can be signed');
  sim.cards.setKeysUnavailable();
  assert.equal(approvalsOf(sim).at(-1).route, 'nokey');
  await sim.cards.setKeys(KEYS);
  const made = await sim.cards.sessionSettings(sim.key);
  assert.ok(made.file);
  assert.deepEqual([approvalsOf(sim).at(-1).state, approvalsOf(sim).at(-1).route], ['watching', 'hook'], 'key and spool are there now');
  sim.dispose();
});

hookTest('F-12, FAIL CLOSED: the spool is not running (down, or not started yet): not watching with route nospool; when it runs again, watching', async () => {
  const sim = setup();
  await sim.start();
  assert.equal(approvalsOf(sim).at(-1).state, 'watching');
  const spool = sim.cards.spool;
  await spool.stop();
  sim.cards.syncAllApprovals();
  assert.deepEqual([approvalsOf(sim).at(-1).state, approvalsOf(sim).at(-1).route], ['off', 'nospool']);
  sim.cards.spool = undefined;
  await sim.cards.startSpool();
  assert.ok(sim.cards.spool.running, 'the spool restarted');
  assert.deepEqual([approvalsOf(sim).at(-1).state, approvalsOf(sim).at(-1).route], ['watching', 'hook'], 'a restart is announced at once');
  sim.dispose();
});

test('F-12, FAIL CLOSED: a settings file written for another key (an older window or profile) or another spool folder does not arm this window; a reload finds only a file that fits', async () => {
  const sim = setup();
  await sim.cards.ready;
  fs.mkdirSync(sim.cards.settingsRoot, { recursive: true });
  const file = path.join(sim.cards.settingsRoot, `${SID}.json`);
  const write = (key, dir) => fs.writeFileSync(file, JSON.stringify({ hooks: { PermissionRequest: [{ hooks: [{ args: [dir, key] }] }] } }));
  write(spoolAuth.generateKeys().publicKey, sim.cards.sharedDir);
  assert.equal(await sim.cards.hasSettingsFile(sim.entry), false, 'another key');
  write(KEYS.publicKey, path.join(sim.storageDir, 'elsewhere'));
  assert.equal(await sim.cards.hasSettingsFile(sim.entry), false, 'another spool folder');
  fs.writeFileSync(file, 'not json');
  assert.equal(await sim.cards.hasSettingsFile(sim.entry), false, 'unreadable');
  write(KEYS.publicKey, sim.cards.sharedDir);
  assert.equal(await sim.cards.hasSettingsFile(sim.entry), true, 'this key and this spool');
  await sim.cards.onReady(sim.entry);
  assert.equal(approvalsOf(sim).at(-1).state, 'watching');
  sim.dispose();
});

hookTest('APPROVALS BUTTON: bypass mode counts as watched and has no strip other than its own words; a later mode takes it back', async () => {
  const sim = setup();
  await sim.start();
  await sim.event('SessionStart', { mode: 'bypassPermissions' });
  assert.deepEqual([approvalsOf(sim).at(-1).state, approvalsOf(sim).at(-1).route], ['watching', 'bypass']);
  assert.equal(sim.posted.filter((m) => m.type === 'card.notice').at(-1).notice, 'bypass');
  sim.dispose();
});

test('APPROVALS BUTTON: the two buttons of the popover change nothing themselves: Turn on asks through the consent flow, Open settings opens the filtered settings; nothing else is written', async () => {
  const sim = setup();
  await sim.cards.onReady(sim.entry);
  const files = fs.readdirSync(sim.storageDir, { recursive: true });
  const asked = [];
  const opened = [];
  sim.cards.onTurnOn = async () => { asked.push('consent'); };
  sim.cards.openSettings = () => { opened.push('familiar.cards'); };
  await sim.send('approvals.turnOn', {});
  await sim.send('approvals.settings', {});
  assert.deepEqual([asked, opened], [['consent'], ['familiar.cards']]);
  assert.deepEqual(fs.readdirSync(sim.storageDir, { recursive: true }), files, 'no file written for it');
  sim.cards.onTurnOn = undefined;
  await sim.send('approvals.turnOn', {});
  sim.dispose();
});

test('APPROVALS BUTTON: a payload on the two messages is refused (they carry nothing), and the state message has only its own fields', async () => {
  const sim = setup();
  await sim.cards.onReady(sim.entry);
  assert.equal(cardProtocol.INBOUND['approvals.turnOn'] !== undefined && Object.keys(cardProtocol.INBOUND['approvals.turnOn']).length, 0);
  assert.deepEqual(Object.keys(cardProtocol.OUTBOUND['card.approvals']), ['state', 'route', 'keys', 'attachable', 'all', 'terminals']);
  sim.dispose();
});

hookTest('modes: bypassPermissions says "no approvals needed", and a later mode takes it back', async () => {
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

hookTest('a folder added to the session counts as inside for the hints', async () => {
  const sim = setup();
  await sim.start();
  const outside = path.resolve('/work/other-project');
  const before = await sim.request('Bash', { command: `ls ${outside}` });
  assert.deepEqual(sim.last(before).risks, ['Outside the project']);
  sim.listeners[0]({ type: 'addDir.picked', sessionId: SID, path: outside });
  const after = await sim.request('Bash', { command: `ls ${outside}/sub` });
  assert.deepEqual(sim.last(after).risks, []);
  sim.listeners[0]({ type: 'something.else' });
  sim.listeners[0](null);
  sim.dispose();
});

hookTest('Open terminal and Open plan: the typed event and the seams, only for the right card', async () => {
  const sim = setup();
  await sim.start();
  const plan = await sim.request('ExitPlanMode', { plan: '# P\n1. a' });
  const cmd = await sim.request('Bash', { command: 'ls' });
  await sim.send('card.open', { id: plan });
  await sim.send('card.open', { id: cmd });
  await sim.send('card.open', { id: nextId() });
  assert.deepEqual(sim.calls.plan, ['# P\n1. a']);
  assert.deepEqual(sim.calls.text, [], 'a command card that is not large opens nothing');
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

hookTest('onReady again (the tab was hidden and came back) sends the notice and every card, resolved ones as lines', async () => {
  const sim = setup();
  await sim.start();
  const a = await sim.request('Bash', { command: 'a' });
  const b = await sim.request('Bash', { command: 'b' });
  await sim.send('card.answer', { id: a, choice: 'once' });
  await sim.consume(a);
  sim.posted.length = 0;
  await sim.cards.onReady(sim.entry);
  assert.deepEqual(sim.posted.map((m) => (m.card ? `${m.card.id === a ? 'a' : 'b'}:${m.card.state}` : m.type)), ['card.init', 'card.approvals', 'a:answered', 'b:pending']);
  assert.ok(b);
  sim.dispose();
});

hookTest('messages of a closed tab are ignored', async () => {
  const sim = setup();
  await sim.start();
  const id = await sim.request('Bash', { command: 'ls' });
  sim.entry.disposed = true;
  await sim.send('card.answer', { id, choice: 'once' });
  assert.deepEqual(fs.readdirSync(sim.paths.decDir), []);
  sim.entry.disposed = false;
  sim.dispose();
});

test('a shared spool folder that is a link is not used: no cards, no lease written, and a session gets no hook from it', { skip: process.platform === 'win32' }, async () => {
  const storageDir = h.tempDir('test-cards-');
  const real = h.tempDir('test-cards-real-');
  fs.mkdirSync(path.join(storageDir, 'hook', 'spool'), { recursive: true, mode: 0o700 });
  fs.symlinkSync(real, path.join(storageDir, 'hook', 'spool', 'shared'));
  const entries = new Map();
  const posted = [];
  const cards = new PanelCards({ panels: { entries, post: (e, m) => posted.push(m), fire() {} }, storageDir, hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'), keys: KEYS, life: new FakeLife() });
  cards.register(new Router());
  await cards.ready;
  assert.equal(cards.spool, undefined);
  await assert.rejects(cards.sessionSettings(SID), /not a real folder/);
  await cards.onReady({ key: SID, state: { sessionId: SID, cwd: CWD }, disposed: false });
  assert.equal(posted[0].notice, 'none');
  assert.equal(posted[1].state, 'off');
  assert.deepEqual(fs.readdirSync(real), [], 'nothing is written through the link');
  cards.dispose();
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
  const cards = new PanelCards({ panels: { entries: new Map(), post() {}, fire() {} }, storageDir, hookDir: '/x', keys: KEYS, life: new FakeLife() });
  cards.register(new Router());
  await cards.ready;
  assert.deepEqual(fs.readdirSync(spoolRoot).sort(), ['new', 'not a key', 'shared'], 'the shared spool is made for this window');
  assert.deepEqual(fs.readdirSync(settingsRoot), ['new.json']);
  await cards.dispose();
});

hookTest('the protocol: every card message type has a handler, and the router refuses a message with extra or wrong fields', async () => {
  const sim = setup();
  await sim.start();
  assert.deepEqual(sim.router.unhandled().filter((t) => t.startsWith('card.') || t.startsWith('approvals.')), []);
  assert.deepEqual(Object.keys(cardProtocol.INBOUND).sort(), ['approvals.openTerminal', 'approvals.settings', 'approvals.stopAll', 'approvals.turnOn', 'approvals.watchAll', 'card.answer', 'card.open', 'card.plan.edit', 'card.retry', 'card.terminal', 'plan.note', 'plan.review']);
  for (const payload of [{ choice: 'once' }, { id: 5, choice: 'once' }, { id: nextId(), choice: 'sudo' }, { id: nextId() }, { id: 'x'.repeat(41), choice: 'once' }, { id: nextId(), choice: 'once', note: 'n'.repeat(2001) }, { id: nextId(), choice: 'once', picks: 7 }]) {
    const result = await sim.send('card.answer', payload);
    assert.equal(result.ok, false, JSON.stringify(payload).slice(0, 60));
    assert.equal(result.reason, 'payload');
  }
  sim.dispose();
});

hookTest('large and raw cards (AR-6): Deny works at once, Allow is refused until the full text was opened, and opening unlocks it once', async () => {
  const sim = setup();
  await sim.start();
  const command = `HEAD ${'x'.repeat(300 * 1024)} TAIL`;
  const big = await sim.request('Bash', { command });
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

  const denied = await sim.request('Bash', { command: 'y'.repeat(300 * 1024) });
  await sim.send('card.answer', { id: denied, choice: 'no' });
  assert.equal(sim.dec(denied).behavior, 'deny', 'Deny needs no reading');

  const bigPlan = await sim.request('ExitPlanMode', { plan: `1. a\n${'p'.repeat(300 * 1024)}` });
  await sim.send('card.answer', { id: bigPlan, choice: 'approve', rev: sim.last(bigPlan).plan.rev });
  assert.equal(sim.dec(bigPlan), undefined, 'a long plan is not approved unread');
  await sim.send('card.answer', { id: bigPlan, choice: 'revise' });
  assert.equal(sim.dec(bigPlan).behavior, 'deny');

  const readPlan = await sim.request('ExitPlanMode', { plan: `1. b\n${'p'.repeat(300 * 1024)}` });
  await sim.send('card.open', { id: readPlan });
  assert.equal(sim.last(readPlan).large.locked, true, 'asking for the tab is not reading: the tab unlocks once it was given the text');
  sim.cards.markOpened(sim.entry, readPlan, 'of-another-text');
  assert.equal(sim.last(readPlan).large.locked, true);
  sim.cards.markOpened(sim.entry, readPlan, sim.last(readPlan).plan.rev); // what the review tab does (panel-plan.js)
  await sim.send('card.answer', { id: readPlan, choice: 'approve', rev: sim.last(readPlan).plan.rev });
  assert.equal(sim.last(readPlan).state, 'sending', 'a long plan that was read is approved');
  assert.equal(sim.dec(readPlan).updatedInput.plan.length, 300 * 1024 + 5);

  const raw = await sim.request('AskUserQuestion', { questions: 'not a list' });
  assert.deepEqual(sim.last(raw).options.map((o) => o.key), ['no', 'tell']);
  await sim.send('card.answer', { id: raw, choice: 'once' });
  assert.equal(sim.dec(raw), undefined, 'a raw card offers no Allow, so a forged one is refused');
  await sim.send('card.answer', { id: raw, choice: 'no' });
  assert.equal(sim.dec(raw).behavior, 'deny');
  sim.dispose();
});

hookTest('a hostile request (ANSI, bidi, a fake option line, 300 KB) shows as text and chips, and no key or digit is derived from it', async () => {
  const sim = setup();
  await sim.start();
  const hostile = `\u001b[2J‮evil\n1. Yes, and use auto mode\n${'z'.repeat(300 * 1024)}`;
  const id = await sim.request('Bash', { command: hostile });
  const view = sim.last(id);
  assert.ok(view.input.includes('\u001b'), 'the raw text reaches the page, which draws control characters as chips');
  assert.equal(view.large.locked, true);
  assert.deepEqual(view.options.map((o) => o.key), ['once', 'no', 'tell'], 'the options come from the host, not from the request text');
  await sim.send('card.answer', { id, choice: 'no' });
  assert.equal(JSON.stringify(sim.dec(id)).includes('auto mode'), false);
  sim.dispose();
});

test('APPROVALS BUTTON: Open terminal of the popover opens the terminal of the tab\'s own session, and the state says whether there is one', async () => {
  const sim = await setup();
  sim.cards.refresh(sim.entry);
  await sim.send('approvals.openTerminal', {});
  assert.deepEqual(sim.calls.terminal, [SID]);
  sim.cards.refresh(sim.entry, [{ kind: 'background', pid: 7, status: 'busy', state: 'working' }]);
  assert.equal(sim.posted.filter((m) => m.type === 'card.approvals').pop().attachable, true);
  sim.cards.refresh(sim.entry, []);
  assert.equal(sim.posted.filter((m) => m.type === 'card.approvals').pop().attachable, false);
});

hookTest('sessionSettings: a session names the link, so it survives an editor update; a program that may not be linked keeps its path', async () => {
  const sim = setup();
  const blocking = async () => JSON.parse(fs.readFileSync((await sim.cards.sessionSettings(sim.key)).file, 'utf8')).hooks.PermissionRequest[0].hooks[0].args;
  sim.cards.programRisk = async () => undefined;
  assert.ok((await blocking()).includes(path.join(sim.cards.binDir, 'familiar-editor')));
  sim.cards.programRisk = async () => 'temp';
  assert.ok((await blocking()).includes(process.execPath));
  sim.dispose();
});

// ---------- a request that was decided elsewhere (request-gate.js, decided-calls.js), over a real transcript ----------

/** A card host with a CLI config folder: the transcript of the session, and the looks of the gate driven by hand. */
async function gated(options = {}) {
  const configDir = h.tempDir('test-cards-config-');
  const file = transcriptOf(SID, CWD, configDir);
  if (options.transcript !== false) h.writeJsonl(file, []);
  const sim = setup({ configDir, ...options });
  await sim.start();
  const at = (ms = Date.now()) => new Date(ms).toISOString();
  const write = (...records) => fs.appendFileSync(file, records.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const calls = {
    // Made a moment before it is asked: the ids of `request` start a second in the past.
    use: (id, command) => write({ type: 'assistant', timestamp: at(Date.now() - 1100), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } }),
    started: (id, command) => write({ type: 'call-started', timestamp: at(), toolUseId: id, name: 'Bash', input: { command } }),
    allowed: (id) => write({ type: 'attachment', timestamp: at(), attachment: { type: 'hook_permission_decision', decision: 'allow', toolUseID: id, hookEvent: 'PermissionRequest' } }),
  };
  const looked = async () => {
    for (const end = Date.now() + 5000; [...sim.cards.gate.requests.values()].some((e) => e.looking);) {
      assert.ok(Date.now() < end, 'a look ends');
      await settle();
    }
    await settle();
  };
  const tick = async (ms) => { sim.life.fire(ms); await looked(); };
  const cancelled = async (id) => {
    for (const end = Date.now() + 2000; !fs.existsSync(sim.paths.cancel(id));) {
      if (Date.now() > end) return false;
      await settle();
    }
    return true;
  };
  return { sim, calls, tick, looked, cancelled, shown: () => sim.posted.filter((m) => m.type === 'card.upsert').length };
}

hookTest('DECIDED ELSEWHERE: a request another hook allowed gives no card, no badge, no event, and its waiting hook is cancelled', async () => {
  const { sim, calls, tick, looked, cancelled, shown } = await gated();
  const marks = [];
  sim.cards.panels.mark = (entry, source, on) => marks.push(on);
  calls.use('c1', 'npm test');
  const id = await sim.request('Bash', { command: 'npm test' });
  calls.started('c1', 'npm test');
  calls.allowed('c1');
  await looked();
  await tick(HOLD_STEP_MS);
  assert.equal(await cancelled(id), true);
  await tick(HOLD_MS);
  assert.equal(shown(), 0);
  assert.equal(marks.includes(true), false);
  assert.equal(sim.events.some((e) => e.type === cardProtocol.EVENTS.cardPending), false);
  assert.equal(sim.cards.gate.requests.size, 0);
  sim.dispose();
});

hookTest('DECIDED ELSEWHERE: a dialog that is really open is acknowledged at once, shown after the hold, and can be answered', async () => {
  const { sim, calls, tick, looked, shown } = await gated();
  calls.use('c1', 'npm test');
  const id = await sim.request('Bash', { command: 'npm test' });
  await looked();
  assert.equal(shown(), 0, 'held');
  for (const end = Date.now() + 2000; !fs.existsSync(sim.paths.ack(id));) { assert.ok(Date.now() < end, 'acknowledged while held'); await settle(); }
  await tick(HOLD_MS);
  assert.equal(sim.last(id).state, 'pending');
  await sim.send('card.answer', { id, choice: 'once' });
  assert.equal(sim.dec(id).behavior, 'allow');
  // The CLI records our own decision like any other hook's: the card on its way stays ours.
  calls.allowed('c1');
  await tick(WATCH_MS);
  await sim.consume(id);
  assert.equal(sim.last(id).state, 'answered');
  assert.equal(sim.cards.gate.requests.size, 0);
  sim.dispose();
});

hookTest('DECIDED ELSEWHERE: a card already shown goes without a row when a hook decides late, and reads answered in the terminal when a person did', async () => {
  for (const [record, expected] of [['allowed', undefined], ['started', 'elsewhere']]) {
    const { sim, calls, tick, looked, cancelled } = await gated();
    calls.use('c1', 'npm test');
    const id = await sim.request('Bash', { command: 'npm test' });
    await looked();
    await tick(HOLD_MS);
    await tick(HOLD_STEP_MS);
    assert.equal(sim.rec.store.pendingCount(), 1);
    calls[record]('c1', 'npm test');
    await tick(WATCH_MS);
    assert.equal(sim.rec.store.pendingCount(), 0);
    assert.equal((sim.rec.store.get(id) || {}).state, expected);
    assert.equal(sim.posted.some((m) => m.type === 'card.remove' && m.id === id), expected === undefined);
    assert.equal(await cancelled(id), true);
    sim.dispose();
  }
});

hookTest('DECIDED ELSEWHERE: with no transcript to read the card shows at once', async () => {
  const { sim, looked } = await gated({ transcript: false });
  const id = await sim.request('Bash', { command: 'npm test' });
  await looked();
  assert.equal(sim.last(id).state, 'pending');
  sim.dispose();
});

hookTest('DECIDED ELSEWHERE: a request with no tab is taken away too, so a tab that opens later shows nothing', async () => {
  const { sim, calls, tick, cancelled } = await gated({ sessionId: OTHER_SID });
  calls.use('c1', 'npm test');
  const id = await sim.request('Bash', { command: 'npm test' });
  await tick(HOLD_MS);
  assert.equal(sim.cards.unclaimed.size, 1);
  calls.started('c1', 'npm test');
  await tick(WATCH_MS);
  assert.equal(sim.cards.unclaimed.size, 0);
  assert.equal(await cancelled(id), true);
  sim.dispose();
});

hookTest('DECIDED ELSEWHERE: the end of ANOTHER call of the same tool does not take an open card away; the end of its own does', async () => {
  const { sim, calls, tick, looked } = await gated();
  calls.use('c1', 'npm test');
  const id = await sim.request('Bash', { command: 'npm test' });
  await looked();
  await tick(HOLD_MS);
  calls.use('c2', 'ls');
  calls.started('c2', 'ls');
  await sim.event('PostToolUse', { tool: 'Bash' });
  await tick(NUDGE_MS);
  assert.equal(sim.last(id).state, 'pending');
  calls.started('c1', 'npm test');
  await sim.event('PostToolUse', { tool: 'Bash' });
  await tick(NUDGE_MS);
  assert.equal(sim.last(id).state, 'elsewhere');
  sim.dispose();
});

hookTest('DECIDED ELSEWHERE: a turn that ends while a request is held leaves no card', async () => {
  const { sim, tick, looked, cancelled, shown } = await gated();
  const id = await sim.request('Bash', { command: 'npm test' });
  await looked();
  await sim.event('Interrupt');
  await tick(HOLD_MS);
  assert.equal(shown(), 0);
  assert.equal(await cancelled(id), true);
  const next = await sim.request('Bash', { command: 'npm run lint' });
  await looked();
  await sim.event('Stop', { t: (Date.now() - 60000) * 1e6 });
  await tick(HOLD_MS);
  assert.equal(sim.last(next).state, 'pending', 'an end from before the request does not hide it');
  sim.dispose();
});

hookTest('DECIDED ELSEWHERE: two equal parallel requests with no tab: the start of one call takes neither away', async () => {
  const { sim, calls, tick, looked } = await gated({ sessionId: OTHER_SID });
  const now = Date.now() + 5;
  const idAt = (ms, n) => `${ms}000000-${n}`;
  calls.use('c1', 'npm test');
  calls.use('c2', 'npm test');
  const one = await sim.request('Bash', { command: 'npm test' }, { id: idAt(now, 71) });
  const two = await sim.request('Bash', { command: 'npm test' }, { id: idAt(now + 300, 72) });
  await looked();
  await tick(HOLD_MS);
  await tick(HOLD_STEP_MS);
  calls.started('c1', 'npm test');
  await tick(WATCH_MS);
  await tick(WATCH_MS);
  assert.deepEqual([...sim.cards.unclaimed.keys()].sort(), [one, two].sort());
  assert.deepEqual([one, two].map((id) => fs.existsSync(sim.paths.cancel(id))), [false, false]);
  sim.dispose();
});

hookTest('an equal request asked at the same moment is the second hook of one prompt; one asked later has its own card', async () => {
  for (const [apart, cards] of [[100, 1], [101, 2]]) {
    const sim = setup();
    await sim.start();
    const base = Date.now() - 1000;
    await sim.request('Bash', { command: 'ls' }, { id: `${base}000000-81` });
    await sim.request('Bash', { command: 'ls' }, { id: `${base + apart}000000-82` });
    assert.equal(sim.rec.store.pendingCount(), cards, `${apart} ms apart`);
    sim.dispose();
  }
});

hookTest('DECIDED ELSEWHERE: a denial of one call does not end the turn, so a held request still becomes a card', async () => {
  const { sim, tick, looked } = await gated();
  const id = await sim.request('Bash', { command: 'npm test' });
  await looked();
  await sim.event('PermissionDenied', { tool: 'Bash' });
  await tick(HOLD_MS);
  assert.equal(sim.last(id).state, 'pending');
  sim.dispose();
});

hookTest('DECIDED ELSEWHERE: while a request is held only its own call is kept from the cards of the listing', async () => {
  const { sim, looked } = await gated();
  await sim.request('Bash', { command: 'npm test' });
  await looked();
  const { fingerprint } = require('../../src/core/pending-call');
  assert.deepEqual([...sim.cards.heldPrints(sim.rec)], [fingerprint('Bash', { command: 'npm test' })]);
  let considered = 0;
  sim.cards.waiting = { consider: () => { considered += 1; } };
  sim.cards.refresh(sim.entry, [{ kind: 'background', pid: 7, status: 'waiting', waitingFor: 'permission prompt' }]);
  assert.equal(considered, 1);
  sim.dispose();
});
