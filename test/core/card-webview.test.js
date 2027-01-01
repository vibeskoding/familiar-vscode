'use strict';
// The card script (media/panel/cards.js) run in a node:vm context against a small stand-in for the page's DOM: what it draws for each
// card state, what it posts for each press or key, and what it ignores. No browser and no dependency.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const cardCopy = require('../../src/core/card-copy');

const SOURCE = fs.readFileSync(path.resolve(__dirname, '..', '..', 'media', 'panel', 'cards.js'), 'utf8');
const LOGIC = require('../../src/core/card-logic');
const V = 1;
const ID = (n) => `17660000000000000${String(n).padStart(3, '0')}-${n}`;

class Node {
  constructor(tag, doc) {
    this.tag = tag;
    this.doc = doc;
    this.children = [];
    this.parent = null;
    this.attrs = {};
    this.listeners = {};
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.checked = false;
    this.offsetTop = 0;
    this.offsetHeight = 40;
    this.scrollTop = 0;
    this.clientHeight = 0;
    this.data = undefined;
  }

  adopt(child) {
    const node = typeof child === 'string' ? Object.assign(new Node('#text', this.doc), { data: child }) : child;
    node.parent = this;
    return node;
  }

  append(...items) {
    this.children.push(...items.map((c) => this.adopt(c)));
  }

  prepend(...items) {
    this.children.unshift(...items.map((c) => this.adopt(c)));
  }

  replaceWith(node) {
    const at = this.parent.children.indexOf(this);
    node.parent = this.parent;
    this.parent.children[at] = node;
    this.parent = null;
  }

  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }

  get textContent() {
    return this.tag === '#text' ? this.data : this.children.map((c) => c.textContent).join('');
  }

  set textContent(value) {
    this.children = [];
    if (value !== '') this.append(String(value));
  }

  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === 'class') this.className = String(value);
  }

  hasAttribute(name) {
    return name in this.attrs;
  }

  removeAttribute(name) {
    delete this.attrs[name];
  }

  getAttribute(name) {
    return name in this.attrs ? this.attrs[name] : null;
  }

  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }

  emit(type, event = {}) {
    const e = { target: this, stopPropagation() {}, ...event };
    for (let node = this; node; node = node.parent) for (const fn of node.listeners[type] || []) fn(e);
  }

  click() {
    if (!this.disabled) this.emit('click');
  }

  focus() {
    this.doc.focused = this;
  }

  all(test) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.tag !== '#text' && test(child)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelectorAll(selector = '') {
    return this.all((n) => ['button', 'input', 'textarea'].includes(n.tag) && !(selector.includes(':not(.crd-fold)') && n.has('crd-fold')));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  has(cls) {
    return this.className.split(' ').includes(cls);
  }

  byClass(cls) {
    return this.all((n) => n.has(cls));
  }

  /** The node itself or its nearest parent with the class of `selector` (`.name`). */
  closest(selector) {
    let node = this;
    while (node && !node.has(selector.slice(1))) node = node.parent;
    return node;
  }
}

/** The page's region with the script loaded. `host(message)` plays a message from the extension; `posted` is what the page sent. */
function load() {
  const doc = { focused: undefined };
  const make = (tag) => new Node(tag, doc);
  const ids = {};
  for (const id of ['crd', 'crd-notice', 'crd-list', 'crd-bar', 'crd-bar-text', 'crd-review', 'crd-live', 'cmp-log', 'cmp-log-count', 'crd-log', 'crd-history', 'crd-log-empty', 'cmp-text']) ids[id] = make('div');
  ids['cmp-log'].hidden = true;
  ids['crd-log'].hidden = true;
  ids.crd.hidden = true;
  ids['crd-bar'].hidden = true;
  ids['crd-notice'].hidden = true;
  ids['familiar-card-copy'] = Object.assign(make('script'), { textContent: JSON.stringify(cardCopy.webviewCopy()) });
  const posted = [];
  const windowListeners = {};
  const context = {
    document: { getElementById: (id) => ids[id] || null, createElement: make, createElementNS: (ns, tag) => make(tag), createTextNode: (data) => Object.assign(make('#text'), { data }) },
    Event: class { constructor(type) { this.type = type; } },
    window: { dispatchEvent: () => true, addEventListener: (type, fn) => { (windowListeners[type] = windowListeners[type] || []).push(fn); }, familiarPanel: { protocol: V, post: (type, payload) => posted.push({ ...payload, type }), placePopover: () => {}, opened: () => {}, steady: () => ({ holds: () => false, drawn: () => undefined, closed: () => undefined }) }, familiarCardLogic: LOGIC },
    JSON, Object, Array, String, Number, Date, Math,
  };
  vm.runInNewContext(SOURCE, context, { filename: 'cards.js' });
  const host = (message) => { for (const fn of windowListeners.message || []) fn({ data: message }); };
  const list = ids['crd-list'];
  return {
    ids, posted, host, list, doc,
    history: ids['crd-history'],
    init: (notice = 'none') => host({ v: V, type: 'card.init', notice }),
    upsert: (card) => host({ v: V, type: 'card.upsert', card }),
    cards: () => list.children,
    article: (n) => list.children.find((c) => c.attrs['data-id'] === ID(n) || (c.byClass && c.attrs['data-id'] === ID(n))),
    get bar() { return ids['crd-bar']; },
    get region() { return ids.crd; },
    get live() { return ids['crd-live'].textContent; },
  };
}

