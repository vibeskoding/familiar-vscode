'use strict';
// The plan card's host side against a real spool folder and a real plan file under <repo>/.cache (panel-cards.js, panel-plan-edit.js): each
// answer, an edited plan, a change by someone else, links and paths outside the plans folder, a plan another hook or window answered. The
// hook, the editor, the file watcher and the timers are played by the test, so nothing here waits for a clock.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake } = require('./fake-vscode');
const h = require('../core/helpers');
const spoolAuth = require('../../src/core/spool-auth');

const KEYS = spoolAuth.generateKeys();
const fake = installFake(createFake({}));
const { PanelCards, SEND_TIMEOUT_MS } = require('../../src/vscode/panel-cards');
const { SETTLE_MS } = require('../../src/vscode/panel-plan-edit');
const { Router } = require('../../src/vscode/panel-router');
const { HOLD_MS, HOLD_STEP_MS } = require('../../src/core/request-gate');
const { transcriptOf } = require('../../src/core/sources');
const { planKey, ReviewStore } = require('../../src/core/plan-review');
const { PlanReviewPanel } = require('../../src/vscode/panel-plan');

const hookTest = (name, fn) => test(name, { skip: h.NO_APPROVAL_HOOK }, fn);
const SID = '33333333-3333-4333-8333-333333333333';
const CWD = path.resolve('/work/app');
const PLAN = '# Plan\n\n1. Write `a.txt`.';
const open = [];
let counter = 0;

test.after(async () => {
  for (const sim of open) await sim.cards.dispose();
  fake.uninstall();
  h.cleanup();
});

const turn = () => new Promise((resolve) => setImmediate(resolve));

/** Wait for what `holds` says, not for a time. */
async function until(holds, what) {
  for (const end = Date.now() + 5000; !holds();) {
    assert.ok(Date.now() < end, what);
    await turn();
  }
}

class Life {
  constructor() { this.timers = []; }
  setTimeout(fn, ms) { const timer = { fn, ms, off: false }; this.timers.push(timer); return timer; }
  clearTimeout(timer) { if (timer) timer.off = true; }
  sleep() { return Promise.resolve(); }
  fire(ms) { for (const t of this.timers.filter((x) => x.ms === ms && !x.off)) { t.off = true; t.fn(); } }
}

/**
 * A card host with a config folder, one tab, and an editor and a watcher that the test drives. `beside` is another host: this one is then a
 * second window (or the window after a reload) on the same folders.
 */
