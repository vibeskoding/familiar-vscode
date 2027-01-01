'use strict';
// The chat from the client's own copy, and messages that outlive their page (docs/chat-panel/local-first.md), in a real browser with its real IndexedDB
// and Web Locks: the real page, the real transcript session and the real ChatWire behind it, over a channel that can be slow, silent or cut.
// Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const { ChatWire } = require('../../src/core/chat-wire');
const browser = require('./browser');
const { startFullServer } = require('./full-page');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;
/** What the next page is told about its store; each test has a chat of its own. */
let facts;
let chats = 0;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startFullServer({ client: () => facts });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const SAVED_MS = 1500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SESSION = {
  type: 'composer.session', live: true, working: false, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan',
  model: 'opus-4', effort: 'high', tokens: null, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false,
  version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353',
};

/** The host of one page behind a channel: `delay` ms each way, or `silent` (nothing arrives). `out` are the messages that reached the page. */
class Host extends StandIn {
  constructor(options) {
    super(options);
    Object.assign(this, { silent: false, delay: 0, out: [], ...options.channel });
  }

  attach(page) {
    const take = super.attach({
      post: async (message) => {
        const news = this.wire.out(message.type === 'transcript.init' ? { ...message, chat: this.chatName } : message);
        if (!news || this.silent) return;
        await sleep(this.delay);
        this.out.push(news);
        await page.post(news);
      },
    });
    return async (message) => {
      this.heard = [...(this.heard || []), message];
      await sleep(this.delay);
      if (this.silent) return;
      if (message.type === 'ready') this.wire = new ChatWire(message);
      if (message.whole) this.wire.forget();
      take(message);
    };
  }

  sent(type) {
    return (this.heard || []).filter((m) => m.type === type);
  }
}

/** A chat of its own: `open(channel)` opens a page of it, as often as wanted. */
function chat(transcript) {
  const file = path.join(tempDir('test-local-'), 's.jsonl');
  const name = `chat${chats += 1}`;
  const write = () => fs.writeFileSync(file, transcript.text_());
  write();
  return {
    file, name, write,
    async open(channel = {}, { working = null, since = 0, form = '1', settle } = {}) {
      facts = { chat: name, form, since };
      const host = new Host({ file, channel, working, settle });
      host.chatName = name;
      const page = await browser.openPage(chrome, server, { width: 800, height: 600, theme: 'vscode-dark' });
      page.onMessage = host.attach(page);
      page.host = host;
      const started = Date.now();
      await browser.load(page);
      page.loadedMs = Date.now() - started;
      await page.waitFor("document.getElementById('cmp-text')", { what: 'the composer' });
      if (!host.silent) {
        await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
        await sleep(3 * host.delay + 100);
        await page.post(SESSION);
      }
      return page;
    },
  };
}

const rows = (page) => page.evaluate("document.getElementById('tx-rows').innerText");
const note = (page) => page.evaluate("(document.querySelector('.copy-note') || {}).textContent || null");
const stored = (page, store) => page.evaluate(`window.familiarStore.db.then((db) => new Promise((resolve) => { const r = db.transaction('${store}').objectStore('${store}').getAll(); r.onsuccess = () => resolve(r.result); }))`);
const errors = (page) => page.evaluate('[...window.__errors, ...window.__csp]');
const TOKEN = `ghp_${'a1B2'.repeat(9)}`;

/** Open once and wait until the copy lies in the store. */
async function seen(c, options) {
  const page = await c.open({}, options);
  await sleep(SAVED_MS);
  const held = (await stored(page, 'chats')).find((each) => each.key === c.name);
  assert.ok(held, 'the copy was written');
  await page.close();
  return held;
}

function conversation(turns = 3) {
  const t = new Transcript();
  for (let i = 0; i < turns; i += 1) {
    t.user(`Question ${i}`);
    t.text(`Answer ${i}`);
  }
  return t;
}