const permission = (n, extra = {}) => ({
  id: ID(n), kind: 'permission', toolName: 'Bash', state: 'pending', t: 1766000000000, subject: 'ls', title: 'Run this command?', input: 'echo a\u202Eb',
  risks: ['Deletes files', 'Uses the network'], options: [{ key: 'once', label: 'Allow once' }, { key: 'no', label: 'Deny' }, { key: 'tell', label: 'Deny and say what to do instead…' }], ...extra,
});

test('a permission card shows the label, the verbatim input with a chip for the override character, the hints and numbered choices', () => {
  const page = load();
  page.init();
  page.upsert(permission(1));
  const card = page.article(1);
  assert.equal(page.region.hidden, false);
  assert.equal(card.byClass('crd-title')[0].textContent, 'Run this command?');
  assert.equal(card.byClass('crd-label')[0].textContent, 'Written by the agent');
  const input = card.byClass('crd-input')[0];
  assert.equal(input.textContent, 'echo aU+202Eb');
  const chip = input.byClass('crd-chip')[0];
  assert.equal(chip.attrs['aria-label'], 'Control character U+202E');
  assert.equal(card.byClass('crd-risk')[0].textContent, 'Deletes files · Uses the network');
  assert.deepEqual(card.byClass('crd-option').map((b) => b.textContent), ['1Allow once', '2DenyEsc', '3Deny and say what to do instead…']);
  assert.equal(card.byClass('crd-hint')[0].textContent, 'Press 1-3 to choose');
  assert.equal(card.byClass('crd-esc')[0].textContent, 'Esc');
  assert.equal(card.byClass('crd-option')[1].attrs['aria-keyshortcuts'], 'Escape');
  assert.deepEqual(card.byClass('crd-option').map((b) => b.all((n) => n.tag === 'svg').length), [0, 0, 0], 'no glyph on a choice');
  assert.equal(card.byClass('crd-head')[0].children.length, 3, 'one header line: glyph, title and the fold chevron');
  assert.equal(card.byClass('crd-fold')[0].attrs['aria-expanded'], 'true');
  card.byClass('crd-fold')[0].click();
  assert.equal(card.byClass('crd-fold')[0].attrs['aria-expanded'], 'false', 'a click folds the card');
  assert.equal(card.byClass('crd-head')[0].children[0].children[0].attrs.href, '#ci-terminal-cmd');
});

test('with no hint nothing is shown in its place, and no word says the request is safe', () => {
  const page = load();
  page.upsert(permission(1, { risks: [] }));
  assert.deepEqual(page.article(1).byClass('crd-risk'), []);
  assert.doesNotMatch(page.article(1).textContent, /safe|ok\b|harmless/i);
});

test('pressing a choice posts it once and switches the card off', () => {
  const page = load();
  page.upsert(permission(1));
  const [once, no] = page.article(1).byClass('crd-option');
  once.click();
  assert.deepEqual(page.posted, [{ id: ID(1), choice: 'once', type: 'card.answer' }]);
  no.click();
  assert.equal(page.posted.length, 1, 'a second press does nothing: the card is off');
  assert.ok(page.article(1).querySelectorAll().every((b) => b.disabled));
});

test('number keys choose, Esc declines, other keys do nothing; a key after the choice does nothing', () => {
  const page = load();
  page.upsert(permission(1));
  page.article(1).emit('keydown', { key: 'x' });
  page.article(1).emit('keydown', { key: '9' });
  page.article(1).emit('keydown', { key: '0' });
  assert.deepEqual(page.posted, []);
  page.article(1).emit('keydown', { key: '2' });
  assert.deepEqual(page.posted.map((p) => p.choice), ['no']);
  page.article(1).emit('keydown', { key: 'Escape' });
  assert.equal(page.posted.length, 1);

  const second = load();
  second.upsert(permission(2));
  second.article(2).emit('keydown', { key: 'Escape' });
  assert.deepEqual(second.posted.map((p) => p.choice), ['no'], 'Esc declines');
});

