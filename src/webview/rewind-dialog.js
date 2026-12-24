'use strict';
// The confirmation of a rewind (panel-rewind.js): the message, what leaves, what can be restored, then the choice goes to the host, which
// drives the CLI's own dialog. A refusal or a failure stays in the dialog with its reason and "Open in Terminal"; nothing is silent.
const { h, markup } = require('./dom');
const { createModal } = require('./modal');
const { svg } = require('../core/panel-icons');

/** The message is shown up to this many characters. */
const QUOTE_CHARS = 300;
const CHOICES = Object.freeze([['conversation', false], ['both', true], ['code', true]]);

/** `{ ask(msg), result(msg) }` for the host's `transcript.rewindAsk` and `transcript.rewindResult`. `announce(text)` speaks a success. */
function mountRewind({ root, post, t, announce }) {
  let dialog;
  let asked;

  // The command views' frame (command-view.js): a title row with the rewind glyph, the content, the buttons in a footer.
  function build() {
    const title = h('h2', { class: 'cv-title', id: 'rw-title' }, h('span', { class: 'cv-name', text: t('rew.title') }));
    const close = h('button', { type: 'button', class: 'icon-button agt-close cv-close', 'aria-label': t('rew.close'), title: t('rew.close') });
    close.append(markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg('close')));
    const tile = markup(h('span', { class: 'cv-tile', 'aria-hidden': 'true', 'data-hue': 'blue' }), svg('cv-rewind'));
    const body = h('div', { class: 'agt-scroll cv-body rw-body' });
    const foot = h('div', { class: 'cv-foot', hidden: true });
    const box = h('div', { class: 'agt-dialog qi-dialog cv-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'rw-title', tabindex: '-1' },
      h('div', { class: 'cv-head' }, tile, h('div', { class: 'cv-titles' }, title), close), body, foot);
    const layer = h('div', { class: 'agt-layer rw-layer', hidden: true }, box);
    root.append(layer);
    const modal = createModal({ root, layer, dialog: box, fallback: () => document.getElementById('cmp-text'), onHide: () => { asked = undefined; } });
    close.addEventListener('click', () => modal.hide());
    return { modal, body, box, foot };
  }

  const button = (key, extra, run) => {
    const node = h('button', { type: 'button', class: `dgs-btn${extra}`, text: t(key) });
    node.addEventListener('click', run);
    return node;
  };
  /** The footer holds `nodes`, the buttons of the step shown. */
  const buttons = (...nodes) => {
    dialog.foot.replaceChildren(...nodes);
    dialog.foot.hidden = false;
  };
  const quoteOf = (text) => h('blockquote', { class: 'rw-quote', text: text.length > QUOTE_CHARS ? `${text.slice(0, QUOTE_CHARS)}…` : text });

  /** The reason, and the way out: the CLI's own dialog in the terminal. */
  function refused(result) {
    const terminal = button('rew.terminal', ' dgs-rec', () => {
      post('composer.terminal');
      dialog.modal.hide();
    });
    dialog.body.replaceChildren(quoteOf(asked.text), h('p', { class: 'rw-note rw-alert', role: 'alert', text: t(`rew.${result}`) }));
    buttons(button('rew.close', '', () => dialog.modal.hide()), terminal);
    terminal.focus();
  }

  const laterText = (later) => {
    if (later > 1) return t('rew.later', { n: later });
    return t(later === 1 ? 'rew.later.one' : 'rew.later.none');
  };

  function form() {
    const { epoch, item, later, edits, text } = asked;
    const radio = ([value, needsEdits]) => {
      const off = needsEdits && !edits;
      const input = h('input', { type: 'radio', name: 'rw-choice', value, checked: value === 'conversation', disabled: off });
      return h('label', { class: `rw-choice${off ? ' off' : ''}` }, input, h('span', { class: 'rw-choice-text', text: t(`rew.${value}`) }));
    };
    const choices = h('fieldset', { class: 'rw-choices' }, h('legend', { class: 'rw-legend', text: t('rew.choice') }), CHOICES.map(radio));
    const note = h('p', { class: 'rw-note', text: t(edits ? 'rew.code.note' : 'rew.code.none') });
    const cancel = button('rew.cancel', '', () => dialog.modal.hide());
    const confirm = button('rew.confirm', ' dgs-rec', () => {
      const { value } = choices.querySelector('input:checked');
      confirm.disabled = true;
      cancel.disabled = true;
      choices.disabled = true;
      note.setAttribute('role', 'status');
      note.textContent = t('rew.running');
      dialog.box.focus();
      post('transcript.rewindRun', { epoch, item, choice: value });
    });
    dialog.body.replaceChildren(h('p', { class: 'rw-note rw-lead', text: t('rew.message') }), quoteOf(text),
      h('p', { class: 'rw-note', text: laterText(later) }), choices, note);
    buttons(cancel, confirm);
    cancel.focus();
  }

  return {
    ask(msg) {
      dialog = dialog || build();
      asked = msg;
      dialog.modal.show();
      if (msg.ready) form();
      else refused(msg.reason);
    },
    result(msg) {
      if (msg.result === 'done') announce(t('rew.done'));
      if (!asked || msg.item !== asked.item) return;
      if (msg.result === 'done') dialog.modal.hide();
      else refused(msg.result);
    },
  };
}

module.exports = { mountRewind };