async function setup({ planAuto, beside } = {}) {
  const configDir = beside ? beside.configDir : h.tempDir('test-plan-card-config-');
  const storageDir = beside ? beside.storageDir : h.tempDir('test-plan-card-');
  const plans = path.join(configDir, 'plans');
  fs.mkdirSync(plans, { recursive: true });
  const transcript = transcriptOf(SID, CWD, configDir);
  h.writeJsonl(transcript, []);
  const posted = [];
  const opened = [];
  const dirty = new Set();
  const saves = [];
  const watchers = [];
  const outcomes = [];
  const entries = new Map();
  const entry = { key: SID, state: { sessionId: SID, cwd: CWD }, disposed: false };
  entries.set(SID, entry);
  const life = new Life();
  const cards = new PanelCards({
    panels: { entries, post: (e, m) => posted.push(m), fire: () => {} }, storageDir, hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'),
    keys: KEYS, life, configDir, planAuto, spoolOptions: { scanMs: 3600000, renewMs: 3600000 },
    planEditor: { open: async (file) => opened.push(file), unsaved: (file) => dirty.has(file), onSave: (listener) => { saves.push(listener); return { dispose: () => saves.splice(0) }; } },
    planWatch: (folder, listener) => { const w = { folder, listener, closed: false, on() {}, close() { this.closed = true; } }; watchers.push(w); return w; },
  });
  const router = new Router();
  cards.register(router);
  cards.onPlanOutcome = (sessionId) => outcomes.push(sessionId);
  await cards.ready;
  await cards.sessionSettings(SID);
  await cards.onReady(entry);
  const sim = {
    configDir, storageDir, entries,
    cards, entry, posted, opened, dirty, watchers, plans, outcomes, transcript, life, saves,
    file: path.join(plans, 'quiet-brown-fox.md'),
    card: () => (posted.filter((m) => m.type === 'card.upsert').pop() || {}).card,
    item: (id) => cards.recs.get(SID).store.get(id),
    send: (type, payload) => router.dispatch(entry, { v: 1, type, ...payload }),
    /** The request the CLI's hook writes, with the plan in the file it names, as a card whose file was read. */
    async request(plan, { planFilePath = sim.file, write = true } = {}) {
      if (write) fs.writeFileSync(planFilePath, plan);
      const id = `${Date.now() - 1000}${String((counter += 1)).padStart(6, '0')}-${4000 + counter}`;
      fs.writeFileSync(cards.spool.paths.req(id), JSON.stringify({ session_id: SID, cwd: CWD, permission_mode: 'plan', tool_name: 'ExitPlanMode', tool_input: { plan, planFilePath } }), { mode: 0o600 });
      await cards.spool.scan();
      life.fire(HOLD_MS);
      await until(() => sim.item(id), 'a card');
      await sim.item(id).planCheck;
      return id;
    },
    /** A save in the editor of `text` to the plan's file. */
    async save(text, file = sim.file) {
      fs.writeFileSync(file, text);
      for (const listener of saves) listener(file, { getText: () => text });
      await until(() => sim.card().plan.text === text, 'the saved text on the card');
    },
    approve: (id, rev = sim.card().plan.rev) => sim.send('card.answer', { id, choice: 'approve', rev }),
    decision(id) {
      if (!fs.existsSync(cards.spool.paths.dec(id))) return undefined;
      return JSON.parse(spoolAuth.decodeDecisionFile(fs.readFileSync(cards.spool.paths.dec(id), 'utf8')).text).hookSpecificOutput.decision;
    },
    async outcome(plan = PLAN) {
      await cards.outcomes.load(SID);
      return cards.outcomes.find(SID, { call: 'toolu_plan', plan: planKey(plan) });
    },
  };
  open.push(sim);
  return sim;
}

hookTest('a plan with its file: Edit plan opens it, a save shows on the card as edited by you, and the approval goes on with that text', async () => {
  const sim = await setup();
  const id = await sim.request(PLAN);
  assert.deepEqual([sim.card().plan.edit, sim.card().plan.source, sim.card().plan.note], [true, undefined, undefined]);
  await sim.send('card.plan.edit', { id });
  assert.deepEqual(sim.opened, [sim.file], 'the file of the stored request, nothing the page said');
  const first = sim.card().plan.rev;
  await sim.save(`${PLAN}\n2. Check it.`);
  assert.deepEqual([sim.card().plan.source, sim.card().state], ['you', 'pending']);
  await sim.approve(id, first);
  assert.equal(sim.decision(id), undefined, 'the text of before is not approved');
  assert.equal(sim.card().plan.note, 'changed');
  await sim.approve(id);
  const decision = sim.decision(id);
  assert.deepEqual([decision.behavior, decision.updatedInput.plan, decision.updatedInput.planFilePath, decision.updatedPermissions[0].mode], ['allow', `${PLAN}\n2. Check it.`, sim.file, 'default']);
  const kept = await sim.outcome();
  assert.deepEqual(kept, { by: 'you', mode: 'default', edited: 'you' });
  assert.equal(fs.readdirSync(path.join(sim.cards.root, 'plan-outcomes')).length, 1);
  assert.equal(fs.readFileSync(path.join(sim.cards.root, 'plan-outcomes', `${SID}.jsonl`), 'utf8').includes('Check it'), false, 'no plan text is kept');
});

