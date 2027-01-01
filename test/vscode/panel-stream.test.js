'use strict';
// When the reader of the reply being written runs, what reaches the page, and that every reader and timer ends with its condition.
const test = require('node:test');
const assert = require('node:assert/strict');
const { PanelStream, MAX_FAILURES } = require('../../src/vscode/panel-stream');

/** Every reader of a test is ended, so a failed assertion cannot leave a timer behind. */
const made = [];
test.afterEach(() => { for (const stream of made.splice(0)) stream.dispose(); });

const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

function setup({ recorded = [], size = { cols: 100, rows: 30 }, version = '2.1.348', launch = {}, ...options } = {}) {
  const posts = [];
  const readers = [];
  const state = { enabled: true, size };
  class Screen {
    constructor(args) { Object.assign(this, args); this.running = false; readers.push(this); }
    start() { this.running = true; }
    stop() { this.running = false; }
  }
  const entries = new Map();
  const stream = new PanelStream({
    post: (_entry, message) => posts.push(message), entries, claudePath: () => 'cli', cliVersion: () => version, enabled: () => state.enabled, pidOf: () => 42,
    sizeOf: async () => state.size, launchOf: async () => launch, Screen, holdMs: 15, lifeMs: 100000, retryMs: 0, sizeMs: 10, ...options,
  });
  made.push(stream);
  const entry = (key = 'a') => {
    const e = { key, ready: true, disposed: false, working: true, panel: { visible: true }, state: { jobId: key === 'a' ? 'abc123' : `abc12${key}` }, tx: { inited: true, session: { size: 3, replyTexts: async () => recorded } } };
    entries.set(key, e);
    return e;
  };
  return { stream, entry, entries, posts, readers, state, running: () => readers.filter((r) => r.running), texts: () => posts.map((p) => p.text) };
}

test('a reader runs only for a working session with a visible panel, and ends with that', async () => {
  for (const change of [(e) => { e.working = false; }, (e) => { e.panel.visible = false; }, (e) => { e.ready = false; }, (e) => { e.disposed = true; }, (e, s) => { s.state.enabled = false; }]) {
    const s = setup();
    const e = s.entry();
    s.stream.sync(e);
    await wait(5);
    assert.equal(s.running().length, 1);
    change(e, s);
    s.stream.sync(e);
    assert.equal(s.running().length, 0);
    assert.equal(s.stream.readers, 0);
  }
});

test('on a CLI version not tested yet the reader gives the token counter, and no reply text', async () => {
  const counted = [];
  const s = setup({ version: '9.9.9', counted: (e) => counted.push(e.screenCount.text) });
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  assert.equal(s.running().length, 1);
  s.readers[0].onStatus('25');
  s.readers[0].onReply('A reply that only a tested layout may show');
  assert.deepEqual([counted, s.texts(), s.stream.current(e)], [['25'], [], '']);
});

test('no reader for a terminal session or a transcript not read yet', async () => {
  const cases = [[{}, (e) => { delete e.state.jobId; }], [{}, (e) => { e.tx.inited = false; }]];
  for (const [options, change] of cases) {
    const s = setup(options);
    const e = s.entry();
    change(e);
    s.stream.sync(e);
    await wait(5);
    assert.equal(s.readers.length, 0);
  }
});

test('where the screen cannot be read (no size, no launch) nothing starts and it is not tried for ever', async () => {
  for (const options of [{ size: null }, { launch: null }]) {
    const s = setup(options);
        const e = s.entry();
    for (let i = 0; i < MAX_FAILURES + 2; i += 1) {
      s.stream.sync(e);
      await wait(5);
    }
    assert.equal(s.readers.length, 0);
    assert.equal(e.streamFailures, MAX_FAILURES);
    assert.equal(s.stream.readers, 0);
  }
});

