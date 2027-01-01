'use strict';
// The webview script (media/panel/panel.js) run in a node:vm context against a small stand-in for the page: what it posts, what it
// shows and what it remembers, for the messages and clicks of the header and the Bookmarks pane. No browser and no dependency.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.resolve(__dirname, '..', '..', 'media', 'panel', 'panel.js'), 'utf8');
const V = 1;

/** One element: attributes, dataset, listeners and the few properties the script writes. */
class Element {
  constructor(page, id, dataset = {}, attributes = {}) {
    this.page = page;
    this.id = id;
    this.dataset = { ...dataset };
    this.attributes = { ...attributes };
    this.hidden = false;
    this.textContent = '';
    this.title = '';
    this.listeners = {};
    this.classes = new Set();
    this.classList = { toggle: (name, on) => (on ? this.classes.add(name) : this.classes.delete(name)) };
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return name in this.attributes ? this.attributes[name] : null;
  }

  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }

  focus() {
    this.page.focused = this;
  }

  /** Dispatch a DOM event to this element's listeners. */
  emit(type, event = {}) {
    for (const fn of this.listeners[type] || []) fn(event);
  }
}

/** The page the markup of panel-html.js would make, with the script loaded; `host(message)` plays a message from the extension. */
function load({ stored, version = V } = {}) {
  const page = { posted: [], saved: [], focused: undefined, events: [] };
  const labels = { bookmark: { label: 'Bookmarks', labelOn: 'Hide bookmarks' }, newChat: { label: 'New', labelSoon: 'New soon' } };
  const elements = {
    panel: new Element(page, 'panel', { pane: 'closed' }),
    title: new Element(page, 'title'),
    pill: new Element(page, 'pill'),
    'pill-added': new Element(page, 'pill-added'),
    'pill-removed': new Element(page, 'pill-removed'),
    bookmark: new Element(page, 'bookmark', { label: labels.bookmark.label, labelOn: labels.bookmark.labelOn }, { 'aria-pressed': 'false' }),
    history: new Element(page, 'history'),
    wide: new Element(page, 'wide', { label: 'Widen', labelOn: 'Narrow' }, { 'aria-pressed': 'false' }),
    'new-chat': new Element(page, 'new-chat', { label: labels.newChat.label, labelSoon: labels.newChat.labelSoon }, { 'aria-disabled': 'true' }),
    header: new Element(page, 'header'),
    dock: new Element(page, 'dock'),
    pane: new Element(page, 'pane'),
    'pane-close': new Element(page, 'pane-close'),
  };
  // The floating bars: their heights are measured and handed to the stylesheet (see trackBars in panel.js).
  const custom = {};
  const heights = { header: 35, dock: 70 };
  elements.panel.style = { setProperty: (name, value) => { custom[name] = value; } };
  for (const key of ['header', 'dock']) elements[key].getBoundingClientRect = () => ({ height: heights[key] });
  const observers = [];
  elements.pane.hidden = true;
  elements['pill-removed'].hidden = true;
  elements.pill.hidden = true;
  const windowListeners = [];
  let state = stored;
  const root = new Set();
  const context = vm.createContext({
    document: { documentElement: { toggleAttribute: (name, on) => (on ? root.add(name) : root.delete(name)) }, body: { dataset: { protocol: String(version) } }, getElementById: (id) => elements[id], addEventListener: () => {}, hasFocus: () => true },
    // The pane script (src/webview/bookmarks.js) listens for `familiar:pane`; the stand-in records what the header script announces.
    ResizeObserver: class { constructor(fn) { observers.push(fn); } observe() {} },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    window: {
      addEventListener: (type, fn) => windowListeners.push([type, fn]),
      // True, as the browser answers when no listener took the event over.
      dispatchEvent: (event) => page.events.push([event.type, event.detail === undefined ? null : JSON.parse(JSON.stringify(event.detail))]) > 0,
    },
    acquireVsCodeApi: () => ({
      // Objects made inside the context have another Object prototype: a JSON round trip makes them comparable.
      postMessage: (message) => page.posted.push(JSON.parse(JSON.stringify(message))),
      getState: () => state,
      setState: (next) => { state = JSON.parse(JSON.stringify(next)); page.saved.push(state); },
    }),
  });
  vm.runInContext(SOURCE, context);
  const host = (message) => windowListeners.filter(([type]) => type === 'message').forEach(([, fn]) => fn({ data: message }));
  return { page, root, el: elements, custom, heights, resize: (key, px) => { heights[key] = px; observers[0]([{ target: elements[key], borderBoxSize: [{ blockSize: px }] }]); }, host, get bridge() { return context.window.familiarPanel; }, state: () => state, types: () => page.posted.map((m) => m.type), clear: () => { page.posted.length = 0; } };
}

