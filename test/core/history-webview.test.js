'use strict';
// The History popover script (media/panel/history.js) run in a node:vm context against a small stand-in for the page: what it posts, what it
// shows (the messages of this chat, with a role marker, a snippet and marked hits), the keyboard model of its combobox and the paging on scroll.
// No browser and no dependency; the real page is driven by test/page/history-page.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.resolve(__dirname, '..', '..', 'media', 'panel', 'history.js'), 'utf8');
const V = 1;

class Text {
  constructor(text) {
    this.text = text;
  }
}

class Element {
  constructor(id = '', dataset = {}, tag = 'li') {
    this.id = id;
    this.tag = tag;
    this.dataset = { ...dataset };
    this.attributes = {};
    this.children = [];
    this.hidden = false;
    this.textContent = '';
    this.title = '';
    this.value = '';
    this.className = '';
    this.listeners = {};
    this.scrolled = 0;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 100;
  }

  get firstElementChild() {
    return this.children.find((c) => c instanceof Element) || null;
  }

  getBoundingClientRect() {
    return { height: 20 };
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return name in this.attributes ? this.attributes[name] : null;
  }

  removeAttribute(name) {
    delete this.attributes[name];
  }

  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }

  emit(type, event = {}) {
    for (const fn of this.listeners[type] || []) fn(event);
  }

  focus() {
    this.focused = true;
  }

  contains(node) {
    return node === this || this.children.some((c) => c instanceof Element && c.contains(node));
  }

  append(...nodes) {
    for (const n of nodes) {
      if (n instanceof Element) n.parent = this;
      this.children.push(typeof n === 'string' ? new Text(n) : n);
    }
  }

  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }

  closest(selector) {
    const cls = selector.replace('.', '');
    for (let n = this; n; n = n.parent) if (n.className === cls) return n;
    return null;
  }

  scrollIntoView() {
    this.scrolled += 1;
  }

  /** The text pieces of a label: `[text, marked]`. */
  pieces() {
    return this.children.map((c) => (c instanceof Text ? [c.text, false] : [c.textContent, c.tag === 'mark'])).filter(([t]) => t !== '');
  }
}

const TEMPLATES = {
  count: '{n} messages', countOne: '1 message', countMore: '{n}+ messages', noMatch: 'Nothing in this chat matches "{query}"', loading: 'Reading this chat', searching: 'Searching, {n} found',
  empty: 'No messages in this chat yet', error: 'The chat could not be read', you: 'You', ai: 'AI', pics: 'Has pictures', picsN: '{n} pictures',
};

function load() {
  const posted = [];
  const el = {
    history: new Element('history'), 'history-pop': new Element('history-pop', TEMPLATES), 'history-search': new Element('history-search'),
    'history-list': new Element('history-list'), 'history-status': new Element('history-status'),
  };
  el['history-pop'].hidden = true;
  el['history-pop'].append(el['history-search'], el['history-list'], el['history-status']);
  const windowListeners = [];
  const documentListeners = [];
  const timers = [];
  const document = {
    getElementById: (id) => el[id] || el['history-list'].children.find((c) => c.id === id) || null,
    createElement: (tag) => new Element('', {}, tag),
    createElementNS: (ns, tag) => new Element('', {}, tag),
    addEventListener: (type, fn) => documentListeners.push([type, fn]),
  };
  const context = vm.createContext({
    Element, Node: Element, document,
    window: {
      familiarPanel: { post: (type, payload) => posted.push({ type, ...payload }), protocol: V, ensureIcon: () => undefined, placePopover: () => undefined, opened: () => undefined, steady: () => ({ holds: () => false, drawn: () => undefined, closed: () => undefined }) },
      addEventListener: (type, fn) => windowListeners.push([type, fn]),
      setTimeout: (fn) => timers.push(fn) && timers.length,
      clearTimeout: (id) => { if (id) timers[id - 1] = undefined; },
    },
  });
  vm.runInContext(SOURCE, context);
  const host = (message) => windowListeners.filter(([type]) => type === 'message').forEach(([, fn]) => fn({ data: message }));
  const answer = (rows, extra = {}) => host({ v: V, type: 'history', query: el['history-search'].value, state: 'ready', mode: el['history-search'].value ? 'search' : 'recent', more: false, rows, ...extra });
  const key = (name, extra = {}) => {
    const event = { key: name, prevented: false, preventDefault() { this.prevented = true; }, ...extra };
    el['history-search'].emit('keydown', event);
    return event;
  };
  const options = () => el['history-list'].children;
  const selected = () => options().filter((o) => o.getAttribute('aria-selected') === 'true').map((o) => o.dataset.n);
  const flush = () => timers.splice(0).forEach((fn) => fn && fn());
  return { el, posted, host, answer, key, options, selected, flush, documentListeners };
}