test('at most two readers; a freed place goes to the next panel', async () => {
  const s = setup();
  const [a, b, c] = ['a', 'b', 'c'].map(s.entry);
  for (const e of [a, b, c]) s.stream.sync(e);
  await wait(5);
  assert.equal(s.running().length, 2);
  a.working = false;
  s.stream.sync(a);
  await wait(5);
  assert.equal(s.running().length, 2);
  assert.ok(c.stream);
  s.stream.dispose();
});

test('the token counter of the screen reaches the working line when it changes, and a stopped reader tells nothing', async () => {
  const counted = [];
  const s = setup({ counted: (e) => counted.push(e.screenCount.text) });
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  const [reader] = s.readers;
  for (const text of ['25', '25', '82', '3.4k', '3.4k']) reader.onStatus(text);
  assert.deepEqual(counted, ['25', '82', '3.4k']);
  s.stream.stop(e);
  reader.onStatus('9k');
  assert.equal(counted.length, 3);
});

test('the text reaches the page as it grows, not when a redraw shows less', async () => {
  const s = setup();
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  const [reader] = s.readers;
  for (const text of ['One', 'One two', 'One', 'One two']) reader.onReply(text);
  assert.deepEqual(s.texts(), ['One', 'One two']);
  s.stream.dispose();
});

test('what the transcript already holds is never shown, and the record that lands replaces the preview', async () => {
  const s = setup({ recorded: ['The answer of the turn before, long enough.'] });
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  const [reader] = s.readers;
  reader.onReply('The answer of the turn before, long enough.');
  assert.deepEqual(s.texts(), []);
  reader.onReply('A new reply is being');
  assert.equal(s.stream.record(e, []), 'A new reply is being', 'an unrelated growth keeps it');
  assert.equal(s.stream.record(e, ['A new reply is being written.']), '');
  reader.onReply('A new reply is being written.');
  assert.deepEqual(s.texts(), ['A new reply is being'], 'the record is not shown again from the screen');
  s.stream.dispose();
});

test('a screen that cannot be read keeps the text for a moment, then clears it', async () => {
  const s = setup();
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  const [reader] = s.readers;
  reader.onReply('Held');
  reader.onReply(null);
  reader.onReply('Held on');
  await wait(25);
  assert.deepEqual(s.texts(), ['Held', 'Held on']);
  reader.onReply(null);
  await wait(25);
  assert.deepEqual(s.texts(), ['Held', 'Held on', '']);
  s.stream.dispose();
});

test('the preview that stays when the turn ends is cleared a moment later unless a record replaced it', async () => {
  const s = setup();
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  s.readers[0].onReply('Last words');
  e.working = false;
  s.stream.sync(e);
  assert.deepEqual(s.texts(), ['Last words']);
  await wait(25);
  assert.deepEqual(s.texts(), ['Last words', '']);
});

test('a resized terminal replaces the reader; a reader that ends by itself is started again a few times only', async () => {
  const s = setup();
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  s.state.size = { cols: 80, rows: 30 };
  await wait(30);
  assert.ok(s.readers.length >= 2);
  assert.equal(s.running().length, 1);
  for (let i = 0; i < MAX_FAILURES; i += 1) {
    s.running()[0].onEnd();
    s.stream.sync(e);
    await wait(5);
  }
  assert.equal(s.running().length, 0);
  s.stream.dispose();
});

test('a size that cannot be read for a moment does not replace the reader; one that stays unknown does', async () => {
  const good = { cols: 100, rows: 30 };
  let reads = 0;
  const answers = [good, undefined, undefined, good, undefined, undefined, good];
  const s = setup({ sizeOf: async () => { reads += 1; const next = answers.length ? answers.shift() : good; if (next instanceof Error) throw next; return next; } });
  const e = s.entry();
  s.stream.sync(e);
  while (reads < 9) await wait(5);
  assert.deepEqual([s.readers.length, s.running().length], [1, 1]);
  answers.push(undefined, new Error('the size cannot be read'), undefined);
  while (s.readers.length < 2) await wait(5);
  assert.equal(s.running().length, 1, 'read again from the start');
  s.stream.dispose();
});