const INIT = (extra = {}) => ({
  v: V, type: 'init', state: { v: 1, sessionId: '00000000-0000-4000-8000-000000000001', title: 'Docs sweep', bookmarksOpen: false },
  diff: null, controls: { addDir: 'enabled', newChat: 'enabled' }, ...extra,
});

test('the page says ready once, with the version it was built for', () => {
  // After `ready` the page reports whether it has the focus, so the host knows who handles Esc.
  const t = load();
  assert.deepEqual(t.page.posted, [{ v: 1, type: 'ready' }, { v: 1, type: 'panel.focus', focused: true }]);
  assert.deepEqual(load({ version: 7 }).page.posted[0], { v: 7, type: 'ready' });
});

test('init shows the title, the pane state, the pill and the buttons, and remembers the state for a reload; it posts nothing', () => {
  const t = load();
  t.clear();
  t.host(INIT({ state: { ...INIT().state, bookmarksOpen: true }, diff: { added: '+12', removed: '\u22123', aria: 'a', tip: 'tip' } }));
  assert.equal(t.el.title.textContent, 'Docs sweep');
  assert.equal(t.el.panel.getAttribute('aria-label'), 'Docs sweep', 'the region carries the session name (the heading is not drawn)');
  assert.equal(t.el.panel.dataset.pane, 'open');
  assert.equal(t.el.pane.hidden, false);
  assert.equal(t.el.bookmark.getAttribute('aria-pressed'), 'true');
  assert.equal(t.el.bookmark.getAttribute('aria-label'), 'Hide bookmarks');
  assert.equal(t.el.pill.hidden, false);
  assert.deepEqual([t.el['pill-added'].textContent, t.el['pill-removed'].textContent, t.el['pill-removed'].hidden], ['+12', '\u22123', false]);
  assert.equal(t.state().bookmarksOpen, true);
  assert.equal(t.state().title, 'Docs sweep');
  assert.deepEqual(t.page.posted, []);
});

test('messages of another version, another shape or an unknown type are ignored', () => {
  const t = load();
  t.host(INIT());
  t.clear();
  for (const bad of [undefined, null, 'init', 5, [], { v: 2, type: 'title', title: 'x' }, { type: 'title', title: 'x' }, { v: V, type: 'constructor', title: 'x' },
    { v: V, type: '__proto__' }, { v: V, type: 'toString' }, { v: V, type: 'title', title: 5 }, { v: V, type: 'title', title: { a: 1 } }]) t.host(bad);
  assert.equal(t.el.title.textContent, 'Docs sweep', 'unchanged');
  t.host({ v: V, type: 'init', state: 'not an object', diff: null, controls: {} });
  t.host({ v: V, type: 'init', state: { title: 5 }, diff: null, controls: {} });
  assert.equal(t.el.title.textContent, 'Docs sweep');
});

test('a title or tooltip with markup is shown as text and never as markup', () => {
  const t = load();
  const hostile = '<img src=x onerror=alert(1)>';
  t.host(INIT({ state: { ...INIT().state, title: hostile }, diff: { added: hostile, removed: hostile, aria: hostile, tip: hostile } }));
  assert.equal(t.el.title.textContent, hostile);
  assert.equal(t.el['pill-added'].textContent, hostile);
  for (const element of Object.values(t.el)) assert.equal('innerHTML' in element, false, `${element.id} has no innerHTML written`);
});

test('the pill: hidden without a diff, only the added figure when nothing was removed, both figures otherwise', () => {
  const t = load();
  t.host(INIT({ diff: { added: '+4', removed: null, aria: 'a', tip: 't' } }));
  assert.deepEqual([t.el.pill.hidden, t.el['pill-removed'].hidden, t.el['pill-removed'].textContent], [false, true, '']);
  t.host({ v: V, type: 'diff', diff: { added: '+1', removed: '\u22122', aria: 'a', tip: 't' } });
  assert.deepEqual([t.el['pill-added'].textContent, t.el['pill-removed'].textContent, t.el['pill-removed'].hidden], ['+1', '\u22122', false]);
  t.host({ v: V, type: 'diff', diff: null });
  assert.equal(t.el.pill.hidden, true);
});