test('the fourth choice opens a note; Esc in the note closes it without declining; Send posts the note with the choice', () => {
  const page = load();
  page.upsert(permission(1));
  const card = page.article(1);
  const note = card.byClass('crd-note')[0];
  assert.equal(card.byClass('crd-note-row')[0].hidden, true);
  card.byClass('crd-option')[2].click();
  assert.equal(card.byClass('crd-note-row')[0].hidden, false);
  assert.equal(page.doc.focused, note);
  assert.deepEqual(page.posted, [], 'opening the note sends nothing');
  card.emit('keydown', { key: 'Escape', target: note });
  assert.equal(card.byClass('crd-note-row')[0].hidden, true);
  assert.deepEqual(page.posted, []);
  card.byClass('crd-option')[2].click();
  note.value = 'use make';
  card.byClass('crd-note-row')[0].children[1].click();
  assert.deepEqual(page.posted, [{ id: ID(1), choice: 'tell', note: 'use make', type: 'card.answer' }]);
});

test('typing digits in the note does not choose an option', () => {
  const page = load();
  page.upsert(permission(1));
  const card = page.article(1);
  card.byClass('crd-option')[2].click();
  card.emit('keydown', { key: '1', target: card.byClass('crd-note')[0] });
  assert.deepEqual(page.posted, []);
});

test('sending shows "Sending…" with the choices off; not sent shows the error row and Retry posts card.retry', () => {
  const page = load();
  page.upsert(permission(1, { state: 'sending' }));
  assert.equal(page.article(1).byClass('crd-sending')[0].textContent, 'Sending…');
  assert.ok(page.article(1).byClass('crd-option').every((b) => b.disabled));
  page.upsert(permission(1, { state: 'notSent' }));
  const error = page.article(1).byClass('crd-error')[0];
  assert.equal(error.children[0].textContent, 'Not sent');
  assert.ok(page.article(1).byClass('crd-option').every((b) => b.disabled), 'its choices stay off');
  error.children[1].click();
  assert.deepEqual(page.posted, [{ id: ID(1), type: 'card.retry' }]);
  assert.equal(page.list.children.length, 1, 'one card, redrawn in place');
});

test('an opened history entry states the outcome, the time and, when expired, why; the command and its fields stay readable', () => {
  const page = load();
  const why = 'No answer within 10 minutes. If the session still asks, answer where it runs';
  const fields = [{ name: 'description', value: 'List the folder' }];
  page.upsert(permission(1, { fields }));
  page.upsert(permission(1, { fields, state: 'answered', outcome: 'Allowed once', resolvedAt: 1766000060000 }));
  page.upsert(permission(2, { fields }));
  page.upsert(permission(2, { fields, state: 'expired', outcome: 'Expired', expiry: why, resolvedAt: 1766000120000 }));
  const entry = (n) => page.history.children.find((c) => c.attrs['data-id'] === ID(n));
  for (const n of [1, 2]) entry(n).byClass('crd-line')[0].click();
  const answered = entry(1).byClass('crd-readonly')[0];
  const expired = entry(2).byClass('crd-readonly')[0];
  assert.deepEqual([answered, expired].map((c) => c.byClass('crd-title')[0].textContent), ['Allowed once', 'Expired']);
  assert.deepEqual([answered, expired].map((c) => c.children[0].className), ['crd-head', 'crd-head'], 'the outcome comes first');
  assert.equal(expired.children[1].className, 'crd-meta crd-expiry', 'the reason follows the outcome at once');
  assert.equal(expired.byClass('crd-expiry')[0].textContent, why);
  assert.deepEqual(answered.byClass('crd-expiry'), [], 'an answered entry has no reason line');
  for (const c of [answered, expired]) {
    assert.equal(c.byClass('crd-input')[0].textContent, 'echo aU+202Eb', 'the command, verbatim');
    assert.equal(c.byClass('crd-input')[1].textContent, 'List the folder', 'its other fields');
    assert.ok(!c.textContent.includes('?'), 'nothing in it reads as a question');
    assert.deepEqual([c.byClass('crd-option'), c.byClass('crd-btn')], [[], []], 'no Yes or No');
  }
  // A reason sent with a state other than expired is not drawn.
  page.upsert(permission(3));
  page.upsert(permission(3, { state: 'answered', outcome: 'Denied', expiry: 'forged', resolvedAt: 1766000180000 }));
  entry(3).byClass('crd-line')[0].click();
  assert.deepEqual(entry(3).byClass('crd-expiry'), []);
  assert.equal(page.posted.length, 0);
});