test('a screen drawn again for a new size replaces the reader without waiting for the next round', async () => {
  for (const redrawn of ['A reply that was\nwrapped', null]) {
    const s = setup({ sizeMs: 100000, redrawMs: 5, holdMs: 100000 });
    const e = s.entry();
    s.stream.sync(e);
    await wait(5);
    s.readers[0].onReply('A reply that was wrapped');
    await wait(20);
    assert.equal(s.readers.length, 1, 'same size: the reader stays');
    s.state.size = { cols: 80, rows: 30 };
    s.readers[0].onReply(redrawn);
    await wait(20);
    assert.equal(s.readers.length, 2, String(redrawn));
    assert.equal(s.running().length, 1);
    s.stream.dispose();
  }
});

test('growing text, a recorded reply and a screen without a reply read no size', async () => {
  let reads = 0;
  const s = setup({ recorded: ['Already recorded.'], sizeMs: 100000, redrawMs: 1, sizeOf: async () => { reads += 1; return { cols: 100, rows: 30 }; } });
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  const [reader] = s.readers;
  for (const text of [null, 'Already recorded.', null]) reader.onReply(text);
  await wait(10);
  assert.equal(reads, 1, 'the start only');
  reader.onReply('New');
  await wait(10);
  assert.equal(reads, 2, 'a reply that starts: once');
  for (const text of ['New words', 'New words', 'New words come']) { reader.onReply(text); await wait(5); }
  assert.equal(reads, 2);
  reader.onReply('Rewritten one');
  reader.onReply('Rewritten two');
  await wait(10);
  assert.equal(reads, 3, 'one read for a burst');
  reader.onReply('Rewritten three');
  s.stream.dispose();
  await wait(10);
  assert.equal(reads, 3, 'none after the end');
});

test('a reader has a hard lifetime', async () => {
  const s = setup({ lifeMs: 10 });
  const e = s.entry();
  s.stream.sync(e);
  await wait(30);
  assert.ok(s.readers.length >= 2 && s.running().length === 1);
  s.stream.dispose();
});

test('previews that differ from their records turn the preview off', async () => {
  const s = setup();
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  for (let i = 0; i < 2; i += 1) {
    s.running()[0].onReply(`Reply number ${i} is read wrongly from the screen here, far past the head XXXX`);
    s.stream.record(e, [`Reply number ${i} is read wrongly from the screen here, far past the head and on`]);
  }
  s.stream.sync(e);
  assert.equal(s.running().length, 0);
});

test('dispose ends every reader, and a start still under way starts nothing', async () => {
  const s = setup();
  const e = s.entry();
  s.stream.sync(e);
  s.stream.dispose();
  await wait(10);
  assert.equal(s.running().length, 0);
  s.stream.sync(e);
  assert.equal(s.stream.readers, 0);
});

test('a reader and another Familiar attach of the job end together; the reader comes back only after the detaches', async () => {
  const attachGroup = require('../../src/core/attach-group');
  const s = setup({ detachMs: 60 });
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  let closed = 0;
  const leave = attachGroup.join('abc123', () => { closed += 1; });
  leave();
  assert.equal(s.running().length, 0, 'the other attach ended: the reader goes');
  s.stream.sync(e);
  await wait(10);
  assert.equal(s.running().length, 0, 'not before the detach has reached the session');
  await wait(90);
  assert.equal(s.running().length, 1);
  attachGroup.join('abc123', () => { closed += 1; });
  e.working = false;
  s.stream.sync(e);
  assert.equal(closed, 1, 'and the end of the reader ends the other');
});