test('clicks: the pill opens the changes view, and there is no separate edited-files button', () => {
  const t = load();
  t.clear();
  t.el.pill.emit('click');
  assert.deepEqual(t.page.posted, [{ v: 1, type: 'diff.open' }]);
  assert.equal(SOURCE.includes('edited-files'), false);
  assert.equal(SOURCE.includes('changes.files'), false);
});

test('a state message is saved for a reload and shows nothing; one without a title is ignored', () => {
  const t = load();
  t.host(INIT());
  t.clear();
  const next = { ...INIT().state, jobId: 'aa000001', cwd: '/work/docs' };
  t.host({ v: V, type: 'state', state: next });
  assert.deepEqual(t.state(), next);
  assert.equal(t.el.title.textContent, 'Docs sweep');
  t.host({ v: V, type: 'state', state: { v: 1 } });
  t.host({ v: V, type: 'state', state: 'x' });
  assert.deepEqual(t.state(), next);
  assert.deepEqual(t.page.posted, []);
});

test('the page offers the later scripts (history.js, the transcript, the composer) its way to the host: the api, post, remember, the protocol version, ensureIcon (adds the symbol of an icon on first use) placePopover (the one anchor rule of the header popovers), opened (one popover at a time, dismissal) and steady (an open popover keeps still under the pointer), nothing else', () => {
  const t = load();
  assert.equal(typeof t.bridge.post, 'function');
  assert.equal(t.bridge.protocol, 1);
  assert.deepEqual(Object.keys(t.bridge).sort(), ['api', 'ensureIcon', 'opened', 'placePopover', 'post', 'protocol', 'remember', 'steady']);
  assert.equal(typeof t.bridge.ensureIcon, 'function', 'what it does is checked in a real page: test/page/sprite-icons.test.js (adds the symbol once, ignores an unknown name)');
  t.clear();
  t.bridge.post('history.open');
  assert.deepEqual(t.page.posted, [{ v: 1, type: 'history.open' }]);
});

test('the bookmark button toggles the pane, swaps its tooltip, remembers the state and tells the host', () => {
  const t = load();
  t.host(INIT());
  t.clear();
  t.el.bookmark.emit('click');
  assert.deepEqual([t.el.panel.dataset.pane, t.el.pane.hidden, t.el.bookmark.getAttribute('aria-pressed'), t.el.bookmark.title], ['open', false, 'true', 'Hide bookmarks']);
  assert.equal(t.state().bookmarksOpen, true);
  t.el.bookmark.emit('click');
  assert.deepEqual([t.el.panel.dataset.pane, t.el.pane.hidden, t.el.bookmark.getAttribute('aria-pressed'), t.el.bookmark.title], ['closed', true, 'false', 'Bookmarks']);
  assert.deepEqual(t.page.posted, [{ open: true, v: 1, type: 'bookmarks.toggle' }, { open: false, v: 1, type: 'bookmarks.toggle' }]);
});

test('Escape inside the pane closes it and returns focus to the bookmark button; other keys do nothing; the close button does the same', () => {
  const t = load();
  t.host(INIT({ state: { ...INIT().state, bookmarksOpen: true } }));
  t.clear();
  t.el.pane.emit('keydown', { key: 'a' });
  t.el.pane.emit('keydown', { key: 'Enter' });
  assert.equal(t.el.panel.dataset.pane, 'open');
  assert.deepEqual(t.page.posted, []);
  t.el.pane.emit('keydown', { key: 'Escape' });
  assert.equal(t.el.panel.dataset.pane, 'closed');
  assert.equal(t.page.focused, t.el.bookmark);
  assert.deepEqual(t.page.posted, [{ open: false, v: 1, type: 'bookmarks.toggle' }]);
  t.el.bookmark.emit('click');
  t.page.focused = undefined;
  t.el['pane-close'].emit('click');
  assert.equal(t.el.panel.dataset.pane, 'closed');
  assert.equal(t.page.focused, t.el.bookmark);
});