test('a chat seen before is drawn with a silent host; it says so after a second, and never that the session works', { skip }, async () => {
  const c = chat(conversation());
  await seen(c, { working: { since: Date.now(), phase: 'think' } });
  const page = await c.open({ silent: true });
  try {
    assert.match(await rows(page), /Question 0[\s\S]*Answer 2/);
    assert.equal(await note(page), null, 'a host that answers at once is not worth a word');
    await page.waitFor("document.querySelector('.copy-note')", { ms: 3000, what: 'the note' });
    assert.match(await note(page), /Saved copy from .*\d/);
    assert.equal(await page.evaluate("Boolean(document.querySelector('.working-row, .tx-working'))"), false);
    assert.equal(await page.evaluate("/Working/.test(document.body.innerText)"), false);
    assert.equal(page.host.sent('ready').length, 1);
    assert.ok(page.host.sent('ready')[0].have.length >= 6, 'the host is told what the page holds');
    assert.deepEqual(await errors(page), []);
  } finally {
    await page.close();
  }
});

test('a first load that fails says so over the copy, with Retry, and no longer waits for news; the list that comes after all takes its place', { skip }, async () => {
  const c = chat(conversation());
  await seen(c);
  const page = await c.open({ silent: true });
  try {
    await page.waitFor("document.querySelector('.copy-note')", { ms: 3000, what: 'the note' });
    await page.post({ type: 'transcript.status', epoch: 7, status: 'error' });
    await page.waitFor("[...document.querySelectorAll('.ses-retry')].some((b) => b.offsetParent)", { what: 'Retry' });
    assert.equal(await note(page), null, 'no promise of news any more');
    assert.match(await rows(page), /Question 0[\s\S]*Answer 2/, 'the copy stays readable');
    assert.deepEqual(await errors(page), []);
  } finally {
    await page.close();
  }
});

test('a chat never seen before waits for the host, as always', { skip }, async () => {
  const c = chat(conversation());
  facts = { chat: c.name, form: '1', since: 0 };
  const page = await c.open({ delay: 200 });
  try {
    assert.match(await rows(page), /Answer 2/);
    assert.deepEqual(page.host.sent('ready')[0].have || [], []);
  } finally {
    await page.close();
  }
});

test('nothing new: over a slow channel the chat stands before the host answers, and not one row is drawn again', { skip }, async () => {
  const c = chat(conversation());
  await seen(c);
  const page = await browser.openPage(chrome, server, { width: 800, height: 600, theme: 'vscode-dark' });
  const host = new Host({ file: c.file, channel: { delay: 800 } });
  host.chatName = c.name;
  facts = { chat: c.name, form: '1', since: 0 };
  page.onMessage = host.attach(page);
  try {
    await browser.load(page);
    assert.equal(host.out.length, 0, 'the page is up before a word of the host');
    assert.match(await rows(page), /Answer 2/);
    await page.evaluate("document.querySelectorAll('.tx-item').forEach((row) => { row.__first = true; }), true");
    const end = Date.now() + 8000;
    while (!host.out.some((m) => m.type === 'transcript.init') && Date.now() < end) await sleep(50);
    await page.frames();
    const init = host.out.find((m) => m.type === 'transcript.init');
    assert.ok(init.items.every((item) => item.same), 'no item crossed the channel twice');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.tx-item')].every((row) => row.__first)"), true);
    assert.equal(await note(page), null);
    assert.deepEqual(await errors(page), []);
  } finally {
    await page.close();
  }
});

test('what came while the chat was closed is added without a click, and only that is sent whole', { skip }, async () => {
  const t = conversation();
  const c = chat(t);
  await seen(c);
  t.user('Late question');
  t.text('Late answer');
  c.write();
  const page = await c.open();
  try {
    assert.match(await rows(page), /Answer 2[\s\S]*Late question[\s\S]*Late answer/);
    const init = page.host.out.find((m) => m.type === 'transcript.init');
    const whole = init.items.filter((item) => !item.same);
    assert.ok(whole.length < init.items.length && JSON.stringify(whole).includes('Late answer'));
    assert.deepEqual(await errors(page), []);
  } finally {
    await page.close();
  }
});