test('a preview that stops before a table being drawn says so, and its record replaces it', async () => {
  const s = setup();
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  const [reader] = s.readers;
  reader.onReply('Intro of the table.', true);
  assert.deepEqual(s.posts.at(-1).held, true);
  assert.equal(s.stream.held(e), true);
  reader.onReply('Intro of the table.', true);
  reader.onReply('Intro of the table.\n\n| a | b |\n|---|---|', false);
  assert.deepEqual(s.posts.map((p) => [p.text, p.held]), [['Intro of the table.', true], ['Intro of the table.\n\n| a | b |\n|---|---|', undefined]]);
  reader.onReply('Intro of the table.\n\n| a | b |\n|---|---|', true);
  assert.equal(s.stream.record(e, ['Intro of the table.\n\n| a | b |\n|---|---|\n| 1 | 2 |']), '');
  assert.equal(s.stream.held(e), false);
  s.stream.dispose();
});

test('the size of the session\'s terminal is read at most 12 times a minute: each read starts a process', () => {
  const stream = new PanelStream({ post: () => undefined, entries: new Map(), claudePath: () => 'x', cliVersion: () => undefined, enabled: () => true, pidOf: () => 1 });
  assert.ok(stream.sizeMs >= 5000);
  stream.dispose();
});

const said = (text) => ({ counts: [], text });
const PANEL = Object.freeze({ blocks: [{ kind: 'drawn', text: '1/6 · 16%' }], brief: said('1/6 · 16%') });
const panels = (s) => s.posts.filter((p) => p.type === 'transcript.pluginPanel').map((p) => p.brief?.text ?? '');

/** A tab with a reader that has read a plugin panel. */
async function panelled(options) {
  const s = setup({ version: '2.1.357', ...options });
  const e = s.entry();
  e.state.sessionId = 'one';
  s.stream.sync(e);
  await wait(5);
  s.readers[0].onPanel(PANEL);
  return { ...s, e };
}

test('a plugin panel reaches the page when it changes, and goes only when two reads in a row show none', async () => {
  const s = await panelled();
  s.readers[0].onPanel({ ...PANEL });
  s.readers[0].onPanel(null);
  s.readers[0].onPanel(PANEL);
  s.readers[0].onPanel(null);
  assert.deepEqual(panels(s), ['1/6 · 16%']);
  s.readers[0].onPanel(null);
  assert.deepEqual([panels(s), s.e.pluginPanel], [['1/6 · 16%', ''], undefined]);
});

test('the plugin panel stays when the turn ends, and a later reader that sees none takes it away', async () => {
  const s = await panelled();
  s.e.working = false;
  s.stream.sync(s.e);
  assert.deepEqual([s.running().length, panels(s)], [0, ['1/6 · 16%']]);
  s.e.working = true;
  s.stream.sync(s.e);
  await wait(5);
  assert.deepEqual(panels(s), ['1/6 · 16%']);
  s.readers[1].onPanel(null);
  s.readers[1].onPanel(null);
  assert.deepEqual(panels(s), ['1/6 · 16%', '']);
});

test('the plugin panel goes with its session, its job, its process, the login and the switch of the live reply', async () => {
  const changes = [
    (s) => { s.e.state.sessionId = 'two'; },
    (s) => { s.e.state.jobId = 'fff999'; },
    (s) => { s.e.live = false; },
    (s) => { s.pid = 43; },
    (s) => { s.state.enabled = false; },
  ];
  for (const change of changes) {
    let pid = 42;
    const s = await panelled({ pidOf: () => pid });
    const holder = { e: s.e, state: s.state, set pid(value) { pid = value; } };
    change(holder);
    s.stream.sync(s.e);
    assert.deepEqual([panels(s), s.e.pluginPanel], [['1/6 · 16%', ''], undefined], String(change));
  }
  let login = 'a';
  const s = await panelled({ loginStamp: async () => login });
  s.e.working = false;
  s.stream.sync(s.e);
  login = 'b';
  s.e.working = true;
  s.stream.sync(s.e);
  await wait(5);
  assert.deepEqual(panels(s), ['1/6 · 16%', '']);
});