test('answered, answered elsewhere and expired cards collapse to one line; a click shows the original read-only and again hides it', () => {
  const page = load();
  for (const [n, state, outcome] of [[1, 'answered', 'Allowed once'], [2, 'elsewhere', 'Answered on phone'], [3, 'expired', 'Expired']]) {
    page.upsert(permission(n));
    page.upsert(permission(n, { state, outcome, resolvedAt: 1766000060000 }));
    const done = page.history.children.find((c) => c.attrs['data-id'] === ID(n));
    assert.equal(done.byClass('crd-outcome')[0].textContent, outcome);
    assert.equal(done.byClass('crd-subject')[0].textContent, 'ls');
    assert.equal(done.byClass('crd-line')[0].attrs.title, 'Show this request');
    assert.deepEqual(done.byClass('crd-card'), []);
  }
  assert.equal(page.list.children.length, 0, 'none of them stays above the composer');
  const line = page.history.children[0].byClass('crd-line')[0];
  line.click();
  const open = page.history.children[0];
  assert.equal(open.byClass('crd-line')[0].attrs['aria-expanded'], 'true');
  assert.equal(open.byClass('crd-input')[0].textContent, 'echo aU+202Eb');
  assert.deepEqual(open.byClass('crd-option'), [], 'read-only: nothing to press');
  assert.equal(open.byClass('crd-title')[0].textContent, 'Expired', 'the outcome heads the entry, not the question it asked');
  assert.equal(open.byClass('crd-readonly')[0].attrs['aria-label'], 'Expired');
  assert.ok(!open.textContent.includes('Run this command?'), 'an answered entry never reads as an open question');
  assert.equal(open.byClass('crd-readonly')[0].byClass('crd-time')[0].textContent, open.byClass('crd-done-row')[0].byClass('crd-time')[0].textContent, 'with the time it was settled');
  assert.deepEqual(open.byClass('crd-expiry'), [], 'no cause from the host: no line claims one');
  assert.deepEqual(open.byClass('crd-btn'), [], 'no button of any kind');
  open.byClass('crd-line')[0].click();
  assert.deepEqual(page.history.children[0].byClass('crd-card'), []);
  assert.equal(page.posted.length, 0);
});

test('a collapsed card never becomes pending again', () => {
  const page = load();
  page.upsert(permission(1, { state: 'answered', outcome: 'Denied' }));
  page.upsert(permission(1, { state: 'pending' }));
  // The host never sends this; the page draws what it is told, but the one card moves back, not duplicated.
  assert.equal(page.list.children.length + page.history.children.length, 1);
});

test('the Needs you bar: hidden while the pending card is in view, shown with a count when one is out of view; Review scrolls to the oldest and focuses its first choice', () => {
  const page = load();
  page.list.clientHeight = 100;
  page.upsert(permission(1));
  assert.equal(page.bar.hidden, true);
  page.upsert(permission(2));
  page.article(1).offsetTop = 0;
  page.article(2).offsetTop = 400;
  page.host({ v: V, type: 'card.notice', notice: 'none' });
  assert.equal(page.bar.hidden, false);
  assert.equal(page.ids['crd-bar-text'].textContent, 'Needs you · 2 waiting');
  assert.equal(page.live, 'Needs you · 2 waiting');
  page.article(1).offsetTop = 300;
  page.ids['crd-review'].click();
  assert.equal(page.list.scrollTop, 300);
  assert.equal(page.doc.focused, page.article(1).byClass('crd-option')[0]);
});

test('the bar says plain "Needs you" for one card, and goes when the card is answered', () => {
  const page = load();
  page.list.clientHeight = 100;
  page.upsert(permission(1));
  page.article(1).offsetTop = 500;
  page.host({ v: V, type: 'card.notice', notice: 'none' });
  assert.equal(page.ids['crd-bar-text'].textContent, 'Needs you');
  assert.equal(page.bar.hidden, false);
  page.upsert(permission(1, { state: 'answered', outcome: 'Allowed once' }));
  assert.equal(page.bar.hidden, true);
});

test('a resolved card out of view does not raise the bar', () => {
  const page = load();
  page.list.clientHeight = 100;
  page.upsert(permission(1, { state: 'expired', outcome: 'Expired' }));
  page.history.children[0].offsetTop = 900;
  page.host({ v: V, type: 'card.notice', notice: 'none' });
  assert.equal(page.bar.hidden, true);
});