const row = (n, label, extra = {}) => ({ n, i: n * 10 + 1, role: 'you', label, marks: [], lead: false, trail: false, pics: 0, time: '09:05', tip: '2026-12-22 09:05 +07:00', ...extra });
const rows3 = [row(0, 'third prompt', { i: 21 }), row(1, 'second prompt', { i: 11, time: '2h' }), row(2, 'first prompt', { i: 1, time: '3d' })];
const labelOf = (option) => option.children.find((c) => c.className === 'history-label');

test('the button opens the popover: the field gets focus, the host is asked for the list, and aria-expanded says so', () => {
  const t = load();
  t.el.history.emit('click');
  assert.equal(t.el['history-pop'].hidden, false);
  assert.equal(t.el.history.getAttribute('aria-expanded'), 'true');
  assert.equal(t.el['history-search'].focused, true);
  assert.deepEqual(t.posted, [{ type: 'history.open' }]);
});

test('no words: rows are the first line and the right-aligned time, with the full time as tooltip and no role marker; no row is highlighted before a key moves', () => {
  const t = load();
  t.el.history.emit('click');
  t.answer(rows3);
  assert.equal(t.options().length, 3);
  const [first] = t.options();
  assert.deepEqual(first.pieces === undefined ? [] : labelOf(first).pieces(), [['third prompt', false]]);
  assert.equal(first.children.some((c) => c.className === 'history-role'), false, 'every row is the user\'s own: no marker');
  assert.equal(first.children[first.children.length - 1].textContent, '09:05');
  assert.equal(first.title, '2026-12-22 09:05 +07:00');
  assert.equal(first.getAttribute('role'), 'option');
  assert.equal(first.getAttribute('aria-label'), 'third prompt, 09:05');
  assert.deepEqual(t.selected(), []);
  t.posted.length = 0;
  t.key('Enter');
  assert.deepEqual(t.posted, [], 'and Enter opens none');
  t.key('ArrowDown');
  assert.deepEqual(t.selected(), ['0']);
  assert.equal(t.el['history-search'].getAttribute('aria-activedescendant'), 'history-option-0');
  assert.equal(t.el['history-status'].textContent, '3 messages');
});

test('search: each row has a You or AI marker, the snippet with the hit in <mark> pieces and ellipses where the text goes on; a picture marker shows when there are pictures', () => {
  const t = load();
  t.el.history.emit('click');
  t.el['history-search'].value = 'cafe';
  t.answer([row(0, 'un café bien chaud ici', { role: 'ai', marks: [[3, 7]], lead: true, trail: true }), row(1, 'cafe', { marks: [[0, 4]], pics: 2 })]);
  const [ai, you] = t.options();
  assert.deepEqual(labelOf(ai).pieces(), [['…', false], ['un ', false], ['café', true], [' bien chaud ici', false], ['…', false]]);
  assert.equal(ai.children[0].textContent, 'AI');
  assert.equal(ai.dataset.role, 'ai');
  assert.equal(you.children[0].textContent, 'You');
  assert.equal(you.children.some((c) => c.className === 'history-pics' && c.title === '2 pictures'), true);
  assert.match(ai.getAttribute('aria-label'), /^AI, un café bien chaud ici, 09:05$/);
});

test('text from the transcript is shown as text, never as markup; a mark range that does not fit the label is ignored', () => {
  const t = load();
  t.el.history.emit('click');
  t.el['history-search'].value = 'img';
  t.answer([row(0, '<img src=x onerror=alert(1)>', { marks: [[1, 4], [2, 3], [90, 99]] })]);
  assert.deepEqual(labelOf(t.options()[0]).pieces(), [['<', false], ['img', true], [' src=x onerror=alert(1)>', false]]);
});

test('keyboard: Down and Up move the highlight and wrap, Enter chooses the message by its entry index, Escape closes and returns the focus to the button', () => {
  const t = load();
  t.el.history.emit('click');
  t.answer(rows3);
  assert.equal(t.key('ArrowDown').prevented, true);
  assert.deepEqual(t.selected(), ['0']);
  t.key('ArrowDown');
  assert.deepEqual(t.selected(), ['1']);
  t.key('ArrowDown');
  t.key('ArrowDown');
  assert.deepEqual(t.selected(), ['0'], 'wraps to the first');
  t.key('ArrowUp');
  assert.deepEqual(t.selected(), ['2'], 'wraps to the last');
  assert.equal(t.options()[2].scrolled > 0, true, 'the highlighted row is scrolled into view');
  t.posted.length = 0;
  t.key('Enter');
  assert.deepEqual(t.posted, [{ type: 'history.choose', i: 1 }], 'the last row is the first message, entry 1');
  assert.equal(t.el['history-pop'].hidden, true);
  assert.equal(t.el.history.focused, true);
  const again = load();
  again.el.history.emit('click');
  again.answer(rows3);
  again.posted.length = 0;
  assert.equal(again.key('Escape').prevented, true);
  assert.deepEqual(again.posted, [{ type: 'history.close' }]);
  assert.equal(again.el.history.focused, true);
  assert.equal(again.key('Enter', { isComposing: true }).prevented, false, 'an IME composition keeps its keys');
});

