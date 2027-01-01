'use strict';
// The plan review tab's host (vscode/panel-plan.js) with the real card host: comments reach the card, an answer goes out only through the
// card's hook route with the message composed by the host, a revised plan replaces the one on show, and nothing else is accepted.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake } = require('./fake-vscode');
const h = require('../core/helpers');
const spoolAuth = require('../../src/core/spool-auth');

const host = createFake({});
const fake = installFake(host);
const { PanelCards } = require('../../src/vscode/panel-cards');
const { PlanReviewPanel } = require('../../src/vscode/panel-plan');
const { ReviewStore, planKey, FEEDBACK_HEADER } = require('../../src/core/plan-review');
const { Router } = require('../../src/vscode/panel-router');

const KEYS = spoolAuth.generateKeys();
const SID = '11111111-1111-4111-8111-111111111111';
const CWD = path.resolve('/work/app');
const PLAN = '# Plan\n\n1. Write `a.txt`.';
const hookTest = (name, fn) => test(name, { skip: h.NO_APPROVAL_HOOK }, fn);
const open = [];
let counter = 0;

test.after(async () => {
  for (const cards of open) await cards.dispose();
  fake.uninstall();
  h.cleanup();
});

/** A card host, a tab of the session, the review panel and a page of it that records what it is sent. */
async function setup({ latest, planAuto } = {}) {
  const storageDir = h.tempDir('test-plan-');
  const posted = [];
  const shown = [];
  const notes = [];
  const entries = new Map();
  const entry = { key: SID, state: { sessionId: SID, cwd: CWD }, disposed: false };
  entries.set(SID, entry);
  const cards = new PanelCards({
    panels: { entries, post: (e, m) => posted.push(m), fire: () => {} }, storageDir, hookDir: path.resolve(__dirname, '..', '..', 'media', 'hook'), keys: KEYS, planAuto,
    life: { setTimeout: () => ({}), clearTimeout: () => {} }, spoolOptions: { scanMs: 3600000, renewMs: 3600000 },
  });
  open.push(cards);
  const router = new Router();
  cards.register(router);
  cards.reviews = new ReviewStore();
  const review = new PlanReviewPanel({
    extensionPath: '/ext', store: cards.reviews, cards, entries, latestPlan: async () => latest, note: (e, key) => notes.push(key), openLink: (url) => notes.push(url),
  }).register(router);
  cards.onPlanChange = (e) => review.planChanged(e);
  let receive;
  const panel = {
    title: '', visible: true, reveal: () => {}, dispose: () => {}, onDidDispose: () => ({ dispose() {} }), onDidChangeViewState: () => ({ dispose() {} }),
    webview: { options: {}, html: '', cspSource: 'https://x.vscode-cdn.net', asWebviewUri: (u) => `https://x.vscode-cdn.net${u.path}`, onDidReceiveMessage: (fn) => { receive = fn; return { dispose() {} }; }, postMessage: async (m) => { shown.push(m); return true; } },
  };
  require('vscode').window.createWebviewPanel = () => panel;
  await cards.ready;
  await cards.sessionSettings(SID);
  await cards.onReady(entry);
  const sim = {
    cards, review, router, entry, posted, shown, notes,
    page: (message) => receive(message),
    last: () => shown[shown.length - 1],
    card: () => posted.filter((m) => m.type === 'card.upsert').pop().card,
    async request(plan, mode = 'plan') {
      const id = `${Date.now() - 1000}${String((counter += 1)).padStart(6, '0')}-${3000 + counter}`;
      fs.writeFileSync(cards.spool.paths.req(id), JSON.stringify({ session_id: SID, cwd: CWD, permission_mode: mode, tool_name: 'ExitPlanMode', tool_input: { plan } }), { mode: 0o600 });
      await cards.spool.scan();
      return id;
    },
    decision(id) {
      if (!fs.existsSync(cards.spool.paths.dec(id))) return undefined;
      return JSON.parse(spoolAuth.decodeDecisionFile(fs.readFileSync(cards.spool.paths.dec(id), 'utf8')).text).hookSpecificOutput.decision;
    },
  };
  return sim;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

hookTest('comments show on the tab and the card, and "Send feedback" sends one message composed by the host', async () => {
  const sim = await setup();
  const id = await sim.request(PLAN);
  await sim.review.reopen(sim.entry);
  await sim.page({ type: 'ready' });
  assert.equal(sim.last().status, 'pending');
  assert.equal(sim.last().route, 'hook');
  await sim.page({ type: 'add', key: planKey(PLAN), start: 0, quote: 'Write a.txt.', text: 'Name it b.txt.' });
  assert.equal(sim.last().comments.length, 1);
  assert.equal(sim.card().review.count, 1);
  await sim.page({ type: 'note', key: planKey(PLAN), note: 'Keep it short.' });
  await sim.page({ type: 'answer', key: planKey(PLAN), choice: 'feedback' });
  const decision = sim.decision(id);
  assert.equal(decision.behavior, 'deny');
  assert.equal(decision.message, `${FEEDBACK_HEADER}\n\n1. On:\n> Write a.txt.\n\nName it b.txt.\n\nGeneral note:\nKeep it short.`);
});

hookTest('the card keeps the note then asks to send it; with nothing to send, "feedback" writes no decision', async () => {
  const sim = await setup();
  const id = await sim.request(PLAN);
  await sim.router.dispatch(sim.entry, { v: 1, type: 'card.answer', id, choice: 'feedback' });
  await settle();
  assert.equal(sim.decision(id), undefined);
  await sim.router.dispatch(sim.entry, { v: 1, type: 'plan.note', id, note: 'Again.' });
  await sim.router.dispatch(sim.entry, { v: 1, type: 'card.answer', id, choice: 'feedback' });
  await settle();
  assert.equal(sim.decision(id).message, `${FEEDBACK_HEADER}\n\nGeneral note:\nAgain.`);
});

hookTest('a revised plan replaces the one on show, and a message of the old plan is dropped', async () => {
  const sim = await setup();
  await sim.request(PLAN);
  await sim.review.reopen(sim.entry);
  await sim.page({ type: 'ready' });
  const next = await sim.request('# Plan 2');
  await settle();
  assert.equal(sim.last().plan, '# Plan 2');
  assert.deepEqual(sim.last().comments, []);
  await sim.page({ type: 'answer', key: planKey(PLAN), choice: 'approve', rev: sim.last().rev });
  await sim.page({ type: 'add', key: planKey(PLAN), start: 0, quote: 'x', text: 'y' });
  await settle();
  assert.equal(sim.decision(next), undefined);
  assert.deepEqual(sim.last().comments, []);
});

hookTest('the tab answers only with the plan choices, and opens only checked links', async () => {
  const sim = await setup();
  const id = await sim.request(PLAN);
  await sim.review.reopen(sim.entry);
  await sim.page({ type: 'ready' });
  for (const choice of ['once', 'session', 'skip', 'answer', 'x']) await sim.page({ type: 'answer', key: planKey(PLAN), choice });
  await sim.page({ type: 'link', key: planKey(PLAN), url: 'file:///etc/passwd' });
  await sim.page({ type: 'link', key: planKey(PLAN), url: 'javascript:alert(1)' });
  await settle();
  assert.equal(sim.decision(id), undefined);
  assert.deepEqual(sim.notes, []);
  await sim.page({ type: 'answer', key: planKey(PLAN), choice: 'auto', rev: sim.last().rev });
  assert.equal(sim.decision(id).updatedPermissions[0].mode, 'auto');
});

const decisionFiles = (sim) => (fs.existsSync(sim.cards.spool.paths.dec(sim.id)) ? 1 : 0);

for (const [variant, mode] of [['auto', 'auto'], ['acceptEdits', 'acceptEdits']]) {
  for (const [from, send] of [['the card', (sim, id) => sim.router.dispatch(sim.entry, { v: 1, type: 'card.answer', id, choice: 'auto', rev: sim.card().plan.rev })], ['the review tab', (sim) => sim.page({ type: 'answer', key: planKey(PLAN), choice: 'auto', rev: sim.last().rev })]]) {
    hookTest(`where the CLI's own first option is ${variant}, ${from} sends that mode at once, with no question`, async () => {
      const sim = await setup({ planAuto: () => variant });
      const id = await sim.request(PLAN);
      assert.equal(sim.card().autoMode, variant);
      await sim.review.reopen(sim.entry);
      await sim.page({ type: 'ready' });
      assert.equal(sim.last().autoMode, variant);
      host.state.messages.length = 0;
      await send(sim, id);
      await settle();
      assert.equal(host.state.messages.length, 0);
      assert.equal(sim.decision(id).updatedPermissions[0].mode, mode);
    });
  }
}

hookTest('two clicks on a plan option that asks nothing write one decision', async () => {
  const sim = await setup();
  const id = await sim.request(PLAN);
  const first = sim.cards.answer(sim.entry, { id, choice: 'auto', rev: sim.card().plan.rev });
  await sim.cards.answer(sim.entry, { id, choice: 'approve', rev: sim.card().plan.rev });
  await first;
  assert.equal(sim.decision(id).updatedPermissions[0].mode, 'auto');
});

hookTest('bypass is asked first, by the host, in a notification: declined, card.answer auto writes 0 decision files, whatever the page adds', async () => {
  const sim = await setup({ planAuto: () => 'bypassPermissions' });
  sim.id = await sim.request(PLAN);
  host.state.messages.length = 0;
  await sim.router.dispatch(sim.entry, { v: 1, type: 'card.answer', id: sim.id, choice: 'auto', rev: sim.card().plan.rev, confirmed: true });
  await settle();
  assert.equal(decisionFiles(sim), 0);
  assert.equal(host.state.messages.length, 1);
  const [asked] = host.state.messages;
  assert.ok(asked.message.startsWith('Approve the plan and switch this session to Bypass permissions?'), asked.message);
  assert.deepEqual([asked.items, asked.modal], [['Approve'], false]);
  assert.equal(sim.card().state, 'pending', 'the card is drawn again, its buttons on');
  await sim.review.reopen(sim.entry);
  await sim.page({ type: 'ready' });
  await sim.page({ type: 'answer', key: planKey(PLAN), choice: 'auto', rev: sim.last().rev });
  await settle();
  assert.equal(decisionFiles(sim), 0);
  assert.equal(sim.last().status, 'pending');
  host.state.answers.push('Approve');
  await sim.page({ type: 'answer', key: planKey(PLAN), choice: 'auto', rev: sim.last().rev });
  assert.equal(sim.decision(sim.id).updatedPermissions[0].mode, 'bypassPermissions');
});

hookTest('a bypass question nobody answers in time writes 0 decision files', async () => {
  const sim = await setup({ planAuto: () => 'bypassPermissions' });
  sim.id = await sim.request(PLAN);
  const window = require('vscode').window;
  const show = window.showWarningMessage;
  const { CONFIRM_TIMEOUT_MS } = require('../../src/vscode/notify');
  window.showWarningMessage = () => new Promise(() => {});
  // The question's 60 s pass at once; the other timers of the cards stay unfired.
  sim.cards.life.setTimeout = (fn, ms) => {
    if (ms === CONFIRM_TIMEOUT_MS) setImmediate(fn);
    return {};
  };
  try {
    await sim.cards.answer(sim.entry, { id: sim.id, choice: 'auto', rev: sim.card().plan.rev });
    assert.equal(decisionFiles(sim), 0);
    assert.equal(sim.card().state, 'pending');
  } finally {
    window.showWarningMessage = show;
  }
});

hookTest('a second click while the bypass question stands asks once, and a card that was resolved meanwhile writes nothing', async () => {
  const sim = await setup({ planAuto: () => 'bypassPermissions' });
  sim.id = await sim.request(PLAN);
  const window = require('vscode').window;
  const show = window.showWarningMessage;
  let press;
  let asked = 0;
  window.showWarningMessage = () => { asked += 1; return new Promise((resolve) => { press = resolve; }); };
  try {
    const first = sim.cards.answer(sim.entry, { id: sim.id, choice: 'auto', rev: sim.card().plan.rev });
    // The question comes after the plan's text was checked: wait for it.
    for (let i = 0; i < 100 && !asked; i += 1) await settle();
    await sim.cards.answer(sim.entry, { id: sim.id, choice: 'auto', rev: sim.card().plan.rev });
    assert.equal(asked, 1);
    await sim.cards.answer(sim.entry, { id: sim.id, choice: 'approve', rev: sim.card().plan.rev });
    const written = fs.readFileSync(sim.cards.spool.paths.dec(sim.id), 'utf8');
    press('Approve');
    await first;
    assert.equal(fs.readFileSync(sim.cards.spool.paths.dec(sim.id), 'utf8'), written);
    assert.equal(sim.decision(sim.id).updatedPermissions[0].mode, 'default');
  } finally {
    window.showWarningMessage = show;
  }
});

hookTest('a mode that changed since the card was drawn redraws the card and writes nothing', async () => {
  let variant = 'auto';
  const sim = await setup({ planAuto: () => variant });
  const id = await sim.request(PLAN);
  variant = 'acceptEdits';
  host.state.messages.length = 0;
  await sim.cards.answer(sim.entry, { id, choice: 'auto', rev: sim.card().plan.rev });
  assert.equal(sim.decision(id), undefined);
  assert.equal(host.state.messages.length, 0);
  assert.equal(sim.card().autoMode, 'acceptEdits');
});

hookTest('a session seen in Bypass offers bypass, whatever the composer knows', async () => {
  const sim = await setup();
  await sim.request('# Earlier', 'bypassPermissions');
  await sim.request(PLAN);
  assert.equal(sim.card().autoMode, 'bypassPermissions');
});

hookTest('/plan with no card shows the transcript plan with how it ended; with none it says so', async () => {
  const done = await setup({ latest: { text: PLAN, outcome: 'rejected', feedback: `${FEEDBACK_HEADER}\n\nx` } });
  await done.router.dispatch(done.entry, { v: 1, type: 'plan.review' });
  await done.page({ type: 'ready' });
  assert.deepEqual([done.last().status, done.last().outcome, done.last().feedback.startsWith(FEEDBACK_HEADER)], ['done', 'Sent back', true]);
  const none = await setup();
  await none.router.dispatch(none.entry, { v: 1, type: 'plan.review' });
  await settle();
  assert.deepEqual(none.notes, ['cmp.note.noplan']);
  assert.equal(none.shown.length, 0);
});

test('a restored tab is refused without a session id and a plan', () => {
  const review = new PlanReviewPanel({ extensionPath: '/ext', store: new ReviewStore(), cards: {}, entries: new Map(), latestPlan: async () => undefined, note: () => {} });
  for (const state of [undefined, {}, { session: 'nope', plan: 'x' }, { session: SID, plan: '' }]) {
    let disposed = false;
    review.revive({ dispose: () => { disposed = true; } }, state);
    assert.equal(disposed, true, JSON.stringify(state));
  }
});

hookTest('the code block and table buttons of the plan reach the editor and the clipboard; a message of a replaced plan does not', async () => {
  const sim = await setup();
  const done = [];
  Object.assign(sim.review, { copy: async (text) => done.push(['copy', text]), openCode: async (text, language) => done.push(['open', text, language]) });
  await sim.request(PLAN);
  await sim.review.reopen(sim.entry);
  await sim.page({ type: 'ready' });
  const key = planKey(PLAN);
  await sim.page({ type: 'clip', key, text: 'parse(input);' });
  await sim.page({ type: 'code.open', key, text: 'parse(input);', language: 'js' });
  await sim.page({ type: 'clip', key: 'old', text: 'no' });
  await sim.page({ type: 'clip', key, text: 7 });
  assert.deepEqual(done, [['copy', 'parse(input);'], ['open', 'parse(input);', 'javascript']]);
  const told = [];
  sim.review.panel.webview.postMessage = async (m) => told.push(m);
  await sim.page({ type: 'clip', key, text: 'kept' });
  sim.review.copy = async () => { throw new Error('refused'); };
  await sim.page({ type: 'clip', key, text: 'refused' });
  assert.deepEqual(told.filter((m) => m.type === 'clipped').map((m) => m.ok), [true, false], 'the button learns how the copy went');
});
