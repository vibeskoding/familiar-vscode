'use strict';
// The full view of a preview that has no panel of its own: a copy of the drawing in a modal over the chat panel (Esc, the backdrop or
// the close button end it; focus returns to the opener). One layer per page, made on first use.
const { h, markup } = require('../dom');
const { createModal } = require('../modal');
const { svg } = require('../../core/panel-icons');

function createFullView({ t, root = () => document.getElementById('panel') || document.body }) {
  let parts;

  const build = () => {
    const close = h('button', { type: 'button', class: 'icon-button rnd-close', 'aria-label': t('render.close'), title: t('render.close') });
    markup(close, svg('close'));
    const body = h('div', { class: 'rnd-full', tabindex: '0' });
    const dialog = h('div', { class: 'rnd-dialog', role: 'dialog', 'aria-modal': 'true', tabindex: '-1' }, close, body);
    const layer = h('div', { class: 'rnd-layer', hidden: true }, dialog);
    const host = root();
    host.append(layer);
    const modal = createModal({ root: host, layer, dialog, onHide: () => body.replaceChildren() });
    close.addEventListener('click', modal.hide);
    return { body, dialog, modal, close };
  };

  /** Show `node` (not a live one: pass a clone) under the accessible name `label`. */
  function open(node, label) {
    parts = parts || build();
    parts.dialog.setAttribute('aria-label', label);
    parts.body.replaceChildren(node);
    parts.modal.show();
    parts.close.focus();
  }

  return { open };
}

module.exports = { createFullView };