test('a click on a row chooses it; a click on the button while open closes it', () => {
  const t = load();
  t.el.history.emit('click');
  t.answer(rows3);
  t.posted.length = 0;
  t.el['history-list'].emit('click', { target: Object.assign(t.options()[1], { closest: () => t.options()[1] }) });
  assert.deepEqual(t.posted, [{ type: 'history.choose', i: 11 }]);
  t.el.history.emit('click');
  t.posted.length = 0;
  t.el.history.emit('click');
  assert.deepEqual(t.posted, [{ type: 'history.close' }]);
});

test('an answer for an older query, a closed popover, another version or a bad shape is ignored; a bad row is dropped', () => {
  const t = load();
  t.answer(rows3);
  assert.equal(t.options().length, 0, 'closed');
  t.el.history.emit('click');
  t.el['history-search'].value = 'new';
  t.answer(rows3, { query: 'old' });
  assert.equal(t.options().length, 0, 'older query');
  t.host({ v: 2, type: 'history', query: 'new', state: 'ready', mode: 'search', more: false, rows: rows3 });
  assert.equal(t.options().length, 0, 'other version');
  t.answer('x');
  t.answer([row(0, 'fine'), { n: 1 }, null, row(2, 'bad role', { role: 'tool' }), row(3, 'bad marks', { marks: [[1]] })]);
  assert.equal(t.options().length, 1);
});

test('the status line says loading, searching, empty, nothing matched, the count (with a plus while more exist) and an error', () => {
  const t = load();
  t.el.history.emit('click');
  t.answer([], { state: 'loading' });
  assert.equal(t.el['history-status'].textContent, 'Reading this chat');
  t.answer([], { state: 'ready' });
  assert.equal(t.el['history-status'].textContent, 'No messages in this chat yet');
  t.answer([row(0, 'a')], { state: 'searching' });
  assert.equal(t.el['history-status'].textContent, 'Searching, 1 found');
  t.answer([row(0, 'a')]);
  assert.equal(t.el['history-status'].textContent, '1 message');
  t.answer(rows3, { more: true });
  assert.equal(t.el['history-status'].textContent, '3+ messages');
  t.el['history-search'].value = 'zzz';
  t.answer([], { query: 'zzz' });
  assert.equal(t.el['history-status'].textContent, 'Nothing in this chat matches "zzz"');
  t.answer([], { state: 'error', query: 'zzz' });
  assert.equal(t.el['history-status'].textContent, 'The chat could not be read');
});

test('typing asks the host after 150 ms with the words; a keystroke in between replaces the pending ask', () => {
  const t = load();
  t.el.history.emit('click');
  t.posted.length = 0;
  t.el['history-search'].value = 'c';
  t.el['history-search'].emit('input');
  t.el['history-search'].value = 'caf';
  t.el['history-search'].emit('input');
  t.flush();
  assert.deepEqual(t.posted, [{ type: 'history.query', query: 'caf' }]);
});

test('paging: the next page is asked for when the end of the list is scrolled near (or the list does not fill its box), once per size; a live answer keeps the highlighted message', () => {
  const t = load();
  t.el.history.emit('click');
  t.posted.length = 0;
  const many = Array.from({ length: 100 }, (_, n) => row(n, `m${n}`));
  t.el['history-list'].scrollHeight = 2000;
  t.el['history-list'].scrollTop = 0;
  t.answer(many, { more: true });
  assert.deepEqual(t.posted, [], 'the end is far away');
  t.el['history-list'].scrollTop = 1800;
  t.el['history-list'].emit('scroll');
  t.el['history-list'].emit('scroll');
  assert.deepEqual(t.posted, [{ type: 'history.query', query: '', rows: 200 }], 'asked once');
  t.key('ArrowDown');
  t.key('ArrowDown');
  t.key('ArrowDown');
  assert.deepEqual(t.selected(), ['2']);
  const live = [row(200, 'brand new', { i: 5000 }), ...many.map((r) => ({ ...r, n: r.n + 1 }))];
  t.answer(live, { more: true });
  assert.equal(t.options()[3].dataset.n, '3');
  assert.deepEqual(t.selected(), ['3'], 'the same message (entry 21) is still the highlighted one after a newer message arrived above it');
  const short = load();
  short.el.history.emit('click');
  short.posted.length = 0;
  short.el['history-list'].scrollHeight = 50;
  short.answer(rows3, { more: true });
  assert.deepEqual(short.posted, [{ type: 'history.query', query: '', rows: 103 }], 'a list shorter than its box asks at once');
});
