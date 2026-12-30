'use strict';
// The waiting bubble and the transcript message of the same text are swapped in one step (bug "two bubbles on Enter"): every DOM change and
// every frame between the send and the end is recorded, and the number of visible copies of each message must always be the number sent.
// The real page and the real matcher (InputChannel.drawn); the delivery poll is slow, early or absent, as it can be.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const { InputChannel } = require('../../src/core/input-channel');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { Transcript } = require('../core/transcript-fixture');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SID = '00000000-0000-4000-8000-000000000001';
const LONG = `zebra ${'pasted line of a long text\n'.repeat(400)}end`;
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

/** Count the visible user messages that hold `zebra` after every batch of DOM changes and in every frame; `seen` keeps each distinct count. */
const RECORD = `(() => {
  const count = () => [...document.querySelectorAll('.tx-item.user .bubble-text')].filter((n) => n.textContent.includes('zebra') && n.getClientRects().length).length;
  window.seen = [];
  const note = () => { const c = count(); if (window.seen[window.seen.length - 1] !== c) window.seen.push(c); };
  note();
  new MutationObserver(note).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  const tick = () => { note(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  return true;
})()`;

/** The CLI's queue entry of a message typed while a turn runs. */
const enqueue = (t, content) => t.raw({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date(t.clock).toISOString(), sessionId: SID, content });

/** A message taken mid-turn, with the keys in the CLI's order (the index reads the attachment's own type first). */
function midTurn(t, prompt, at) {
  const uuid = t.uuid();
  t.clock += 1000;
  t.raw({ parentUuid: t.leaf, isSidechain: false, attachment: { type: 'queued_command', commandMode: 'prompt', prompt, origin: { kind: 'human' } }, type: 'attachment', uuid, timestamp: new Date(at === undefined ? t.clock : at).toISOString() });
  t.leaf = uuid;
}

async function open() {
  const t = new Transcript();
  for (let i = 0; i < 3; i += 1) {
    t.user(`Question ${i}`);
    t.text(`Answer ${i}`);
  }
  const file = path.join(tempDir('test-swap-'), 's.jsonl');
  const save = () => fs.writeFileSync(file, t.text_());
  save();
  const page = await browser.openPage(chrome, server, { width: 400, height: 600 });
  const channel = new InputChannel({ openTerminal: async () => undefined, probe: async () => [], agentRow: async () => undefined, now: () => t.clock });
  const stand = new StandIn({ file, settle: (inputs, options) => channel.drawn(SID, inputs, options) });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0");
  await page.frames();
  await page.evaluate(RECORD);
  /** What Enter does: the bubble at once, and the host tracks the message. */
  const track = (id, text, queued = false) => channel.track(id, { text, queued, sessionId: SID });
  const send = async (id, text, state = 'sending', pics) => {
    track(id, text, state === 'queued');
    await page.evaluate(`window.familiarTranscript.setDelivery(${JSON.stringify(id)}, ${JSON.stringify(state)}, ${JSON.stringify(text)}, ${JSON.stringify(pics || null)}), true`);
    await page.frames();
  };
  const sent = (id) => page.evaluate(`window.familiarTranscript.setDelivery(${JSON.stringify(id)}, 'sent'), true`);
  const grow = async () => {
    save();
    await stand.grew();
    await page.frames(3);
  };
  const check = async (counts) => {
    const seen = await page.evaluate('window.seen');
    assert.deepEqual(seen, counts, `visible copies over time: ${seen}`);
    assert.equal(await page.evaluate("document.querySelectorAll('.tx-item.pending').length"), 0, 'no bubble is left');
  };
  return { t, stand, page, track, send, sent, grow, check, done: () => { channel.dispose(); return page.close(); } };
}