test('a transcript that was rewritten or cut leaves nothing of the old copy standing', { skip }, async () => {
  const c = chat(conversation(4));
  await seen(c);
  const other = new Transcript();
  other.user('Question 0');
  other.text('Another answer');
  fs.writeFileSync(c.file, other.text_());
  const page = await c.open();
  try {
    const shown = await rows(page);
    assert.match(shown, /Another answer/);
    assert.doesNotMatch(shown, /Answer [0-3]|Question [1-3]/);
    assert.deepEqual(await errors(page), []);
  } finally {
    await page.close();
  }
});

test('a copy with the top and the end of a long chat asks about those only, and gets nothing of the middle', { skip }, async () => {
  const c = chat(conversation(1500));
  const first = await c.open();
  await first.evaluate("document.getElementById('tx-rows').parentElement.parentElement.scrollTop = 0, true");
  await first.waitFor("document.getElementById('tx-rows').innerText.includes('Question 0')", { what: 'the top' });
  await sleep(SAVED_MS + 500);
  await first.close();
  const page = await c.open();
  try {
    await sleep(500);
    const wants = page.host.sent('transcript.want');
    const items = page.host.out.filter((m) => m.type === 'transcript.items').flatMap((m) => m.items);
    assert.ok(wants.length <= 8, `${wants.length} questions`);
    assert.ok(items.filter((item) => !item.same).length <= 60, `${items.filter((item) => !item.same).length} items sent whole`);
    assert.deepEqual(await errors(page), []);
  } finally {
    await page.close();
  }
});

test('the reader stays where they were when the host confirms a long chat', { skip }, async () => {
  const c = chat(conversation(80));
  await seen(c);
  const page = await browser.openPage(chrome, server, { width: 800, height: 600, theme: 'vscode-dark' });
  const host = new Host({ file: c.file, channel: { delay: 500 } });
  host.chatName = c.name;
  page.onMessage = host.attach(page);
  try {
    await browser.load(page);
    await page.evaluate("(document.querySelector('.tx-item').closest('[class*=scroll]') || document.getElementById('tx-scroller')).scrollBy(0, -900), true");
    await page.frames();
    const at = "(() => { const top = document.getElementById('tx-rows').parentElement.parentElement.getBoundingClientRect().top; const row = [...document.querySelectorAll('.tx-item')].find((r) => r.getBoundingClientRect().bottom > top + 5); return [row.innerText.slice(0, 30), Math.round(row.getBoundingClientRect().top - top)]; })()";
    const before = await page.evaluate(at);
    const end = Date.now() + 8000;
    while (!host.out.some((m) => m.type === 'transcript.init') && Date.now() < end) await sleep(50);
    await sleep(100);
    const after = await page.evaluate(at);
    assert.equal(after[0], before[0]);
    assert.ok(Math.abs(after[1] - before[1]) <= 1, `${before} -> ${after}`);
  } finally {
    await page.close();
  }
});

test('a key in the chat is drawn from the host, and never lies in the store', { skip }, async () => {
  const t = conversation();
  t.text(`Use ${TOKEN} here`);
  const c = chat(t);
  const held = await seen(c);
  assert.equal(JSON.stringify(held).includes('ghp_'), false);
  assert.match(JSON.stringify(held), /Answer 2/);
  const page = await c.open();
  try {
    assert.match(await rows(page), /ghp_/, 'the chat itself shows what the transcript holds');
  } finally {
    await page.close();
  }
});

test('a copy of another version, or one from before Clear, is not drawn; Clear empties the copies and keeps what is still to be sent', { skip }, async () => {
  const c = chat(conversation());
  await seen(c);
  for (const options of [{ form: '2' }, { since: Date.now() + 60000 }]) {
    const page = await c.open({}, options);
    assert.deepEqual(page.host.sent('ready')[0].have || [], [], JSON.stringify(options));
    // The page must not write its own copy over the one the next round looks at.
    await page.evaluate("window.familiarStore.db.then((db) => db.close())");
    await page.close();
  }
  const page = await c.open();
  try {
    await page.evaluate("window.familiarStore.db.then((db) => { db.transaction('sent', 'readwrite').objectStore('sent').put({ id: 'keep', text: 'x', at: 1, files: [], owner: 'o', chat: 'none' }); }).then(() => true)");
    await sleep(SAVED_MS);
    await page.post({ type: 'copies.drop', keys: [], all: true });
    await sleep(200);
    assert.deepEqual(await stored(page, 'chats'), []);
    assert.deepEqual((await stored(page, 'sent')).map((e) => e.id), ['keep']);
  } finally {
    await page.close();
  }
});