test('a question card posts the picks as bit masks, the other texts as JSON, and Skip posts skip', () => {
  const page = load();
  page.upsert({
    id: ID(1), kind: 'question', state: 'pending', t: 1, subject: 'q', title: 'Pick',
    questions: [
      { question: 'Which?', header: 'Pick', multi: false, options: [{ label: 'Alpha', description: 'first' }, { label: 'Beta', description: '' }] },
      { question: 'More?', header: '', multi: true, options: [{ label: 'X', description: '' }, { label: 'Y', description: '' }, { label: 'Z', description: '' }] },
    ],
  });
  const card = page.article(1);
  const inputs = card.all((n) => n.tag === 'input');
  assert.deepEqual(inputs.map((i) => i.attrs.type), ['radio', 'radio', 'text', 'checkbox', 'checkbox', 'checkbox', 'text']);
  inputs[1].checked = true;
  inputs[3].checked = true;
  inputs[5].checked = true;
  inputs[6].value = 'and this';
  card.byClass('crd-primary')[0].click();
  assert.deepEqual(page.posted, [{ id: ID(1), choice: 'answer', picks: '2,5', others: '["","and this"]', type: 'card.answer' }]);

  const skip = load();
  skip.upsert({ id: ID(2), kind: 'question', state: 'pending', t: 1, subject: 'q', title: 'Q', questions: [{ question: 'a', header: '', multi: false, options: [{ label: 'x', description: '' }] }] });
  skip.article(2).byClass('crd-btn').find((b) => b.textContent === 'Skip').click();
  assert.deepEqual(skip.posted, [{ id: ID(2), choice: 'skip', type: 'card.answer' }]);
});

test('other fields of the request are drawn verbatim under their own names, control and bidi characters as chips', () => {
  const page = load();
  page.upsert(permission(1, { fields: [{ name: 'run_in_background', value: 'true' }, { name: 'desc\u202Eription', value: 'a\u0000b' }, 'junk', null, { name: 5, value: 5 }] }));
  const card = page.article(1);
  const labels = card.byClass('crd-label').map((n) => n.textContent);
  assert.equal(labels[0], 'Written by the agent');
  assert.equal(labels[1], 'Also sent: run_in_background');
  assert.equal(labels[2], 'Also sent: descU+202Eription');
  const blocks = card.byClass('crd-input');
  assert.equal(blocks[1].textContent, 'true');
  assert.equal(blocks[2].byClass('crd-chip')[0].attrs['aria-label'], 'Control character U+0000');
  assert.equal(blocks.length, 4, 'a field that is not an object is skipped; one with a wrong typed value draws an empty block, never markup');
  assert.doesNotThrow(() => page.upsert(permission(2, { fields: 'x' })));
});

test('an edit card offers Open in editor; a cut preview says so; a whole preview adds no note', () => {
  const page = load();
  page.upsert(permission(1, { title: 'Make this change to a?', canOpen: true, partial: false, preview: { rows: [{ k: '+', text: 'x' }], more: 0 } }));
  const whole = page.article(1);
  assert.equal(whole.byClass('crd-partial').length, 0);
  const only = whole.byClass('crd-actions').find((n) => n.children.some((b) => b.textContent === 'Open in editor'));
  assert.deepEqual(only.children.map((b) => b.textContent), ['Open in editor']);
  only.children[0].click();
  assert.deepEqual(page.posted.pop(), { id: ID(1), type: 'card.open' });

  page.upsert(permission(2, { title: 'Make this change to a?', canOpen: true, partial: true, preview: { rows: [{ k: '+', text: 'x' }], more: 40 } }));
  const cut = page.article(2);
  assert.equal(cut.byClass('crd-partial')[0].textContent, 'Part of this change is cut in this view. Open it in the editor to read all of it');
  const actions = cut.byClass('crd-actions').find((n) => n.children.some((b) => b.textContent === 'Open in editor'));
  assert.deepEqual(actions.children.map((b) => b.textContent), ['Open in editor'], 'no terminal button: the answer is in the card');

  const bash = load();
  bash.upsert(permission(3));
  assert.equal(bash.article(3).byClass('crd-actions').every((n) => !n.children.some((b) => b.textContent === 'Open in editor')), true, 'a command card has no editor button');
});

const planCard = (n, plan = {}, extra = {}) => ({ id: ID(n), kind: 'plan', state: 'pending', t: n, subject: 'p', title: 'P', plan: { text: '1. a\n2. b', rev: 'r1', ...plan }, ...extra });
const labelsOf = (card, cls) => card.byClass(cls)[0].children.map((b) => b.textContent);
const sendOf = (card) => card.byClass('crd-change')[0].children[1];
const noteOf = (card) => card.byClass('crd-note')[0];
const key = (node, name, more = {}) => node.emit('keydown', { key: name, preventDefault() {}, ...more });

