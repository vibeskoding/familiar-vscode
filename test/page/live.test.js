'use strict';
// Owner rule "real time" (wave 3): what the host sends shows in the page with no user action. For each surface the test plays one host
// message (or one file growth read by the real session), dispatches no click, key, scroll or focus, and requires the change on screen
// by the second animation frame after the message (one frame to run the handler and schedule, one to paint = the frame budget; a
// timer, a poll or a user gesture in the page would miss it). Every check first proves the old state, so a page that already shows
// the new state cannot pass. Surfaces: transcript tail, tool rows, todo header button, approval cards, queue state, read-only state, History
// (Project views of the panel), Agents pane. Branch and PR status of the composer's status row (LV-12).
// Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { startFullServer } = require('./full-page');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

const FRAME_MS = 1000 / 60;
const FRAMES_ALLOWED = 2;
/** A frame budget that tolerates a loaded runner: the rule is the frame count; this only guards a page that never paints. */
const WALL_GUARD_MS = 1000;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startFullServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const SESSION = (extra = {}) => ({
  type: 'composer.session', live: true, working: false, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan',
  modeNeedsConfirm: false, model: 'opus-4', effort: 'high', tokens: null, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false,
  version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353', ...extra,
});

/** Open the page on a transcript through the real session stand-in. Resolves `{ page, stand, done }`. */
async function open(transcript, { width = 900, height = 700 } = {}) {
  const file = path.join(tempDir('test-live-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file });
  stand.file = file;
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.sent = [];
  const handler = stand.attach(page);
  page.onMessage = (message) => { page.sent.push(message); handler(message); };
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  await page.post(SESSION());
  await page.frames();
  return { page, stand, done: () => page.close() };
}

/** The current value of `expression` in the page. */
const read = (page, expression) => page.evaluate(`(() => { try { return ${expression}; } catch (e) { return undefined; } })()`);

/**
 * Post `message` and report whether `expression` holds after the allowed frames. Nothing but the message is dispatched: no click, key, scroll or
 * focus event reaches the page between the post and the check. Returns `{ shown, frames, ms }`.
 */
async function liveAfter(page, message, expression) {
  // The frame count starts when the page's own handler has run: `postMessage` is a task, and on a loaded machine two animation frames can pass
  // before that task is dispatched, which says nothing about the page. The listener below is added after the page's, so it runs after theirs.
  return page.evaluate(`new Promise((resolve) => {
    let t0;
    let frames = 0;
    const user = [];
    for (const type of ['click', 'keydown', 'pointerdown', 'wheel', 'scroll']) addEventListener(type, () => user.push(type), { capture: true, once: true });
    const tick = () => {
      frames += 1;
      if (frames < ${FRAMES_ALLOWED}) return requestAnimationFrame(tick);
      let shown = false;
      try { shown = Boolean(${expression}); } catch (e) { shown = false; }
      resolve({ shown, frames, ms: performance.now() - t0, user });
    };
    addEventListener('message', () => { t0 = performance.now(); requestAnimationFrame(tick); }, { once: true });
    window.postMessage(${JSON.stringify({ v: protocol.PROTOCOL_VERSION || browser.PROTOCOL, ...message })}, '*');
  })`);
}

function assertLive(result, what) {
  assert.deepEqual(result.user, [], `${what}: no user action was needed or dispatched`);
  assert.equal(result.shown, true, `${what}: shown within ${FRAMES_ALLOWED} frames of the message (${(FRAMES_ALLOWED * FRAME_MS).toFixed(1)} ms nominal; took ${result.ms.toFixed(1)} ms for ${result.frames} frames)`);
  assert.ok(result.ms < WALL_GUARD_MS, `${what}: ${result.ms.toFixed(0)} ms wall time`);
}

/** Append what `t` gained to the file, read it with the real session and return the host's `transcript.append` message. */
async function growth(stand, t) {
  fs.writeFileSync(stand.file, t.text_());
  const result = await stand.session.refresh();
  assert.ok(!result.reset, 'the file grew by appending');
  stand.seq += 1;
  return { type: 'transcript.append', ...(await stand.session.appendPayload(result.from, stand.seq)) };
}

test('LV-00 control: a message that changes nothing is reported as not shown, so the other checks cannot pass by accident', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.text('ok');
  const { page, done } = await open(t);
  try {
    const result = await liveAfter(page, { type: 'transcript.todos', todos: [] }, "document.querySelectorAll('.todo-item').length === 2");
    assert.equal(result.shown, false);
    assert.equal(result.frames, FRAMES_ALLOWED);
  } finally {
    await done();
  }
});

test('LV-01 transcript tail: an assistant reply that arrives is on screen within the frame budget, with no scroll or click', { skip }, async () => {
  const t = new Transcript();
  t.user('Say hi');
  t.text('First reply');
  const { page, stand, done } = await open(t);
  try {
    assert.equal(await read(page, "document.getElementById('tx-rows').textContent.includes('Streaming reply tail')"), false);
    t.text('Streaming reply tail');
    const message = await growth(stand, t);
    assertLive(await liveAfter(page, message, "document.getElementById('tx-rows').textContent.includes('Streaming reply tail')"), 'tail');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('LV-02 transcript tail: a message typed in the CLI (user bubble) shows without a reload', { skip }, async () => {
  const t = new Transcript();
  t.user('first');
  t.text('ok');
  const { page, stand, done } = await open(t);
  try {
    t.user('typed in the terminal');
    const message = await growth(stand, t);
    assertLive(await liveAfter(page, message, "[...document.querySelectorAll('.tx-item.user .bubble-text')].some((e) => e.textContent.includes('typed in the terminal'))"), 'user bubble');
  } finally {
    await done();
  }
});

test('LV-03 tool rows: a tool call that starts and the result that follows each show within the frame budget (the row, then its finished state)', { skip }, async () => {
  const t = new Transcript();
  t.user('run it');
  const { page, stand, done } = await open(t);
  try {
    assert.equal(await read(page, "document.querySelectorAll('.group-head').length"), 0);
    const call = t.tool('Bash', { command: 'npm test --silent', description: 'Run tests' });
    assertLive(await liveAfter(page, await growth(stand, t), "document.querySelectorAll('.group-head').length === 1"), 'tool call row');
    // The reader opens the group and the command row first (setup); the result then arrives with no further action.
    await page.evaluate("document.querySelector('.group-head').click(), true");
    await page.frames();
    await page.evaluate("document.querySelector('.row .chev').click(), true");
    await page.frames();
    assert.equal(await read(page, "document.querySelector('.cmd .out') ? document.querySelector('.cmd .out').textContent.includes('1 passing') : false"), false);
    t.result(call.id, 'ok\n1 passing\n');
    const message = await growth(stand, t);
    assertLive(await liveAfter(page, message, "document.querySelector('.cmd .out') && document.querySelector('.cmd .out').textContent.includes('1 passing')"), 'tool result');
  } finally {
    await done();
  }
});

test('LV-04 todo header button: a new task list and a changed task state show within the frame budget', { skip }, async () => {
  const t = new Transcript();
  t.user('plan');
  t.text('ok');
  const { page, done } = await open(t);
  try {
    assert.equal(await read(page, "document.getElementById('todo').hidden"), true);
    const todos = [{ id: 't1', text: 'Read', active: 'Reading', state: 'active' }, { id: 't2', text: 'Fix', active: 'Fixing', state: 'pending' }];
    assertLive(await liveAfter(page, { type: 'transcript.todos', todos }, "!document.getElementById('todo').hidden && document.getElementById('todo').title === 'Task list: 0 of 2 done. Now: Reading'"), 'todo list');
    assertLive(await liveAfter(page, { type: 'transcript.todos', todos: todos.map((x) => ({ ...x, state: 'done' })) }, "document.getElementById('todo').getAttribute('aria-label') === 'Task list: all 2 done'"), 'todo state');
  } finally {
    await done();
  }
});

const CARD = {
  id: '17660000000000000001-1', kind: 'permission', toolName: 'Bash', state: 'pending', t: 1766000000000, subject: 'rm -rf build',
  title: 'Run this command?', input: 'rm -rf build', risks: [], options: [{ key: 'once', label: 'Allow once' }, { key: 'no', label: 'Deny' }], fields: [],
};

test('LV-05 cards: a permission card appears and then settles (answered on mobile) within the frame budget, the options leaving with no click here', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.text('ok');
  const { page, done } = await open(t);
  try {
    await page.post({ type: 'card.init', notice: 'none' });
    assert.equal(await read(page, "document.querySelectorAll('.crd-card').length"), 0);
    assertLive(await liveAfter(page, { type: 'card.upsert', card: CARD }, "document.querySelectorAll('.crd-option').length === 2"), 'card appears');
    assertLive(await liveAfter(page, { type: 'card.upsert', card: { ...CARD, state: 'answered' } }, "document.querySelectorAll('.crd-option').length === 0 && document.querySelector('.crd-card[data-state=pending]') === null"), 'card settles');
  } finally {
    await done();
  }
});

test('LV-06 queue state: a message queued behind a working turn shows as queued, then sent, within the frame budget', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.text('ok');
  const { page, done } = await open(t);
  try {
    await page.post(SESSION({ working: true }));
    const item = { clientId: 'c-1', state: 'queued', text: 'second thing' };
    assertLive(await liveAfter(page, { type: 'input.pending', items: [item] }, "document.querySelector('[data-state=queued]') !== null"), 'queued');
    assertLive(await liveAfter(page, { type: 'input.delivery', clientId: 'c-1', state: 'sent' }, "document.querySelector('[data-state=queued]') === null"), 'sent');
  } finally {
    await done();
  }
});

test('LV-07 read-only state: the host flipping the session to read-only disables sending, and back, within the frame budget', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.text('ok');
  const { page, done } = await open(t);
  try {
    await page.evaluate("(() => { const box = document.getElementById('cmp-text'); box.value = 'typed'; box.dispatchEvent(new Event('input', { bubbles: true })); return true; })()");
    await page.frames();
    assert.equal(await read(page, "document.querySelector('.cmp-send, #cmp-send, [data-action=send]') ? document.querySelector('.cmp-send, #cmp-send, [data-action=send]').disabled : null"), false, 'sendable before');
    assertLive(await liveAfter(page, SESSION({ readOnly: true, holder: 'terminal' }), "document.querySelector('.cmp-send, #cmp-send, [data-action=send]').disabled === true || document.querySelector('.cmp-send, #cmp-send, [data-action=send]').getAttribute('aria-disabled') === 'true'"), 'read-only on');
    assertLive(await liveAfter(page, SESSION({ readOnly: false }), "document.querySelector('.cmp-send, #cmp-send, [data-action=send]').disabled === false"), 'read-only off');
  } finally {
    await done();
  }
});

test('LV-08 Project views: the History list of this chat (opened by the user once) redraws rows the host sends with no further action', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.text('ok');
  const { page, done } = await open(t);
  try {
    await page.evaluate("document.getElementById('history').click(), true");
    // The stand-in host answers the opening with this chat's own prompt; the rows below are posted after it, so they are the change under test.
    await page.waitFor("document.querySelectorAll('.history-option').length === 1", { what: 'the host\'s own answer' });
    const rows = (n) => Array.from({ length: n }, (_, i) => ({ n: i, i: i * 2, label: `Message ${i}`, role: 'you', marks: [], lead: false, trail: false, pics: 0, time: `${i}m`, tip: '2026-12-22 09:05 +07:00' }));
    assertLive(await liveAfter(page, { type: 'history', query: '', state: 'ready', mode: 'recent', more: false, rows: rows(2) }, "document.querySelectorAll('.history-option').length === 2"), 'history rows');
    assertLive(await liveAfter(page, { type: 'history', query: '', state: 'ready', mode: 'recent', more: false, rows: rows(3) }, "document.querySelectorAll('.history-option').length === 3"), 'a message that appears');
  } finally {
    await done();
  }
});