test('on a CLI version not tested yet, and from a stopped reader, there is no plugin panel', async () => {
  const s = setup({ version: '9.9.9' });
  const e = s.entry();
  s.stream.sync(e);
  await wait(5);
  s.readers[0].onPanel(PANEL);
  assert.deepEqual([panels(s), e.pluginPanel], [[], undefined]);
  const stopped = await panelled();
  stopped.stream.drop(stopped.e);
  stopped.readers[0].onPanel({ ...PANEL, brief: said('late') });
  assert.deepEqual([panels(stopped), stopped.e.pluginPanel], [['1/6 · 16%'], undefined]);
});

test('the fold of the plugin panel is kept for every chat', async () => {
  const kept = new Map();
  const memento = { get: (key) => kept.get(key), update: async (key, value) => { kept.set(key, value); } };
  const s = await panelled({ memento });
  assert.equal(s.posts.at(-1).folded, false);
  await s.stream.fold(true);
  assert.equal(s.posts.at(-1).folded, true);
  const again = await panelled({ memento });
  assert.equal(again.posts.at(-1).folded, true);
});

/** A tab of a session at rest, and a host whose one read of the screen answers `answer()`. */
function resting({ answer = async () => PANEL, ...options } = {}) {
  const reads = [];
  const s = setup({ version: '2.1.357', look: async (sessionId) => { reads.push(sessionId); return answer(); }, ...options });
  const e = s.entry();
  Object.assign(e, { working: false, live: true });
  e.state.sessionId = 'one';
  return { ...s, e, reads };
}

const SHUT = { blocks: [], shut: 'keys' };
const lastOf = (s) => { const { blocks, shut, opening, folded } = s.posts.at(-1); return [blocks.length, shut, opening, folded]; };

test('a panel the CLI hides is shown there by the button, again and again; the page is told while it is on its way', async () => {
  let now = SHUT;
  const shows = [];
  const refused = [];
  const s = resting({ answer: async () => now, show: async (sessionId) => { shows.push([sessionId, lastOf(s)]); now = PANEL; return { result: 'shown', panel: PANEL }; }, refused: (e, result) => refused.push(result) });
  for (let i = 1; i <= 3; i += 1) {
    now = SHUT;
    await s.stream.lookOnce(s.e);
    assert.deepEqual(lastOf(s), [0, true, undefined, false]);
    await s.stream.fold(false, s.e);
    assert.deepEqual(lastOf(s), [PANEL.blocks.length, undefined, undefined, false]);
    assert.deepEqual([shows.length, shows.at(-1)], [i, ['one', [0, true, true, false]]]);
  }
  // Shown in the CLI, the button only folds and opens the tray here; a session at rest is read again, because what is known of it may be old.
  const reads = s.reads.length;
  await s.stream.fold(true, s.e);
  assert.equal(s.reads.length, reads);
  await s.stream.fold(false, s.e);
  assert.deepEqual([shows.length, s.reads.length, refused], [3, reads + 1, []]);
});

test('a panel that could not be shown says why and the button is back; a second press meanwhile does nothing', async () => {
  let free;
  const refused = [];
  let shows = 0;
  const s = resting({ answer: async () => SHUT, show: () => { shows += 1; return new Promise((resolve) => { free = resolve; }); }, refused: (e, result) => refused.push(result) });
  await s.stream.lookOnce(s.e);
  const first = s.stream.fold(false, s.e);
  await s.stream.fold(false, s.e);
  while (!free) await new Promise((resolve) => setImmediate(resolve));
  free({ result: 'waiting' });
  await first;
  assert.deepEqual([shows, refused, lastOf(s)], [1, ['waiting'], [0, true, undefined, false]]);
});