test('a plan card: the whole plan, a tab, the two approvals with the mark of the text shown, and one field with its button', () => {
  const page = load();
  page.upsert(planCard(1, { text: '# Plan\n1. say \u202E this' }, { title: 'Plan ready for review · 1 steps' }));
  const card = page.article(1);
  assert.equal(card.byClass('crd-title')[0].textContent, 'Plan ready for review · 1 steps');
  assert.equal(card.byClass('crd-plan-doc')[0].textContent, '# Plan\n1. say U+202E this', 'with no renderer the text is drawn verbatim, hidden characters shown');
  assert.deepEqual(labelsOf(card, 'crd-plan-tools'), ['Show more', 'Open in a tab']);
  assert.equal(card.byClass('crd-plan-tools')[0].children[0].hidden, true, 'nothing is clipped');
  assert.deepEqual(labelsOf(card, 'crd-approve'), ['Approve, ask before edits', 'Approve, use auto mode']);
  assert.equal(noteOf(card).getAttribute('placeholder'), 'What should change?');
  assert.deepEqual([sendOf(card).textContent, sendOf(card).getAttribute('aria-keyshortcuts')], ['Keep planningEsc', 'Escape']);
  card.byClass('crd-plan-tools')[0].children[1].click();
  assert.deepEqual(page.posted.pop(), { id: ID(1), type: 'card.open' });
  card.byClass('crd-approve')[0].children[0].click();
  assert.deepEqual(page.posted.pop(), { id: ID(1), choice: 'approve', rev: 'r1', type: 'card.answer' });
  const other = load();
  other.upsert(planCard(2));
  other.article(2).byClass('crd-approve')[0].children[1].click();
  assert.deepEqual(other.posted, [{ id: ID(2), choice: 'auto', rev: 'r1', type: 'card.answer' }]);
});

test('a plan card: Enter sends what was typed, Shift+Enter is a new line, and an empty field keeps planning with its button or Esc', () => {
  const page = load();
  page.upsert(planCard(1));
  const card = page.article(1);
  for (const more of [{}, { shiftKey: true }]) key(noteOf(card), 'Enter', more);
  noteOf(card).value = 'smaller steps';
  noteOf(card).emit('input');
  assert.deepEqual([sendOf(card).textContent, sendOf(card).getAttribute('aria-keyshortcuts')], ['Send feedback', null]);
  for (const more of [{ shiftKey: true }, { isComposing: true }]) key(noteOf(card), 'Enter', more);
  key(card, 'Escape');
  assert.deepEqual(page.posted, [], 'an empty field, a new line, a composed character and Esc over typed words send nothing');
  key(noteOf(card), 'Enter');
  assert.deepEqual(page.posted, [{ id: ID(1), note: 'smaller steps', type: 'plan.note' }, { id: ID(1), choice: 'feedback', type: 'card.answer' }], 'the note goes first; the message is composed by the host');
  for (const press of [(c) => sendOf(c).click(), (c) => key(c, 'Escape')]) {
    const empty = load();
    empty.upsert(planCard(2));
    press(empty.article(2));
    assert.deepEqual(empty.posted, [{ id: ID(2), choice: 'revise', note: '', type: 'card.answer' }]);
  }
});

test('a plan card: comments of the tab go along and the whole message is shown; Esc does not drop them', () => {
  const page = load();
  page.upsert(planCard(1, {}, { review: { count: 2, note: 'n', base: 'BASE', header: 'H', noteHeader: 'N:', tooLong: false } }));
  const card = page.article(1);
  assert.equal(card.byClass('crd-comment-count')[0].textContent, 'Comments: 2');
  assert.equal(card.byClass('crd-message')[0].textContent, 'BASE\n\nN:n', 'the message is shown before it is sent');
  key(card, 'Escape');
  assert.deepEqual(page.posted, []);
  assert.equal(sendOf(card).textContent, 'Send feedback');
  sendOf(card).click();
  assert.deepEqual(page.posted.map((m) => m.choice || m.type), ['plan.note', 'feedback']);
});

test('a plan card says when the text was edited and why an approval was not sent, and offers Edit plan only for a plan with a file', () => {
  const page = load();
  page.upsert(planCard(1));
  assert.equal(labelsOf(page.article(1), 'crd-plan-tools').includes('Edit plan'), false);
  page.upsert(planCard(1, { edit: true, text: 'new text', rev: 'r2', source: 'you', note: 'changed' }));
  const card = page.article(1);
  assert.equal(card.byClass('crd-plan-doc')[0].textContent, 'new text');
  assert.equal(card.byClass('crd-plan-edited')[0].textContent, 'Edited by you');
  assert.equal(card.byClass('crd-plan-why')[0].textContent, 'The plan changed. Read it again, then approve.');
  assert.equal(page.live, 'The plan changed. Read it again, then approve.', 'announced');
  const edit = card.byClass('crd-plan-tools')[0].children[2];
  assert.equal(edit.textContent, 'Edit plan');
  edit.click();
  assert.deepEqual(page.posted.pop(), { id: ID(1), type: 'card.plan.edit' });
  card.byClass('crd-approve')[0].children[0].click();
  assert.deepEqual(page.posted.pop(), { id: ID(1), choice: 'approve', rev: 'r2', type: 'card.answer' });
});

