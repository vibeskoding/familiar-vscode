'use strict';
// The view of a slash command (panel-commands.js): a title, one plain note, rows and buttons, all sent by the host as text. A row or button
// with an action posts its number back and closes the view; the host owns what it does. One dialog, the panel's modal rules (modal.js).
const { h, markup } = require('./dom');
const { createModal } = require('./modal');
const { svg } = require('../core/panel-icons');

const isAction = (value) => Number.isInteger(value);

/** `{ show(msg) }` for the host's `command.view`. O(rows) per show. */
function mountCommandView({ root, post, t }) {
  let dialog;
  let seq = 0;

  function build() {
    const title = h('h2', { class: 'agt-title', id: 'cv-title' });
    const close = h('button', { type: 'button', class: 'icon-button agt-close', 'aria-label': t('rew.close'), title: t('rew.close') });
    close.append(markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg('close')));
    const body = h('div', { class: 'agt-scroll qi-body' });
    const box = h('div', { class: 'agt-dialog qi-dialog cv-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'cv-title', tabindex: '-1' }, h('div', { class: 'agt-head' }, title, close), body);
    const layer = h('div', { class: 'agt-layer cv-layer', hidden: true }, box);
    root.append(layer);
    const modal = createModal({ root, layer, dialog: box, fallback: () => document.getElementById('cmp-text') });
    close.addEventListener('click', () => modal.hide());
    return { modal, title, body, box };
  }

  const run = (id) => () => {
    dialog.modal.hide();
    post('command.act', { seq, id });
  };

  function rowOf({ label, hint, value, action }) {
    const parts = [
      h('span', { class: 'cv-main' }, h('span', { class: 'cv-label', text: String(label) }), hint ? h('span', { class: 'cv-hint', text: String(hint) }) : null),
      value === undefined ? null : h('span', { class: 'cv-value', text: String(value) }),
    ];
    if (!isAction(action)) return h('li', { class: 'cv-row' }, ...parts);
    const button = h('button', { type: 'button', class: 'cv-row cv-pick' }, ...parts);
    button.addEventListener('click', run(action));
    return h('li', {}, button);
  }

  const sectionOf = ({ heading, rows }) => h('section', {}, heading ? h('h3', { class: 'cv-heading', text: String(heading) }) : null, h('ul', { class: 'cv-rows' }, rows.map(rowOf)));

  const buttonOf = ({ label, primary, action }) => {
    const node = h('button', { type: 'button', class: `dgs-btn${primary ? ' dgs-rec' : ''}`, text: String(label) });
    if (isAction(action)) node.addEventListener('click', run(action));
    return node;
  };

  return {
    show(msg) {
      dialog = dialog || build();
      seq = msg.seq;
      dialog.title.textContent = msg.title;
      const note = msg.note ? h('p', { class: 'rw-note', text: msg.note }) : null;
      const buttons = msg.buttons.length ? h('div', { class: 'qi-buttons cv-buttons' }, msg.buttons.map(buttonOf)) : null;
      dialog.body.replaceChildren(...[note, ...msg.sections.map(sectionOf), buttons].filter(Boolean));
      dialog.modal.show();
      dialog.box.focus();
    },
  };
}

module.exports = { mountCommandView };
