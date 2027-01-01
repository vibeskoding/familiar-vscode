'use strict';
// The script of the viewer tab (page of `core/preview-viewer.js`). The host sends `{ type: 'show', id, lang, name, source, file, title, url,
// state, nav, note }` for what is on show (a block of a reply, a file or a picture), again each time it changes, `{ type: 'nav', nav }` when
// its place in the list changes, `{ type: 'note', text }` and `{ type: 'gone' }` when a file is removed. The format is found by the chat
// page's own detect() and drawn by its own renderer (renderers/registry.js): a picture (`data:image/` only) in an <img>, or a node the format
// built from text nodes. One tool bar for all of them (viewer-bar.js). The buttons send no text (the host holds the source). Left and Right
// step through the list when the content does not take them; Escape closes a tab that was opened from a chat.
const { h } = require('./dom');
const { createZoomStage } = require('./zoom-stage');
const { createViewerBar } = require('./viewer-bar');
const { formatFor, createPage } = require('./renderers/registry');
const { createQueue } = require('./renderers/queue');
const { createFullView } = require('./renderers/full-view');
const { errorLine } = require('./renderers/shell');
const { loadScript } = require('./assets');
const { createColourer } = require('./colour');
const { prepareSource, decorateSource, numberLines, sourceWord } = require('./source-view');
const { createCopier } = require('./copy-feedback');
const { createLinkCopy } = require('./link-copy');
const { createCopyMenu } = require('./copy-menu');
const { createBlockCopy } = require('./block-copy');
const { createCodeBlocks } = require('./code-block');
const { createRenderer } = require('./markdown');
const { deviceFor } = require('./renderers/html/frame');

const IMAGE_DATA = /^data:image\//;

const api = acquireVsCodeApi();
const { nonce } = document.currentScript;
const { assets } = document.body.dataset;
const copy = JSON.parse(document.getElementById('dgv-copy').textContent);
const t = (key, vars = {}) => String(copy[key] || '').replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole));
const root = document.getElementById('dgv');

const state = { data: undefined, nav: null, choice: 'preview', failed: false, drawn: false, seq: 0, wrap: true };
const stage = h('div', { class: 'dgv-stage', tabindex: '0', role: 'group', 'aria-label': t('prv.content') });
const pre = h('pre', { class: 'dgv-source wrap', tabindex: '0' });
const colourer = createColourer({ assets, nonce, done: decorateSource });
const note = h('div', { class: 'dgv-note', role: 'status' });
const hint = h('div', { class: 'dgv-hint', role: 'status' });
const step = (by) => {
  const { nav } = state;
  if (nav && nav.count > 1 && (by < 0 ? nav.at > 1 : nav.at < nav.count)) api.postMessage({ type: 'step', by });
};

/** The layout of a framed page: desktop or mobile, as a browser's device toggle. The reader's choice holds while the tab is open. */
function layout(device) {
  if (!state.frame) return;
  state.device = device;
  state.frame.setDevice(device);
  zoom.relayout();
  apply();
}

const bar = createViewerBar({
  t,
  on: {
    previous: () => step(-1),
    next: () => step(1),
    message: () => api.postMessage({ type: 'message' }),
    zoomOut: () => zoom.zoomOut(),
    actual: () => zoom.actual(),
    zoomIn: () => zoom.zoomIn(),
    fit: () => zoom.fit(),
    mobile: () => layout('mobile'),
    desktop: () => layout('desktop'),
    wrap: () => {
      state.wrap = pre.classList.toggle('wrap');
      apply();
    },
    source: () => {
      state.choice = view() === 'source' ? 'preview' : 'source';
      state.asked = state.choice === 'preview';
      state.failed = false;
      apply();
      if (state.choice === 'preview' && !state.drawn) draw(false);
    },
    copy: () => copySource(),
    edit: () => api.postMessage({ type: 'edit' }),
  },
});
const zoom = createZoomStage({ stage, onLevel: (percent) => bar.level(percent) });
root.append(bar.element, hint, note, stage, pre);

// The bar's Copy sends no text (the host holds the source); a button inside a drawn notebook sends its own. Each answer is shown on its button.
const copier = createCopier({ t, clip: (text) => api.postMessage({ type: 'clip', text }) });
const copySource = () => copier.request(bar.copy, () => api.postMessage({ type: 'copy' }));
createLinkCopy({ t, copier, root }).listen(new AbortController().signal);

const env = {
  t,
  assets,
  nonce,
  post: (type, payload = {}) => api.postMessage({ type, ...payload }),
  // The stage scrolls its content itself: a node that grows (Show all) keeps the reader's place.
  resized: () => zoom.resized(),
  colour: (code, word) => colourer.colour(code, word),
  // Credentials are hidden until asked for, in the tree and in the source.
  mask: true,
  copySource,
  queue: createQueue(),
  loadAsset: (file) => loadScript(`${assets}/${file}`, nonce),
};
env.fullView = createFullView(env);
// The delegated actions and host messages of the formats, so a drawn node's own buttons work here as in the chat.
const formats = createPage(env);
// The Markdown cells of a notebook hold the chat's code blocks, tables and document cards: their buttons work here as in the chat.
// The renderer is made when a copy first needs it.
let renderer;
const blockCopy = createBlockCopy({ t, copier, menu: createCopyMenu(), renderMarkdown: (source) => (renderer ||= createRenderer(t))(source) });
const actions = { ...formats.actions, ...blockCopy.actions };
createCodeBlocks({ post: env.post, t }).listen(new AbortController().signal);