hookTest('a change by someone else is shown and asked again, never approved unseen: before the click and by the watcher', async () => {
  const sim = await setup();
  const id = await sim.request(PLAN);
  const seen = sim.card().plan.rev;
  fs.writeFileSync(sim.file, 'another plan');
  await sim.approve(id, seen);
  assert.equal(sim.decision(id), undefined);
  assert.deepEqual([sim.card().plan.text, sim.card().plan.source, sim.card().plan.note], ['another plan', 'disk', 'changed']);
  fs.writeFileSync(sim.file, 'a third plan');
  sim.watchers[0].listener('change', path.basename(sim.file));
  sim.watchers[0].listener('change', path.basename(sim.file));
  sim.life.fire(SETTLE_MS);
  await until(() => sim.card().plan.text === 'a third plan', 'the watched change');
  await sim.approve(id);
  assert.equal(sim.decision(id).updatedInput.plan, 'a third plan');
  fs.writeFileSync(sim.file, 'written after the answer');
  sim.watchers[0].listener('change', path.basename(sim.file));
  sim.life.fire(SETTLE_MS);
  await turn();
  assert.equal(sim.card().plan.text, 'a third plan', 'an answer on its way keeps the text it was given for');
  sim.cards.drop(sim.entry);
  assert.equal(sim.watchers[0].closed, true, 'the watcher goes with the tab');
});

hookTest('unsaved changes, an emptied plan and an approval without the mark of the text are refused; keep planning still works', async () => {
  const sim = await setup();
  const id = await sim.request(PLAN);
  sim.dirty.add(sim.file);
  await sim.approve(id);
  assert.deepEqual([sim.decision(id), sim.card().plan.note], [undefined, 'unsaved']);
  sim.dirty.clear();
  await sim.send('card.answer', { id, choice: 'approve' });
  assert.equal(sim.decision(id), undefined, 'no mark, no approval');
  await sim.save('  \n');
  await sim.approve(id);
  assert.deepEqual([sim.decision(id), sim.card().plan.note], [undefined, 'empty']);
  await sim.send('card.answer', { id, choice: 'revise', note: 'start over' });
  assert.deepEqual([sim.decision(id).behavior, sim.decision(id).message], ['deny', 'start over']);
  assert.deepEqual(await sim.outcome(), { by: 'you' });
});

hookTest('a link or a folder in place of the plan file is refused, at the start and when it is planted later, and the terminal is offered', async () => {
  const secret = path.join(h.tempDir('test-plan-secret-'), 'secret.md');
  fs.writeFileSync(secret, 'SECRET');
  const plants = { symlink: (file) => fs.symlinkSync(secret, file), link: (file) => fs.linkSync(secret, file), folder: (file) => fs.mkdirSync(file) };
  for (const [name, plant] of Object.entries(plants)) {
    const later = await setup();
    const id = await later.request(PLAN);
    fs.rmSync(later.file);
    plant(later.file);
    await later.approve(id);
    assert.deepEqual([later.decision(id), later.card().plan.text, later.card().plan.note, later.card().plan.edit], [undefined, PLAN, 'unsafe', undefined], name);
    const first = await setup();
    plant(first.file);
    const other = await first.request(PLAN, { write: false });
    assert.deepEqual([first.card().plan.note, first.card().plan.edit], ['unsafe', undefined], `${name}: said as the card opens`);
    await first.send('card.plan.edit', { id: other });
    await first.approve(other);
    assert.deepEqual([first.opened, first.decision(other)], [[], undefined], name);
    await first.send('card.terminal', { id: other });
    await first.send('card.answer', { id: other, choice: 'revise', note: '' });
    assert.equal(first.decision(other).behavior, 'deny', 'keep planning still works');
  }
  assert.equal(fs.readFileSync(secret, 'utf8'), 'SECRET');
});

hookTest('a file that could not be read at first is still read before every approval: what appears there is shown, never approved unseen', async () => {
  for (const [name, hide, show] of [['missing', () => {}, (file) => fs.writeFileSync(file, 'appeared later')], ['not readable', (file) => fs.writeFileSync(file, 'appeared later', { mode: 0 }), (file) => fs.chmodSync(file, 0o600)]]) {
    const sim = await setup();
    hide(sim.file);
    const id = await sim.request(PLAN, { write: false });
    assert.deepEqual([sim.card().plan.text, sim.card().plan.edit, sim.watchers.length], [PLAN, undefined, 1], `${name}: watched all the same`);
    const seen = sim.card().plan.rev;
    show(sim.file);
    await sim.approve(id, seen);
    assert.equal(sim.decision(id), undefined, name);
    assert.deepEqual([sim.card().plan.text, sim.card().plan.source, sim.card().plan.note, sim.card().plan.edit], ['appeared later', 'disk', 'changed', true], name);
    await sim.approve(id);
    assert.equal(sim.decision(id).updatedInput.plan, 'appeared later');
  }
});