/** Type `text` into the box and press Enter. */
async function say(page, text) {
  await page.evaluate("document.getElementById('cmp-text').focus(), true");
  await page.send('Input.insertText', { text });
  for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
}

const mine = async (page, c) => (await stored(page, 'sent')).filter((e) => e.chat === c.name);

test('a message sent into a dead channel outlives its page: the next one shows it at once, hands it over, and lets go when the host has settled it', { skip }, async () => {
  const c = chat(conversation());
  const first = await c.open();
  first.host.silent = true;
  await say(first, 'Do not lose me');
  await first.waitFor("document.body.innerText.includes('Do not lose me')", { what: 'the bubble' });
  await sleep(100);
  assert.deepEqual((await mine(first, c)).map((e) => e.text), ['Do not lose me']);
  await first.close();

  const next = await c.open();
  try {
    await next.waitFor("document.body.innerText.includes('Do not lose me')", { what: 'the bubble of the message' });
    const end = Date.now() + 5000;
    while (!next.host.sent('outbox.back').length && Date.now() < end) await sleep(20);
    const [handed] = next.host.sent('outbox.back');
    assert.deepEqual(handed.items.map((i) => i.text), ['Do not lose me']);
    assert.ok(handed.now >= handed.items[0].at);
    assert.equal(next.host.sent('composer.send').length, 0, 'the page itself never sends it again');
    assert.equal((await mine(next, c)).length, 1, 'it stays until the host has said what became of it');
    await next.post({ type: 'input.dropped', clientId: handed.items[0].clientId });
    await sleep(200);
    assert.deepEqual(await mine(next, c), []);
    assert.equal(await next.evaluate("document.body.innerText.includes('Do not lose me')"), false);
    assert.deepEqual(await errors(next), []);
  } finally {
    await next.close();
  }
});

test('a message that was recorded while no page was open: the next page shows it once from the first frame of its list, and stores it no longer', { skip }, async () => {
  const t = conversation();
  const c = chat(t);
  const first = await c.open();
  first.host.silent = true;
  await say(first, 'Only one of me');
  await first.waitFor("document.body.innerText.includes('Only one of me')", { what: 'the bubble' });
  for (const end = Date.now() + 5000; !(await mine(first, c)).length && Date.now() < end;) await sleep(20);
  const [{ id }] = await mine(first, c);
  await first.close();
  t.user('Only one of me');
  t.text('Here I am');
  c.write();

  const holds = (inputs) => inputs.filter(({ record }) => JSON.stringify(record.message.content).includes('Only one of me')).map(() => id);
  const next = await c.open({}, { settle: (inputs) => ({ ids: holds(inputs), done: () => {} }) });
  try {
    assert.deepEqual(next.host.sent('ready')[0].sent, [{ clientId: id, text: 'Only one of me' }], 'the host is told which message the page still shows');
    await next.waitFor("document.body.innerText.includes('Here I am')", { what: 'the list' });
    for (const end = Date.now() + 5000; (await mine(next, c)).length && Date.now() < end;) await sleep(20);
    assert.deepEqual(await mine(next, c), []);
    assert.equal(await next.evaluate("document.querySelectorAll('.tx-item.pending').length"), 0);
    assert.equal(await next.evaluate("[...document.querySelectorAll('.tx-item.user .bubble-text')].filter((n) => n.textContent.includes('Only one of me')).length"), 1);
    assert.deepEqual(await errors(next), []);
  } finally {
    await next.close();
  }
});