const view = () => (state.failed ? 'source' : state.choice);
/** True for content that is not text drawn by a format: a picture of its own, or a state that stands in for one. */
const plain = () => Boolean(state.data && (state.data.url || state.data.state));

/** What the source button shows next, or nothing where there is no source. */
function sourceButton() {
  if (!state.data || plain()) return {};
  if (view() !== 'source') return { source: 'source', sourceName: t('render.showSource') };
  let preview = state.kind === 'json' ? 'prv.showTree' : 'render.showPreview';
  if (state.later && !state.drawn) preview = state.later;
  return { source: 'preview', sourceName: t(preview) };
}

function apply() {
  const source = view() === 'source' && !plain();
  const unhidden = stage.hidden && !source;
  stage.hidden = source;
  pre.hidden = !source;
  const shown = !source && state.drawn;
  bar.update({
    nav: state.nav,
    // Zoom is for pictures and framed pages only.
    zoom: shown && zoom.isZoomable(),
    device: shown && state.frame ? state.device : undefined,
    wrap: source ? state.wrap : undefined,
    ...sourceButton(),
    copy: Boolean(state.data) && !plain(),
    edit: Boolean(state.data && state.data.file),
  });
  let named = state.frame ? 'prv.framed' : 'prv.content';
  if (zoom.isPicture()) named = 'prv.stage';
  stage.setAttribute('aria-label', state.data && state.data.title ? `${state.data.title}. ${t(named)}` : t(named));
  // A stage that was hidden had no size to fit to; a visible one keeps the reader's place.
  if (unhidden) zoom.refresh();
}

/** The source view of the content on show: numbered, coloured, credentials hidden. */
function showSource() {
  const { lang, name, source } = state.data;
  const code = h('code', {});
  prepareSource(code, source, { reveal: t('prv.reveal') });
  colourer.clear();
  pre.replaceChildren(code);
  colourer.colour(code, sourceWord(state.kind, lang, name));
}

/** The drawing as an element and, for a picture, its natural size. */
async function toContent(result, spec) {
  if (result.frame) return { element: result.node, framed: result.frame };
  if (result.url === undefined) {
    // Terminal output is text of its own: numbered like a source view.
    if (result.node.matches('pre')) numberLines(result.node);
    return { element: h('div', { class: 'prv-node' }, result.node) };
  }
  if (!IMAGE_DATA.test(result.url)) throw new Error('a preview address must be image data');
  const element = h('img', { alt: state.data.title, draggable: 'false', src: result.url });
  let size = spec.size && spec.size(result.url);
  if (!size) {
    await element.decode();
    size = { width: element.naturalWidth, height: element.naturalHeight };
  }
  return { element, size };
}

function fail(error) {
  if (plain()) {
    state.drawn = false;
    zoom.clear();
    note.textContent = t('prv.imageGone');
    apply();
    return;
  }
  state.failed = true;
  state.drawn = false;
  state.frame = undefined;
  zoom.clear();
  note.textContent = t('render.error', { message: errorLine(error) });
  apply();
}

/** Draw the source on show; an answer that arrives after a newer source is dropped. `keep` holds the reader's zoom (a live update). */
function draw(keep) {
  state.seq += 1;
  const mine = state.seq;
  const { lang, name, source, url } = state.data;
  const found = url ? undefined : formatFor({ lang, name, head: source });
  state.kind = found && found.kind;
  // A picture is shown as it is; everything else is drawn by its format.
  const preview = url ? { render: () => ({ url }) } : found && found.format.preview;
  if (!preview || (found && found.format.trust === 'never')) {
    fail(new Error(t('prv.sourceOnly')));
    return;
  }
  if (!state.drawn) note.textContent = t('render.drawing');
  env.queue.run(async () => {
    if (mine !== state.seq) return undefined;
    const result = await preview.render(source, { width: stage.clientWidth || window.innerWidth, kind: found && found.kind, env });
    return mine === state.seq ? { content: await toContent(result, preview), themed: preview.themed } : undefined;
  }).then((done) => {
    if (!done || mine !== state.seq) return;
    state.failed = false;
    state.drawn = true;
    state.themed = done.themed;
    note.textContent = '';
    const { element, size, framed } = done.content;
    state.frame = framed;
    if (framed) framed.setDevice((state.device ||= deviceFor(window.innerWidth)));
    zoom.show(element, size, { keep, framed });
    apply();
    // A picture takes the keys at once: zoom, and Left and Right to its neighbours.
    if (zoom.isPicture() && document.activeElement === document.body) stage.focus({ preventScroll: true });
  }).catch((error) => {
    if (mine === state.seq) fail(error);
  });
}