test('a plan file that cannot be checked: the card says so and offers the terminal beside keep planning', () => {
  const page = load();
  page.upsert(planCard(2, { note: 'stuck' }));
  assert.match(page.cards()[page.cards().length - 1].byClass('crd-plan-why')[0].textContent, /was not sent again/);
  page.upsert(planCard(1, { note: 'unsafe' }));
  const card = page.article(1);
  assert.match(card.byClass('crd-plan-why')[0].textContent, /cannot be approved here\. Keep planning here, or open the terminal\.$/);
  const terminal = card.byClass('crd-plan-tools')[0].children.at(-1);
  assert.equal(terminal.textContent, 'Open terminal');
  terminal.click();
  assert.deepEqual(page.posted.pop(), { id: ID(1), type: 'card.terminal' });
});

test('a large card says how much is not shown, keeps Allow off until the host reports the text opened, and never offers the terminal as the only way', () => {
  const page = load();
  const large = (locked) => permission(1, { title: 'Run this command?', input: 'HEAD…TAIL', canOpen: true, large: { hidden: 4000, text: '4000 characters not shown here', locked } });
  page.upsert(large(true));
  const card = page.article(1);
  assert.equal(card.byClass('crd-large')[0].textContent, '4000 characters not shown here. This request is long. Open it in the editor to allow it');
  const options = card.byClass('crd-option');
  assert.deepEqual(options.map((o) => [o.getAttribute('data-key'), o.disabled]), [['once', true], ['no', false], ['tell', false]]);
  options[0].click();
  assert.deepEqual(page.posted, [], 'a locked Allow sends nothing');
  const [open, terminal] = card.byClass('crd-actions')[0].children;
  assert.deepEqual([open.textContent, terminal.textContent], ['Open full text', 'Open terminal']);
  open.click();
  assert.deepEqual(page.posted.pop(), { id: ID(1), type: 'card.open' });
  page.upsert(large(false));
  assert.equal(page.article(1).byClass('crd-option')[0].disabled, false, 'Allow is on once the full text was opened');
});

test('the mode note lives in the popup: the region above the composer stays hidden, the button shows while there is a note or history', () => {
  const page = load();
  const button = page.ids['cmp-log'];
  page.init('hookoff');
  assert.equal(page.ids['crd-notice'].hidden, true, 'the removed notice is an unknown one: none');
  assert.equal(page.ids['crd-notice'].textContent, '');
  assert.deepEqual([page.region.hidden, button.hidden], [true, true]);
  page.init('bypass');
  assert.equal(page.ids['crd-notice'].hidden, false);
  // On the title line: the short words show; the sentence is the tooltip and the screen reader's text, the short words hidden from it.
  const notice = page.ids['crd-notice'];
  assert.deepEqual([notice.byClass('crd-notice-text')[0].textContent, notice.byClass('crd-notice-text')[0].attrs['aria-hidden'], notice.title, notice.byClass('cmp-sr')[0].textContent, notice.attrs['data-short']],
    ['Bypass mode: rarely asks', 'true', 'Bypass mode: Claude Code rarely asks, but a request can still appear here', 'Bypass mode: Claude Code rarely asks, but a request can still appear here', 'true']);
  assert.deepEqual([page.region.hidden, button.hidden], [true, false], 'the note alone takes no room above the composer');
  assert.equal(page.ids['cmp-log-count'].hidden, true, 'a standing mode note is no news');
  page.upsert(permission(1));
  assert.equal(page.region.hidden, false, 'a card to answer is drawn above the composer');
  page.upsert(permission(1, { state: 'answered', outcome: 'Allowed once' }));
  assert.deepEqual([page.region.hidden, button.hidden, page.ids['cmp-log-count'].textContent, button.attrs['aria-label']], [true, false, '1', 'Approvals, 1 new']);
  button.click();
  assert.deepEqual([page.ids['crd-log'].hidden, button.attrs['aria-expanded'], page.ids['cmp-log-count'].hidden], [false, 'true', true], 'seen once opened');
  button.click();
  assert.deepEqual([page.ids['crd-log'].hidden, button.attrs['aria-label']], [true, 'Approvals']);
  page.init('none');
  assert.deepEqual([page.region.hidden, button.hidden], [true, true]);
  page.host({ v: V, type: 'card.notice', notice: 'bypass' });
  assert.equal(page.ids['crd-notice'].title, 'Bypass mode: Claude Code rarely asks, but a request can still appear here');
  // The warning has no short form: its full sentence shows on a line of its own, with no tooltip and nothing hidden from a screen reader.
  page.host({ v: V, type: 'card.notice', notice: 'nokey' });
  assert.deepEqual([page.ids['crd-notice'].textContent, page.ids['crd-notice'].title, page.ids['crd-notice'].byClass('cmp-sr').length, 'data-short' in page.ids['crd-notice'].attrs],
    ['Approvals are unavailable on this machine: the system key storage did not answer', '', 0, false]);
  page.host({ v: V, type: 'card.notice', notice: 'evil' });
  assert.equal(button.hidden, true, 'an unknown notice is none');
});