const scenarios = {
  'an idle session: Sent arrives from the poll long before the transcript (slow host)': async ({ t, send, sent, grow, check }) => {
    await send('a', 'zebra one');
    await sent('a');
    await new Promise((r) => setTimeout(r, 400));
    t.user('zebra one');
    await grow();
    await check([0, 1]);
  },
  'a working session: the transcript draws it and the poll never says Sent; the record is stamped before the send': async ({ t, send, grow, check }) => {
    await send('a', 'zebra stuck', 'queued');
    enqueue(t, 'zebra stuck');
    midTurn(t, 'zebra stuck', t.clock - 164);
    await grow();
    await check([0, 1]);
  },
  'a background task begun long ago ends in the same update: the message is not among the items of that update, and comes when the page asks (bug of 2026-12-30)': async ({ t, stand, page, send, sent, grow, check }) => {
    const { id } = t.tool('Bash', { command: 'watch', run_in_background: true });
    t.result(id, 'started', { extra: { toolUseResult: { backgroundTaskId: 'bg1', stdout: '' } } });
    for (let i = 0; i < 50; i += 1) {
      t.text(`step ${i}`);
      t.result(t.tool('Bash', { command: `c${i}` }).id, 'ok');
    }
    const running = t.tool('Bash', { command: 'long' });
    await grow();
    await send('a', 'zebra logged in?', 'queued');
    enqueue(t, 'zebra logged in?');
    const at = t.clock;
    t.clock += 57000;
    t.raw({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date(t.clock).toISOString(), sessionId: SID, content: '<task-notification>\n<task-id>bg1</task-id>\n<status>completed</status>\n</task-notification>' });
    t.result(running.id, 'ok');
    midTurn(t, 'zebra logged in?', at);
    const asked = stand.received.length;
    await grow();
    await sent('a');
    await page.waitFor("document.querySelectorAll('.tx-item.pending').length === 0", { ms: 5000, what: 'the bubble to go with its item' });
    assert.ok(stand.received.slice(asked).some((m) => m.type === 'transcript.want'), 'the message was not in the update itself');
    await check([0, 1]);
  },
  'the transcript draws it before the poll says Sent': async ({ t, send, sent, grow, check }) => {
    await send('a', 'zebra early');
    t.user('zebra early');
    await grow();
    await sent('a');
    await check([0, 1]);
  },
  'one record joins two waiting messages': async ({ t, send, grow, page }) => {
    await send('a', 'zebra first', 'queued');
    await send('b', 'second part', 'queued');
    midTurn(t, 'zebra first\n\nsecond part');
    await grow();
    assert.deepEqual(await page.evaluate('window.seen'), [0, 1]);
    assert.equal(await page.evaluate("document.querySelectorAll('.tx-item.pending').length"), 0);
  },
  'a picture with [Image #1]': async ({ t, send, grow, check }) => {
    await send('a', 'zebra look [Image #1]', 'sending', { 1: '' });
    t.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'zebra look [Image #1]' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }] } });
    await grow();
    await check([0, 1]);
  },
  'a long pasted text': async ({ t, send, grow, check }) => {
    await send('a', LONG);
    t.user(LONG);
    await grow();
    await check([0, 1]);
  },
  'two identical messages in a row: each swaps with its own record': async ({ t, send, sent, grow, check }) => {
    await send('a', 'zebra again', 'queued');
    await send('b', 'zebra again', 'queued');
    midTurn(t, 'zebra again');
    await grow();
    await sent('b');
    midTurn(t, 'zebra again');
    await grow();
    await check([0, 1, 2]);
  },
};

test('a command the CLI keeps no record of: its bubble says so instead of waiting, then goes by itself', { skip }, async () => {
  const world = await open();
  const line = "(document.querySelector('.tx-item.pending[data-client=\\'r\\'] .delivery') || {}).textContent";
  try {
    await world.send('r', '/rename zebra-name', 'queued');
    assert.equal(await world.page.evaluate(line), 'Sent, waiting for the agent');
    await world.page.evaluate("window.familiarTranscript.setDelivery('r', 'unrecorded'), true");
    assert.equal(await world.page.evaluate(line), 'Ran. The CLI keeps no record of it');
    await world.page.waitFor("document.querySelectorAll('.tx-item.pending').length === 0", { ms: 9000, what: 'the bubble to go' });
  } finally {
    await world.done();
  }
});

test('a message kept above the box as not confirmed: its row and its item are swapped in one step', { skip }, async () => {
  const world = await open();
  const { t, page, grow } = world;
  const both = "[...document.querySelectorAll('#cmp-queue-items, .tx-item.user .bubble-text')].reduce((n, each) => n + each.textContent.split('zebra row').length - 1, 0)";
  try {
    world.track('q', 'zebra row');
    await page.post({ type: 'queue.items', items: [{ id: 'q', text: 'zebra row', files: [], unconfirmed: true }] });
    await page.waitFor(`${both} === 1`, { what: 'the row' });
    await page.evaluate(`(() => { window.both = []; const note = () => { const n = ${both}; if (window.both.at(-1) !== n) window.both.push(n); }; const tick = () => { note(); requestAnimationFrame(tick); }; tick(); return true; })()`);
    midTurn(t, 'zebra row');
    await grow();
    await page.waitFor("[...document.querySelectorAll('.tx-item.user .bubble-text')].some((n) => n.textContent.includes('zebra row'))", { what: 'the item' });
    assert.deepEqual(await page.evaluate('window.both'), [1], 'one copy in every frame');
  } finally {
    await world.done();
  }
});

test('a bubble asked for after the list drew the message is not drawn (an earlier page left it and its store answered late)', { skip }, async () => {
  const world = await open();
  try {
    world.track('late', 'zebra late');
    world.t.user('zebra late');
    await world.grow();
    for (const state of ['sending', 'queued', 'failed']) await world.page.evaluate(`window.familiarTranscript.setDelivery('late', '${state}', 'zebra late'), true`);
    await world.page.frames();
    await world.check([0, 1]);
  } finally {
    await world.done();
  }
});

for (const [name, run] of Object.entries(scenarios)) {
  test(`never two copies and never none: ${name}`, { skip }, async () => {
    const world = await open();
    try {
      await run(world);
    } finally {
      await world.done();
    }
  });
}