/** The states that wait for the reader's button, and what each says. */
const HELD = { ask: 'prv.outside', linked: 'prv.linked', secret: 'prv.secret' };

/** A state in place of content: gone, not drawable, or waiting for the reader's button. */
function stand(data) {
  state.seq += 1;
  state.drawn = false;
  state.frame = undefined;
  zoom.clear();
  pre.replaceChildren();
  const words = data.state === 'unreadable' ? 'prv.unreadable' : HELD[data.state];
  const text = words ? t(words, { name: data.name }) : data.name ? t('prv.missing', { name: data.name }) : t('prv.imageGone');
  const box = h('div', { class: 'prv-node prv-state' }, h('p', { text }));
  if (HELD[data.state]) {
    const allow = h('button', { type: 'button', class: 'dgv-button', text: t('prv.reveal') });
    allow.addEventListener('click', () => api.postMessage({ type: 'allow' }));
    box.append(allow);
  }
  stage.replaceChildren(box);
  apply();
}

/** What a restored tab gives back: a file or a block. A picture that only the chat holds, and a state, are not brought back. */
function saved(data) {
  if (data.file) return { file: data.file, session: data.session };
  return plain() ? {} : { lang: data.lang, source: data.source, title: data.title, session: data.session };
}

/** A new or changed content from the host. The same block or file keeps the reader's view and zoom; another one starts at fit. */
function show(msg) {
  const text = (key) => (typeof msg[key] === 'string' ? msg[key] : '');
  const data = { id: String(msg.id), lang: text('lang'), name: text('name'), source: String(msg.source), file: text('file'), title: text('title'), url: text('url'), state: text('state'), session: msg.session };
  const before = state.data;
  const same = Boolean(before) && before.id === data.id && before.state === data.state;
  state.data = data;
  state.nav = msg.nav || null;
  hint.textContent = text('note');
  api.setState(saved(data));
  if (same && before.source === data.source && before.url === data.url && before.lang === data.lang && !note.dataset.gone) {
    apply();
    return;
  }
  delete note.dataset.gone;
  if (!same) {
    state.asked = false;
    state.choice = 'preview';
    state.drawn = false;
    state.frame = undefined;
    zoom.clear();
    note.textContent = '';
  }
  state.failed = false;
  if (data.state) {
    stand(data);
    return;
  }
  const found = data.url ? undefined : formatFor({ lang: data.lang, name: data.name, head: data.source });
  state.kind = found && found.kind;
  // A drawing that would hold the page waits for the reader's button, here as in the chat (renderers/shell.js `onDemand`).
  const { onDemand, strings = {} } = (found && found.format.preview) || {};
  state.later = onDemand && onDemand(data.source) ? strings.draw : undefined;
  if (data.url) pre.replaceChildren();
  else showSource();
  const wait = Boolean(state.later) && !state.asked;
  if (!wait) {
    apply();
    draw(same);
    return;
  }
  // A drawn source that grew too large to redraw by itself goes back to its text.
  state.seq += 1;
  state.choice = 'source';
  state.drawn = false;
  zoom.clear();
  note.textContent = '';
  apply();
}

window.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === 'show') show(msg);
  else if (msg.type === 'nav') {
    state.nav = msg.nav || null;
    apply();
  } else if (msg.type === 'note') hint.textContent = String(msg.text || '');
  else if (msg.type === 'clipped') copier.done(msg.ok);
  else if (msg.type === 'gone') {
    note.textContent = t('prv.gone');
    note.dataset.gone = '1';
  } else formats.message(msg);
});

/** True when `node` or a box around it scrolls sideways: Left and Right pan it. */
function pans(node) {
  for (let box = node; box && box !== root; box = box.parentElement) {
    if (box.scrollWidth > box.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(box).overflowX)) return true;
  }
  return false;
}

/** Controls that use the arrows themselves. */
const ARROW_USERS = 'input, textarea, select, [contenteditable], [role="tree"], [role="grid"], [role="tablist"]';

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (document.querySelector('dialog[open]')) return;
  const { target } = event;
  const taken = target.closest && target.closest(ARROW_USERS);
  if (event.key === 'Escape') api.postMessage({ type: 'close' });
  else if (taken) return;
  else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !pans(target)) step(event.key === 'ArrowLeft' ? -1 : 1);
  else if ((event.key === 'PageUp' || event.key === 'PageDown') && zoom.isPicture()) step(event.key === 'PageUp' ? -1 : 1);
  else return;
  event.preventDefault();
});

stage.addEventListener('click', (event) => {
  const target = event.target.closest && event.target.closest('[data-act]');
  if (!target) return;
  const action = actions[target.dataset.act];
  if (action) action(target, event);
});

// A colour theme change redraws the formats that paint the theme into their drawing.
new MutationObserver(() => {
  formats.themeChanged();
  if (state.data && state.themed && state.drawn) draw(true);
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });

apply();
api.postMessage({ type: 'ready' });
