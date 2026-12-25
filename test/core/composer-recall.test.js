'use strict';
// Up and Down recall of the chat's sent messages (media/panel/composer-recall.js): the walk, the draft, the caret rules, a burst of presses, older pages
// owed to a page on its way, live changes, popups, IME and Unicode. The page itself is driven by test/page/recall-page.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { create, PREFETCH_STEPS } = require('../../media/panel/composer-recall');

// The unsent draft is never lost by walking the history.
test('a sent message with no text (pictures only) does not cost the draft, however many times Up is pressed', () => {
  const r = rig({ text: 'a long draft' });
  const items = [{ i: 6, text: 'newest' }, { i: 4, text: '', files: ['a.png'] }, { i: 2, text: 'oldest' }];
  r.recall.onMessage({ type: 'recall.page', below: null, items, end: true });
  for (let k = 0; k < 6; k += 1) r.press('ArrowUp');
  assert.equal(r.box.text, 'oldest', 'the walk goes past it');
  for (let k = 0; k < 6; k += 1) r.press('ArrowDown');
  assert.equal(r.box.text, 'a long draft');
});

test('clearing a recalled message and pressing Up starts the walk again and keeps the draft', () => {
  const r = rig({ text: 'a long draft' });
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(3), end: true });
  r.press('ArrowUp');
  r.press('ArrowUp');
  r.box.text = '';
  r.box.start = r.box.end = 0;
  r.press('ArrowUp');
  assert.equal(r.box.text, 'message 3');
  r.press('ArrowDown');
  assert.equal(r.box.text, 'a long draft');
});

test('text typed after an Up that had to wait for its page is kept as the draft', () => {
  const r = rig({ text: 'short' });
  r.press('ArrowUp');
  r.box.text = 'short, then much more typed';
  r.box.start = r.box.end = r.box.text.length;
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(3), end: true });
  assert.equal(r.box.text, 'message 3');
  r.press('ArrowDown');
  assert.equal(r.box.text, 'short, then much more typed');
});

test('Down gives the draft back when the held messages were reloaded in the middle of a walk', () => {
  const r = rig({ text: 'a long draft' });
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(3), end: true });
  r.press('ArrowUp');
  r.press('ArrowUp');
  r.recall.onMessage({ type: 'transcript.init' });
  r.press('ArrowDown');
  assert.equal(r.box.text, 'a long draft');
});

function rig({ text = '', chips = [], lines = { first: true, last: true } } = {}) {
  const box = { text, chips, start: text.length, end: text.length };
  const posts = [];
  const state = { lines };
  const recall = create({
    post: (type, payload) => posts.push([type, payload]),
    get: () => ({ ...box }),
    set: ({ text: next, chips: c, caret }) => {
      box.text = next;
      box.chips = c;
      box.start = box.end = caret === 'start' ? 0 : next.length;
    },
    lines: () => state.lines,
  });
  const press = (key, extra = {}) => {
    const event = { key, prevented: false, preventDefault() { this.prevented = true; }, ...extra };
    return { handled: recall.key(event, extra.popup ? { popup: true } : {}), event };
  };
  const items = (n, from = n) => Array.from({ length: n }, (_, k) => ({ i: (from - k) * 2, text: `message ${from - k}` }));
  return { box, posts, state, recall, press, items };
}

test('Up steps one older each press, newest first, all the way to the first message of the chat; Down comes back and gives the draft back', () => {
  const r = rig({ text: 'my draft', chips: [{ id: 'c1' }] });
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(3), end: true });
  const seen = [];
  for (let k = 0; k < 5; k += 1) {
    assert.equal(r.press('ArrowUp').handled, true);
    seen.push(r.box.text);
  }
  assert.deepEqual(seen, ['message 3', 'message 2', 'message 1', 'message 1', 'message 1'], 'it stays on the oldest');
  assert.deepEqual(r.box.chips, [], 'a recalled message has no chips');
  assert.equal(r.box.start, 0, 'Up puts the caret at the start so the next Up steps at once');
  const down = [];
  for (let k = 0; k < 3; k += 1) {
    assert.equal(r.press('ArrowDown').handled, true);
    down.push(r.box.text);
  }
  assert.deepEqual(down, ['message 2', 'message 3', 'my draft']);
  assert.deepEqual(r.box.chips, [{ id: 'c1' }], 'the draft comes back with its chips');
  assert.equal(r.press('ArrowDown').handled, false, 'Down with nothing recalled is the browser\'s');
});

test('Down puts the caret at the end; an edit of a recalled message is dropped when the user steps away; the draft is saved on the first Up only', () => {
  const r = rig({ text: 'draft' });
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(3), end: true });
  r.press('ArrowUp');
  r.press('ArrowUp');
  r.box.text = 'message 2 edited';
  r.press('ArrowUp');
  assert.equal(r.box.text, 'message 1');
  r.press('ArrowDown');
  assert.equal(r.box.text, 'message 2', 'the edit is gone');
  assert.equal(r.box.start, r.box.text.length);
  r.press('ArrowDown');
  r.press('ArrowDown');
  assert.equal(r.box.text, 'draft');
});