test('the key storage that did not answer marks the button with a dot until the popup is opened', () => {
  const page = load();
  page.init('nokey');
  const count = page.ids['cmp-log-count'];
  assert.deepEqual([page.ids['cmp-log'].hidden, count.hidden, count.textContent], [false, false, '']);
  page.ids['cmp-log'].click();
  page.ids['cmp-log'].click();
  assert.equal(count.hidden, true);
});

test('a page with no approvals button (the stand-in has none) takes the state message without throwing, and a message of the wrong shape is ignored', () => {
  const page = load();
  for (const message of [{ state: 'off', route: 'elsewhere', keys: true }, { state: 'evil', route: 'hook', keys: true }, { state: 'off', route: 'x', keys: true }, { state: 'off', route: 'hook', keys: 'yes' }, {}]) {
    page.host({ v: V, type: 'card.approvals', ...message });
  }
  assert.deepEqual(page.posted, []);
});

test('card.init clears the list (the page was rebuilt) before the host sends the cards again', () => {
  const page = load();
  page.upsert(permission(1));
  page.upsert(permission(2));
  page.init();
  assert.equal(page.list.children.length, 0);
  assert.equal(page.region.hidden, true);
});

test('text from a message stays text: markup, quotes and script in a title, input or option are never parsed', () => {
  const page = load();
  const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>"\'';
  page.upsert(permission(1, { title: evil, input: evil, subject: evil, options: [{ key: 'once', label: evil }], risks: [evil], meta: { folder: evil, added: evil } }));
  const card = page.article(1);
  assert.equal(card.byClass('crd-title')[0].textContent, evil);
  assert.ok(card.all(() => true).every((n) => ['h3', 'div', 'pre', 'p', 'span', 'button', 'textarea', 'article', 'kbd', 'svg', 'use'].includes(n.tag)), 'no element a message could have named');
});

test('messages of the wrong shape are ignored and never throw', () => {
  const page = load();
  const bad = [null, 'x', 5, [], {}, { v: 2, type: 'card.upsert', card: permission(1) }, { v: V, type: 'nope' }, { v: V, type: 'card.upsert' }, { v: V, type: 'card.upsert', card: null },
    { v: V, type: 'card.upsert', card: { id: 5, kind: 'permission', state: 'pending', title: 't' } }, { v: V, type: 'card.upsert', card: permission(1, { state: 'weird' }) },
    { v: V, type: 'card.upsert', card: permission(1, { kind: 'weird' }) }, { v: V, type: 'card.upsert', card: permission(1, { title: 5 }) }, { v: V, type: 'constructor' }, { v: V, type: '__proto__' }];
  for (const message of bad) assert.doesNotThrow(() => page.host(message), JSON.stringify(message));
  assert.equal(page.list.children.length, 0);
  assert.doesNotThrow(() => page.upsert(permission(1, { options: 'x', risks: 'x', preview: 5, meta: 5 })));
});

test('a state change of a card is announced politely; a new card is not read twice', () => {
  const page = load();
  page.upsert(permission(1));
  assert.equal(page.live, '');
  page.upsert(permission(1, { state: 'elsewhere', outcome: 'Answered on terminal', subject: 'ls' }));
  assert.equal(page.live, 'Answered on terminal ls');
});

test('at most 100 cards are kept; open ones are never dropped', () => {
  const page = load();
  page.upsert(permission(1));
  for (let n = 2; n <= 130; n += 1) page.upsert(permission(n, { state: 'answered', outcome: 'Denied' }));
  assert.ok(page.list.children.length <= 100);
  assert.ok(page.article(1), 'the pending one stays');
});

test('the words of a question are the agent\'s: header, question, option and description show hidden characters as chips', () => {
  const questions = [{ question: 'Keep a‮b?', header: 'h​d', multi: false, options: [{ label: 'y⁦es', description: 'd­x' }] }];
  const chips = (card) => card.byClass('crd-chip').map((n) => n.attrs['aria-label'].replace('Control character ', ''));
  const page = load();
  page.upsert({ id: ID(1), kind: 'question', state: 'pending', t: 1, subject: 'q', title: 'Q', questions });
  assert.deepEqual(chips(page.article(1)).sort(), ['U+00AD', 'U+200B', 'U+202E', 'U+2066']);
  for (const [n, extra] of [[2, { source: 'waiting', keys: ['once', 'no'] }], [3, { source: 'terminal', keys: [] }]]) {
    page.upsert({ id: ID(n), kind: 'question', state: 'pending', t: 1, subject: 'q', title: 'Q', questions, ...extra });
    assert.deepEqual(chips(page.article(n)).sort(), ['U+202E', 'U+2066'], extra.source);
  }
});
