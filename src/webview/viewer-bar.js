'use strict';
// The tool bar of the viewer tab, one for every kind of content, in one row at any width: where the entry stands at the left (previous,
// "3 / 17", next, show in chat), zoom in the middle (out, the percentage, which is also actual size, in, fit), and what is done with the
// content at the right (layout, wrap, source, copy, open in editor). Every button is an icon with its name as title and accessible name.
// What does not fit goes behind "⋯", from the right end; it never makes a second row. `update(model)` shows what the content on show has;
// the page decides, the bar only draws. O(buttons) per update.
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');

/** The icon button `icon`, named `name`. */
function iconButton(icon, name, onClick, extra = '') {
  const el = h('button', { type: 'button', class: `dgv-button dgv-icon${extra ? ` ${extra}` : ''}` });
  markup(el, svg(icon));
  setName(el, name);
  if (onClick) el.addEventListener('click', onClick);
  return el;
}

function setName(button, name) {
  button.title = name;
  button.setAttribute('aria-label', name);
}

/**
 * `on`: `previous, next, message, zoomOut, actual, zoomIn, fit, mobile, desktop, wrap, source, copy, edit`. `signal` (optional) ends the
 * bar's observer. Returns `{ element, copy, update(model), level(percent), close() }`; `model` is `{ nav: { at, count, message } | null,
 * zoom, device, wrap, source: 'source' | 'preview' | undefined, sourceName, copy, edit }`, where `device` is the layout of a framed page,
 * `wrap` whether the source wraps (undefined: no Wrap) and `source` what the source button shows next.
 */
function createViewerBar({ t, on, signal }) {
  const previous = iconButton('chevron-right', t('prv.prev'), () => { if (previous.getAttribute('aria-disabled') !== 'true') on.previous(); }, 'dgv-mirror');
  const next = iconButton('chevron-right', t('prv.next'), () => { if (next.getAttribute('aria-disabled') !== 'true') on.next(); });
  const seen = h('span', { 'aria-hidden': 'true' });
  const said = h('span', { class: 'sr-only' });
  const counter = h('span', { class: 'dgv-counter', role: 'status' }, seen, said);
  const message = iconButton('message-log', t('prv.message'), on.message);
  const zoomOut = iconButton('dash', t('dgv.zoomOut'), on.zoomOut);
  const level = h('button', { type: 'button', class: 'dgv-button dgv-icon dgv-level' });
  level.addEventListener('click', on.actual);
  const levelSaid = h('span', { class: 'sr-only', role: 'status' });
  const zoomIn = iconButton('add', t('dgv.zoomIn'), on.zoomIn);
  const fit = iconButton('fit', t('dgv.fit'), on.fit);
  const mobile = iconButton('device-mobile', t('prv.mobile'), on.mobile);
  const desktop = iconButton('device-desktop', t('prv.desktop'), on.desktop);
  const wrap = iconButton('wrap', t('code.wrap'), on.wrap);
  const source = iconButton('code', t('render.showSource'), on.source);
  const copy = iconButton('copy', t('render.copy'), on.copy);
  copy.dataset.act = 'render-copy';
  const edit = iconButton('go-to-file', t('prv.edit'), on.edit);

  const actions = [mobile, desktop, wrap, source, copy, edit];
  // What goes behind "⋯" goes in these pieces: the two layouts are one choice and stay side by side.
  const pieces = [[mobile, desktop], [wrap], [source], [copy], [edit]];
  const more = iconButton('ellipsis', t('prv.more'), () => open(menu.hidden));
  more.setAttribute('aria-expanded', 'false');
  const menu = h('div', { class: 'dgv-menu', role: 'group', 'aria-label': t('prv.more'), hidden: true });
  const where = h('div', { class: 'dgv-group' }, previous, counter, next, message);
  const zooming = h('div', { class: 'dgv-group' }, zoomOut, level, zoomIn, fit, levelSaid);
  const doing = h('div', { class: 'dgv-group dgv-actions' }, ...actions, more);
  const element = h('div', { class: 'dgv-bar dgv-tools' }, where, zooming, doing, menu);

  function open(on) {
    menu.hidden = !on;
    more.setAttribute('aria-expanded', String(on));
  }

  /** Move the last actions behind "⋯" until the row fits. */
  function fitRow() {
    // The focused button keeps its focus when it moves.
    const focused = document.activeElement;
    for (const button of actions) more.before(button);
    more.hidden = true;
    for (let k = pieces.length - 1; k >= 0 && element.scrollWidth > element.clientWidth; k -= 1) {
      if (pieces[k].every((button) => button.hidden)) continue;
      more.hidden = false;
      menu.prepend(...pieces[k]);
    }
    if (more.hidden) open(false);
    if (focused && focused !== document.activeElement && element.contains(focused) && !focused.closest('[hidden]')) focused.focus();
  }

  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || menu.hidden) return;
    event.stopPropagation();
    open(false);
    more.focus();
  });
  document.addEventListener('click', (event) => {
    if (!menu.hidden && !more.contains(event.target) && !menu.contains(event.target)) open(false);
  }, { signal });
  if (typeof ResizeObserver === 'function') {
    const sizes = new ResizeObserver(fitRow);
    sizes.observe(element);
    if (signal) signal.addEventListener('abort', () => sizes.disconnect(), { once: true });
  }

  function place(nav) {
    const many = Boolean(nav) && nav.count > 1;
    for (const node of [previous, counter, next]) node.hidden = !many;
    message.hidden = !(nav && nav.message);
    where.hidden = !many && message.hidden;
    if (!many) return;
    seen.textContent = t('prv.counter', { n: nav.at, count: nav.count });
    said.textContent = t('prv.counterName', { n: nav.at, count: nav.count });
    previous.setAttribute('aria-disabled', String(nav.at <= 1));
    next.setAttribute('aria-disabled', String(nav.at >= nav.count));
  }

  return {
    element,
    copy,
    update(model) {
      place(model.nav);
      zooming.hidden = !model.zoom;
      for (const button of [mobile, desktop]) button.hidden = !model.device;
      mobile.setAttribute('aria-pressed', String(model.device === 'mobile'));
      desktop.setAttribute('aria-pressed', String(model.device === 'desktop'));
      wrap.hidden = model.wrap === undefined;
      wrap.setAttribute('aria-pressed', String(Boolean(model.wrap)));
      source.hidden = !model.source;
      if (model.source && source.dataset.shows !== model.source) {
        source.dataset.shows = model.source;
        markup(source, svg(model.source === 'source' ? 'code' : 'eye'));
      }
      if (model.source) setName(source, model.sourceName);
      copy.hidden = !model.copy;
      edit.hidden = !model.edit;
      fitRow();
    },
    /** The zoom on show, or undefined for none. */
    level(percent) {
      const text = percent === undefined ? '' : t('dgv.level', { n: percent });
      if (level.textContent === text) return;
      level.textContent = text;
      levelSaid.textContent = text;
      setName(level, t('prv.zoomLevel', { n: percent === undefined ? 100 : percent }));
    },
  };
}

module.exports = { createViewerBar };