test('burst: 20 presses in a row each step at once and land on the 20th message; the older page is asked for once, before the end', () => {
  const r = rig();
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(30, 100), end: false });
  const t0 = Date.now();
  for (let k = 0; k < 20; k += 1) assert.equal(r.press('ArrowUp').handled, true);
  assert.ok(Date.now() - t0 < 200, 'no press waits for anything');
  assert.equal(r.box.text, 'message 81', 'the newest is 100, so the 20th is 81');
  const asked = r.posts.filter(([type, payload]) => type === 'recall.want' && payload.below !== null);
  assert.deepEqual(asked, [['recall.want', { below: (71) * 2, count: 100 }]], 'once, for the entries below the oldest held (message 71), not once per press');
});

test('a press with nothing older held yet is owed and applied when the page arrives; no press is lost', () => {
  const r = rig();
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(2), end: false });
  for (let k = 0; k < 5; k += 1) r.press('ArrowUp');
  assert.equal(r.box.text, 'message 1', 'it went as far as it could');
  const ask = r.posts.filter(([type, payload]) => type === 'recall.want' && payload.below !== null);
  assert.equal(ask.length, 1, 'asked once for all the owed presses');
  assert.equal(ask[0][1].below, 2);
  r.recall.onMessage({ type: 'recall.page', below: 2, items: [{ i: 1, text: 'older a' }, { i: 0, text: 'older b' }], end: true });
  assert.equal(r.box.text, 'older b', 'three presses were owed: two older messages exist, so it stops on the oldest');
});

test('an owed press waits for the first page when the page has not arrived at all, and an empty chat does nothing', () => {
  const first = rig();
  first.press('ArrowUp');
  first.press('ArrowUp');
  assert.equal(first.box.text, '');
  first.recall.onMessage({ type: 'recall.page', below: null, items: [{ i: 6, text: 'c' }, { i: 4, text: 'b' }, { i: 2, text: 'a' }], end: true });
  assert.equal(first.box.text, 'b', 'two presses were owed');
  const empty = rig({ text: 'typed' });
  empty.recall.onMessage({ type: 'recall.page', below: null, items: [], end: true });
  assert.equal(empty.press('ArrowUp').handled, true);
  assert.equal(empty.box.text, 'typed', 'nothing to recall: the box keeps its text');
  assert.equal(empty.press('ArrowDown').handled, false);
});

test('older pages join below the oldest held; a page that repeats entries adds them once', () => {
  const r = rig();
  r.recall.onMessage({ type: 'recall.page', below: null, items: [{ i: 10, text: 'j' }, { i: 8, text: 'h' }], end: false });
  r.recall.onMessage({ type: 'recall.page', below: 8, items: [{ i: 8, text: 'h' }, { i: 6, text: 'f' }], end: true });
  for (let k = 0; k < 3; k += 1) r.press('ArrowUp');
  assert.equal(r.box.text, 'f');
  assert.equal(r.recall.state().held, 3);
});

test('consecutive duplicates are collapsed; equal messages that are apart are both kept', () => {
  const r = rig();
  r.recall.onMessage({ type: 'recall.page', below: null, items: [{ i: 10, text: 'same' }, { i: 8, text: 'same' }, { i: 6, text: 'other' }, { i: 4, text: 'same' }], end: true });
  const seen = [];
  for (let k = 0; k < 4; k += 1) {
    r.press('ArrowUp');
    seen.push(r.box.text);
  }
  assert.deepEqual(seen, ['same', 'other', 'same', 'same']);
});

test('multi-line text: Up moves the caret unless it is on the first line, Down unless on the last; an empty box always recalls', () => {
  const r = rig({ text: 'line one\nline two', lines: { first: false, last: true } });
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(2), end: true });
  assert.equal(r.press('ArrowUp').handled, false, 'caret on the second line: the browser moves it');
  r.state.lines = { first: true, last: false };
  assert.equal(r.press('ArrowUp').handled, true);
  assert.equal(r.box.text, 'message 2');
  r.state.lines = { first: true, last: false };
  assert.equal(r.press('ArrowDown').handled, false, 'Down not on the last line is the caret\'s');
  r.state.lines = { first: false, last: true };
  assert.equal(r.press('ArrowDown').handled, true);
  assert.equal(r.box.text, 'line one\nline two');
  const empty = rig({ text: '', lines: { first: false, last: false } });
  empty.recall.onMessage({ type: 'recall.page', below: null, items: empty.items(1), end: true });
  assert.equal(empty.press('ArrowUp').handled, true);
});

test('keys that are not ours: modifiers, a selection, an IME composition, a popup, other keys', () => {
  const r = rig({ text: 'x' });
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(2), end: true });
  for (const extra of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }, { keyCode: 229 }, { popup: true }]) {
    assert.equal(r.press('ArrowUp', extra).handled, false, JSON.stringify(extra));
  }
  assert.equal(r.press('Enter').handled, false);
  assert.equal(r.press('ArrowLeft').handled, false);
  r.box.start = 0;
  assert.equal(r.press('ArrowUp').handled, false, 'a selection belongs to the box');
  assert.equal(r.box.text, 'x');
});

