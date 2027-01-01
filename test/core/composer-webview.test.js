'use strict';
// The composer script (media/panel/composer.js) run in a node:vm context against a small stand-in for the page built from the real markup
// of composer-html.js: typing and sending, the buttons by state, the popovers, mentions, the footer overflow, the host messages and the draft.
// No browser and no dependency; text only ever reaches the page as text, which the stand-in makes visible (it has no HTML parser).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const { composerHtml } = require('../../src/core/composer-html');
const { webviewCopy, copy } = require('../../src/core/panel-copy');
const { composerSession } = require('../support/composer-session');

const MEDIA = path.resolve(__dirname, '..', '..', 'media', 'panel');
const LOGIC = fs.readFileSync(path.join(MEDIA, 'composer-logic.js'), 'utf8');
const RECALL = fs.readFileSync(path.join(MEDIA, 'composer-recall.js'), 'utf8');
const SOURCE = fs.readFileSync(path.join(MEDIA, 'composer.js'), 'utf8');
const V = 1;

class Node {
  constructor(page, tag, attrs = {}) {
    this.page = page;
    this.tag = tag;
    this.attrs = { ...attrs };
    this.children = [];
    this.listeners = {};
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.className = attrs.class || '';
    this.value = '';
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.scrollHeight = 21;
    this.offsetWidth = 0;
    this.offsetTop = 0;
    this.clientWidth = 0;
    this.title = attrs.title || '';
    this.placeholder = attrs.placeholder || '';
    this.hidden = 'hidden' in attrs;
    this.own = '';
    this.dataset = {};
    for (const [k, v] of Object.entries(attrs)) if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-(\w)/g, (m, c) => c.toUpperCase())] = v;
  }

  get tagName() {
    return this.tag.toUpperCase();
  }

  get textContent() {
    return this.own + this.children.map((c) => c.textContent).join('');
  }

  set textContent(text) {
    this.children = [];
    this.own = String(text);
  }

  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
  removeAttribute(name) { delete this.attrs[name]; }
  append(...nodes) { for (const n of nodes) if (typeof n === 'object') n.parent = this; this.children.push(...nodes); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = undefined; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 40, width: 40, height: 24 }; }
  replaceChildren(...nodes) { this.children = nodes; this.own = ''; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  focus() { this.page.active = this; this.emit('focus', {}); }
  scrollIntoView() {}
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  dispatchEvent(event) { this.emit(event.type, event); }
  emit(type, event = {}) { for (const fn of this.listeners[type] || []) fn(event); }
  walk() { return [this, ...this.children.flatMap((c) => c.walk())]; }
  contains(node) { return this.walk().includes(node); }

  matches(selector) {
    if (selector.startsWith('.')) return this.className.split(' ').includes(selector.slice(1));
    const attribute = /^\[([\w-]+)="([^"]*)"\]$/.exec(selector);
    return Boolean(attribute) && this.attrs[attribute[1]] === attribute[2];
  }

  querySelectorAll(selector) { return this.walk().slice(1).filter((n) => n.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

class Event {
  constructor(type) { this.type = type; }
}

/** The page: elements by id from the real markup, the host's copy as a data block, and the script and its logic loaded. */
function load({ stored, transcript = true, recall = false } = {}) {
  const page = { posted: [], saved: [], active: undefined, copied: 0, inserted: [], deleted: 0 };
  const html = composerHtml((key) => copy(key));
  const elements = new Map();
  for (const m of html.matchAll(/<(\w+)\b([^>]*)>/g)) {
    const attrs = {};
    for (const a of m[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attrs[a[1]] = a[2] === undefined ? '' : a[2];
    if (attrs.id) elements.set(attrs.id, new Node(page, m[1], attrs));
  }
  const data = new Node(page, 'script', { id: 'familiar-copy' });
  data.textContent = JSON.stringify(webviewCopy());
  elements.set('familiar-copy', data);
  const windowListeners = [];
  const documentListeners = {};
  let state = stored;
  const remember = (change) => { state = { ...(state || {}), ...change }; page.saved.push(JSON.parse(JSON.stringify(state))); };
  const transcriptCalls = [];
  const window = {
    innerHeight: 1000,
    innerWidth: 800,
    getComputedStyle: () => ({ gap: '6px' }),
    addEventListener: (type, fn) => windowListeners.push([type, fn]),
    getSelection: () => page.selection || { isCollapsed: true, toString: () => '' },
  };
  window.familiarPanel = Object.freeze({
    // The registry of panel.js (one popover at a time, dismissal) and what waits for the pointer are covered in the browser: test/page/dismiss.test.js and
    // test/page/steady-popovers.test.js.
    opened: () => {},
    steady: () => ({ holds: () => false, drawn: () => undefined, closed: () => undefined }),
    api: { getState: () => (state === undefined ? undefined : JSON.parse(JSON.stringify(state))), setState: () => {} }, protocol: V,
    post: (type, payload) => page.posted.push(JSON.parse(JSON.stringify({ ...payload, type }))), remember,
  });
  if (transcript) window.familiarTranscript = { setDelivery: (...args) => transcriptCalls.push(args) };
  const document = {
    getElementById: (id) => elements.get(id) || null,
    // No modal dialog is drawn in this fake page (the page asks before it lets Esc stop a turn).
    querySelectorAll: () => [],
    body: new Node(page, 'body'),
    createElement: (tag) => new Node(page, tag),
    createElementNS: (ns, tag) => new Node(page, tag),
    addEventListener: (type, fn) => (documentListeners[type] = documentListeners[type] || []).push(fn),
    get activeElement() { return page.active || null; },
    // `insertText` edits the box like the browser does (replaces the selection, moves the caret, fires `input`), and records that the box's undo history was kept; anything else is the copy command.
    execCommand: (command, ui, value) => {
      if (command !== 'insertText' && command !== 'delete') {
        page.copied += 1;
        return true;
      }
      const box = elements.get('cmp-text');
      if (command === 'delete') {
        box.value = box.value.slice(0, box.selectionStart) + box.value.slice(box.selectionEnd);
        box.setSelectionRange(box.selectionStart, box.selectionStart);
        page.deleted += 1;
        box.emit('input');
        return true;
      }
      box.value = box.value.slice(0, box.selectionStart) + value + box.value.slice(box.selectionEnd);
      const caret = box.selectionStart + value.length;
      box.setSelectionRange(caret, caret);
      page.inserted.push(value);
      box.emit('input');
      return true;
    },
  };
  const timers = [];
  // In a page `window` is the global object: the logic script finds it through `globalThis`.
  Object.assign(window, { window, document, Event, setTimeout: (fn) => timers.push(fn) && timers.length, clearTimeout: () => {} });
  const context = vm.createContext(window);
  vm.runInContext(LOGIC, context);
  // The recall lays the text out to find the caret's line: every text here is one line of 20 px.
  if (recall) {
    document.defaultView = { getComputedStyle: () => ({ lineHeight: '20px' }) };
    elements.get('cmp-text').ownerDocument = document;
    vm.runInContext(RECALL, context);
  }
  vm.runInContext(SOURCE, context);
  const host = (message) => windowListeners.filter(([type]) => type === 'message').forEach(([, fn]) => fn({ data: message }));
  const el = (id) => elements.get(`cmp-${id}`);
  const type = (text, caret = text.length) => { el('text').value = text; el('text').setSelectionRange(caret, caret); el('text').emit('input'); };
  const key = (k, extra = {}) => {
    const event = { key: k, shiftKey: false, isComposing: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra };
    el('text').emit('keydown', event);
    return event;
  };
  return {
    page, el, host, type, key, transcriptCalls, document: documentListeners, window, windowListeners, timers, state: () => JSON.parse(JSON.stringify(state)),
    posted: (t) => page.posted.filter((m) => m.type === t),
    clear: () => { page.posted.length = 0; },
  };
}

const SESSION = (extra = {}) => ({ v: V, type: 'composer.session', ...composerSession({ modes: ['default', 'acceptEdits', 'plan', 'auto'], modeNext: 'acceptEdits', model: 'Haiku 5.5', modelKey: 'claude-haiku-5-5', modelRaw: 'claude-haiku-5-5', ...extra }) });
const MENU = () => ({
  v: V, type: 'composer.menu', version: 'Familiar 2.0.0 · agent 2.1.353', sections: [
    { id: 'context', label: 'Context', rows: [{ id: 'attach', icon: 'attach', label: 'Attach a file', hint: '', value: '', state: 'enabled', local: 'attach' }, { id: 'mention', icon: 'mention', label: 'Mention a project file', hint: '', value: '', state: 'enabled', local: 'mention' }] },
    { id: 'session', label: 'Session', rows: [{ id: 'compact', icon: 'fold', label: 'Compact conversation', hint: 'Frees up context', value: '', state: 'enabled', local: '' }, { id: 'export', icon: 'export', label: 'Export session', hint: 'Coming soon', value: '', state: 'disabled', local: '' }, { id: 'btw', icon: 'comment', label: 'Side question', hint: 'Not added', value: '', state: 'enabled', local: '' }] },
    { id: 'account', label: 'Account', rows: [{ id: 'signin', icon: 'info', label: 'Sign-in is managed by the command line tool on your computer', hint: '', value: '', state: 'note', local: '' }] },
  ],
});
const live = (t, extra) => { t.host(SESSION(extra)); t.host(MENU()); };

test('the page starts with Send disabled, no Stop, no Queue, no counter, no chips and the idle placeholder', () => {
  const t = load();
  assert.equal(t.el('send').getAttribute('aria-disabled'), 'true');
  assert.equal(t.el('stop').hidden, true);
  assert.equal(t.el('queue').hidden, true);
  assert.equal(t.el('size').hidden, true);
  assert.equal(t.el('chips').hidden, true);
  assert.equal(t.el('text').placeholder, 'Message Familiar…');
});

test('typing enables Send only for a live session; an empty or blank box keeps it disabled', () => {
  const t = load();
  t.type('hello');
  assert.equal(t.el('send').getAttribute('aria-disabled'), 'true', 'no live session yet');
  live(t);
  assert.equal(t.el('send').getAttribute('aria-disabled'), 'false');
  t.type('   \n ');
  assert.equal(t.el('send').getAttribute('aria-disabled'), 'true');
  t.type('');
  assert.equal(t.el('send').getAttribute('aria-disabled'), 'true');
});

test('Enter sends once with a client id and the chip ids, clears the box, shows a Sending bubble and remembers the empty draft', () => {
  const t = load();
  live(t);
  t.host({ v: V, type: 'composer.attached', id: 'a1', kind: 'file', name: 'notes.md' });
  t.type('hello world');
  const event = t.key('Enter');
  assert.equal(event.defaultPrevented, true);
  const sends = t.posted('composer.send');
  assert.equal(sends.length, 1);
  assert.deepEqual([sends[0].text, sends[0].attachments], ['hello world', ['a1']]);
  assert.match(sends[0].clientId, /^c[0-9a-z]+$/);
  assert.equal(t.el('text').value, '');
  assert.deepEqual(t.transcriptCalls, [[sends[0].clientId, 'sending', 'hello world']]);
  assert.deepEqual(t.state().composer.attachments, []);
  assert.equal(t.state().composer.text, '');
});

test('Shift+Enter and Enter during IME composition do not send; Enter on an empty box does nothing', () => {
  const t = load();
  live(t);
  t.type('a');
  assert.equal(t.key('Enter', { shiftKey: true }).defaultPrevented, false);
  assert.equal(t.key('Enter', { isComposing: true }).defaultPrevented, false);
  t.type('');
  t.key('Enter');
  assert.equal(t.posted('composer.send').length, 0);
});

test('there is no size limit: a very long message is sent whole, with no counter and no refusal', () => {
  const t = load();
  live(t);
  t.type('\u20ac'.repeat(200000));
  assert.equal(t.el('size').hidden, true);
  assert.equal(t.el('send').getAttribute('aria-disabled'), 'false');
  t.key('Enter');
  assert.equal(t.posted('composer.send')[0].text.length, 200000);
});

test('working: an empty box shows Stop; text shows Stop and Queue with the queue placeholder; Esc stops; Queue sends the message to the host, which holds it and draws its item (no bubble from the page)', () => {
  const t = load();
  live(t, { working: true });
  assert.deepEqual([t.el('send').hidden, t.el('stop').hidden, t.el('queue').hidden], [true, false, true]);
  assert.equal(t.el('text').placeholder, 'Type to queue another message…');
  t.type('more');
  assert.deepEqual([t.el('send').hidden, t.el('stop').hidden, t.el('queue').hidden], [true, false, false]);
  t.type('');
  assert.equal(t.key('Escape').defaultPrevented, true);
  assert.deepEqual(t.posted('composer.stop').length, 1);
  t.type('more');
  t.el('queue').emit('click');
  assert.equal(t.posted('composer.send').length, 1);
  assert.deepEqual(t.transcriptCalls, [], 'the host holds it: the item is drawn by the queue, not a bubble by the page');
  t.el('stop').emit('click');
  assert.equal(t.posted('composer.stop').length, 2);
});

test('Escape does nothing while idle; a stopped Stop button (disabled) posts nothing', () => {
  const t = load();
  live(t);
  assert.equal(t.key('Escape').defaultPrevented, false);
  const off = load();
  off.host(SESSION({ working: true, live: false }));
  off.el('stop').emit('click');
  assert.equal(off.posted('composer.stop').length, 0);
});

test('border: the same edge in every permission mode, "focus" while the box has focus and "rest" otherwise (owner, 2026-12-24)', () => {
  const t = load();
  t.host(SESSION({ mode: 'bypassPermissions' }));
  assert.equal(t.el('box').dataset.border, 'rest');
  t.el('text').focus();
  assert.equal(t.el('box').dataset.border, 'focus');
  t.el('text').emit('blur');
  assert.equal(t.el('box').dataset.border, 'rest');
  t.host(SESSION({ mode: 'auto' }));
  t.el('text').focus();
  assert.equal(t.el('box').dataset.border, 'focus');
  t.host(SESSION({ mode: 'plan' }));
  assert.equal(t.el('box').dataset.border, 'focus');
  t.el('text').emit('blur');
  assert.equal(t.el('box').dataset.border, 'rest');
});

test('the footer shows model and effort, the mode name, the agents chip (singular and plural), the clock and the ring by tone', () => {
  const t = load();
  t.host(SESSION({ agents: 1, tokens: { used: 100000, limit: 200000 }, clock: { visible: true, state: 'warm', minutes: 42 } }));
  assert.deepEqual([t.el('model-name').textContent, t.el('model-effort').textContent, t.el('mode-name').textContent], ['Haiku 5.5', 'High', 'Ask first']);
  assert.deepEqual([t.el('agents').hidden, t.el('agents-label').textContent], [false, '1 agent']);
  t.host(SESSION({ agents: 3 }));
  assert.equal(t.el('agents-label').textContent, '3 agents');
  t.host(SESSION({ agents: 0 }));
  assert.equal(t.el('agents').hidden, true);
  t.host(SESSION({ clock: { visible: true, state: 'warm', minutes: 42 } }));
  assert.deepEqual([t.el('clock').hidden, t.el('clock-text').textContent, t.el('clock').title], [false, '42m', 'Prompt cache: 42 minutes left']);
  t.host(SESSION({ clock: { visible: true, state: 'cold', minutes: 0 } }));
  assert.deepEqual([t.el('clock-text').textContent, t.el('clock').title], ['cold', 'Prompt cache expired']);
  t.host(SESSION({ clock: { visible: false, state: 'hidden', minutes: null } }));
  assert.equal(t.el('clock').hidden, true);
  for (const [used, note, hidden] of [[99999, '', true], [100000, '', false], [160000, '. The context is filling up', false], [190000, '. The context is almost full', false]]) {
    t.host(SESSION({ tokens: { used, limit: 200000 }, ringAt: 50 }));
    assert.equal(t.el('ring').hidden, hidden, String(used));
    if (!hidden) assert.equal(t.el('ring').title, `${Math.floor(used / 2000)}% of context used${note}`);
  }
  t.host(SESSION({ tokens: { used: 100000, limit: 200000 } }));
  assert.equal(t.el('ring').title, '50% of context used');
});

test('the context popover: figures left, Compact now beside them, the bar under, one line that says what the button does; each state says where it stands', () => {
  const t = load();
  t.host(SESSION({ tokens: { used: 168000, limit: 200000 } }));
  t.el('ring').emit('click');
  const text = t.el('pop').textContent;
  assert.match(text, /84% of context used/);
  assert.match(text, /168k of 200k tokens/);
  const head = t.el('pop').querySelectorAll('.cmp-ctx-head')[0];
  assert.deepEqual([...head.children].map((c) => c.className.split(' ')[0]), ['cmp-ctx-figures', 'cmp-pop-button'], 'the button is beside the figures, in the same row');
  assert.equal(t.el('pop').children[1].className.split(' ')[0], 'cmp-bar', 'the bar is under the row');
  const state = () => {
    const button = t.el('pop').querySelectorAll('.cmp-compact-button')[0];
    const hint = t.el('pop').querySelectorAll('.cmp-compact-hint')[0];
    return { label: button.textContent, state: button.getAttribute('data-state'), off: button.getAttribute('aria-disabled'), busy: button.getAttribute('aria-busy') || '', hint: hint.textContent, described: button.getAttribute('aria-describedby') === hint.getAttribute('id'), glyph: button.children[0].getAttribute('class') };
  };
  assert.deepEqual(state(), { label: 'Compact now', state: 'ready', off: 'false', busy: '', hint: 'Summarises the conversation to free up context.', described: true, glyph: 'icon' });
  assert.equal(t.page.active, t.el('pop').querySelectorAll('.cmp-compact-button')[0], 'the first open focuses the button');
  t.el('pop').querySelectorAll('.cmp-compact-button')[0].emit('click');
  assert.equal(t.posted('composer.compact').length, 1);
  assert.equal(t.el('pop').hidden, true);
  // A running turn never disables it: it queues; the line says so before the click.
  t.host(SESSION({ working: true, tokens: { used: 168000, limit: 200000 } }));
  t.el('ring').emit('click');
  assert.deepEqual([state().label, state().state, state().off, state().hint], ['Compact now', 'after', 'false', 'The session is working: compaction waits in the queue and runs when this turn ends.']);
  assert.doesNotMatch(t.el('pop').textContent, /Wait for the turn to end/);
  t.el('pop').querySelectorAll('.cmp-compact-button')[0].emit('click');
  assert.equal(t.posted('composer.compact').length, 2);
  t.host(SESSION({ working: true, compactQueued: true, tokens: { used: 168000, limit: 200000 } }));
  t.el('ring').emit('click');
  assert.deepEqual([state().label, state().state, state().off], ['Queued', 'queued', 'true']);
  assert.match(state().hint, /remove it there to cancel/);
  t.el('pop').querySelectorAll('.cmp-compact-button')[0].emit('click');
  assert.equal(t.posted('composer.compact').length, 2, 'a queued compaction is not queued twice');
  t.host(SESSION({ live: false, tokens: { used: 168000, limit: 200000 } }));
  assert.deepEqual([state().state, state().off, state().hint], ['off', 'true', 'Unavailable: this session is not running. Send a message to continue it first.'], 'an open popover follows the session');
  t.el('pop').querySelectorAll('.cmp-compact-button')[0].emit('click');
  assert.equal(t.posted('composer.compact').length, 2);
  t.host(SESSION({ readOnly: true, holder: 'the Claude Code panel', tokens: { used: 168000, limit: 200000 } }));
  assert.equal(state().hint, 'Unavailable: the Claude Code panel has this session open. Compact it there.');
});

test('compacting: the ring is the busy mark (three quarters bright) at any share, the transcript is told; the button shows the same ring and waits', () => {
  const t = load();
  const calls = [];
  t.window.familiarTranscript = { setCompacting: (on) => calls.push(['compacting', on]), setContextLimit: (n) => calls.push(['limit', n]) };
  t.host(SESSION({ tokens: { used: 20000, limit: 200000 }, ringAt: 50 }));
  assert.equal(t.el('ring').hidden, true, 'below the threshold');
  assert.equal(t.el('ring-spin').getAttribute('d') || '', '');
  t.host(SESSION({ tokens: { used: 20000, limit: 200000 }, ringAt: 50, compacting: true }));
  assert.equal(t.el('ring').hidden, false);
  assert.equal(t.el('ring').dataset.compacting, 'true');
  assert.equal(t.el('ring').getAttribute('aria-label'), 'Compacting conversation');
  assert.equal(t.el('ring-spin').getAttribute('d'), 'M8.5 1A7.5 7.5 0 1 1 1 8.5');
  assert.deepEqual(calls.slice(-2), [['limit', 200000], ['compacting', true]]);
  t.host(SESSION({ tokens: null, compacting: true }));
  assert.equal(t.el('ring').hidden, false, 'unknown figures: the busy mark still shows');
  t.el('ring').emit('click');
  const button = t.el('pop').querySelectorAll('.cmp-compact-button')[0];
  assert.deepEqual([button.textContent, button.getAttribute('aria-disabled'), button.getAttribute('aria-busy'), button.children[0].getAttribute('class')], ['Compacting…', 'true', 'true', 'cmp-busy-ring']);
  assert.match(t.el('pop').textContent, /Context use shows after the next reply/);
  t.host(SESSION({ tokens: { used: 20000, limit: 200000 }, ringAt: 50, compacting: false }));
  assert.equal(t.el('ring').hidden, true, 'back below the threshold once it ends');
});

const WINDOW = (extra = {}) => ({ value: null, source: 'default', model: 'claude-haiku-5-5', saved: null, all: null, override: null, writable: true, ...extra });
const winText = (t) => t.el('pop').textContent;
const options = (t) => t.el('pop').querySelectorAll('.cmp-win-option');
const pressed = (t) => options(t).filter((o) => o.getAttribute('aria-pressed') === 'true').map((o) => o.textContent);

test('auto-compact window: the size in effect and where from; Auto and the presets post the size; the saved one is pressed; the answer is said', () => {
  const t = load();
  t.host(SESSION({ tokens: { used: 100000, limit: 200000 }, compactWindow: WINDOW() }));
  t.el('ring').emit('click');
  assert.match(winText(t), /Auto-compact window/);
  assert.match(winText(t), /In effect: Auto, tuned for the model/);
  assert.deepEqual(options(t).map((o) => o.textContent), ['Auto', '200k', '400k', '600k', '1M']);
  assert.deepEqual(pressed(t), ['Auto'], 'nothing saved: Auto is what applies');
  assert.match(winText(t), /Saved for Haiku 5\.5 in your user settings, as \/autocompact does/);
  options(t)[2].emit('click');
  assert.deepEqual(t.posted('composer.compactWindow'), [{ type: 'composer.compactWindow', size: '400k' }]);
  assert.equal(t.el('pop').querySelectorAll('.cmp-win-status')[0].textContent, 'Saving…');
  options(t)[3].emit('click');
  assert.equal(t.posted('composer.compactWindow').length, 1, 'one save at a time');
  t.host({ v: V, type: 'composer.compactWindowResult', size: '400k', ok: true, text: '' });
  assert.equal(t.el('pop').querySelectorAll('.cmp-win-status')[0].textContent, 'Saved 400k');
  assert.deepEqual(pressed(t), ['400k']);
  // A live session keeps its window until the command applies it there: the offer names the command.
  const apply = t.el('pop').querySelectorAll('.cmp-win-apply')[0];
  assert.equal(apply.textContent, 'Apply to this session (/autocompact 400k)');
  apply.emit('click');
  assert.deepEqual(t.posted('composer.compactWindow')[1], { type: 'composer.compactWindow', size: '400k', apply: true });
  t.host({ v: V, type: 'composer.compactWindowResult', size: '400k', ok: true, text: '' });
  assert.equal(t.el('pop').querySelectorAll('.cmp-win-status')[0].textContent, 'Saved 400k and sent /autocompact 400k to this session');
  assert.equal(t.el('pop').querySelectorAll('.cmp-win-apply').length, 0);
  // The session reads the file again: the figures read against the window.
  t.host(SESSION({ tokens: { used: 100000, limit: 400000 }, compactWindow: WINDOW({ value: 400000, source: 'user', saved: '400k' }) }));
  assert.match(winText(t), /100k of 400k tokens before compacting/);
  assert.match(winText(t), /In effect: 400k, from your user settings/);
});

test('auto-compact window: a size of the user\'s own is checked before it is posted; the typed text and the focus stay through a session update', () => {
  const t = load();
  t.host(SESSION({ tokens: { used: 100000, limit: 200000 }, compactWindow: WINDOW() }));
  t.el('ring').emit('click');
  const field = () => t.el('pop').querySelectorAll('.cmp-win-field')[0];
  const error = () => t.el('pop').querySelectorAll('.cmp-win-error')[0].textContent;
  const enter = () => {
    const event = { key: 'Enter', target: field(), defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
    field().emit('keydown', event);
    t.el('pop').emit('keydown', event);
    return event;
  };
  for (const [typed, message] of [['90k', 'The CLI needs at least 100k tokens'], ['lots', 'Type a size such as 500k, 1M or 250000'], ['', 'Type a size, such as 500k'], ['2000M', 'Type at most 1,000,000,000 tokens']]) {
    field().focus();
    field().value = typed;
    field().emit('input');
    assert.equal(enter().defaultPrevented, true);
    assert.equal(error(), message, typed);
    assert.equal(field().getAttribute('aria-invalid'), 'true');
    assert.equal(field().value, typed, 'the typed text stays');
  }
  assert.equal(t.posted('composer.compactWindow').length, 0, 'nothing invalid reaches the host');
  field().focus();
  field().value = '25';
  field().emit('input');
  assert.equal(error(), '', 'typing clears the message');
  assert.equal(field().getAttribute('aria-invalid'), 'false');
  t.el('pop').emit('keydown', { key: 'x', target: field(), preventDefault() {}, stopPropagation() {} });
  assert.equal(t.el('pop').hidden, false, 'a letter typed in the field does not close the popover');
  field().value = '250';
  field().emit('input');
  field().setSelectionRange(2, 2);
  t.host(SESSION({ tokens: { used: 110000, limit: 200000 }, compactWindow: WINDOW() }));
  assert.equal(field().value, '250', 'a session update keeps what was typed');
  assert.equal(t.page.active, field(), 'and the focus');
  assert.deepEqual([field().selectionStart, field().selectionEnd], [2, 2], 'and the caret');
  enter();
  assert.deepEqual(t.posted('composer.compactWindow'), [{ type: 'composer.compactWindow', size: '250k' }], 'a bare 250 means thousands, as in the command');
  t.host({ v: V, type: 'composer.compactWindowResult', size: '250k', ok: false, text: 'The settings file is not plain JSON, so it was left as it is' });
  assert.equal(t.el('pop').querySelectorAll('.cmp-win-status')[0].textContent, 'The settings file is not plain JSON, so it was left as it is');
  assert.equal(t.el('pop').querySelectorAll('.cmp-win-apply').length, 0, 'nothing to apply after a failure');
});

const AUTO = (extra = {}) => ({ on: true, source: 'default', name: null, canToggle: true, scale: 'context', at: null, ...extra });
const autoRow = (t) => t.el('pop').querySelectorAll('.cmp-auto-state')[0];
const toggle = (t) => t.el('pop').querySelectorAll('.cmp-auto-toggle')[0];

test('auto-compact switch: off in the user settings says so in one line with Turn On; the click posts once and is answered; the window is not shown as in effect', () => {
  const t = load();
  t.host(SESSION({ tokens: { used: 940000, limit: 1000000 }, compactWindow: WINDOW({ value: 700000, source: 'user', saved: '700k' }), autoCompact: AUTO({ on: false, source: 'user' }) }));
  t.el('ring').emit('click');
  assert.equal(autoRow(t).textContent, 'Auto-compact is off (your user settings)');
  assert.deepEqual([toggle(t).textContent, toggle(t).className.includes('cmp-pop-button'), toggle(t).getAttribute('aria-describedby')], ['Turn On', true, 'cmp-auto-state']);
  assert.match(winText(t), /94% of the model's context \(1M\)/, '100% is the model\'s context while nothing compacts');
  assert.match(winText(t), /Not used while auto-compact is off/);
  assert.doesNotMatch(winText(t), /In effect: 700k/);
  assert.equal(t.el('pop').querySelectorAll('.cmp-win-choices')[0].dataset.off, 'true', 'the window\'s choice is drawn as not in effect');
  assert.equal(t.posted('composer.autoCompact').length, 0, 'nothing is asked before the click');
  toggle(t).focus();
  toggle(t).emit('click');
  assert.deepEqual(t.posted('composer.autoCompact'), [{ type: 'composer.autoCompact', on: true }]);
  assert.equal(toggle(t).getAttribute('aria-disabled'), 'true');
  assert.equal(t.el('pop').querySelectorAll('.cmp-auto-status')[0].textContent, 'Saving…');
  toggle(t).emit('click');
  assert.equal(t.posted('composer.autoCompact').length, 1, 'one ask at a time');
  t.host({ v: V, type: 'composer.autoCompactResult', on: true, ok: false, text: 'The settings file could not be written' });
  assert.equal(t.el('pop').querySelectorAll('.cmp-auto-status')[0].textContent, 'The settings file could not be written');
  assert.equal(toggle(t).getAttribute('aria-disabled'), 'false', 'it can be tried again');
  toggle(t).emit('click');
  t.host({ v: V, type: 'composer.autoCompactResult', on: true, ok: true, text: '' });
  assert.equal(t.el('pop').querySelectorAll('.cmp-auto-status')[0].textContent, '');
  t.host(SESSION({ tokens: { used: 658000, limit: 700000 }, compactWindow: WINDOW({ value: 700000, source: 'user', saved: '700k' }), autoCompact: AUTO({ source: 'user', scale: 'window' }) }));
  assert.equal(autoRow(t).textContent, 'Auto-compact is on');
  assert.deepEqual([toggle(t).textContent, toggle(t).className.includes('cmp-auto-quiet')], ['Turn Off', true], 'on: Turn Off, quietly, in the same place');
  assert.equal(t.page.active, toggle(t), 'the focus stays on the switch');
  assert.match(winText(t), /94% of your auto-compact window \(700k\)/);
  assert.match(winText(t), /658k of 700k tokens$|658k of 700k tokens[^·]/, 'no trigger when the documentation gives none');
  assert.match(winText(t), /In effect: 700k, from your user settings/);
  assert.equal(t.el('pop').querySelectorAll('.cmp-win-choices')[0].dataset.off, undefined);
  toggle(t).emit('click');
  assert.deepEqual(t.posted('composer.autoCompact').at(-1), { type: 'composer.autoCompact', on: false });
});

test('auto-compact switch: a variable, managed settings or a project file is named with no switch; on and not switchable is one quiet line; the documented trigger is said', () => {
  const t = load();
  const show = (auto) => t.host(SESSION({ tokens: { used: 500000, limit: 1000000 }, compactWindow: WINDOW({ value: 1000000, source: 'user', saved: '1m' }), autoCompact: AUTO(auto) }));
  show({ on: false, source: 'env', name: 'DISABLE_AUTO_COMPACT', canToggle: false });
  t.el('ring').emit('click');
  for (const [auto, text] of [[{ on: false, source: 'env', name: 'DISABLE_AUTO_COMPACT', canToggle: false }, 'Auto-compact is off (DISABLE_AUTO_COMPACT)'],
    [{ on: false, source: 'env', name: 'DISABLE_COMPACT', canToggle: false }, 'Auto-compact is off (DISABLE_COMPACT)'],
    [{ on: false, source: 'managed', canToggle: false }, 'Auto-compact is off (managed settings)'],
    [{ on: false, source: 'project', canToggle: false }, 'Auto-compact is off (this project\'s shared settings)'],
    [{ on: false, source: 'local', canToggle: false }, 'Auto-compact is off (this project\'s local settings)'],
    [{ on: true, source: 'project', canToggle: false }, 'Auto-compact is on']]) {
    show(auto);
    assert.equal(autoRow(t).textContent, text);
    assert.equal(t.el('pop').querySelectorAll('.cmp-auto-toggle').length, 0, `${text}: no switch`);
  }
  show({ scale: 'context', at: 967000 });
  assert.match(winText(t), /50% of the model's context \(1M\)/);
  assert.match(winText(t), /500k of 1M tokens · compacts near 967k/);
  t.host(SESSION({ tokens: { used: 100000, limit: 200000 }, compactWindow: WINDOW() }));
  assert.equal(t.el('pop').querySelectorAll('.cmp-auto-row').length, 0, 'a host that says nothing about the switch: no line');
  assert.match(winText(t), /50% of context used/);
});

test('auto-compact window: an override above the user file is said; a saved custom size shows in the field; no model, no choice; /autocompact opens it', () => {
  const t = load();
  t.host(SESSION({ tokens: { used: 100000, limit: 300000 }, compactWindow: WINDOW({ value: 300000, source: 'managed', saved: '500k', override: 'managed' }) }));
  t.el('ring').emit('click');
  assert.match(winText(t), /In effect: 300k, from managed settings/);
  assert.match(winText(t), /Managed settings set 300k and win over your user settings, so a size saved here does not apply/);
  assert.deepEqual(pressed(t), [], 'the saved 500k is not a preset');
  assert.equal(t.el('pop').querySelectorAll('.cmp-win-field')[0].value, '500k');
  t.host(SESSION({ tokens: { used: 100000, limit: 250000 }, compactWindow: WINDOW({ value: 250000, source: 'env', override: 'env' }) }));
  assert.match(winText(t), /An environment variable of this editor sets 250k, which wins over every setting/);
  for (const scope of ['project', 'local']) {
    t.host(SESSION({ tokens: { used: 1, limit: 200000 }, compactWindow: WINDOW({ value: 200000, source: scope, override: scope }) }));
    assert.match(winText(t), scope === 'local' ? /This project's local settings set 200k, which win over your user settings/ : /This project's shared settings set 200k, which win over your user settings/);
  }
  t.host(SESSION({ tokens: { used: 1, limit: 200000 }, compactWindow: WINDOW({ model: null, writable: false }) }));
  assert.equal(options(t).length, 0);
  assert.match(winText(t), /has not named its model yet/);
  t.host(SESSION({ tokens: null, compactWindow: WINDOW({ saved: '1m' }) }));
  t.el('pop').emit('keydown', { key: 'Escape', target: t.el('pop'), preventDefault() {}, stopPropagation() {} });
  assert.equal(t.el('pop').hidden, true);
  t.host({ v: V, type: 'command.open', target: 'window' });
  assert.equal(t.el('pop').hidden, false, 'the popover opens without figures too');
  assert.deepEqual(pressed(t), ['1M']);
  assert.equal(t.page.active, options(t)[4], '/autocompact focuses the window choice');
});

test('a failed compaction notice stays with a Compact now button that asks the host again', () => {
  const t = load();
  t.host(SESSION());
  t.host({ v: V, type: 'composer.notice', text: 'Compaction did not finish', tone: 'error', action: 'compact' });
  assert.equal(t.el('notice').hidden, false);
  const retry = t.el('notice').querySelectorAll('.link-button')[0];
  assert.equal(retry.textContent, 'Compact now');
  retry.emit('click');
  assert.equal(t.posted('composer.compact').length, 1);
  assert.equal(t.el('notice').hidden, true);
});

test('the commands button opens the menu with the host sections, a filter and the version line; the filter narrows rows by words', () => {
  const t = load();
  live(t);
  t.el('cmds').emit('click');
  assert.equal(t.el('pop').hidden, false);
  const sections = t.el('pop').querySelectorAll('.cmp-section').map((n) => n.textContent);
  assert.deepEqual(sections, ['Context', 'Session', 'Account']);
  assert.match(t.el('pop').textContent, /Familiar 2\.0\.0 · agent 2\.1\.353/);
  assert.match(t.el('pop').textContent, /Sign-in is managed/);
  const filter = t.el('pop').querySelector('.cmp-filter');
  filter.value = 'compact';
  filter.emit('input');
  assert.deepEqual(t.el('pop').querySelectorAll('[role="option"]').map((n) => n.children[1].textContent), ['Compact conversation']);
  filter.value = 'zzz';
  filter.emit('input');
  assert.match(t.el('pop').textContent, /No command matches/);
});

test('menu rows run on click and on Enter: a command row posts its id, a local row acts in the page, a disabled row does nothing, Esc closes', () => {
  const t = load();
  live(t);
  t.el('cmds').emit('click');
  const rows = () => t.el('pop').querySelectorAll('[role="option"]');
  rows().find((r) => r.children[1].textContent === 'Compact conversation').emit('click');
  assert.deepEqual(t.posted('composer.command'), [{ id: 'compact', type: 'composer.command' }]);
  assert.equal(t.el('pop').hidden, true);
  t.el('cmds').emit('click');
  rows().find((r) => r.children[1].textContent === 'Export session').emit('click');
  assert.equal(t.posted('composer.command').length, 1, 'a disabled row');
  rows().find((r) => r.children[1].textContent === 'Attach a file').emit('click');
  assert.equal(t.posted('composer.attach').length, 1);
  t.el('cmds').emit('click');
  const popKey = (k) => t.el('pop').emit('keydown', { key: k, preventDefault() {}, stopPropagation() {} });
  popKey('ArrowDown');
  popKey('ArrowDown');
  popKey('Enter');
  assert.equal(t.posted('composer.attach').length, 1, 'Down moved from Attach to Mention');
  assert.equal(t.el('text').value, '@', 'Mention puts an @ in the box');
  t.el('cmds').emit('click');
  popKey('Escape');
  assert.equal(t.el('pop').hidden, true);
});

test('typing a slash opens the menu and follows the text as its filter; typing "btw x" offers an Ask row; leaving the slash closes it', () => {
  const t = load();
  live(t);
  t.host({ v: V, type: 'composer.commands', names: ['context', 'security-review', 'compact'] });
  t.type('/');
  assert.equal(t.el('pop').hidden, false);
  t.type('/sec');
  const labels = t.el('pop').querySelectorAll('[role="option"]').map((n) => n.children[1].textContent);
  assert.deepEqual(labels, ['/security-review']);
  t.key('Enter');
  assert.equal(t.el('text').value, '/security-review ');
  assert.equal(t.el('pop').hidden, true);
  assert.equal(t.posted('composer.send').length, 0, 'choosing a command inserts it; the user sends it');
  t.type('hello');
  assert.equal(t.el('pop').hidden, true);
  t.el('cmds').emit('click');
  const filter = t.el('pop').querySelector('.cmp-filter');
  filter.value = 'btw why that file';
  filter.emit('input');
  assert.equal(t.el('pop').querySelectorAll('[role="option"]')[0].children[1].textContent, 'Ask: why that file');
  t.el('pop').querySelectorAll('[role="option"]')[0].emit('click');
  assert.deepEqual(t.posted('composer.command').at(-1), { id: 'btw', text: 'why that file', type: 'composer.command' });
});

test('Enter on a command typed in full sends it, whether or not the session\'s command list has arrived yet: /exit never depends on that race', () => {
  for (const names of [[], ['exit', 'quit', 'context'], ['context']]) {
    const t = load();
    live(t);
    t.host({ v: V, type: 'composer.commands', names });
    t.type('/exit');
    t.key('Enter');
    assert.deepEqual(t.posted('composer.send').map((m) => m.text), ['/exit'], `commands ${JSON.stringify(names)}: /exit is sent, not completed in the box`);
    assert.equal(t.el('text').value, '', 'the box is empty after the send');
  }
  // A menu row that the filter happens to match ("Compact conversation, frees up complex items" squashes to "...complexitems...") is not what Enter does for a whole command.
  const rowed = load();
  rowed.host(SESSION());
  const menu = MENU();
  menu.sections[1].rows[0].hint = 'Frees up complex items of context';
  rowed.host(menu);
  rowed.type('/exit');
  assert.ok(rowed.el('pop').querySelectorAll('[role="option"]').length > 0, 'a menu row matches the filter');
  rowed.key('Enter');
  assert.deepEqual(rowed.posted('composer.send').map((m) => m.text), ['/exit']);
  // The arrow keys make the highlighted row the user's choice: Enter then runs it, as before.
  const chosen = load();
  live(chosen);
  chosen.host({ v: V, type: 'composer.commands', names: ['exit', 'exit-plan'] });
  chosen.type('/exit');
  chosen.el('text').emit('keydown', { key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
  chosen.key('Enter');
  assert.equal(chosen.posted('composer.send').length, 0, 'a row chosen with the arrow keys is completed, not sent');
  assert.equal(chosen.el('text').value, '/exit-plan ');
  const t = load();
  live(t);
  t.host({ v: V, type: 'composer.commands', names: ['security-review'] });
  t.type('/sec');
  t.key('Enter');
  assert.equal(t.el('text').value, '/security-review ', 'a part of a command is still completed by Enter');
  assert.equal(t.posted('composer.send').length, 0);
});

test('/exit and /quit are sent whatever the page knows of the session: before the first session state, read only, waiting; a message is still held back in those states', () => {
  for (const state of [undefined, { live: false }, { readOnly: true, holder: 'terminal' }, { waiting: true }]) {
    for (const text of ['/exit', ' /quit ']) {
      const t = load();
      if (state) t.host(SESSION(state));
      t.type(text);
      t.key('Enter');
      assert.deepEqual(t.posted('composer.send').map((m) => m.text), [text], `${JSON.stringify(state)}: ${text} reaches the host, which closes the tab`);
    }
    const held = load();
    if (state) held.host(SESSION(state));
    held.type('/exiting now');
    held.key('Enter');
    assert.equal(held.posted('composer.send').length, 0, `${JSON.stringify(state)}: anything else is still held back`);
  }
});

test('/btw is sent to the host without a delivery bubble (it never becomes a message of the session)', () => {
  const t = load();
  live(t);
  t.type('/btw why that file?');
  t.el('text').emit('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} });
  t.type('/btw why that file?');
  t.el('pop').hidden = true;
  t.key('Enter');
  assert.equal(t.posted('composer.send').length, 1);
  assert.deepEqual(t.transcriptCalls, []);
});

test('@ mentions: typing @ and a name asks the host; the answer fills the list; choosing puts the path in the text; a late answer is ignored', () => {
  const t = load();
  live(t);
  t.type('see @pa', 7);
  const asked = t.posted('composer.mention');
  assert.deepEqual([asked.length, asked[0].query], [1, 'pa']);
  t.host({ v: V, type: 'composer.mentions', seq: asked[0].seq + 99, items: [{ path: 'stale.js', dir: false, name: 'stale.js', hint: '' }] });
  assert.equal(t.el('pop').hidden, true);
  t.host({ v: V, type: 'composer.mentions', seq: asked[0].seq, items: [{ path: 'src/parser.js', dir: false, name: 'parser.js', hint: 'src' }, { path: 'src', dir: true, name: 'src', hint: '' }, 'junk', { path: 5 }, { path: 'x', name: '' }] });
  const rows = t.el('pop').querySelectorAll('[role="option"]');
  assert.deepEqual(rows.map((r) => r.children[1].textContent), ['parser.js', 'src'], 'the name is the label');
  assert.deepEqual(rows.map((r) => r.children[2].textContent), ['src', ''], 'the folder is the muted hint');
  t.key('Enter');
  assert.equal(t.el('text').value, 'see @src/parser.js ');
  assert.equal(t.el('pop').hidden, true);
});

test('@ mentions: no match says so; an email address and @terminal: do not ask the host', () => {
  const t = load();
  live(t);
  t.type('@zz');
  const seq = t.posted('composer.mention')[0].seq;
  t.host({ v: V, type: 'composer.mentions', seq, items: [] });
  assert.match(t.el('pop').textContent, /No matching files/);
  t.clear();
  t.type('mail me@example.com');
  t.type('@terminal:x');
  assert.equal(t.posted('composer.mention').length, 0);
});

test('the mode menu lists the modes of the session, marks the current one, and offers only the next step; the others say one step at a time', () => {
  const t = load();
  live(t, { mode: 'acceptEdits', modeNext: 'plan' });
  t.el('mode').emit('click');
  const rows = t.el('pop').querySelectorAll('[role="option"]');
  assert.deepEqual(rows.map((r) => r.children[1].textContent), ['Ask first', 'Edit freely', 'Plan only', 'Auto', 'Bypass']);
  assert.deepEqual(rows.map((r) => r.attrs['aria-disabled']), ['true', 'false', 'false', 'true', 'true']);
  assert.deepEqual(rows.map((r) => r.children[2].textContent), ['One step at a time', 'Edits files without asking', 'Plans first, then waits for you', 'One step at a time', 'Only in a session started with Bypass'], 'every row carries one line: its effect, or why it is off');
  assert.ok(rows.every((r) => !r.title), 'nothing hides in a tooltip');
  rows[0].emit('click');
  rows[3].emit('click');
  assert.equal(t.posted('composer.mode').length, 0, 'a disabled row posts nothing');
  rows[2].emit('click');
  assert.deepEqual(t.posted('composer.mode'), [{ mode: 'plan', type: 'composer.mode' }]);
});

test('Shift+Tab takes the one next step, with no confirmation when none is needed, and is left to the browser when no step is possible', () => {
  const t = load();
  live(t, { mode: 'default', modeNext: 'acceptEdits' });
  const event = t.key('Tab', { shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(t.posted('composer.mode'), [{ mode: 'acceptEdits', type: 'composer.mode' }]);
  t.clear();
  t.host(SESSION({ mode: null, modeNext: null }));
  assert.equal(t.key('Tab', { shiftKey: true }).defaultPrevented, false, 'an unknown mode: focus moves as usual');
  t.host(SESSION({ mode: null, modePending: true, modeNext: null }));
  assert.equal(t.key('Tab', { shiftKey: true }).defaultPrevented, false);
  t.host(SESSION({ modes: ['default'], modeNext: null }));
  assert.equal(t.key('Tab', { shiftKey: true }).defaultPrevented, false);
  assert.equal(t.posted('composer.mode').length, 0);
});

test('the page never asks for a confirmation and never sends one: a step posts only the mode (where a question is due, the extension asks it)', () => {
  const t = load();
  live(t, { mode: 'plan', modeNext: 'auto' });
  t.key('Tab', { shiftKey: true });
  assert.deepEqual(t.posted('composer.mode'), [{ mode: 'auto', type: 'composer.mode' }]);
  assert.equal(t.el('pop').hidden, true, 'no question in the page');
  t.host(SESSION({ mode: 'acceptEdits', modeNext: 'bypassPermissions', modes: ['default', 'acceptEdits', 'bypassPermissions', 'auto'] }));
  t.el('mode').emit('click');
  const bypass = t.el('pop').querySelectorAll('[role="option"]').find((r) => r.children[1].textContent === 'Bypass');
  assert.equal(bypass.dataset.tone, 'danger');
  bypass.emit('click');
  assert.deepEqual(t.posted('composer.mode').at(-1), { mode: 'bypassPermissions', type: 'composer.mode' });
  assert.ok(t.posted('composer.mode').every((m) => !('confirmed' in m)));
});

test('after a Shift+Tab the footer says the mode is unknown, every row says to send a message, and the focused border is the plain focus edge', () => {
  const t = load();
  t.host(SESSION({ mode: null, modePending: true, modeNext: null }));
  assert.deepEqual([t.el('mode').hidden, t.el('mode-name').textContent], [false, 'Mode unknown']);
  t.el('text').focus();
  assert.equal(t.el('box').dataset.border, 'focus');
  t.el('mode').emit('click');
  const rows = t.el('pop').querySelectorAll('[role="option"]');
  assert.ok(rows.every((r) => r.attrs['aria-disabled'] === 'true'));
  assert.equal(rows[0].children[2].textContent, 'A mode change is in progress');
  rows[1].emit('click');
  assert.equal(t.posted('composer.mode').length, 0);
  t.host(SESSION({ mode: null, modePending: false, modeNext: null }));
  assert.equal(t.el('mode-name').textContent, 'Mode unknown');
  t.host(SESSION({ mode: 'plan', modeNext: 'auto' }));
  assert.equal(t.el('mode-name').textContent, 'Plan only');
});

test('a waiting session (FC-SND-09): Send and Queue are disabled, the reason stays under the box until the wait ends, Stop stays enabled and the draft stays', () => {
  const t = load();
  live(t, { working: false, waiting: true });
  t.el('text').value = 'Hello there';
  t.el('text').emit('input');
  assert.equal(t.el('send').getAttribute('aria-disabled'), 'true');
  assert.deepEqual([t.el('notice').hidden, t.el('notice').textContent, t.el('notice').dataset.tone], [false, 'Answer the request firstOpen terminal', 'wait']);
  live(t, { working: true, waiting: true });
  assert.equal(t.el('queue').getAttribute('aria-disabled'), 'true');
  assert.equal(t.el('stop').getAttribute('aria-disabled'), 'false');
  assert.equal(t.el('text').value, 'Hello there');
  t.key('Enter');
  assert.deepEqual([t.posted('composer.send').length, t.el('text').value], [0, 'Hello there'], 'Enter posts nothing and the draft stays');
  live(t, { working: true, waiting: false });
  assert.equal(t.el('queue').getAttribute('aria-disabled'), 'false', 'held-back actions return when the wait ends');
  assert.equal(t.el('notice').hidden, true);
});

const CATALOGUE = () => ({ v: V, type: 'composer.capabilities', picker: require('../../src/core/cli-capabilities').pickerOf(undefined, null), toggles: require('../../src/core/cli-capabilities').togglesOf(undefined, null) });
const titles = (t) => t.el('pop').querySelectorAll('.cmp-model-row').map((r) => r.querySelector('.cmp-model-name').textContent);

test('the model picker has two steps: the families, then the versions of one; a choice posts only a catalogue id or default; the effort slider posts an enumerated level', () => {
  const t = load();
  live(t);
  t.host(CATALOGUE());
  t.el('model').emit('click');
  assert.deepEqual(titles(t), ['Default (recommended)', 'Opus', 'Fable', 'Sonnet', 'Haiku']);
  t.el('pop').querySelectorAll('.cmp-model-row')[3].emit('click');
  assert.deepEqual(titles(t), ['Sonnet 5.6', 'Sonnet 5.5', 'Sonnet 5']);
  assert.equal(t.el('pop').querySelector('.cmp-model-family').textContent, 'Sonnet');
  t.el('pop').querySelectorAll('.cmp-model-row')[1].emit('click');
  assert.deepEqual(t.posted('composer.model'), [{ model: 'claude-sonnet-5-5', type: 'composer.model' }]);
  t.el('model').emit('click');
  t.el('pop').querySelectorAll('.cmp-model-row')[0].emit('click');
  assert.deepEqual(t.posted('composer.model').map((m) => m.model), ['claude-sonnet-5-5', 'default']);
  t.el('model').emit('click');
  const dots = t.el('pop').querySelector('.cmp-slider');
  assert.ok(dots, 'the effort slider is in the picker');
});

test('footer overflow: items move into More options in the contract order as the row narrows, and the menu lists them with their values', () => {
  const t = load();
  live(t, { tokens: { used: 150000, limit: 200000 }, clock: { visible: true, state: 'warm', minutes: 9 } });
  const natural = { 'cmp-add': 26, 'cmp-agents': 0, 'cmp-mode': 80, 'cmp-send': 26, 'cmp-stop': 0, 'cmp-queue': 0, 'cmp-clock-text': 40, 'cmp-model': 100, 'cmp-ring': 18, 'cmp-cmds': 26 };
  const measure = (available) => {
    for (const [id, width] of Object.entries(natural)) t.el(id.slice(4)).offsetWidth = width;
    t.el('footer').clientWidth = available;
    t.host(SESSION({ tokens: { used: 150000, limit: 200000 }, clock: { visible: true, state: 'warm', minutes: 9 } }));
  };
  measure(1000);
  assert.deepEqual([t.el('more').hidden, t.el('model').style.display, t.el('clock-text').hidden], [true, '', false]);
  measure(300);
  assert.equal(t.el('more').hidden, false);
  assert.equal(t.el('more').dataset.moved.split(' ')[0], 'clock');
  assert.equal(t.el('clock-text').hidden, true);
  measure(150);
  const moved = t.el('more').dataset.moved.split(' ');
  assert.deepEqual(moved, ['clock', 'model', 'ring', 'commands']);
  for (const id of ['model', 'ring', 'cmds']) assert.equal(t.el(id).style.display, 'none');
  assert.equal(t.el('add').style.display, undefined);
  assert.equal(t.el('mode').hidden, false);
  t.el('more').emit('click');
  const labels = t.el('pop').querySelectorAll('[role="option"]').map((r) => r.children[1].textContent);
  assert.equal(labels.length, 4);
  assert.match(t.el('pop').textContent, /Haiku 5.5 High/);
  assert.match(t.el('pop').textContent, /75% of context used/);
});

test('the commands button carries the version-drift dot and the menu a Support row that explains it', () => {
  const t = load();
  live(t, { drift: true, agentVersion: '2.6.0', testedVersion: '2.5.9' });
  assert.equal(t.el('cmds').dataset.dot, 'true');
  t.host({ ...MENU(), sections: [{ id: 'support', label: 'Support', rows: [{ id: 'drift', icon: 'info', label: 'Agent version is newer than tested', hint: '', value: '', state: 'enabled', local: 'drift' }] }] });
  t.el('cmds').emit('click');
  t.el('pop').querySelectorAll('[role="option"]')[0].emit('click');
  assert.match(t.el('pop').textContent, /Agent 2\.6\.0 is newer than tested \(up to 2\.5\.9\)\. The session may miss details; the terminal always works\./);
  t.el('pop').querySelectorAll('.cmp-pop-button')[0].emit('click');
  assert.equal(t.posted('composer.terminal').length, 1);
  live(t, { drift: false });
  assert.equal(t.el('cmds').dataset.dot, 'false');
});

test('chips: the host\'s list replaces them, a chip cross removes it and tells the host, and the draft remembers them', () => {
  const t = load();
  live(t);
  t.host({ v: V, type: 'composer.attachments', items: [{ id: 'a1', kind: 'image', name: 'Image 1' }, { id: 'a2', kind: 'file', name: 'x.md' }, 'junk'] });
  assert.equal(t.el('chips').hidden, false);
  assert.equal(t.el('chips').children.length, 2);
  assert.deepEqual(t.state().composer.attachments.map((c) => c.id), ['a1', 'a2']);
  t.el('chips').children[0].children.at(-1).emit('click');
  assert.deepEqual(t.posted('composer.unattach'), [{ id: 'a1', type: 'composer.unattach' }]);
  assert.equal(t.el('chips').children.length, 1);
  t.host({ v: V, type: 'composer.attached', id: 'a2', kind: 'file', name: 'x.md' });
  assert.equal(t.el('chips').children.length, 1, 'a chip is added once');
  t.host({ v: V, type: 'composer.attachments', items: [] });
  assert.equal(t.el('chips').hidden, true);
});

test('a chip alone is enough to send (an empty text with an attachment)', () => {
  const t = load();
  live(t);
  t.host({ v: V, type: 'composer.attached', id: 'a1', kind: 'file', name: 'x.md' });
  assert.equal(t.el('send').getAttribute('aria-disabled'), 'false');
  t.key('Enter');
  assert.deepEqual(t.posted('composer.send')[0].attachments, ['a1']);
});

test('the draft: text, caret and chips come back from the saved state after the page was rebuilt (D-1), and init keeps them', () => {
  const t = load({ stored: { v: 2, title: 'x', composer: { text: 'half typed', caret: 4, attachments: [{ id: 'a1', kind: 'file', name: 'n.md' }] } } });
  assert.deepEqual([t.el('text').value, t.el('text').selectionStart, t.el('chips').children.length], ['half typed', 4, 1]);
  t.host({ v: V, type: 'init', state: { v: 2, title: 'x', bookmarksOpen: false }, diff: null, controls: {} });
  assert.equal(t.state().composer.text, 'half typed');
  const bad = load({ stored: { composer: { text: 5, attachments: 'x' } } });
  assert.equal(bad.el('text').value, '');
});

test('a draft typed while the session waits (FC-SND-09): typing stays allowed, Send and Queue stay disabled on every route, the draft is saved at once, and nothing replaces or clears it', () => {
  const t = load();
  live(t, { working: true, waiting: true });
  assert.notEqual(t.el('text').getAttribute('readonly'), 'true');
  assert.notEqual(t.el('text').getAttribute('aria-disabled'), 'true', 'the box itself is not disabled');
  t.type('Hello there');
  assert.equal(t.state().composer.text, 'Hello there', 'saved as it is typed, while waiting');
  assert.equal(t.el('queue').getAttribute('aria-disabled'), 'true');
  t.type('Hello there, more');
  assert.equal(t.state().composer.text, 'Hello there, more');
  // Every route that would write: Enter, Ctrl+Enter, a click on Send or Queue, Send now.
  t.key('Enter');
  t.key('Enter', { ctrlKey: true });
  t.el('queue').emit('click');
  t.el('send').emit('click');
  assert.deepEqual([t.posted('composer.send').length, t.posted('composer.sendNow').length], [0, 0], 'nothing is posted for a waiting session');
  assert.equal(t.el('text').value, 'Hello there, more');
  // The waiting note, a card appearing and a note from the host leave the text alone.
  t.host({ v: V, type: 'composer.notice', text: 'Mode change sent. It shows here after your next message', tone: 'info' });
  t.host({ v: V, type: 'card.init', notice: 'terminal' });
  assert.equal(t.el('text').value, 'Hello there, more');
  assert.equal(t.state().composer.text, 'Hello there, more');
  // The wait ends: the held-back draft is still there and can be sent.
  live(t, { working: true, waiting: false });
  assert.equal(t.el('text').value, 'Hello there, more');
  assert.equal(t.el('queue').getAttribute('aria-disabled'), 'false');
});

test('a draft typed while the session waits survives a rebuilt page (a hidden tab restored, a reload): it comes back with the page still holding Send back', () => {
  const first = load();
  live(first, { waiting: true });
  first.type('Half a thought');
  const saved = first.state();
  const second = load({ stored: saved });
  assert.equal(second.el('text').value, 'Half a thought');
  live(second, { waiting: true });
  assert.equal(second.el('text').value, 'Half a thought');
  assert.equal(second.el('send').getAttribute('aria-disabled'), 'true');
  second.host({ v: V, type: 'init', state: { v: 2, title: 'x', bookmarksOpen: false }, diff: null, controls: {} });
  assert.equal(second.el('text').value, 'Half a thought', 'the host init of a rebuilt page does not touch the box');
  assert.equal(second.state().composer.text, 'Half a thought');
});

test('a send that went out just before the page learned the session waits comes back into an empty box, and is saved', () => {
  const t = load();
  live(t);
  t.type('first');
  t.key('Enter');
  const { clientId } = t.posted('composer.send')[0];
  t.host({ v: V, type: 'input.refused', clientId, reason: 'waiting' });
  assert.equal(t.el('text').value, 'first');
  assert.equal(t.state().composer.text, 'first');
  assert.deepEqual(t.posted('queue.undo'), []);
});

test('delivery: the transcript is told each state for a bubble this box made; Sent forgets it; a stranger\'s id is ignored; Retry posts the id', () => {
  const t = load();
  live(t);
  t.type('hi');
  t.key('Enter');
  const { clientId } = t.posted('composer.send')[0];
  t.host({ v: V, type: 'input.delivery', clientId, state: 'failed' });
  t.host({ v: V, type: 'input.delivery', clientId: 'someone-else', state: 'sent' });
  t.host({ v: V, type: 'input.delivery', clientId, state: 'sending' });
  t.host({ v: V, type: 'input.delivery', clientId, state: 'sent' });
  t.host({ v: V, type: 'input.delivery', clientId, state: 'failed' });
  assert.deepEqual(t.transcriptCalls.map((c) => c[1]), ['sending', 'failed', 'sending', 'sent']);
  assert.ok(t.transcriptCalls.every((c) => c[2] === 'hi'));
  t.windowListeners.filter(([type]) => type === 'familiar:retry').forEach(([, fn]) => fn({ detail: { clientId } }));
  t.windowListeners.filter(([type]) => type === 'familiar:retry').forEach(([, fn]) => fn({ detail: { clientId: 5 } }));
  t.windowListeners.filter(([type]) => type === 'familiar:retry').forEach(([, fn]) => fn({}));
  assert.deepEqual(t.posted('composer.retry'), [{ clientId, type: 'composer.retry' }]);
});

test('the page works without a transcript script (the bubble is skipped, the message still goes)', () => {
  const t = load({ transcript: false });
  live(t);
  t.type('hi');
  t.key('Enter');
  assert.equal(t.posted('composer.send').length, 1);
});

test('a notice is shown as text and never as markup; messages of another version, shape or type are ignored', () => {
  const t = load();
  t.host({ v: V, type: 'composer.notice', text: '<img src=x onerror=alert(1)>', tone: 'error' });
  assert.equal(t.el('notice').textContent, '<img src=x onerror=alert(1)>');
  assert.equal(t.el('notice').dataset.tone, 'error');
  assert.equal(t.el('notice').hidden, false);
  t.host({ v: 2, type: 'composer.session', live: true });
  t.host({ v: V, type: 'composer.session', live: 'yes' });
  t.host({ v: V, type: 'constructor' });
  t.host({ v: V, type: '__proto__' });
  t.host(null);
  t.host('x');
  assert.equal(t.el('send').getAttribute('aria-disabled'), 'true');
  const source = SOURCE;
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setTimeout\(\s*['"`]/);
});

test('the menu rows from the host are drawn as text: a label with markup stays text', () => {
  const t = load();
  live(t);
  t.host({ ...MENU(), sections: [{ id: 'x', label: '<b>S</b>', rows: [{ id: 'r', icon: 'attach', label: '<i>row</i>', hint: '', value: '', state: 'enabled', local: '' }] }] });
  t.el('cmds').emit('click');
  assert.equal(t.el('pop').querySelectorAll('.cmp-section')[0].textContent, '<b>S</b>');
  assert.equal(t.el('pop').querySelectorAll('[role="option"]')[0].children[1].textContent, '<i>row</i>');
});

/** A FileReader that answers at once with `data` for the next read. */
function fakeReader(window, data) {
  window.FileReader = class {
    constructor() { this.listeners = {}; }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    readAsDataURL() { this.result = `data:;base64,${data}`; Promise.resolve().then(() => this.listeners.load()); }
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const pasteOf = (files, text = '') => ({ clipboardData: { files, getData: () => text }, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });

test('pasting pictures attaches each through the host with its type; a paste with text and no picture is left alone', async () => {
  const t = load();
  fakeReader(t.window, 'QUJD');
  const text = pasteOf([], 'plain');
  t.el('text').emit('paste', text);
  assert.equal(text.defaultPrevented, false);
  const withName = pasteOf([{ type: 'text/plain', name: 'a.txt', size: 3 }], 'a.txt');
  t.el('text').emit('paste', withName);
  assert.equal(withName.defaultPrevented, false, 'a file manager puts the name in the paste too: text wins');
  const pictures = pasteOf([{ type: 'image/png', size: 3 }, { type: 'image/webp', size: 3 }, { type: 'text/plain', name: 'x', size: 1 }]);
  t.el('text').emit('paste', pictures);
  assert.equal(pictures.defaultPrevented, true);
  await settle();
  assert.deepEqual(t.posted('composer.pasteImage').map((m) => [m.mime, m.data]), [['image/png', 'QUJD'], ['image/webp', 'QUJD']]);
  assert.equal(t.posted('composer.dropFile').length, 0);
});

test('pasting a copied file with no text sends its bytes and name to the host', async () => {
  const t = load();
  fakeReader(t.window, 'QUJD');
  const event = pasteOf([{ type: 'application/pdf', name: 'paper.pdf', size: 3 }]);
  t.el('text').emit('paste', event);
  assert.equal(event.defaultPrevented, true);
  await settle();
  assert.deepEqual(t.posted('composer.dropFile').map((m) => [m.name, m.data]), [['paper.pdf', 'QUJD']]);
});

test('a file the page cannot hold gets a notice and nothing is sent', async () => {
  const t = load();
  fakeReader(t.window, 'QUJD');
  t.el('text').emit('paste', pasteOf([{ type: 'image/png', size: 3 * 2 ** 26 + 1 }]));
  await settle();
  assert.equal(t.posted('composer.pasteImage').length, 0);
  assert.equal(t.el('notice').textContent, 'That file cannot be attached');
});

// ---------- picture tokens: `[Image #N]` in the text, linked to a chip ----------

/** A page with a FileReader and a `createImageBitmap` that decodes at once (the bitmap is 96 x 48), a canvas that records its draws; the thumbnail data URL is `data:image/png;base64,T<n>`. */
function pictureLoad(options) {
  const t = load(options);
  fakeReader(t.window, 'QUJD');
  let n = 0;
  const canvas = () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => `data:image/png;base64,T${n += 1}` });
  const original = t.window.document.createElement;
  t.window.document.createElement = (tag) => (tag === 'canvas' ? canvas() : original(tag));
  t.window.createImageBitmap = async () => ({ width: 96, height: 48, close() {} });
  return t;
}
const png = (name = 'p.png') => ({ type: 'image/png', size: 3, name });
const chipLabels = (t) => chipTexts(t);
/** The picture of chip `i` (inside its view button). */
const thumbOf = (t, i) => t.el('chips').children[i].children[0].children[0];

test('a pasted picture is on screen at the moment of the paste: its token in the text, its chip, its thumbnail; the host has not answered yet', async () => {
  const t = pictureLoad();
  t.el('text').emit('paste', pasteOf([png()]));
  assert.equal(t.el('text').value, '[Image #1] ');
  assert.deepEqual(chipLabels(t), ['Image 1']);
  assert.equal(t.posted('composer.pasteImage').length, 0, 'nothing was sent yet, and nothing waited');
  await settle();
  assert.equal(thumbOf(t, 0).tag, 'img', 'the thumbnail came from the File itself, not from the host');
  assert.match(thumbOf(t, 0).getAttribute('src'), /^data:image\/png;base64,T/);
  const sent = t.posted('composer.pasteImage');
  assert.equal(sent.length, 1);
  assert.match(sent[0].ref, /^r/, 'the host is told the page\'s own name for it');
  t.host({ v: V, type: 'composer.attached', id: 'a1', kind: 'image', name: 'Image 1', ref: sent[0].ref });
  assert.deepEqual(chipLabels(t), ['Image 1'], 'the host\'s answer names the chip, it does not add one');
  assert.equal(thumbOf(t, 0).tag, 'img');
});

test('several pictures count up from 1; a paste in the middle puts a space on each side where a word touches the token; none where whitespace is', async () => {
  const t = pictureLoad();
  t.type('see this and that', 8);
  t.el('text').emit('paste', pasteOf([png(), png()]));
  assert.equal(t.el('text').value, 'see this [Image #1] [Image #2] and that');
  assert.deepEqual(chipLabels(t), ['Image 1', 'Image 2']);
  t.type('a\nb', 2);
  t.el('text').emit('paste', pasteOf([png()]));
  assert.equal(t.el('text').value, 'a\n[Image #3] b');
  await settle();
});

test('deleting a token from the text hides its chip; the same text back (paste, undo, redo) brings the chip back with its thumbnail; the host is not told until Send', async () => {
  const t = pictureLoad();
  t.el('text').emit('paste', pasteOf([png(), png()]));
  await settle();
  for (const m of t.posted('composer.pasteImage')) t.host({ v: V, type: 'composer.attached', id: `a${t.posted('composer.pasteImage').indexOf(m) + 1}`, kind: 'image', name: 'x', ref: m.ref });
  assert.deepEqual(chipLabels(t), ['Image 1', 'Image 2']);
  const both = t.el('text').value;
  t.type('[Image #2]', 10);
  assert.deepEqual(chipLabels(t), ['Image 2'], 'token 1 left the text: its chip is hidden');
  assert.equal(t.posted('composer.unattach').length, 0, 'nothing is deleted yet: an undo can bring it back');
  t.type(both, both.length);
  assert.deepEqual(chipLabels(t), ['Image 1', 'Image 2']);
  assert.equal(thumbOf(t, 0).tag, 'img', 'the thumbnail is still there');
  t.type('', 0);
  assert.deepEqual(chipLabels(t), []);
});

test('cut and paste of a token keeps its link; the chip cross removes the chip and its token, leaving one space', async () => {
  const t = pictureLoad();
  t.type('a ', 2);
  t.el('text').emit('paste', pasteOf([png()]));
  t.type('a [Image #1] b', 14);
  await settle();
  const ref = t.posted('composer.pasteImage')[0].ref;
  t.host({ v: V, type: 'composer.attached', id: 'a1', kind: 'image', name: 'x', ref });
  t.type('a  b', 2);
  assert.deepEqual(chipLabels(t), [], 'cut: no token, no chip shown');
  t.type('a [Image #1] b', 14);
  assert.deepEqual(chipLabels(t), ['Image 1'], 'pasted back: the same chip, linked by the number');
  t.el('chips').children[0].children[2].emit('click');
  assert.equal(t.el('text').value, 'a b');
  assert.deepEqual(t.posted('composer.unattach').map((m) => m.id), ['a1']);
});

test('Send posts the pictures in the order of their tokens, the text as typed; a hidden chip is dropped at the host; the numbering starts again after Send', async () => {
  const t = pictureLoad();
  live(t);
  t.el('text').emit('paste', pasteOf([png(), png(), png()]));
  await settle();
  const refs = t.posted('composer.pasteImage').map((m) => m.ref);
  refs.forEach((ref, i) => t.host({ v: V, type: 'composer.attached', id: `a${i + 1}`, kind: 'image', name: 'x', ref }));
  t.type('[Image #3] then [Image #1]', 26);
  t.el('send').emit('click');
  const sent = t.posted('composer.send').at(-1);
  assert.equal(sent.text, '[Image #3] then [Image #1]');
  assert.deepEqual(sent.attachments, ['a3', 'a1']);
  assert.deepEqual(t.posted('composer.unattach').map((m) => m.id), ['a2']);
  t.el('text').emit('paste', pasteOf([png()]));
  assert.equal(t.el('text').value, '[Image #1] ', 'a new message starts at 1');
});

test('a send waits for the host to name a picture that is still on its way, then goes; a refused picture loses its chip and token', async () => {
  const t = pictureLoad();
  live(t);
  t.el('text').emit('paste', pasteOf([png()]));
  t.type('x [Image #1]', 12);
  t.el('send').emit('click');
  assert.equal(t.posted('composer.send').length, 0, 'not yet: the picture has no name');
  await settle();
  const ref = t.posted('composer.pasteImage')[0].ref;
  t.host({ v: V, type: 'composer.attached', id: 'a1', kind: 'image', name: 'x', ref });
  assert.deepEqual(t.posted('composer.send').map((m) => m.attachments), [['a1']]);
  t.el('text').emit('paste', pasteOf([png()]));
  await settle();
  t.host({ v: V, type: 'composer.notice', text: 'That file cannot be attached', tone: 'error' });
  assert.deepEqual(chipLabels(t), []);
  assert.equal(t.el('text').value, '');
});

test('a picture the page already dropped is dropped at the host too when its answer comes; a picked file the page never saw gets the next token', async () => {
  const t = pictureLoad();
  t.host({ v: V, type: 'composer.attached', id: 'p1', kind: 'image', name: 'Image 7' });
  assert.equal(t.el('text').value, '[Image #1] ');
  t.host({ v: V, type: 'composer.attached', id: 'ghost', kind: 'image', name: 'x', ref: 'rnone' });
  assert.deepEqual(t.posted('composer.unattach').map((m) => m.id), ['ghost']);
  assert.deepEqual(chipLabels(t), ['Image 1']);
});

test('a paste whose files list is empty but whose items hold a file still attaches the picture; a picture the browser cannot decode keeps the glyph', async () => {
  const t = pictureLoad();
  t.window.createImageBitmap = async () => { throw new Error('no decoder'); };
  const file = { type: 'image/heic', size: 3, name: 'a.heic' };
  const event = { clipboardData: { files: [], items: [{ kind: 'file', getAsFile: () => file }, { kind: 'string', getAsFile: () => null }], getData: () => '' }, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  t.el('text').emit('paste', event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(t.el('text').value, '[Image #1] ');
  await settle();
  assert.equal(thumbOf(t, 0).tag, 'svg', 'HEIC does not decode here: the glyph stays, the chip and token are there');
  assert.equal(t.posted('composer.dropFile')[0].name, 'a.heic', 'a type the host does not know as an image goes as a file');
});

test('the box keeps its own undo history: the token is inserted with insertText', () => {
  const t = pictureLoad();
  t.el('text').emit('paste', pasteOf([png()]));
  assert.deepEqual(t.page.inserted, ['[Image #1] ']);
});

/** Two pictures pasted and named, the text 'a [Image #1] b [Image #2] c' with the caret at `caret`. */
async function twoPictures(caret) {
  const t = pictureLoad();
  t.el('text').emit('paste', pasteOf([png(), png()]));
  await settle();
  t.posted('composer.pasteImage').forEach((m, i) => t.host({ v: V, type: 'composer.attached', id: `a${i + 1}`, kind: 'image', name: 'x', ref: m.ref }));
  const text = 'a [Image #1] b [Image #2] c';
  t.type(text, caret);
  return t;
}

test('Backspace and Delete next to a token remove the whole token in one step of the box\'s own undo; the chip goes with it; the other token keeps its number', async () => {
  const t = await twoPictures(12);
  assert.equal(t.key('Backspace').defaultPrevented, true);
  assert.equal(t.el('text').value, 'a b [Image #2] c', 'the token and one of the two spaces that met');
  assert.equal(t.page.deleted, 1, 'one execCommand delete: one undo step');
  assert.deepEqual(chipLabels(t), ['Image 2'], 'its chip is gone, the other keeps its number');
  assert.equal(t.el('text').selectionStart, 2);
  const u = await twoPictures(14);
  assert.equal(u.key('Delete').defaultPrevented, false, 'a space after the caret: the browser deletes it');
  const v = await twoPictures(15);
  assert.equal(v.key('Delete').defaultPrevented, true, 'the caret just before the second token');
  assert.equal(v.el('text').value, 'a [Image #1] b c');
  const w = await twoPictures(20);
  assert.equal(w.key('Backspace').defaultPrevented, true, 'inside a token');
  assert.equal(w.el('text').value, 'a [Image #1] b c');
});

test('Ctrl+Backspace on the token (also after the space that follows it) and Ctrl+Delete remove the whole token; a word with no token is left to the browser', async () => {
  const t = await twoPictures(13);
  assert.equal(t.key('Backspace', { ctrlKey: true }).defaultPrevented, true);
  assert.equal(t.el('text').value, 'a b [Image #2] c');
  const u = await twoPictures(15);
  assert.equal(u.key('Backspace', { ctrlKey: true }).defaultPrevented, false, 'the word before is "b": not a token');
  const v = await twoPictures(14);
  assert.equal(v.key('Delete', { ctrlKey: true }).defaultPrevented, true);
  assert.equal(v.el('text').value, 'a [Image #1] b c');
  const w = await twoPictures(2);
  assert.equal(w.key('Delete', { ctrlKey: true }).defaultPrevented, true, 'at the start of the first token');
  assert.equal(w.key('Backspace', { shiftKey: true }).defaultPrevented, false);
  assert.equal(w.key('a').defaultPrevented, false);
});

test('a selection that covers part of a token grows to the whole token after the mouse or Shift+arrows; a plain selection stays; delete of a selection takes the tokens it touches', async () => {
  const t = await twoPictures(0);
  t.el('text').setSelectionRange(7, 18);
  t.el('text').emit('mouseup', {});
  assert.deepEqual([t.el('text').selectionStart, t.el('text').selectionEnd], [2, 25], 'from inside the first token to inside the second: both whole');
  t.el('text').setSelectionRange(0, 1);
  t.el('text').emit('keyup', { key: 'ArrowRight', shiftKey: true });
  assert.deepEqual([t.el('text').selectionStart, t.el('text').selectionEnd], [0, 1]);
  t.el('text').setSelectionRange(5, 8);
  assert.equal(t.key('Backspace').defaultPrevented, true);
  assert.equal(t.el('text').value, 'a  b [Image #2] c', 'a selection is deleted as it is, grown over the token');
});

// ---------- drag and drop ----------

const dragOf = (types, data = {}, files = []) => ({
  dataTransfer: { types, getData: (type) => data[type] || '', files, dropEffect: '' }, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
});

test('a drag carrying files lights the box and takes the drop; a drag of plain text does not', () => {
  const t = load();
  const text = dragOf(['text/plain']);
  t.el('box').emit('dragenter', text);
  t.el('box').emit('dragover', text);
  assert.deepEqual([text.defaultPrevented, t.el('box').dataset.drop], [false, undefined]);
  const files = dragOf(['Files']);
  t.el('box').emit('dragenter', files);
  assert.deepEqual([files.defaultPrevented, t.el('box').dataset.drop], [true, 'true']);
  t.el('box').emit('dragover', files);
  assert.equal(files.dataTransfer.dropEffect, 'copy');
  t.el('box').emit('dragleave', { relatedTarget: null });
  assert.equal(t.el('box').dataset.drop, 'false');
});

test('a drop from the editor sends only its file: URIs; a drop of files sends their bytes and focuses the box', async () => {
  const t = load();
  fakeReader(t.window, 'QUJD');
  const uris = dragOf(['text/uri-list'], { 'text/uri-list': '# comment\r\nfile:///a/b.txt\r\nhttps://example.com/x\r\nfile:///c%20d.md\r\n' });
  t.el('box').emit('drop', uris);
  assert.equal(uris.defaultPrevented, true);
  assert.deepEqual(t.posted('composer.dropUris')[0].uris, ['file:///a/b.txt', 'file:///c%20d.md']);
  const bytes = dragOf(['Files'], {}, [{ type: 'image/gif', size: 3 }, { type: '', name: 'Makefile', size: 3 }]);
  t.el('box').emit('drop', bytes);
  await settle();
  assert.deepEqual(t.posted('composer.pasteImage').map((m) => m.mime), ['image/gif']);
  assert.deepEqual(t.posted('composer.dropFile').map((m) => m.name), ['Makefile']);
  assert.equal(t.el('box').dataset.drop, 'false');
  assert.equal(t.page.active, t.el('text'));
  const plain = dragOf(['text/plain']);
  t.el('box').emit('drop', plain);
  assert.equal(plain.defaultPrevented, false);
});

// ---------- chips: images, selection and open file ----------

const chipTexts = (t) => t.el('chips').children.map((c) => c.textContent);

test('image chips show the label, files their name; the cross of each carries the remove name and unattaches', () => {
  const t = load();
  t.host({ v: V, type: 'composer.attached', id: 'i1', kind: 'image', name: 'Image 1' });
  t.host({ v: V, type: 'composer.attached', id: 'f1', kind: 'file', name: 'notes.md' });
  assert.deepEqual(chipTexts(t), ['Image 1', 'notes.md']);
  const cross = t.el('chips').children[0].children[2];
  assert.equal(cross.getAttribute('aria-label'), 'Remove attachment');
  cross.emit('click');
  assert.deepEqual(chipTexts(t), ['notes.md']);
  assert.deepEqual(t.posted('composer.unattach').map((m) => m.id), ['i1']);
});

test('a thumbnail from the host replaces the glyph of its image chip; a picture that does not load leaves the glyph', () => {
  const t = load();
  const images = [];
  t.window.Image = class { constructor() { this.listeners = {}; this.width = 96; this.height = 48; images.push(this); } addEventListener(type, fn) { this.listeners[type] = fn; } set src(v) { this.url = v; } };
  const drawn = [];
  const canvas = { getContext: () => ({ drawImage: (...args) => drawn.push(args) }), toDataURL: () => 'data:image/png;base64,TTT' };
  t.host({ v: V, type: 'composer.attached', id: 'i1', kind: 'image', name: 'Image 1' });
  assert.equal(t.el('chips').children[0].children[0].children[0].tag, 'svg');
  const original = t.window.document.createElement;
  t.window.document.createElement = (tag) => (tag === 'canvas' ? canvas : original(tag));
  t.host({ v: V, type: 'composer.thumb', id: 'i1', mime: 'image/png', data: 'QUJD' });
  assert.equal(images[0].url, 'data:image/png;base64,QUJD');
  images[0].listeners.load();
  assert.deepEqual([canvas.width, canvas.height], [48, 42]);
  assert.equal(drawn.length, 1);
  const thumb = t.el('chips').children[0].children[0].children[0];
  assert.deepEqual([thumb.tag, thumb.getAttribute('src'), thumb.getAttribute('alt')], ['img', 'data:image/png;base64,TTT', '']);
  t.host({ v: V, type: 'composer.thumb', id: 'gone', mime: 'image/png', data: 'QUJD' });
  assert.equal(images.length, 1, 'no chip, no picture is even decoded');
  assert.equal(t.el('chips').children.length, 1);
});

test('the selection and the open file are chips before the attachments, each with its own cross; the send names which are kept', () => {
  const t = load();
  live(t);
  t.host({ v: V, type: 'composer.attached', id: 'f1', kind: 'file', name: 'notes.md' });
  t.host({ v: V, type: 'composer.context', context: { file: { name: 'main.js' }, selection: { lines: 3 }, key: 'k1' } });
  assert.deepEqual(chipTexts(t), ['3 lines selected', 'main.js', 'notes.md']);
  assert.equal(t.el('chips').children[0].children[2].getAttribute('aria-label'), 'Leave out the selection');
  assert.equal(t.el('chips').children[1].children[2].getAttribute('aria-label'), 'Leave out this file');
  t.type('hi');
  t.key('Enter');
  assert.deepEqual(t.posted('composer.send')[0].context, { key: 'k1', file: true, selection: true });
  t.clear();
  t.host({ v: V, type: 'composer.context', context: { file: { name: 'main.js' }, selection: { lines: 1 }, key: 'k1' } });
  assert.equal(chipTexts(t)[0], '1 line selected');
  t.el('chips').children[0].children[2].emit('click');
  assert.deepEqual(chipTexts(t), ['main.js']);
  t.type('again');
  t.key('Enter');
  assert.deepEqual(t.posted('composer.send')[0].context, { key: 'k1', file: true, selection: false });
});

test('a dropped context chip stays dropped while the key holds and comes back when the key changes; no context means no chips and no context field', () => {
  const t = load();
  live(t);
  const ctx = (key) => ({ v: V, type: 'composer.context', context: { file: { name: 'a.js' }, selection: null, key } });
  t.host(ctx('k1'));
  t.el('chips').children[0].children[2].emit('click');
  assert.deepEqual(chipTexts(t), []);
  t.host(ctx('k1'));
  assert.deepEqual(chipTexts(t), [], 'same key: still left out');
  t.host(ctx('k2'));
  assert.deepEqual(chipTexts(t), ['a.js']);
  t.host({ v: V, type: 'composer.context', context: null });
  assert.equal(t.el('chips').hidden, true);
  t.type('x');
  t.key('Enter');
  assert.equal('context' in t.posted('composer.send')[0], false);
});

test('context chips alone do not enable Send: only text or an attachment does', () => {
  const t = load();
  live(t);
  t.host({ v: V, type: 'composer.context', context: { file: { name: 'a.js' }, selection: { lines: 2 }, key: 'k1' } });
  assert.equal(t.el('send').getAttribute('aria-disabled'), 'true');
});

// ---------- quote ----------

test('the composer no longer copies on select or draws a Quote button: the transcript owns the selection toolbar', () => {
  const t = load();
  live(t);
  t.page.selection = { isCollapsed: false, toString: () => 'some text', rangeCount: 1, anchorNode: {}, getRangeAt: () => ({ getBoundingClientRect: () => ({ right: 1, bottom: 1 }) }) };
  (t.document.mouseup || []).forEach((fn) => fn());
  (t.document.keyup || []).forEach((fn) => fn({ key: 'ArrowRight', shiftKey: true }));
  assert.equal(t.page.copied || 0, 0);
  assert.equal(t.el('notice').hidden, true);
  assert.equal(t.window.document.body.children.length, 0);
});

test('quote: the box gets the quoted lines, one newline, the caret on the line below and focus', () => {
  const cases = [
    ['', 'one line', '> one line\n'],
    ['', 'line one\nline two', '> line one\n> line two\n'],
    ['before', 'x', 'before\n> x\n'],
    ['before\n', 'x', 'before\n> x\n'],
    ['> a\n', 'b', '> a\n> b\n'],
    ['> a\nreply', 'héllo 😀', '> a\nreply\n> héllo 😀\n'],
  ];
  for (const [draft, picked, expected] of cases) {
    const t = load();
    live(t);
    t.type(draft);
    t.el('text').scrollHeight = 500;
    t.window.familiarComposer.insertQuote(picked);
    const box = t.el('text');
    assert.equal(box.value, expected);
    assert.deepEqual([box.selectionStart, box.selectionEnd], [expected.length, expected.length]);
    assert.equal(box.scrollTop, 500, 'scrolled to the caret');
    assert.equal(t.page.active, box);
    assert.equal(t.state().composer.text, expected);
  }
});

test('the add button asks the host for a file; dismissal of popovers is in test/page/dismiss.test.js', () => {
  const t = load();
  live(t);
  t.el('add').emit('click');
  assert.equal(t.posted('composer.attach').length, 1);
});

test('the script does nothing and throws nothing when the shared page object is missing', () => {
  const context = vm.createContext({ window: {}, document: {} });
  assert.doesNotThrow(() => vm.runInContext(SOURCE, context));
});

// ---------- shell mode: a leading ! ----------

test('a text that starts with ! is the Shell state: a glyph and label, the monospace look, the idle note; Backspace and Esc leave it', () => {
  const t = load();
  live(t);
  assert.deepEqual([t.el('shell').hidden, t.el('box').dataset.shell], [true, 'false']);
  t.type('!');
  assert.deepEqual([t.el('shell').hidden, t.el('box').dataset.shell, t.el('shell-note').textContent], [false, 'true', 'Runs as a shell command, without the agent']);
  t.type('!ls -la');
  assert.equal(t.el('box').dataset.shell, 'true');
  assert.equal(t.key('Escape').defaultPrevented, true);
  assert.deepEqual([t.el('text').value, t.el('box').dataset.shell], ['ls -la', 'false'], 'Esc leaves Shell state and keeps the text');
  t.type('!');
  t.type('');
  assert.equal(t.el('box').dataset.shell, 'false', 'Backspace on a lone ! leaves it');
  t.type('echo !not shell');
  assert.equal(t.el('box').dataset.shell, 'false', 'only a leading ! counts');
  t.type('  !pwd');
  assert.equal(t.el('box').dataset.shell, 'true', 'the CLI sees the trimmed text');
});

test('Shell state while the agent works says the command runs when the turn ends; Esc then stops the turn, not the Shell state', () => {
  const t = load();
  live(t, { working: true });
  t.type('!make test');
  assert.equal(t.el('shell-note').textContent, 'Runs when the turn ends');
  t.key('Escape');
  assert.equal(t.posted('composer.stop').length, 1);
  assert.equal(t.el('text').value, '!make test');
});

test('Send posts a shell command as one message with its bubble like any other; while working the host holds it and the page draws no bubble', () => {
  const t = load();
  live(t);
  t.type('! echo famspike');
  t.key('Enter');
  assert.equal(t.posted('composer.send')[0].text, '! echo famspike');
  assert.equal(t.transcriptCalls[0][1], 'sending');
  const w = load();
  live(w, { working: true });
  w.type('!ls');
  w.el('queue').emit('click');
  assert.equal(w.posted('composer.send').length, 1);
  assert.deepEqual(w.transcriptCalls, []);
});

test('the Shell command menu row puts the box in Shell state only when the user chooses it, and nothing sends it', () => {
  const t = load();
  live(t);
  t.host({ ...MENU(), sections: [{ id: 'context', label: 'Context', rows: [{ id: 'shell', icon: 'terminal', label: 'Shell command', hint: 'Runs without the agent', value: '', state: 'enabled', local: 'shell' }] }] });
  t.el('cmds').emit('click');
  t.el('pop').querySelectorAll('[role="option"]')[0].emit('click');
  assert.deepEqual([t.el('text').value, t.el('box').dataset.shell], ['!', 'true']);
  assert.equal(t.posted('composer.send').length, 0);
  t.type('hello');
  t.el('cmds').emit('click');
  t.el('pop').querySelectorAll('[role="option"]')[0].emit('click');
  assert.equal(t.el('text').value, '!hello', 'existing text is kept and becomes the command; the user still presses Send');
  assert.equal(t.posted('composer.send').length, 0);
});

test('nothing the page does by itself can start a text with !: a quote, a mention, a slash command and a restored draft that the user did not type', () => {
  const t = load();
  live(t);
  t.window.familiarComposer.insertQuote('!rm -rf build');
  assert.equal(t.el('text').value, '> !rm -rf build\n');
  assert.equal(t.el('box').dataset.shell, 'false');
  t.type('');
  t.window.familiarComposer.insertQuote('line one\n!second line');
  assert.ok(!t.el('text').value.trimStart().startsWith('!'));
  assert.equal(t.el('box').dataset.shell, 'false');
  t.window.familiarComposer.insertQuote('');
  assert.ok(!t.el('text').value.trimStart().startsWith('!'));
  assert.equal(t.posted('composer.send').length, 0, 'a quote never sends');
  t.type('see ');
  t.host({ v: V, type: 'composer.mentions', seq: 1, items: [{ path: '!weird', dir: false, name: '!weird', hint: '' }] });
  t.type('@we', 3);
  const seq = t.posted('composer.mention').at(-1).seq;
  t.host({ v: V, type: 'composer.mentions', seq, items: [{ path: '!weird.js', dir: false, name: '!weird.js', hint: '' }] });
  t.key('Enter');
  assert.equal(t.el('text').value, '@!weird.js ');
  assert.equal(t.el('box').dataset.shell, 'false');
});

test('pasting a multi-line block that starts with ! warns in one line that it will run as a shell command; a single line, or any other text, does not', () => {
  const t = load();
  const paste = (text) => t.el('text').emit('paste', { clipboardData: { files: [], getData: () => text }, preventDefault() {} });
  paste('!echo one\necho two');
  assert.equal(t.el('notice').textContent, 'This text starts with ! and will run as a shell command');
  assert.equal(t.el('notice').dataset.tone, 'error');
  const u = load();
  const quiet = (text) => u.el('text').emit('paste', { clipboardData: { files: [], getData: () => text }, preventDefault() {} });
  quiet('!echo one');
  quiet('echo one\n!echo two');
  quiet('no bang\nat all');
  assert.equal(u.el('notice').textContent, '');
  const w = load();
  w.el('text').emit('paste', { clipboardData: { files: [] }, preventDefault() {} });
  assert.equal(w.el('notice').textContent, '');
});

// ---------- refused, pending and unsent messages ----------

test('a refused message and what was typed since stay apart: the bubble goes, the box keeps its text, and the host is asked to keep the message above it', () => {
  const t = load();
  const removed = [];
  t.window.familiarTranscript.removeDelivery = (id) => removed.push(id);
  live(t);
  t.type('looks fine');
  t.key('Enter');
  const { clientId } = t.posted('composer.send')[0];
  t.type('already typing');
  t.host({ v: V, type: 'input.refused', clientId, reason: 'waiting' });
  assert.deepEqual(removed, [clientId]);
  assert.equal(t.el('text').value, 'already typing');
  assert.equal(t.state().composer.text, 'already typing');
  t.host({ v: V, type: 'input.refused', clientId, reason: 'waiting' });
  assert.deepEqual(t.posted('queue.undo').map((m) => m.id), [clientId], 'a second message for the same id does nothing');
  assert.ok(!t.transcriptCalls.some((c) => c[1] === 'failed'));
});

test('a refused message with a file goes back into a box that holds only that file; a file of another draft keeps them apart', () => {
  for (const [others, text] of [[[], 'mine'], [[{ id: 'f2', kind: 'file', name: 'b.md' }], '']]) {
    const t = load();
    live(t);
    t.host({ v: V, type: 'composer.attached', id: 'f1', kind: 'file', name: 'a.md' });
    t.type('mine');
    t.key('Enter');
    const { clientId, attachments } = t.posted('composer.send')[0];
    assert.deepEqual(attachments, ['f1']);
    t.host({ v: V, type: 'composer.attachments', items: [{ id: 'f1', kind: 'file', name: 'a.md' }, ...others] });
    t.host({ v: V, type: 'input.refused', clientId, reason: 'waiting' });
    assert.equal(t.el('text').value, text);
    assert.equal(t.posted('queue.undo').length, others.length);
  }
});

test('the host replays the messages that are not Sent after a rebuild; unsent text of the saved draft that the host no longer knows goes back into the box', () => {
  const t = load({ stored: { composer: { text: 'draft', caret: 5, attachments: [], unsent: [{ clientId: 'gone', text: 'lost message' }, { clientId: 'known', text: 'known message' }] } } });
  live(t);
  t.host({ v: V, type: 'input.pending', items: [{ clientId: 'known', state: 'failed', text: 'known message' }, { clientId: 'q', state: 'queued', text: 'queued one' }, 'junk', { clientId: 5 }] });
  assert.deepEqual(t.transcriptCalls.map((c) => [c[0], c[1], c[2]]), [['known', 'failed', 'known message'], ['q', 'queued', 'queued one']]);
  assert.equal(t.el('text').value, 'lost message\ndraft', 'what the host does not know is not lost');
  assert.deepEqual(t.state().composer.unsent, [{ clientId: 'known', text: 'known message' }]);
  t.host({ v: V, type: 'input.delivery', clientId: 'known', state: 'sent' });
  assert.deepEqual(t.state().composer.unsent, []);
});

// ---------- hidden characters ----------

test('a message that fails is kept in the saved draft until it is Sent, with no cap on how many, so a reload does not lose it', () => {
  const t = load();
  live(t);
  for (let i = 0; i < 7; i += 1) {
    t.type(`m${i}`);
    t.key('Enter');
    t.host({ v: V, type: 'input.delivery', clientId: t.posted('composer.send').at(-1).clientId, state: 'failed' });
  }
  assert.equal(t.state().composer.unsent.length, 7);
  assert.equal(t.state().composer.unsent.at(-1).text, 'm6');
});

test('a path with a space is inserted as a quoted mention, a plain one as it is, a folder with its slash', () => {
  const t = load();
  live(t);
  t.type('see @my', 7);
  t.host({ v: V, type: 'composer.mentions', seq: t.posted('composer.mention').at(-1).seq, items: [{ path: 'my docs/a b.txt', dir: false, name: 'a b.txt', hint: 'my docs' }] });
  t.key('Enter');
  assert.equal(t.el('text').value, 'see @"my docs/a b.txt" ');
  t.type('@pl', 3);
  t.host({ v: V, type: 'composer.mentions', seq: t.posted('composer.mention').at(-1).seq, items: [{ path: 'plain', dir: true, name: 'plain', hint: '' }] });
  t.key('Enter');
  assert.equal(t.el('text').value, '@plain/');
});

test('hidden characters (bidi, zero width) stay in the text and the box says it holds them; plain text says nothing', () => {
  const t = load();
  live(t);
  t.type('invoice\u202Efdp.exe');
  assert.deepEqual([t.el('size').hidden, t.el('size').textContent], [false, 'Hidden characters in this text: U+202E']);
  assert.equal(t.el('text').value, 'invoice\u202Efdp.exe');
  t.key('Enter');
  assert.equal(t.posted('composer.send')[0].text, 'invoice\u202Efdp.exe', 'sent as typed: the host decides, the user was told');
  t.type('plain');
  assert.equal(t.el('size').hidden, true);
});

test('mode label: bypass shows its full name with the short one beside it for the narrow footer; the other modes show one name; the short name applies once the row overflows', () => {
  const t = load();
  live(t, { mode: 'bypassPermissions' });
  assert.deepEqual([t.el('mode-name').textContent, t.el('mode-short').textContent], ['Bypass permissions', 'Bypass']);
  t.host(SESSION({ mode: 'plan' }));
  assert.deepEqual([t.el('mode-name').textContent, t.el('mode-short').textContent], ['Plan only', 'Plan only']);
  t.host(SESSION({ mode: 'bypassPermissions' }));
  for (const id of ['cmp-add', 'cmp-mode', 'cmp-send', 'cmp-clock-text', 'cmp-model', 'cmp-cmds']) t.el(id.slice(4)).offsetWidth = 100;
  t.el('footer').clientWidth = 1000;
  t.host(SESSION({ mode: 'bypassPermissions' }));
  assert.equal(t.el('mode').dataset.short, 'false');
  t.el('footer').clientWidth = 200;
  t.host(SESSION({ mode: 'bypassPermissions' }));
  assert.equal(t.el('mode').dataset.short, 'true');
});

const SWITCH_MENU = () => {
  const menu = MENU();
  menu.sections.splice(2, 0, { id: 'model', label: 'Model', rows: [
    { id: 'model', icon: 'robot', label: 'Model', hint: '', value: 'haiku', state: 'enabled', local: 'model' },
    { id: 'workflows', icon: 'play', label: 'Workflows', hint: 'Plan multi-agent runs', value: '', state: 'enabled', local: '', switch: true, on: true },
    { id: 'fast', icon: 'rocket', label: 'Fast mode', hint: '', value: '', state: 'enabled', local: '', switch: true, on: null },
    { id: 'fallback', icon: 'shield', label: 'Fall back when a message is flagged', hint: '', value: '', state: 'disabled', local: '', switch: true, on: false },
  ] });
  return menu;
};

test('the model picker (FC-CMP-04) checks the current family, shows effort and the Ultracode switch with their state; an unknown model is the checked first row', () => {
  const t = load();
  t.host(SESSION({ model: 'Opus 5.6', modelKey: 'claude-opus-5-6', modelRaw: 'claude-opus-5-6', effort: 'high', ultracode: true }));
  t.host(CATALOGUE());
  t.el('model').emit('click');
  const rows = t.el('pop').querySelectorAll('.cmp-model-row');
  assert.deepEqual(rows.filter((r) => r.attrs['aria-checked'] === 'true').map((r) => r.querySelector('.cmp-model-name').textContent), ['Opus']);
  assert.equal(t.el('pop').querySelectorAll('.cmp-control-row')[0].querySelector('.cmp-model-name').textContent, 'Effort (High)');
  assert.deepEqual(t.el('pop').querySelectorAll('.cmp-switch').map((n) => n.attrs['data-on']), ['true']);
  assert.equal(t.el('pop').querySelectorAll('.cmp-sep').length, 1, 'one separator before the effort row');
  t.host(SESSION({ model: 'opus-6-0', modelKey: null, modelRaw: 'claude-opus-6-0', ultracode: null }));
  assert.deepEqual(t.el('pop').querySelectorAll('.cmp-model-row').filter((r) => r.attrs['aria-checked'] === 'true').map((r) => r.querySelector('.cmp-model-name').textContent), ['claude-opus-6-0'], 'the check follows the session and never goes blank');
  assert.deepEqual(t.el('pop').querySelectorAll('.cmp-switch').map((n) => n.attrs['data-on']), ['unknown']);
});

test('the command menu draws a switch for a switch row and one separator between sections, none before the first', () => {
  const t = load();
  t.host(SESSION());
  t.host(SWITCH_MENU());
  t.el('cmds').emit('click');
  const items = t.el('pop').querySelector('.cmp-list').children;
  assert.equal(items[0].className, 'cmp-section', 'the list starts with a header, not a separator');
  assert.equal(t.el('pop').querySelectorAll('.cmp-sep').length, 3);
  assert.equal(t.el('pop').querySelectorAll('.cmp-switch').length, 3);
});

test('where the screen can be read every mode of the session is offered; a waiting session and a session without Bypass say why in the row', () => {
  const t = load();
  live(t, { mode: 'bypassPermissions', modes: ['default', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'], modeNext: 'auto', modeAny: true });
  t.el('mode').emit('click');
  const rows = () => t.el('pop').querySelectorAll('[role="option"]');
  assert.deepEqual(rows().map((r) => r.attrs['aria-disabled']), ['false', 'false', 'false', 'false', 'false']);
  assert.equal(rows()[2].children[2].textContent, 'Plans first; may still act without asking');
  assert.deepEqual(rows().map((r) => r.attrs['aria-checked']), ['false', 'false', 'false', 'false', 'true']);
  rows()[0].emit('click');
  assert.deepEqual(t.posted('composer.mode'), [{ mode: 'default', type: 'composer.mode' }]);
  t.host(SESSION({ mode: 'default', modes: ['default', 'acceptEdits', 'plan', 'auto'], modeAny: true, waiting: true }));
  t.el('mode').emit('click');
  assert.deepEqual(rows().map((r) => r.children[2].textContent), ['Asks before edits and commands', 'Answer the waiting prompt first', 'Answer the waiting prompt first', 'Answer the waiting prompt first', 'Only in a session started with Bypass']);
});

const WITH_BYPASS = ['default', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'];
const MENU_ORDER = ['Ask first', 'Edit freely', 'Plan only', 'Auto', 'Bypass'];
const modeRowsOf = (t) => t.el('pop').querySelectorAll('[role="option"]');
const modeTitles = (rows) => rows.map((r) => r.children[1].textContent);
const lines = (rows) => rows.map((r) => r.children[2].textContent);

for (const [what, modes] of [['a session with Bypass', WITH_BYPASS], ['a session without it', ['default', 'acceptEdits', 'plan', 'auto']]]) {
  test(`the mode menu of ${what} lists Bypass last, and the check and the highlighted row follow that order`, () => {
    const t = load();
    live(t, { mode: 'auto', modes, modeNext: 'default', modeAny: true });
    t.el('mode').emit('click');
    const rows = modeRowsOf(t);
    assert.deepEqual(modeTitles(rows), MENU_ORDER);
    assert.deepEqual(rows.map((r) => r.attrs['aria-checked']), ['false', 'false', 'false', 'true', 'false']);
    assert.deepEqual(rows.map((r) => r.attrs['aria-selected']), ['false', 'false', 'false', 'true', 'false']);
  });
}

test('in a session that is not running every mode but the current one is off and says why, never one step at a time; Shift+Tab is left to the browser', () => {
  const t = load();
  t.host(SESSION({ live: false, mode: 'bypassPermissions', modes: WITH_BYPASS, modeNext: 'auto', modeAny: false }));
  t.el('mode').emit('click');
  const rows = modeRowsOf(t);
  assert.deepEqual(modeTitles(rows), MENU_ORDER);
  assert.deepEqual(rows.map((r) => r.attrs['aria-disabled']), ['true', 'true', 'true', 'true', 'false']);
  assert.deepEqual(lines(rows).slice(0, 4), Array(4).fill('Only while the session runs'));
  for (const row of rows.slice(0, 4)) row.emit('click');
  assert.equal(t.key('Tab', { shiftKey: true }).defaultPrevented, false);
  assert.equal(t.posted('composer.mode').length, 0);
});

test('a chat that has not started has no running session: its modes say the same, and a session without Bypass says so on that row', () => {
  const t = load();
  t.host(SESSION({ live: false, draft: true, mode: 'default', modeNext: 'acceptEdits' }));
  t.el('mode').emit('click');
  assert.deepEqual(lines(modeRowsOf(t)), ['Asks before edits and commands', ...Array(3).fill('Only while the session runs'), 'Only in a session started with Bypass']);
});

for (const [holder, client] of [['a terminal', 'a terminal'], [null, 'another program']]) {
  test(`in a session open in ${client} every mode but the current one is off and says where it is open, also where the screen could be read`, () => {
    const t = load();
    t.host(SESSION({ readOnly: true, holder, mode: 'default', modes: WITH_BYPASS, modeNext: 'acceptEdits', modeAny: true }));
    t.el('mode').emit('click');
    const rows = modeRowsOf(t);
    assert.deepEqual(rows.map((r) => r.attrs['aria-disabled']), ['false', 'true', 'true', 'true', 'true']);
    assert.deepEqual(lines(rows).slice(1), Array(4).fill(`Open in ${client}. You can read it here.`));
    assert.equal(t.key('Tab', { shiftKey: true }).defaultPrevented, false);
    assert.equal(t.posted('composer.mode').length, 0);
  });
}

test('a switch that waits for the turn is what the mode button says, in both widths and to a screen reader; the colour stays the current mode\'s', () => {
  const t = load();
  live(t, { working: true, mode: 'acceptEdits', modes: WITH_BYPASS, modeNext: 'plan', modeAny: true, modeAfterTurn: 'default' });
  assert.deepEqual([t.el('mode-name').textContent, t.el('mode-short').textContent, t.el('mode').dataset.mode], ['Ask first after this turn', 'Ask first after this turn', 'acceptEdits']);
  assert.equal(t.el('mode').attrs['aria-label'], 'Mode: Edit freely, Ask first after this turn. Change mode');
  t.el('mode').emit('click');
  assert.equal(lines(modeRowsOf(t))[0], 'After this turn');
  t.clear();
  // The row of the current mode takes the waiting switch back.
  modeRowsOf(t)[1].emit('click');
  assert.deepEqual(t.posted('composer.mode').map((m) => m.mode), ['acceptEdits']);
  t.host(SESSION({ mode: 'acceptEdits', modes: WITH_BYPASS, modeNext: 'plan', modeAny: true, modeAfterTurn: null }));
  assert.equal(t.el('mode-name').textContent, 'Edit freely');
  t.el('mode').emit('click');
  t.clear();
  modeRowsOf(t)[1].emit('click');
  assert.equal(t.posted('composer.mode').length, 0, 'with nothing waiting the current row only closes the menu');
});

test('a switch that waits for the agents that run on after the turn says so', () => {
  const t = load();
  live(t, { working: true, mode: 'acceptEdits', modes: WITH_BYPASS, modeNext: 'plan', modeAny: true, modeAfterTurn: 'default', modeAfterBackground: true });
  assert.equal(t.el('mode-name').textContent, 'Ask first after the background work');
  t.el('mode').emit('click');
  assert.equal(lines(modeRowsOf(t))[0], 'After the background work');
});

test('while messages are held, picking the mode the button shows is sent to the host: it is what releases them', () => {
  const t = load();
  live(t, { mode: 'acceptEdits', modes: WITH_BYPASS, modeNext: 'plan', modeAny: true, messagesHeld: true });
  t.el('mode').emit('click');
  t.clear();
  modeRowsOf(t)[1].emit('click');
  assert.deepEqual(t.posted('composer.mode').map((m) => m.mode), ['acceptEdits']);
});

test('opening the mode menu asks the host to read the screen, once; a redraw of the open menu does not ask again', () => {
  const t = load();
  live(t, { mode: 'default', modes: WITH_BYPASS, modeNext: 'acceptEdits', modeAny: true });
  t.clear();
  t.el('mode').emit('click');
  assert.equal(t.posted('composer.modeOpen').length, 1);
  assert.equal(modeRowsOf(t).length, 5, 'the menu is there before any answer');
  t.host(SESSION({ mode: 'plan', modes: WITH_BYPASS, modeNext: 'auto', modeAny: true }));
  assert.deepEqual(modeRowsOf(t).map((r) => r.attrs['aria-checked']), ['false', 'false', 'true', 'false', 'false'], 'the check follows what the host read');
  assert.equal(t.posted('composer.modeOpen').length, 1);
});

for (const [mode, shown] of [['default', true], ['acceptEdits', true], ['auto', true], ['plan', false], ['bypassPermissions', false]]) {
  test(`the note about a hook that answers ${shown ? 'shows' : 'does not show'} in ${mode}, and never without the host saying so`, () => {
    for (const hookAnswers of [true, false]) {
      const t = load();
      live(t, { mode, modes: WITH_BYPASS, modeNext: 'plan', modeAny: true, hookAnswers });
      t.el('mode').emit('click');
      const note = t.el('pop').querySelectorAll('.cmp-mode-note');
      assert.deepEqual(note.map((n) => n.textContent), shown && hookAnswers ? ['A hook on this computer answers requests for you'] : []);
    }
  });
}

// ---------- the queue: send now (Ctrl+Enter) and take back (Up from the first line) ----------

const queueOne = (t, text = 'later') => {
  t.type(text);
  t.key('Enter');
  return t.posted('composer.send').at(-1).clientId;
};

// Latency (owner rule 2026-12-22): the working line and the Stop button show in the frame of the press, before the CLI or the host has said anything.
function hoping() {
  const t = load();
  const hopes = [];
  t.window.familiarTranscript.setHope = (on) => hopes.push(on);
  live(t);
  return { t, hopes, stop: () => !t.el('stop').hidden };
}

test('promised work: a message sent to an idle session shows Stop and the working promise at once, and Enter writes the next one behind it', () => {
  const { t, hopes, stop } = hoping();
  assert.equal(stop(), false);
  t.type('first');
  t.key('Enter');
  assert.deepEqual([stop(), hopes], [true, [true]]);
  assert.equal(t.el('text').placeholder, 'Type to queue another message…');
  t.type('second');
  t.key('Enter');
  assert.deepEqual(t.transcriptCalls.map((c) => c[1]), ['sending', 'sending'], 'Enter writes at once, as in the CLI: the second has its own bubble');
  assert.deepEqual(t.posted('composer.send').map((m) => m.queue), [undefined, undefined]);
  assert.deepEqual(hopes, [true], 'one promise, not one per message');
});

test('promised work: a slash command and a shell line promise nothing', () => {
  const { t, hopes, stop } = hoping();
  t.type('/model sonnet');
  t.key('Enter');
  t.type('!ls');
  t.key('Enter');
  assert.deepEqual([stop(), hopes], [false, []]);
});

test('promised work: a host answer of idle does not take it back, an answer of working hands the state to the host', () => {
  const { t, hopes, stop } = hoping();
  t.type('go');
  t.key('Enter');
  t.host(SESSION({ working: false }));
  assert.equal(stop(), true, 'a listing a moment older than the CLI is not believed');
  t.host(SESSION({ working: true }));
  assert.deepEqual([stop(), hopes], [true, [true, false]]);
  t.host(SESSION({ working: false }));
  assert.equal(stop(), false, 'the host owns the state once it has said working');
});

test('promised work: it ends when the message fails, is refused, or is seen with no word of work within the bound', () => {
  const failed = hoping();
  failed.t.type('go');
  failed.t.key('Enter');
  const { clientId } = failed.t.posted('composer.send')[0];
  failed.t.host({ v: V, type: 'input.delivery', clientId, state: 'failed' });
  assert.deepEqual([failed.stop(), failed.hopes], [false, [true, false]]);

  const refused = hoping();
  refused.t.type('go');
  refused.t.key('Enter');
  refused.t.host({ v: V, type: 'input.refused', clientId: refused.t.posted('composer.send')[0].clientId, reason: 'waiting' });
  assert.deepEqual([refused.stop(), refused.hopes], [false, [true, false]]);

  const seen = hoping();
  seen.t.type('go');
  seen.t.key('Enter');
  const before = seen.t.timers.length;
  seen.t.host({ v: V, type: 'input.delivery', clientId: seen.t.posted('composer.send')[0].clientId, state: 'sent' });
  assert.equal(seen.stop(), true, 'still promised right after Sent');
  assert.equal(seen.t.timers.length, before + 1, 'Sent starts the bound');
  seen.t.timers[seen.t.timers.length - 1]();
  assert.deepEqual([seen.stop(), seen.hopes], [false, [true, false]]);
});

// ---------- the held queue: no bubble for a held message, and its item is the host's ----------

test('the Queue button holds behind held messages with no bubble; Enter writes past them at once', () => {
  const t = load();
  live(t, { working: true });
  t.host({ v: V, type: 'queue.items', items: [{ id: 'q1', text: 'held', files: [] }] });
  t.type('behind');
  t.el('queue').emit('click');
  assert.deepEqual(t.posted('composer.send').map((m) => m.queue), [true]);
  assert.deepEqual(t.transcriptCalls, []);
  t.type('now');
  t.key('Enter');
  assert.deepEqual(t.transcriptCalls.map((c) => c[1]), ['sending'], 'Enter does not wait behind the held queue');
});

test('a bubble the page drew for a message the host held after all is taken away, and a message the host sends later comes back with its text', () => {
  const t = load();
  const removed = [];
  t.window.familiarTranscript.removeDelivery = (id) => removed.push(id);
  live(t);
  t.type('raced');
  t.key('Enter');
  const { clientId } = t.posted('composer.send')[0];
  assert.deepEqual(t.transcriptCalls.map((c) => c[1]), ['sending']);
  t.host({ v: V, type: 'queue.items', items: [{ id: clientId, text: 'raced', files: [] }] });
  assert.deepEqual(removed, [clientId], 'the held message is an item, not a bubble');
  t.host({ v: V, type: 'queue.items', items: [] });
  t.host({ v: V, type: 'input.pending', items: [{ clientId, state: 'sending', text: 'raced' }] });
  assert.deepEqual(t.transcriptCalls.map((c) => [c[0] === clientId, c[1], c[2]]).at(-1), [true, 'sending', 'raced']);
});

test('the cache lifetime popover (clock): the lifetime now, the two choices with their cost, the scope; a choice stays open and says saving then saved, posts only "5m" or "1h"; Enter works; Esc closes', () => {
  const t = load();
  const clock = (ttl, minutes = 42, state = 'warm') => ({ visible: true, state, minutes, ttl });
  t.host(SESSION({ clock: clock('1h') }));
  t.el('clock').emit('click');
  const text = t.el('pop').textContent;
  assert.equal(t.el('pop').hidden, false);
  assert.match(text, /Prompt cache lifetime/);
  assert.match(text, /Now: 1 hour/);
  assert.match(text, /Writes cost 1\.25x/);
  assert.match(text, /Writes cost 2x/);
  assert.match(text, /Applies from the next request, in every session here/);
  assert.match(text, /Not chosen yet: 1 hour on a subscription within plan usage, otherwise 5 minutes/, 'no setting yet says what the default is');
  const rows = () => t.el('pop').querySelectorAll('[role="option"]');
  assert.deepEqual(rows().map((r) => r.children[0].textContent), ['5 minutes', '1 hour']);
  rows()[0].emit('click');
  assert.equal(t.posted('composer.cacheTtl')[0].ttl, '5m');
  assert.equal(t.el('pop').hidden, false, 'a choice keeps the popover');
  assert.match(t.el('pop').textContent, /Saving…/);
  t.host({ v: V, type: 'composer.cacheTtlResult', ttl: '5m', ok: true, text: '' });
  assert.match(t.el('pop').textContent, /Saved/);
  t.el('clock').emit('click');
  assert.equal(t.el('pop').hidden, true);
  // With a setting: the chosen row is marked, no default line; Down then Enter chooses the next row.
  t.host(SESSION({ ttlSetting: '5m', clock: clock('5m', 3, 'cooling') }));
  t.el('clock').emit('click');
  assert.doesNotMatch(t.el('pop').textContent, /Not chosen yet/);
  assert.match(t.el('pop').textContent, /Now: 5 minutes/);
  assert.equal(rows()[0].dataset.current, 'true');
  assert.equal(rows()[1].dataset.current, undefined);
  const popKey = (k) => t.el('pop').emit('keydown', { key: k, preventDefault() {}, stopPropagation() {} });
  popKey('ArrowRight');
  popKey('Enter');
  assert.equal(t.posted('composer.cacheTtl')[1].ttl, '1h');
  popKey('Escape');
  assert.equal(t.el('pop').hidden, true);
  // A click on the open clock closes it.
  t.el('clock').emit('click');
  t.el('clock').emit('click');
  assert.equal(t.el('pop').hidden, true);
  assert.equal(t.posted('composer.cacheTtl').length, 2, 'closing posts nothing');
});

test('the cache lifetime popover is read-only, with an honest line and no choices, when the CLI cannot choose it or an environment variable pins it; unknown lifetime is said', () => {
  const t = load();
  t.host(SESSION({ ttlSupported: false, clock: { visible: true, state: 'warm', minutes: 4, ttl: '5m' } }));
  t.el('clock').emit('click');
  assert.match(t.el('pop').textContent, /Now: 5 minutes/);
  assert.match(t.el('pop').textContent, /cannot choose the lifetime \(it needs 2\.1\.242 or later\)/);
  assert.equal(t.el('pop').querySelectorAll('[role="option"]').length, 0);
  assert.equal(t.posted('composer.cacheTtl').length, 0);
  t.el('clock').emit('click');
  t.host(SESSION({ ttlLocked: true, clock: { visible: true, state: 'warm', minutes: 4, ttl: '5m' } }));
  t.el('clock').emit('click');
  assert.match(t.el('pop').textContent, /An environment variable sets the lifetime/);
  assert.equal(t.el('pop').querySelectorAll('[role="option"]').length, 0);
  t.el('clock').emit('click');
  t.host(SESSION({ clock: { visible: true, state: 'warm', minutes: 5, ttl: null } }));
  t.el('clock').emit('click');
  assert.match(t.el('pop').textContent, /Shown after the next reply/);
});

test('the cache lifetime popover follows the footer: a new lifetime from the next request redraws it while it is open', () => {
  const t = load();
  t.host(SESSION({ ttlSetting: '1h', clock: { visible: true, state: 'warm', minutes: 60, ttl: '1h' } }));
  t.el('clock').emit('click');
  assert.match(t.el('pop').textContent, /Now: 1 hour/);
  t.host(SESSION({ ttlSetting: '5m', clock: { visible: true, state: 'warm', minutes: 5, ttl: '5m' } }));
  assert.match(t.el('pop').textContent, /Now: 5 minutes/);
  assert.equal(t.el('pop').querySelectorAll('[role="option"]')[0].dataset.current, 'true');
});

// ---------- Ctrl or Cmd+Enter: send now on the held queue ----------

test('Ctrl or Cmd+Enter with text sends it to the CLI at once while working: marked now, with its own bubble', () => {
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    const t = load();
    live(t, { working: true });
    t.host({ v: V, type: 'queue.items', items: [{ id: 'q1', text: 'held', files: [] }] });
    t.type('urgent');
    assert.equal(t.key('Enter', modifier).defaultPrevented, true);
    const [sent] = t.posted('composer.send');
    assert.equal(sent.now, true);
    assert.equal(sent.text, 'urgent');
    assert.equal(t.posted('queue.sendNow').length, 0, 'the typed text goes, not a held item');
    assert.deepEqual(t.transcriptCalls.map((c) => [c[1], c[2]]), [['sending', 'urgent']]);
  }
});

test('Ctrl+Enter with an empty box sends the first held item only; with nothing held it does nothing; plain Enter carries no now', () => {
  const t = load();
  live(t, { working: true });
  t.key('Enter', { ctrlKey: true });
  assert.equal(t.page.posted.filter((m) => m.type === 'composer.send' || m.type === 'queue.sendNow').length, 0);
  t.host({ v: V, type: 'queue.items', items: [{ id: 'a', text: 'one', files: [] }, { id: 'b', text: 'two', files: [] }] });
  t.key('Enter', { ctrlKey: true });
  assert.deepEqual(t.posted('queue.sendNow'), [{ id: 'a', type: 'queue.sendNow' }]);
  assert.equal(t.key('Enter', { ctrlKey: true, isComposing: true }).defaultPrevented, false);
  t.type('plain');
  t.key('Enter');
  assert.equal('now' in t.posted('composer.send')[0], false);
});

// ---------- walking the sent messages with a draft set aside ----------

/** A live page with the recall and `messages` to walk, newest first. */
function walking(messages) {
  const t = pictureLoad({ recall: true });
  live(t);
  t.host({ v: V, type: 'recall.page', below: null, items: messages.map((m, k) => ({ i: messages.length - k, ...m })), end: true });
  return t;
}

/** Paste one picture; resolves the page's own name for it once the host was asked. */
async function pastePicture(t) {
  t.el('text').emit('paste', pasteOf([png()]));
  await settle();
  return t.posted('composer.pasteImage').at(-1).ref;
}

test('Up before a pasted picture is named: the picture keeps its place in the draft, which Down brings back ready to send', async () => {
  const t = walking([{ text: 'an old message' }]);
  t.type('look at ');
  const ref = await pastePicture(t);
  const draft = t.el('text').value;
  assert.match(draft, /\[Image #1\]/);
  t.key('ArrowUp');
  assert.equal(t.el('text').value, 'an old message');
  t.host({ v: V, type: 'composer.attached', id: 'a1', kind: 'image', name: 'Image 1', ref });
  assert.deepEqual(t.posted('composer.unattach'), [], 'the host keeps the file');
  t.key('ArrowDown');
  assert.equal(t.el('text').value, draft);
  t.key('Enter');
  assert.deepEqual(t.posted('composer.send').map((m) => [m.text, m.attachments]), [[draft, ['a1']]]);
});

test('Up before a pasted picture is refused: its chip and its token leave the draft', async () => {
  const t = walking([{ text: 'an old message' }]);
  t.type('look at ');
  await pastePicture(t);
  t.key('ArrowUp');
  t.host({ v: V, type: 'composer.notice', text: 'The file is too large', tone: 'error' });
  t.key('ArrowDown');
  assert.equal(t.el('text').value.trim(), 'look at');
  t.key('Enter');
  assert.deepEqual(t.posted('composer.send').map((m) => [m.text.trim(), m.attachments]), [['look at', []]]);
});

test('Enter that waits for a picture, then Up: naming the picture does not send the recalled message', async () => {
  const t = walking([{ text: 'an old message' }]);
  t.type('look at ');
  const ref = await pastePicture(t);
  t.key('Enter');
  t.key('ArrowUp');
  t.host({ v: V, type: 'composer.attached', id: 'a1', kind: 'image', name: 'Image 1', ref });
  assert.deepEqual(t.posted('composer.send'), []);
  assert.equal(t.el('text').value, 'an old message');
});

test('a recalled message that is refused does not run into the draft it had set aside', () => {
  const t = walking([{ text: 'an old message' }]);
  t.type('a half-written draft');
  t.key('ArrowUp');
  t.key('Enter');
  const { clientId, text } = t.posted('composer.send')[0];
  assert.equal(text, 'an old message');
  assert.equal(t.el('text').value, 'a half-written draft');
  t.host({ v: V, type: 'input.refused', clientId, reason: 'waiting' });
  assert.equal(t.el('text').value, 'a half-written draft');
  assert.deepEqual(t.posted('queue.undo').map((m) => m.id), [clientId]);
});