test('a message with a token goes, in its turn, but never lies in the store, and the box says that it would not outlive the tab', { skip }, async () => {
  const c = chat(conversation());
  const page = await c.open();
  try {
    await say(page, 'First');
    await say(page, `use ${TOKEN}`);
    // A slow runner posts the second message later than any fixed pause: wait for both, then give the store its moment.
    for (const end = Date.now() + 10000; page.host.sent('composer.send').length < 2 && Date.now() < end;) await sleep(20);
    await sleep(300);
    assert.deepEqual(page.host.sent('composer.send').map((m) => m.text), ['First', `use ${TOKEN}`]);
    assert.deepEqual((await mine(page, c)).map((e) => e.text), ['First']);
    assert.equal(JSON.stringify(await stored(page, 'sent')).includes('ghp_'), false);
    assert.match(await page.evaluate("document.body.innerText"), /holds a password, a token or a key, so it is not saved on this device/);
    assert.deepEqual(await errors(page), []);
  } finally {
    await page.close();
  }
});

test('a message left for more than 30 days is deleted when any chat opens; a younger one stays', { skip }, async () => {
  const c = chat(conversation());
  const day = 24 * 60 * 60 * 1000;
  const first = await c.open();
  await first.evaluate(`window.familiarStore.db.then((db) => new Promise((resolve) => { const tx = db.transaction('sent', 'readwrite'); for (const [id, days] of [['old', 31], ['young', 29]]) tx.objectStore('sent').put({ id, text: id, at: Date.now() - days * ${day}, files: [], owner: 'gone', chat: 'another' }); tx.oncomplete = () => resolve(true); }))`);
  await first.close();
  const next = await c.open();
  try {
    await sleep(200);
    assert.deepEqual((await stored(next, 'sent')).filter((e) => e.chat === 'another').map((e) => e.id), ['young']);
    assert.equal(next.host.sent('outbox.back').length, 0);
  } finally {
    await next.close();
  }
});

for (const [name, answer] of [['sent', (id) => ({ type: 'input.delivery', clientId: id, state: 'sent' })], ['held by the host', (id) => ({ type: 'queue.items', items: [{ id, text: 'x', files: [], unconfirmed: false, unsent: false }] })]]) {
  test(`a message that is ${name} leaves the store`, { skip }, async () => {
    const c = chat(conversation());
    const page = await c.open();
    try {
      await say(page, 'Quick one');
      await sleep(200);
      const [entry] = await mine(page, c);
      assert.equal(page.host.sent('composer.send')[0].clientId, entry.id);
      await page.post(answer(entry.id));
      await sleep(200);
      assert.deepEqual(await mine(page, c), []);
    } finally {
      await page.close();
    }
  });
}

test('one that is not confirmed says so in its bubble, stays stored, and has a button; nothing goes by itself', { skip }, async () => {
  const c = chat(conversation());
  const page = await c.open();
  try {
    await say(page, '/model opus');
    await sleep(200);
    const [entry] = await mine(page, c);
    await page.post({ type: 'input.delivery', clientId: entry.id, state: 'unconfirmed' });
    await page.waitFor("/Not confirmed/i.test(document.body.innerText)", { what: 'the state' });
    assert.equal(await page.evaluate(`Boolean(document.querySelector('[data-act="retry"][data-client="${entry.id}"]'))`), true);
    assert.equal((await mine(page, c)).length, 1);
    assert.equal(page.host.sent('composer.send').length, 1);
  } finally {
    await page.close();
  }
});

test('a message another open window is still sending is handed over only when that window is gone', { skip }, async () => {
  const c = chat(conversation());
  const first = await c.open();
  first.host.silent = true;
  await say(first, 'From the first window');
  await sleep(200);
  const second = await c.open();
  try {
    await sleep(500);
    assert.equal(second.host.sent('outbox.back').length, 0);
    await first.close();
    const end = Date.now() + 5000;
    while (!second.host.sent('outbox.back').length && Date.now() < end) await sleep(20);
    assert.deepEqual(second.host.sent('outbox.back').flatMap((m) => m.items.map((i) => i.text)), ['From the first window']);
  } finally {
    await second.close();
  }
});