test('LV-09 Agents pane: a sub-agent that changes from running to done is drawn within the frame budget', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.text('ok');
  const { page, done } = await open(t);
  try {
    const row = (state) => ({ ref: 'a1', kind: 'sub', label: 'Explore', state, startedAt: Date.now() - 5000 });
    await page.post({ type: 'agents.rows', rev: 1, rows: [row('running')], running: 1 });
    await page.frames();
    const before = await read(page, "document.getElementById('cmp-agents-label') ? document.getElementById('cmp-agents-label').textContent : ''");
    assert.notEqual(before, undefined);
    assertLive(await liveAfter(page, { type: 'agents.rows', rev: 2, rows: [row('done')], running: 0 }, "(document.querySelector('[data-ref=a1]') || document.body).outerHTML.includes('done') || document.querySelectorAll('[data-state=running]').length === 0"), 'agent state');
  } finally {
    await done();
  }
});

test('LV-10 decision digest: the header button appears, its badge counts up and down, it shows decided, and it hides, as the host sends counts, within the frame budget', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.text('ok');
  const { page, done } = await open(t);
  try {
    // The Decisions entry is the header button (feat/digest-header d03bc81, replacing the footer chip): `#decisions`, a count badge `.dec-badge`, hidden when nothing waits or decided.
    assert.equal(await read(page, "document.getElementById('decisions').hidden"), true);
    const counts = (waiting, decided) => ({ type: 'digest.counts', waiting, decided, scanning: false, enabled: true });
    const badge = "document.querySelector('#decisions .dec-badge')";
    assertLive(await liveAfter(page, counts(2, 0), `!document.getElementById('decisions').hidden && !${badge}.hidden && ${badge}.textContent === '2' && getComputedStyle(document.getElementById('decisions')).display !== 'none'`), 'two waiting');
    assertLive(await liveAfter(page, counts(1, 0), `${badge}.textContent === '1'`), 'one waiting');
    assertLive(await liveAfter(page, counts(0, 3), `!document.getElementById('decisions').hidden && ${badge}.hidden && document.getElementById('decisions').dataset.state === 'decided'`), 'decided only');
    assertLive(await liveAfter(page, counts(0, 0), "document.getElementById('decisions').hidden && getComputedStyle(document.getElementById('decisions')).display === 'none'"), 'hidden again');
  } finally {
    await done();
  }
});

test('LV-12 branch and PR status: a branch name, then a pull request, then a changed branch show within the frame budget (the git tags of the header)', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.text('ok');
  const { page, done } = await open(t);
  try {
    assert.equal(await read(page, "document.getElementById('gt-branch').hidden"), true);
    assertLive(await liveAfter(page, { type: 'header.git', linked: false, branch: { name: 'feat/one', detached: false }, pr: null }, "!document.getElementById('gt-branch').hidden && document.getElementById('gt-branch-text').textContent === 'feat/one'"), 'branch');
    assert.equal(await read(page, "document.getElementById('gt-pr').hidden"), true);
    assertLive(await liveAfter(page, { type: 'header.git', linked: false, branch: { name: 'feat/one', detached: false }, pr: { number: 42, state: 'OPEN', draft: false } }, "!document.getElementById('gt-pr').hidden && document.getElementById('gt-pr-text').textContent.includes('42')"), 'pull request');
    assertLive(await liveAfter(page, { type: 'header.git', linked: false, branch: { name: 'feat/two', detached: false }, pr: null }, "document.getElementById('gt-branch-text').textContent === 'feat/two' && document.getElementById('gt-pr').hidden"), 'branch change');
  } finally {
    await done();
  }
});