hookTest('a plan file that is not there when approved does not stop the approval: the CLI then takes the request\'s own text', async () => {
  const sim = await setup();
  const id = await sim.request(PLAN);
  fs.rmSync(sim.file);
  await sim.approve(id);
  assert.deepEqual(sim.decision(id).updatedInput, { plan: PLAN, planFilePath: sim.file });
  const edited = await setup();
  const other = await edited.request(PLAN);
  await edited.save('saved, then deleted');
  fs.rmSync(edited.file);
  await edited.approve(other);
  assert.equal(edited.decision(other).updatedInput.plan, 'saved, then deleted', 'the text on screen is sent itself');
});

hookTest('a plan file outside the plans folder (a moved plans folder) is read for the comparison, never opened to edit', async () => {
  const elsewhere = () => path.join(h.tempDir('test-plan-moved-'), 'moved.md');
  const same = await setup();
  const planFilePath = elsewhere();
  const id = await same.request(PLAN, { planFilePath });
  assert.deepEqual([same.card().plan.edit, same.card().plan.note, same.watchers.length], [undefined, undefined, 0]);
  await same.send('card.plan.edit', { id });
  await same.approve(id);
  assert.deepEqual([same.opened, same.decision(id).updatedInput], [[], { plan: PLAN, planFilePath }], 'the ordinary case approves at once');

  const changed = await setup();
  const moved = elsewhere();
  const other = await changed.request(PLAN, { planFilePath: moved });
  const seen = changed.card().plan.rev;
  fs.writeFileSync(moved, 'changed in the other folder');
  await changed.approve(other, seen);
  assert.equal(changed.decision(other), undefined);
  assert.deepEqual([changed.card().plan.text, changed.card().plan.note], ['changed in the other folder', 'changed']);
  await changed.approve(other);
  assert.equal(changed.decision(other).updatedInput.plan, 'changed in the other folder');

  const linked = await setup();
  const link = elsewhere();
  fs.symlinkSync(moved, link);
  const third = await linked.request(PLAN, { planFilePath: link, write: false });
  await linked.approve(third);
  assert.deepEqual([linked.decision(third), linked.card().plan.note], [undefined, 'unsafe']);
});

hookTest('a name that is no plain absolute path cannot be checked, so it is not approved', async () => {
  for (const pick of [(sim) => `${sim.plans}/sub/../a.md`, () => 'plans/a.md', () => 7]) {
    const sim = await setup();
    const planFilePath = pick(sim);
    const id = await sim.request(PLAN, { planFilePath, write: false });
    await sim.approve(id);
    assert.deepEqual([sim.decision(id), sim.card().plan.note], [undefined, 'unsafe'], String(planFilePath));
  }
});

hookTest('the second approval answers with its mode, and a change while the Bypass question stands stops it', async () => {
  const auto = await setup();
  const id = await auto.request(PLAN);
  await auto.send('card.answer', { id, choice: 'auto', rev: auto.card().plan.rev });
  assert.equal(auto.decision(id).updatedPermissions[0].mode, 'auto');
  assert.equal((await auto.outcome()).mode, 'auto');

  const bypass = await setup({ planAuto: () => 'bypassPermissions' });
  const asked = await bypass.request(PLAN);
  const vscode = require('vscode');
  const warn = vscode.window.showWarningMessage;
  vscode.window.showWarningMessage = async (question, options, ...buttons) => {
    fs.writeFileSync(bypass.file, 'swapped while you read the question');
    return buttons[0];
  };
  try {
    await bypass.send('card.answer', { id: asked, choice: 'auto', rev: bypass.card().plan.rev });
  } finally {
    vscode.window.showWarningMessage = warn;
  }
  assert.deepEqual([bypass.decision(asked), bypass.card().plan.text, bypass.card().plan.note], [undefined, 'swapped while you read the question', 'changed']);
});

