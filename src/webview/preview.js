'use strict';
// The script of the preview panel (page of `core/preview-viewer.js`). The host sends `{ type: 'show', id, lang, name, source, file, title }`
// for a block of a reply or a file, again each time the source changes, and `{ type: 'gone' }` when the file is removed. The format is found
// by the chat page's own detect() and drawn by its own renderer (renderers/registry.js): a picture (`data:image/` only) in an <img>, or a
// node the format built from text nodes. Show source and Copy are always there; Copy sends no text (the host holds the source). Wrap (on by
// default) is there on the source view only: a preview always follows the width of the tab.
const { h, markup } = require('./dom');
const { createZoomStage } = require('./zoom-stage');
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
const { svg } = require('../core/panel-icons');

const IMAGE_DATA = /^data:image\//;

const api = acquireVsCodeApi();
const { nonce } = document.currentScript;
const { assets } = document.body.dataset;
const copy = JSON.parse(document.getElementById('dgv-copy').textContent);
const t = (key, vars = {}) => String(copy[key] || '').replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole));
const root = document.getElementById('dgv');

const button = (name, onClick) => {
  const el = h('button', { type: 'button', class: 'dgv-button', text: t(name), title: t(name) });
  el.addEventListener('click', onClick);
  return el;
};

const state = { data: undefined, choice: 'preview', failed: false, drawn: false, seq: 0 };
const stage = h('div', { class: 'dgv-stage', tabindex: '0', role: 'group', 'aria-label': t('prv.stage') });
const pre = h('pre', { class: 'dgv-source wrap', tabindex: '0' });
const colourer = createColourer({ assets, nonce, done: decorateSource });
const level = h('span', { class: 'dgv-level', role: 'status' });
const note = h('div', { class: 'dgv-note', role: 'status' });
const zoom = createZoomStage({ stage, level, format: (n) => t('dgv.level', { n }) });
const zoomOut = button('dgv.zoomOut', zoom.zoomOut);
const zoomIn = button('dgv.zoomIn', zoom.zoomIn);
// The layout of a framed page: desktop or mobile, as a browser's device toggle. The reader's choice holds while the tab is open.
const mobileButton = h('button', { type: 'button', class: 'dgv-button', 'aria-label': t('prv.mobile'), title: t('prv.mobile'), hidden: true });
markup(mobileButton, svg('device-mobile'));
mobileButton.addEventListener('click', () => {
  state.device = state.device === 'mobile' ? 'desktop' : 'mobile';
  state.frame.setDevice(state.device);
  zoom.relayout();
  apply();
});
const zoomGroup = h('div', { class: 'dgv-group' }, zoomOut, level, zoomIn, button('dgv.fit', zoom.fit), button('prv.actual', zoom.actual), mobileButton);
const toggle = button('render.showSource', () => {
  state.choice = view() === 'source' ? 'preview' : 'source';
  state.asked = state.choice === 'preview';
  state.failed = false;
  apply();
  if (state.choice === 'preview' && !state.drawn) draw(false);
});
const edit = button('prv.edit', () => api.postMessage({ type: 'edit' }));
const wrapButton = button('code.wrap', () => wrapButton.setAttribute('aria-pressed', String(pre.classList.toggle('wrap'))));
wrapButton.setAttribute('aria-pressed', 'true');
const copyButton = button('render.copy', () => copySource());
copyButton.dataset.act = 'render-copy';
const bar = h('div', { class: 'dgv-bar' },
  zoomGroup,
  h('div', { class: 'dgv-group' }, edit, wrapButton, toggle, copyButton));
root.append(bar, note, stage, pre);

// The bar's Copy sends no text (the host holds the source); a button inside a drawn notebook sends its own. Each answer is shown on its button.
const copier = createCopier({ t, clip: (text) => api.postMessage({ type: 'clip', text }) });
const copySource = () => copier.request(copyButton, () => api.postMessage({ type: 'copy' }));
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

function apply() {
  const source = view() === 'source';
  const unhidden = stage.hidden && !source;
  stage.hidden = source;
  pre.hidden = !source;
  wrapButton.hidden = !source;
  let preview = state.kind === 'json' ? 'prv.showTree' : 'render.showPreview';
  if (state.later && !state.drawn) preview = state.later;
  toggle.textContent = t(source ? preview : 'render.showSource');
  // Zoom is for pictures and framed pages only.
  zoomGroup.hidden = source || !state.drawn || !zoom.isZoomable();
  mobileButton.hidden = !state.frame;
  mobileButton.setAttribute('aria-pressed', String(state.device === 'mobile'));
  let named = state.frame ? 'prv.framed' : 'prv.content';
  if (zoom.isPicture()) named = 'prv.stage';
  stage.setAttribute('aria-label', t(named));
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
  const { lang, name, source } = state.data;
  const found = formatFor({ lang, name, head: source });
  state.kind = found && found.kind;
  if (!found || !found.format.preview || found.format.trust === 'never') {
    fail(new Error(t('prv.sourceOnly')));
    return;
  }
  const { preview } = found.format;
  if (!state.drawn) note.textContent = t('render.drawing');
  env.queue.run(async () => {
    if (mine !== state.seq) return undefined;
    const result = await preview.render(source, { width: stage.clientWidth || window.innerWidth, kind: found.kind, env });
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
  }).catch((error) => {
    if (mine === state.seq) fail(error);
  });
}

/** A new or changed source from the host. The same block or file keeps the reader's view and zoom. */
function show(msg) {
  const data = { id: String(msg.id), lang: String(msg.lang || ''), name: String(msg.name || ''), source: String(msg.source), file: typeof msg.file === 'string' ? msg.file : '', title: String(msg.title || '') };
  const before = state.data;
  const same = Boolean(before) && before.id === data.id;
  state.data = data;
  edit.hidden = !data.file;
  // The session is kept too: a restored preview closes when that session was deleted meanwhile.
  api.setState({ ...(data.file ? { file: data.file } : { lang: data.lang, source: data.source, title: data.title }), session: data.session });
  if (same && before.source === data.source && before.lang === data.lang && !note.dataset.gone) return;
  delete note.dataset.gone;
  const found = formatFor({ lang: data.lang, name: data.name, head: data.source });
  state.kind = found && found.kind;
  // A drawing that would hold the page waits for the reader's button, here as in the chat (renderers/shell.js `onDemand`).
  const { onDemand, strings = {} } = (found && found.format.preview) || {};
  state.later = onDemand && onDemand(data.source) ? strings.draw : undefined;
  showSource();
  if (!same) state.asked = false;
  const wait = Boolean(state.later) && !state.asked;
  if (!same) {
    state.choice = wait ? 'source' : 'preview';
    state.drawn = false;
    state.frame = undefined;
    zoom.clear();
    note.textContent = '';
  }
  state.failed = false;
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
  else if (msg.type === 'clipped') copier.done(msg.ok);
  else if (msg.type === 'gone') {
    note.textContent = t('prv.gone');
    note.dataset.gone = '1';
  } else formats.message(msg);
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