test('a button a plugin drew is pressed in the session and the tray shows what came of it; one that is gone says so', async () => {
  const presses = [];
  const refused = [];
  let result = 'pressed';
  const s = resting({ press: async (sessionId, button) => { presses.push([sessionId, button]); return { result, panel: SHUT }; }, refused: (e, why) => refused.push(why) });
  await s.stream.press(s.e, { label: 'Next', n: 1 });
  assert.deepEqual(presses, [], 'no panel, no button');
  await s.stream.lookOnce(s.e);
  await s.stream.press(s.e, { label: 'Next', n: 1, sign: 'abc', more: 'x' });
  assert.deepEqual([presses, lastOf(s), refused], [[['one', { label: 'Next', n: 1, sign: 'abc' }]], [0, true, undefined, false], []]);
  result = 'gone';
  await s.stream.press(s.e, { label: 'Next', n: 1 });
  assert.deepEqual(refused, ['gone']);
  result = 'busy';
  await s.stream.press(s.e, { label: 'Next', n: 1 });
  assert.deepEqual(refused, ['gone'], 'a second press of a double click is dropped without a word');
});

test('a tab opened on a session at rest reads its screen once, and again only a minute later', async () => {
  const s = resting();
  await s.stream.lookOnce(s.e, { opened: true });
  await s.stream.lookOnce(s.e, { opened: true });
  assert.deepEqual([s.reads, panels(s), s.readers.length], [['one'], ['1/6 · 16%'], 0]);
  s.stream.lookedAt.set('one', Date.now() - 60001);
  await s.stream.lookOnce(s.e, { opened: true });
  assert.deepEqual([s.reads.length, panels(s)], [2, ['1/6 · 16%']]);
});

test('the end of a turn reads the screen once more; a read that shows no panel takes it away, one that cannot tell keeps it', async () => {
  let answer = { ...PANEL, brief: said('after the turn') };
  const s = resting({ answer: async () => answer });
  s.e.working = true;
  s.stream.sync(s.e);
  await wait(5);
  s.readers[0].onPanel(PANEL);
  s.e.working = false;
  s.stream.sync(s.e);
  await wait(5);
  assert.deepEqual(panels(s), ['1/6 · 16%', 'after the turn']);
  answer = undefined;
  await s.stream.lookOnce(s.e);
  assert.equal(s.e.pluginPanel.brief.text, 'after the turn');
  answer = null;
  await s.stream.lookOnce(s.e);
  assert.deepEqual([panels(s).at(-1), s.e.pluginPanel], ['', undefined]);
});

test('a session that waits for an answer is not read, and its panel stands; once it is answered the tab reads at once', async () => {
  let waits = false;
  const s = resting({ waits: () => waits });
  await s.stream.lookOnce(s.e);
  waits = true;
  await s.stream.lookOnce(s.e);
  await s.stream.lookOnce(s.e, { opened: true });
  assert.deepEqual([s.reads.length, s.e.pluginPanel.brief.text], [1, PANEL.brief.text]);
  waits = false;
  await s.stream.lookOnce(s.e, { opened: true });
  assert.equal(s.reads.length, 2);
});

test('no read of a hidden tab, a session with no process, a working one, an untested CLI or with the live reply off; a late answer for a tab that moved on is dropped', async () => {
  const cases = [(s) => { s.e.panel.visible = false; }, (s) => { s.e.live = false; }, (s) => { s.e.working = true; }, (s) => { s.state.enabled = false; }];
  for (const change of cases) {
    const s = resting();
    change(s);
    await s.stream.lookOnce(s.e, { opened: true });
    assert.deepEqual(s.reads, [], String(change));
  }
  const old = resting({ version: '9.9.9' });
  await old.stream.lookOnce(old.e);
  assert.deepEqual(old.reads, []);
  let release;
  const s = resting({ answer: () => new Promise((resolve) => { release = resolve; }) });
  const look = s.stream.lookOnce(s.e);
  await wait(5);
  s.e.state.sessionId = 'two';
  release(PANEL);
  await look;
  assert.deepEqual([panels(s), s.e.pluginPanel], [[], undefined]);
});