test('live: a message that arrives while walking joins at the front and the cursor stays on its message; a cut drops what it covers', () => {
  const r = rig({ text: 'draft' });
  r.recall.onMessage({ type: 'recall.page', below: null, items: [{ i: 6, text: 'c' }, { i: 4, text: 'b' }, { i: 2, text: 'a' }], end: true });
  r.press('ArrowUp');
  r.press('ArrowUp');
  assert.equal(r.box.text, 'b');
  r.recall.onMessage({ type: 'recall.tail', from: 7, items: [{ i: 8, text: 'new' }] });
  r.press('ArrowUp');
  assert.equal(r.box.text, 'a', 'one step older from b, not from where the new message pushed it');
  r.press('ArrowDown');
  r.press('ArrowDown');
  r.press('ArrowDown');
  assert.equal(r.box.text, 'new');
  r.recall.onMessage({ type: 'recall.tail', from: 6, items: [{ i: 6, text: 'c edited' }] });
  r.press('ArrowDown');
  assert.equal(r.box.text, 'draft');
  r.press('ArrowUp');
  assert.equal(r.box.text, 'c edited', 'after a cut of entries 6 and 8 and a re-read of 6, the newest is the re-read one');
});

test('sending resets the walk; a new session list (transcript.init) asks again for the newest page; the first ask is for the latest 100', () => {
  const r = rig({ text: 'x' });
  assert.deepEqual(r.posts, []);
  r.recall.want();
  assert.deepEqual(r.posts[0], ['recall.want', { below: null, count: 100 }]);
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(2), end: true });
  r.press('ArrowUp');
  r.recall.reset();
  r.box.text = '';
  r.press('ArrowUp');
  assert.equal(r.box.text, 'message 2', 'after a send the walk starts at the newest again');
  assert.equal(r.recall.onMessage({ type: 'transcript.init' }), true);
  assert.deepEqual(r.posts[r.posts.length - 1], ['recall.want', { below: null, count: 100 }]);
  assert.equal(r.recall.onMessage({ type: 'unrelated' }), false);
});

test('Unicode messages come back exactly: accents, emoji, CJK, right-to-left, line breaks and a very long message', () => {
  const r = rig();
  const texts = ['café ☕ naïve', '你好，世界 👍🏽', 'مرحبا\nبالعالم', 'x'.repeat(200000), 'a\n\nb\n'];
  r.recall.onMessage({ type: 'recall.page', below: null, items: texts.map((text, k) => ({ i: 100 - k, text })), end: true });
  const seen = [];
  for (let k = 0; k < texts.length; k += 1) {
    r.press('ArrowUp');
    seen.push(r.box.text);
  }
  assert.deepEqual(seen, texts);
  assert.ok(PREFETCH_STEPS > 0);
});

test('entry numbers that change under the walk (the whole transcript replaces its tail) keep the cursor on the same message', () => {
  const r = rig();
  r.recall.onMessage({ type: 'recall.page', below: null, items: [{ i: 6, text: 'c' }, { i: 4, text: 'b' }, { i: 2, text: 'a' }], end: true });
  r.press('ArrowUp');
  r.press('ArrowUp');
  r.recall.onMessage({ type: 'transcript.init' });
  r.recall.onMessage({ type: 'recall.page', below: null, items: [{ i: 16, text: 'c' }, { i: 14, text: 'b' }, { i: 12, text: 'a' }, { i: 6, text: 'z' }], end: true });
  r.press('ArrowUp');
  assert.equal(r.box.text, 'a', 'one step older than b, although entry 4 is gone and entry 6 is another message now');
});

test('a send during a walk hands the kept draft back; a send with no walk hands back nothing', () => {
  const r = rig({ text: 'a long draft', chips: [{ id: 'c1' }] });
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(3), end: true });
  r.press('ArrowUp');
  assert.deepEqual(r.recall.reset(), { text: 'a long draft', chips: [{ id: 'c1' }] });
  assert.equal(r.recall.reset(), null, 'once');
  const empty = rig({ text: 'sent as typed' });
  empty.recall.onMessage({ type: 'recall.page', below: null, items: [], end: true });
  empty.press('ArrowUp');
  assert.equal(empty.recall.reset(), null, 'nothing was walked: the sent text does not come back');
  const waiting = rig({ text: 'sent as typed' });
  waiting.press('ArrowUp');
  assert.equal(waiting.recall.reset(), null, 'the page had not arrived: nothing was walked');
});

test('a file attached after clearing a recalled message is the draft, even with no text', () => {
  const r = rig({ text: 'old draft' });
  r.recall.onMessage({ type: 'recall.page', below: null, items: r.items(3), end: true });
  r.press('ArrowUp');
  r.box.text = '';
  r.box.start = r.box.end = 0;
  r.box.chips = [{ id: 'new-file' }];
  r.press('ArrowUp');
  r.press('ArrowDown');
  assert.deepEqual(r.box.chips, [{ id: 'new-file' }]);
});