test('New chat does nothing while disabled, says why, and posts once the host enables it', () => {
  const t = load();
  t.clear();
  t.el['new-chat'].emit('click');
  assert.deepEqual(t.page.posted, [], 'disabled from the start');
  t.host({ v: V, type: 'controls', addDir: 'soon', newChat: 'soon' });
  assert.deepEqual([t.el['new-chat'].getAttribute('aria-disabled'), t.el['new-chat'].title], ['true', 'New soon']);
  t.host({ v: V, type: 'controls', addDir: 'enabled', newChat: 'enabled' });
  t.el['new-chat'].emit('click');
  assert.deepEqual(t.types(), ['chat.new']);
  t.host({ v: V, type: 'controls', addDir: 'enabled', newChat: 5 });
  assert.equal(t.el['new-chat'].getAttribute('aria-disabled'), 'true', 'an unknown state disables');
  t.clear();
  t.host({ v: V, type: 'init', state: INIT().state, diff: null, controls: 'not an object' });
  t.el['new-chat'].emit('click');
  assert.deepEqual(t.page.posted, [], 'a bad controls object leaves the buttons as they were: still disabled');
});

test('a title message updates the shown title and the remembered state', () => {
  const t = load();
  t.host(INIT());
  t.host({ v: V, type: 'title', title: 'Renamed' });
  assert.deepEqual([t.el.title.textContent, t.el.panel.getAttribute('aria-label'), t.state().title], ['Renamed', 'Renamed', 'Renamed']);
  assert.equal(t.state().sessionId, '00000000-0000-4000-8000-000000000001', 'the rest of the state stays');
});

test('a state saved before a reload is read back by the script, and init replaces it', () => {
  const t = load({ stored: { v: 1, title: 'old', bookmarksOpen: true } });
  assert.equal(t.state().title, 'old');
  t.host(INIT());
  assert.equal(t.state().title, 'Docs sweep');
  assert.equal(t.state().bookmarksOpen, false);
});

test('the pane announces every open and close to the Bookmarks pane script with a familiar:pane event (init, button, close cross, Escape)', () => {
  const t = load();
  t.host(INIT({ state: { ...INIT().state, bookmarksOpen: true } }));
  assert.deepEqual(t.page.events, [['familiar:pane', { open: true }]], 'a page rebuilt with the pane open asks for its rows');
  t.el.bookmark.emit('click');
  t.el.bookmark.emit('click');
  t.el.pane.emit('keydown', { key: 'Escape' });
  t.el['pane-close'].emit('click');
  assert.deepEqual(t.page.events.map(([, d]) => d.open), [true, false, true, false, false]);
  assert.ok(t.page.events.every(([type]) => type === 'familiar:pane'));
});

test('the floating bars: the measured heights of the header and the dock are the panel\'s custom properties, set at start and on every resize, with one layout event per change', () => {
  const t = load();
  assert.deepEqual(t.custom, { '--familiar-hdr-h': '35px', '--familiar-cmp-h': '70px' });
  assert.deepEqual(t.page.events.filter(([type]) => type === 'familiar:layout'), [], 'the start measure announces nothing');
  t.resize('dock', 118.5);
  assert.equal(t.custom['--familiar-cmp-h'], '118.5px');
  assert.equal(t.page.events.filter(([type]) => type === 'familiar:layout').length, 1);
  t.resize('dock', 118.5);
  assert.equal(t.page.events.filter(([type]) => type === 'familiar:layout').length, 1, 'an unchanged height announces nothing');
  t.resize('header', 40);
  assert.equal(t.custom['--familiar-hdr-h'], '40px');
  assert.equal(t.page.events.filter(([type]) => type === 'familiar:layout').length, 2);
});

test('wide chat: a press asks for the other state; only the host\'s message changes the root, the button and its name', () => {
  const t = load();
  t.clear();
  t.el.wide.emit('click');
  assert.deepEqual(t.page.posted, [{ v: V, type: 'panel.setWide', wide: true }]);
  assert.deepEqual([t.el.wide.getAttribute('aria-pressed'), [...t.root]], ['false', []]);
  t.host({ v: V, type: 'panel.wide', wide: true });
  assert.deepEqual([t.el.wide.getAttribute('aria-pressed'), t.el.wide.getAttribute('aria-label'), t.el.wide.title, [...t.root]], ['true', 'Narrow', 'Narrow', ['data-wide']]);
  t.clear();
  t.el.wide.emit('click');
  assert.deepEqual(t.page.posted, [{ v: V, type: 'panel.setWide', wide: false }]);
  for (const wide of ['false', 0, null, undefined]) t.host({ v: V, type: 'panel.wide', wide });
  assert.deepEqual([...t.root], ['data-wide'], 'only a boolean counts');
  t.host({ v: V, type: 'panel.wide', wide: false });
  assert.deepEqual([t.el.wide.getAttribute('aria-label'), [...t.root]], ['Widen', []]);
});
