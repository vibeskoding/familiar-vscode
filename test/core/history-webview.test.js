'use strict';
// The History popover script (media/panel/history.js) run in a node:vm context against a small stand-in for the page: what it posts,
// what it shows, and the keyboard model of its combobox. No browser and no dependency.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.resolve(__dirname, '..', '..', 'media', 'panel', 'history.js'), 'utf8');
const V = 1;

class Node {
  constructor() {
    this.children = [];
    this.parent = undefined;
  }

  contains(node) {
    return node === this || this.children.some((c) => c.contains(node));
  }
}

class Element extends Node {
  constructor(id = '', dataset = {}) {
    super();
    this.id = id;
    this.dataset = { ...dataset };
    this.attributes = {};
    this.hidden = false;
    this.textContent = '';
    this.title = '';
    this.value = '';
    this.className = '';
    this.listeners = {};
    this.scrolled = 0;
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

  append(...nodes) {
    for (const n of nodes) {
      n.parent = this;
      this.children.push(n);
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
}

const TEMPLATES = {
  count: '{n} sessions', countOne: '1 session', noMatch: 'Nothing matches "{query}"', more: 'Showing the newest {n}', showMore: 'Show more', loading: 'Loading', empty: 'No past sessions yet', error: 'Could not list',
};

function load() {
  const posted = [];
  const el = {
    history: new Element('history'), 'history-pop': new Element('history-pop', TEMPLATES), 'history-search': new Element('history-search'),
    'history-list': new Element('history-list'), 'history-status': new Element('history-status'), 'history-more': new Element('history-more'),
  };
  el['history-pop'].hidden = true;
  el['history-pop'].append(el['history-search'], el['history-list'], el['history-status'], el['history-more']);
  const windowListeners = [];
  const documentListeners = [];
  const timers = [];
  const document = {
    getElementById: (id) => el[id] || el['history-list'].children.find((c) => c.id === id) || null,
    createElement: () => new Element(),
    addEventListener: (type, fn) => documentListeners.push([type, fn]),
  };
  const context = vm.createContext({
    Element, Node, document,
    window: {
      familiarPanel: { post: (type, payload) => posted.push({ type, ...payload }), protocol: V },
      addEventListener: (type, fn) => windowListeners.push([type, fn]),
      setTimeout: (fn) => timers.push(fn) && timers.length,
      clearTimeout: (id) => { if (id) timers[id - 1] = undefined; },
    },
  });
  vm.runInContext(SOURCE, context);
  const host = (message) => windowListeners.filter(([type]) => type === 'message').forEach(([, fn]) => fn({ data: message }));
  const answer = (rows, extra = {}) => host({ v: V, type: 'history', query: el['history-search'].value, state: 'ready', total: rows.length, rows, ...extra });
  const key = (name) => {
    const event = { key: name, prevented: false, preventDefault() { this.prevented = true; } };
    el['history-search'].emit('keydown', event);
    return event;
  };
  const options = () => el['history-list'].children;
  const selected = () => options().filter((o) => o.getAttribute('aria-selected') === 'true').map((o) => o.dataset.n);
  const flush = () => timers.splice(0).forEach((fn) => fn && fn());
  return { el, posted, host, answer, key, options, selected, flush, documentListeners };
}

const row = (n, label, time = '5m', folder = 'docs') => ({ n, label, time, folder });
const rows3 = [row(0, 'Docs sweep'), row(1, 'Fix the build', '2h', 'api'), row(2, 'Release notes', '3d', 'site')];

test('the button opens the popover: the field gets focus, the host is asked for the list, and aria-expanded says so', () => {
  const t = load();
  t.el.history.emit('click');
  assert.equal(t.el['history-pop'].hidden, false);
  assert.equal(t.el.history.getAttribute('aria-expanded'), 'true');
  assert.equal(t.el['history-search'].focused, true);
  assert.deepEqual(t.posted, [{ type: 'history.open' }]);
});

test('the answer is shown as text rows with the title, the folder, the age, the folder as tooltip and an accessible name; the first row is highlighted', () => {
  const t = load();
  t.el.history.emit('click');
  t.answer(rows3);
  assert.equal(t.options().length, 3);
  const [first] = t.options();
  assert.deepEqual([first.children[0].textContent, first.children[1].textContent, first.children[2].textContent, first.title], ['Docs sweep', 'docs', '5m', 'docs']);
  assert.equal(first.getAttribute('role'), 'option');
  assert.equal(first.getAttribute('aria-label'), 'Docs sweep, docs, 5m');
  assert.deepEqual(t.selected(), ['0']);
  assert.equal(t.el['history-search'].getAttribute('aria-activedescendant'), 'history-option-0');
  assert.equal(t.el['history-status'].textContent, '3 sessions');
});

test('a title with markup is shown as text, never as markup', () => {
  const t = load();
  t.el.history.emit('click');
  t.answer([row(0, '<img src=x onerror=alert(1)>')]);
  assert.equal(t.options()[0].children[0].textContent, '<img src=x onerror=alert(1)>');
});

test('keyboard: Down and Up move the highlight and wrap, Enter chooses it, Escape closes and returns the focus to the button', () => {
  const t = load();
  t.el.history.emit('click');
  t.answer(rows3);
  assert.equal(t.key('ArrowDown').prevented, true);
  assert.deepEqual(t.selected(), ['1']);
  t.key('ArrowDown');
  t.key('ArrowDown');
  assert.deepEqual(t.selected(), ['0'], 'wraps to the first');
  t.key('ArrowUp');
  assert.deepEqual(t.selected(), ['2'], 'wraps to the last');
  assert.equal(t.options()[2].scrolled > 0, true, 'the highlighted row is scrolled into view');
  t.posted.length = 0;
  t.key('Enter');
  assert.deepEqual(t.posted, [{ type: 'history.choose', n: 2 }]);
  assert.equal(t.el['history-pop'].hidden, true);
  assert.equal(t.el.history.getAttribute('aria-expanded'), 'false');

  const u = load();
  u.el.history.emit('click');
  u.answer(rows3);
  u.posted.length = 0;
  assert.equal(u.key('Escape').prevented, true);
  assert.deepEqual(u.posted, [{ type: 'history.close' }]);
  assert.equal(u.el.history.focused, true);
  assert.equal(u.el['history-pop'].hidden, true);
  assert.equal(u.key('x').prevented, false, 'other keys are left to the field');
});

test('a click on a row chooses it; a click on the button while open closes it', () => {
  const t = load();
  t.el.history.emit('click');
  t.answer(rows3);
  t.posted.length = 0;
  t.el['history-list'].emit('click', { target: t.options()[1].children[0] });
  assert.deepEqual(t.posted, [{ type: 'history.choose', n: 1 }]);

  const u = load();
  u.el.history.emit('click');
  u.posted.length = 0;
  u.el.history.emit('click');
  assert.deepEqual(u.posted, [{ type: 'history.close' }]);
  assert.equal(u.el['history-pop'].hidden, true);
});

test('typing asks the host after a short wait, once for a burst of keys', () => {
  const t = load();
  t.el.history.emit('click');
  t.posted.length = 0;
  for (const value of ['d', 'do', 'doc']) {
    t.el['history-search'].value = value;
    t.el['history-search'].emit('input');
  }
  assert.deepEqual(t.posted, [], 'nothing before the wait ends');
  t.flush();
  assert.deepEqual(t.posted, [{ type: 'history.query', query: 'doc' }]);
});

test('an answer for an older query, a closed popover, another version or a bad shape is ignored', () => {
  const t = load();
  t.el.history.emit('click');
  t.el['history-search'].value = 'doc';
  t.answer(rows3, { query: 'do' });
  assert.equal(t.options().length, 0, 'older query');
  t.host({ v: 2, type: 'history', query: 'doc', state: 'ready', total: 1, rows: rows3 });
  t.host({ v: V, type: 'history', query: 'doc', state: 'ready', total: 1, rows: 'x' });
  t.host({ v: V, type: 'history', query: 5, rows: [] });
  t.host(null);
  assert.equal(t.options().length, 0);
  t.answer([row(0, 'ok'), { n: 'x' }, null, { n: 1, label: 5, time: '', folder: '' }]);
  assert.equal(t.options().length, 1, 'a row of another shape is left out');
  t.el.history.emit('click');
  t.el['history-search'].value = '';
  t.answer(rows3);
  assert.equal(t.options().length, 1, 'closed: nothing changes');
});

test('the status line says loading, empty, nothing matched, the count with a note when the list is cut, and an error', () => {
  const t = load();
  t.el.history.emit('click');
  t.answer([], { state: 'loading', total: 0 });
  assert.equal(t.el['history-status'].textContent, 'Loading');
  t.answer([]);
  assert.equal(t.el['history-status'].textContent, 'No past sessions yet');
  t.el['history-search'].value = '  zzz ';
  t.answer([]);
  assert.equal(t.el['history-status'].textContent, 'Nothing matches "zzz"');
  t.answer([row(0, 'only')], { total: 1 });
  assert.equal(t.el['history-status'].textContent, '1 session');
  t.answer(rows3, { total: 250 });
  assert.equal(t.el['history-status'].textContent, '250 sessions \u00b7 Showing the newest 3');
  t.answer([], { state: 'error', total: 0 });
  assert.equal(t.el['history-status'].textContent, 'Could not list');
  assert.equal(t.el['history-list'].hidden, true, 'no rows, no list');
});

test('Show more: shown when the host holds more rows than it sent; each press asks for a page more of the same query and keeps the highlighted row; typing starts again', () => {
  const t = load();
  t.el.history.emit('click');
  const page = (from, n) => Array.from({ length: n }, (unused, i) => row(from + i, `S${from + i}`));
  t.answer(page(0, 100), { total: 250 });
  assert.equal(t.el['history-more'].hidden, false);
  t.key('ArrowDown');
  t.key('ArrowDown');
  t.posted.length = 0;
  t.el['history-more'].emit('click');
  assert.deepEqual(t.posted, [{ type: 'history.query', query: '', rows: 200 }]);
  t.answer(page(0, 200), { total: 250 });
  assert.equal(t.options().length, 200);
  assert.deepEqual(t.selected(), ['2'], 'the highlighted row stays');
  t.el['history-more'].emit('click');
  assert.equal(t.posted.at(-1).rows, 300, 'there is no upper bound on how far the list goes');
  t.answer(page(0, 250), { total: 250 });
  assert.equal(t.el['history-more'].hidden, true, 'everything is shown');
  t.el['history-search'].value = 'x';
  t.el['history-search'].emit('input');
  t.flush();
  assert.deepEqual(t.posted.at(-1), { type: 'history.query', query: 'x' }, 'a new query starts at the first page');
});

test('Enter with no rows chooses nothing; a click outside closes without taking the focus; focus leaving the popover closes it', () => {
  const t = load();
  t.el.history.emit('click');
  t.answer([]);
  t.posted.length = 0;
  t.key('Enter');
  assert.deepEqual(t.posted, []);
  const outside = new Element('elsewhere');
  t.documentListeners.filter(([type]) => type === 'pointerdown').forEach(([, fn]) => fn({ target: outside }));
  assert.deepEqual(t.posted, [{ type: 'history.close' }]);
  assert.equal(t.el.history.focused, undefined, 'the focus stays where the click put it');

  const u = load();
  u.el.history.emit('click');
  u.posted.length = 0;
  u.documentListeners.filter(([type]) => type === 'pointerdown').forEach(([, fn]) => fn({ target: u.el['history-search'] }));
  u.el['history-pop'].emit('focusout', { relatedTarget: u.el['history-list'] });
  u.el['history-pop'].emit('focusout', { relatedTarget: u.el.history });
  assert.deepEqual(u.posted, [], 'inside the popover and on its button the popover stays');
  u.el['history-pop'].emit('focusout', { relatedTarget: outside });
  assert.deepEqual(u.posted, [{ type: 'history.close' }]);
});

test('the script builds no markup from text and uses no eval', () => {
  assert.doesNotMatch(SOURCE, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});
