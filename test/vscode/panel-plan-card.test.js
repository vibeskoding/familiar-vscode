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
const { PanelCards } = require('../../src/vscode/panel-cards');
const { SETTLE_MS } = require('../../src/vscode/panel-plan-edit');
const { Router } = require('../../src/vscode/panel-router');
const { HOLD_MS, HOLD_STEP_MS } = require('../../src/core/request-gate');
const { transcriptOf } = require('../../src/core/sources');
const { planKey } = require('../../src/core/plan-review');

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

/** A card host with a config folder, one tab, and an editor and a watcher that the test drives. */
async function setup({ planAuto } = {}) {
  const configDir = h.tempDir('test-plan-card-config-');
  const plans = path.join(configDir, 'plans');
  fs.mkdirSync(plans);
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
    panels: { entries, post: (e, m) => posted.push(m), fire: () => {} }, storageDir: h.tempDir('test-plan-card-'), hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'),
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
  await big.send('card.open', { id: large });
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