hookTest('another window answered first: the card says so and this window keeps no record of its click', async () => {
  const sim = await setup();
  const id = await sim.request(PLAN);
  fs.writeFileSync(sim.cards.spool.paths.dec(id), 'the other window', { flag: 'wx' });
  await sim.approve(id);
  assert.equal(sim.card().state, 'elsewhere');
  await until(() => fs.readFileSync(path.join(sim.cards.root, 'plan-outcomes', `${SID}.jsonl`), 'utf8').includes('"void"'), 'the record is withdrawn');
  assert.equal(await sim.outcome(), undefined);
});

hookTest('a plan another hook answered is recorded as that, once the CLI\'s record says so, whether or not a card was up', async () => {
  for (const shown of [false, true]) {
    const sim = await setup();
    const at = (ms) => new Date(ms).toISOString();
    const write = (...records) => fs.appendFileSync(sim.transcript, records.map((r) => `${JSON.stringify(r)}\n`).join(''));
    write({ type: 'assistant', timestamp: at(Date.now() - 1100), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_plan', name: 'ExitPlanMode', input: { plan: PLAN, planFilePath: sim.file } }] } });
    const allowed = () => write({ type: 'attachment', timestamp: at(Date.now()), attachment: { type: 'hook_permission_decision', decision: 'allow', toolUseID: 'toolu_plan', hookEvent: 'PermissionRequest' } });
    fs.writeFileSync(sim.file, PLAN);
    const id = `${Date.now() - 1000}000999-999`;
    fs.writeFileSync(sim.cards.spool.paths.req(id), JSON.stringify({ session_id: SID, cwd: CWD, permission_mode: 'plan', tool_name: 'ExitPlanMode', tool_input: { plan: PLAN, planFilePath: sim.file } }), { mode: 0o600 });
    if (!shown) allowed();
    await sim.cards.spool.scan();
    if (shown) {
      sim.life.fire(HOLD_MS);
      await until(() => sim.item(id), 'a card');
      allowed();
    }
    await until(() => {
      sim.life.fire(HOLD_STEP_MS);
      sim.life.fire(2000);
      return sim.outcomes.length > 0;
    }, 'the hook decision');
    assert.deepEqual(await sim.outcome(), { by: 'hook', ...(shown ? { asked: true } : {}) });
    assert.equal(sim.item(id), undefined, 'no card is left');
    assert.deepEqual(sim.outcomes, [SID]);
  }
});

hookTest('edge plans are shown and approved exactly: 200 KB, Unicode, hidden characters, an unclosed code fence', async () => {
  const long = `# Big\n${'- a step of the plan\n'.repeat(10000)}`;
  assert.ok(long.length > 200 * 1024);
  const big = await setup();
  const large = await big.request(long);
  assert.equal(big.card().large.locked, true, 'past 200000 characters the card shows its two ends');
  assert.ok(big.card().plan.text.length < 10000);
  await big.approve(large);
  assert.equal(big.decision(large), undefined, 'and approves only after the whole text was opened');
  await tabOf(big);
  await until(() => big.card().large.locked === false, 'the tab drew the whole text');
  await big.approve(large);
  assert.equal(big.decision(large).updatedInput.plan, long);
  for (const plan of ['Rencana \u{1F680} \u4E2D\u6587 \u0645\u06CC', 'run \u202Ebuild\u200B now', '```js\nparse(']) {
    const sim = await setup();
    const id = await sim.request(plan);
    assert.equal(sim.card().plan.text, plan);
    await sim.approve(id);
    assert.equal(sim.decision(id).updatedInput.plan, plan);
  }
});

hookTest('a tab that closes lets the file go and keeps what was saved, so the card of a tab that opens again still says edited by you', async () => {
  const sim = await setup();
  await sim.request(PLAN);
  await sim.save('saved by me');
  sim.cards.drop(sim.entry);
  assert.equal(sim.watchers[0].closed, true);
  await sim.cards.onReady(sim.entry);
  await until(() => sim.card().plan.edit === true, 'the card is back');
  assert.deepEqual([sim.card().plan.text, sim.card().plan.source], ['saved by me', 'you']);
});

/** An approval that was written and not taken in time: the card reads "not sent". */
async function notSent(sim) {
  const id = await sim.request(PLAN);
  await sim.approve(id);
  assert.equal(sim.decision(id).behavior, 'allow');
  sim.life.fire(SEND_TIMEOUT_MS);
  assert.equal(sim.card().state, 'notSent');
  // The file itself, not a read of it: reading races the removal.
  await until(() => !fs.existsSync(sim.cards.spool.paths.dec(id)), 'the decision does not stay on disk');
  return id;
}

hookTest('Retry of an approval reads the plan file again: an unchanged file is sent again, a changed one is shown and asked about', async () => {
  const same = await setup();
  const id = await notSent(same);
  await same.send('card.retry', { id });
  assert.deepEqual([same.card().state, same.decision(id).behavior, same.decision(id).updatedInput.plan], ['sending', 'allow', PLAN]);

  const changed = await setup();
  const other = await notSent(changed);
  fs.writeFileSync(changed.file, 'changed while it was not sent');
  await changed.send('card.retry', { id: other });
  assert.deepEqual([changed.card().state, changed.card().plan.text, changed.card().plan.note, changed.decision(other)], ['pending', 'changed while it was not sent', 'changed', undefined]);
  await changed.send('card.retry', { id: other });
  assert.equal(changed.decision(other), undefined, 'the stored decision is gone: a second Retry sends nothing');
  await changed.approve(other);
  assert.equal(changed.decision(other).updatedInput.plan, 'changed while it was not sent');
});

hookTest('Retry of an approval stops at an unsaved or unsafe plan file, also after the first write failed', async () => {
  const unsaved = await setup();
  const id = await notSent(unsaved);
  unsaved.dirty.add(unsaved.file);
  await unsaved.send('card.retry', { id });
  assert.deepEqual([unsaved.card().state, unsaved.card().plan.note, unsaved.decision(id)], ['pending', 'unsaved', undefined]);

  const linked = await setup();
  const other = await notSent(linked);
  fs.rmSync(linked.file);
  fs.symlinkSync(__filename, linked.file);
  await linked.send('card.retry', { id: other });
  assert.deepEqual([linked.card().state, linked.card().plan.note, linked.card().plan.text, linked.decision(other)], ['pending', 'unsafe', PLAN, undefined]);

  const failed = await setup();
  const third = await failed.request(PLAN);
  const real = failed.cards.spool.answer.bind(failed.cards.spool);
  failed.cards.spool.answer = () => Promise.reject(new Error('disk full'));
  await failed.approve(third);
  assert.equal(failed.card().state, 'notSent');
  failed.cards.spool.answer = real;
  fs.writeFileSync(failed.file, 'another plan');
  await failed.send('card.retry', { id: third });
  assert.deepEqual([failed.card().state, failed.card().plan.note, failed.decision(third)], ['pending', 'changed', undefined]);
});

hookTest('an approval the hook read just in time is not asked again; a tab that opens again after "not sent" reads the file anew', async () => {
  const taken = await setup();
  const id = await taken.request(PLAN);
  await taken.approve(id);
  fs.unlinkSync(taken.cards.spool.paths.dec(id));
  taken.life.fire(SEND_TIMEOUT_MS);
  fs.writeFileSync(taken.file, 'changed after the CLI took it');
  await taken.send('card.retry', { id });
  assert.deepEqual([taken.card().state, taken.decision(id), taken.card().plan.text], ['sending', undefined, PLAN], 'only the end is awaited');

  const reopened = await setup();
  const other = await notSent(reopened);
  reopened.cards.drop(reopened.entry);
  fs.writeFileSync(reopened.file, 'changed while the tab was closed');
  await reopened.cards.onReady(reopened.entry);
  await until(() => reopened.card().state === 'pending' && reopened.card().plan.text === 'changed while the tab was closed', 'the card is back with the file\'s text');
  assert.equal(reopened.decision(other), undefined);
});

/**
 * The review tab of `sim`'s session, ready: as VS Code restores it with the plan it had drawn (`saved`), or opened from the card. `press`
 * sends what a click of the page sends: the key and the mark of the text drawn.
 */
async function tabOf(sim, saved) {
  const shown = [];
  let receive;
  let viewState = () => {};
  const view = { delivers: true };
  const panel = {
    title: '', visible: true, reveal: () => {}, dispose: () => {}, onDidDispose: () => ({ dispose() {} }), onDidChangeViewState: (fn) => { viewState = fn; return { dispose() {} }; },
    webview: { options: {}, html: '', cspSource: 'x', asWebviewUri: (u) => `x${u.path}`, onDidReceiveMessage: (fn) => { receive = fn; return { dispose() {} }; }, postMessage: async (m) => { shown.push(m); return view.delivers; } },
  };
  /** The user brings the tab to the front, or puts another one over it (the page is kept and still gets messages). */
  view.show = (visible) => { panel.visible = visible; viewState({ webviewPanel: panel }); };
  sim.cards.reviews = new ReviewStore();
  const tab = new PlanReviewPanel({ extensionPath: '/ext', store: sim.cards.reviews, cards: sim.cards, entries: sim.entries, latestPlan: async () => undefined, note: () => {} });
  sim.cards.onPlanChange = (e) => tab.planChanged(e);
  if (saved === undefined) {
    require('vscode').window.createWebviewPanel = () => panel;
    await tab.reopen(sim.entry);
  } else tab.revive(panel, { session: SID, plan: saved });
  await receive({ type: 'ready' });
  const drawn = () => shown[shown.length - 1];
  await until(() => drawn() && drawn().status === 'pending', 'the tab draws the waiting plan');
  return { view, drawn, press: (choice = 'approve', more = {}) => receive({ type: 'answer', key: drawn().key, choice, rev: drawn().rev, ...more }) };
}

/** The plan file changes behind the card's back and the watcher says so. */
async function changeOnDisk(sim, id, text, file = sim.file) {
  fs.writeFileSync(file, text);
  sim.watchers[0].listener('change', path.basename(file));
  sim.life.fire(SETTLE_MS);
  await until(() => sim.item(id).planText === text, 'the changed text');
}

hookTest('review tab: a restored tab draws the text its mark stands for, not the text it had saved', async () => {
  const sim = await setup();
  const id = await sim.request(PLAN);
  await changeOnDisk(sim, id, 'version two');
  const tab = await tabOf(sim, PLAN);
  assert.deepEqual([tab.drawn().plan, tab.drawn().rev, tab.drawn().original], ['version two', sim.card().plan.rev, PLAN]);
  await tab.press();
  assert.equal(sim.decision(id).updatedInput.plan, tab.drawn().plan);
});

hookTest('every approval names the text drawn where it was pressed, also for a plan with no file: card and review tab', async () => {
  const sim = await setup();
  const id = await sim.request(PLAN, { planFilePath: '', write: false });
  const tab = await tabOf(sim);
  await sim.send('card.answer', { id, choice: 'approve' });
  await sim.send('card.answer', { id, choice: 'approve', rev: 'of-another-text' });
  await sim.send('card.answer', { id, choice: 'auto' });
  await tab.press('approve', { rev: undefined });
  await tab.press('auto', { rev: 'of-another-text' });
  assert.equal(sim.decision(id), undefined);
  await tab.press();
  assert.equal(sim.decision(id).behavior, 'allow');
});

hookTest('review tab: a large plan edited while the tab is open is drawn whole there and can be approved there', async () => {
  const long = (word) => `# Big\n${`- ${word}\n`.repeat(30000)}`;
  const sim = await setup();
  const id = await sim.request(long('a step of the plan'));
  const tab = await tabOf(sim);
  await changeOnDisk(sim, id, long('another step of it'));
  await until(() => tab.drawn().plan === long('another step of it'), 'the tab draws the new text');
  await tab.press();
  await until(() => sim.decision(id) !== undefined, 'approved');
  assert.equal(sim.decision(id).updatedInput.plan, long('another step of it'));
});

hookTest('a second window and the window after a reload approve only the text their own card shows', async () => {
  const first = await setup();
  const id = await first.request(PLAN);
  const second = await setup({ beside: first });
  await second.cards.spool.scan();
  second.life.fire(HOLD_MS);
  await until(() => second.item(id), 'the second window has the card');
  await second.item(id).planCheck;
  const stale = second.card().plan.rev;
  fs.writeFileSync(first.file, 'changed before the click');
  await second.approve(id, stale);
  assert.deepEqual([second.decision(id), second.card().plan.text, second.card().plan.note], [undefined, 'changed before the click', 'changed']);

  await first.cards.dispose();
  await second.cards.dispose();
  const reloaded = await setup({ beside: first });
  await reloaded.cards.spool.scan();
  reloaded.life.fire(HOLD_MS);
  await until(() => reloaded.item(id), 'the card is back after the reload');
  await reloaded.approve(id, stale);
  assert.equal(reloaded.decision(id), undefined, 'the mark from before the reload is not the file\'s');
  await reloaded.approve(id);
  assert.equal(reloaded.decision(id).updatedInput.plan, 'changed before the click');
});

hookTest('a large plan that changes while its tab is hidden stays locked until the tab is in view with that text', async () => {
  const long = (word) => `# Big\n${`- ${word}\n`.repeat(30000)}`;
  const sim = await setup();
  const id = await sim.request(long('a step of the plan'));
  const tab = await tabOf(sim);
  await until(() => sim.item(id).opened, 'drawn in a tab in view: unlocked');

  tab.view.show(false);
  await changeOnDisk(sim, id, long('written while hidden'));
  await until(() => tab.drawn().plan === long('written while hidden'), 'the hidden page has it');
  await turn();
  assert.equal(sim.card().large.locked, true, 'never on screen');
  await sim.approve(id);
  assert.equal(sim.decision(id), undefined);

  tab.view.show(true);
  await until(() => sim.card().large.locked === false, 'in view now');
  await sim.approve(id);
  assert.equal(sim.decision(id).updatedInput.plan, long('written while hidden'));
});

hookTest('a large plan whose text did not reach the tab stays locked', async () => {
  const sim = await setup();
  const id = await sim.request(`# Big\n${'- a step of the plan\n'.repeat(30000)}`);
  const tab = await tabOf(sim);
  await until(() => sim.item(id).opened, 'unlocked once');
  tab.view.delivers = false;
  await changeOnDisk(sim, id, `# Big\n${'- another\n'.repeat(30000)}`);
  await turn();
  assert.equal(sim.card().large.locked, true);
});

hookTest('a decision that cannot be taken back is never sent again: the card stays not sent and says so, until it can', async () => {
  const sim = await setup();
  const real = sim.cards.spool.withdraw.bind(sim.cards.spool);
  sim.cards.spool.withdraw = () => Promise.reject(Object.assign(new Error('no permission'), { code: 'EPERM' }));
  const id = await sim.request(PLAN);
  await sim.approve(id);
  const dec = sim.cards.spool.paths.dec(id);
  const written = fs.readFileSync(dec, 'utf8');
  sim.life.fire(SEND_TIMEOUT_MS);
  fs.writeFileSync(sim.file, 'changed while it was stuck');
  await sim.send('card.retry', { id });
  assert.deepEqual([sim.card().state, sim.card().plan.note, fs.readFileSync(dec, 'utf8')], ['notSent', 'stuck', written]);

  sim.cards.spool.withdraw = real;
  await sim.send('card.retry', { id });
  assert.deepEqual([sim.card().state, sim.card().plan.text, sim.card().plan.note, fs.existsSync(dec)], ['pending', 'changed while it was stuck', 'changed', false]);
});
