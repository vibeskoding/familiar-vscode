'use strict';
// Familiar chat panel, webview side: the queue of messages Familiar holds while the session works (host side: send-queue.js). Each message is
// its own dashed item right above the box, right-aligned, with the word "Queued" at rest and, on hover or focus, three icon buttons: remove,
// edit and send now. Edit opens a small modal popup with the text; the text never moves into the box. Remove asks nothing and offers Undo for a
// few seconds. The page keeps no queue of its own: it draws the host's `queue.items` message and sends back the id of the item and the action.
// Every string reaches the page as text. Bundled with the transcript page, which owns the copy table (an unknown key gives nothing, never the key).
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { createModal } = require('./modal');
const { lineNodes } = require('./own-words');

const UNDO_MS = 5000;
const IMAGE_TOKEN = /\[Image #(\d+)\]/g;
const ACTIONS = Object.freeze([
  { act: 'remove', icon: 'queue-trash', label: 'queue.remove' },
  { act: 'edit', icon: 'queue-pencil', label: 'queue.edit' },
  { act: 'sendNow', icon: 'queue-send', label: 'queue.sendNow' },
]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The items of a `queue.items` message cleaned, or undefined when it does not fit. O(items). */
function cleanItems(msg) {
  if (!Array.isArray(msg.items)) return undefined;
  return msg.items.filter((i) => isObject(i) && typeof i.id === 'string' && typeof i.text === 'string')
    .map((i) => ({ id: i.id, text: i.text, unconfirmed: i.unconfirmed === true, unsent: i.unsent === true, files: Array.isArray(i.files) ? i.files.filter((f) => isObject(f) && typeof f.name === 'string').map((f) => ({ kind: f.kind === 'image' ? 'image' : 'file', name: f.name })) : [] }));
}

/** `{ onItems(msg), settle(ids), refresh(), count() }`; `lookup` is the page's copy lookup, `ready()` says the strings have arrived. */
function mountQueue({ panel, t: lookup, ready = () => true, onChange = () => {} }) {
  const root = document.getElementById('panel');
  const list = document.getElementById('cmp-queue-items');
  if (!root || !list || !panel) return undefined;
  const { post } = panel;
  const t = (key, vars) => {
    const text = lookup(key, vars);
    return text === key ? '' : text;
  };

  let items = [];
  let toast;
  let toastTimer;
  let editing;
  let dialog;
  /** An edit that was open when the page was dropped (a hidden tab): opened again once its item is here. */
  let unsaved = (panel.api?.getState() || {}).queueDraft;
  /** The host has sent its items at least once: before that an empty list says nothing about the edited one. */
  let received = false;

  const keepEdit = (draft) => panel.remember?.({ queueDraft: draft });

  /** The text of an item with its picture tokens as words: "Image 1", never `[Image #1]`. */
  const named = (text) => text.replace(IMAGE_TOKEN, (whole, n) => t('queue.image', { n }));

  const buttons = (item) => [...item.querySelectorAll('.qi-btn')];

  function focusAt(item, index) {
    const all = buttons(item);
    if (all.length) all[(index + all.length) % all.length].focus();
  }

  function onKey(event) {
    const item = event.currentTarget;
    const all = buttons(item);
    const at = all.indexOf(document.activeElement);
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const step = event.key === 'ArrowRight' ? 1 : -1;
      focusAt(item, at < 0 ? (step > 0 ? 0 : -1) : at + step);
    } else if (event.key === 'Home' && at >= 0) {
      event.preventDefault();
      focusAt(item, 0);
    } else if (event.key === 'End' && at >= 0) {
      event.preventDefault();
      focusAt(item, -1);
    } else if (event.key === 'Escape' && at >= 0) {
      event.preventDefault();
      item.focus();
    } else if (event.key === 'Delete' && at < 0) {
      event.preventDefault();
      act('remove', item.dataset.id);
    }
  }

  function buildItem(entry) {
    const words = named(entry.text);
    const text = words.replace(/\s*\n\s*/g, ' ').trim();
    // Waits for the reader: its fate is unknown, or it was never typed and must not go by itself.
    const mark = entry.unconfirmed ? 'queue.unconfirmed' : entry.unsent ? 'queue.unsent' : undefined;
    const node = h('div', { class: 'qi', role: 'listitem', 'data-id': entry.id, tabindex: '0', 'aria-label': mark ? `${text}, ${t(mark)}` : text, title: mark ? `${t(`${mark}.tip`)}\n${entry.text}` : entry.text });
    const state = h('span', { class: `qi-state${mark ? ' qi-warn' : ''}`, text: t(mark || 'queue.state') });
    const group = h('div', { class: 'qi-actions', role: 'group', 'aria-label': t('queue.actions') }, state,
      h('div', { class: 'qi-tools' }, ACTIONS.map(({ act: name, icon, label }) => {
        const button = h('button', { type: 'button', class: `qi-btn qi-${name}`, 'data-act': name, tabindex: '-1', 'aria-label': t(label), title: t(label) });
        markup(button, svg(icon));
        return button;
      })));
    node.append(h('span', { class: 'qi-text' }, lineNodes(words)), group);
    node.addEventListener('keydown', onKey);
    return node;
  }

  /** Draw the items again, keeping the focus on the same item and button. O(items). */
  function render() {
    if (!ready()) return;
    const active = document.activeElement;
    const focused = active && list.contains(active) ? { id: (active.closest('.qi') || {}).dataset?.id, button: active.dataset ? active.dataset.act : undefined } : undefined;
    const onToast = toast && toast.contains(active) ? active : undefined;
    list.replaceChildren(...items.map(buildItem));
    if (toast) list.append(toast);
    list.hidden = items.length === 0 && !toast;
    // The toast is moved to the end, which drops the focus of its button.
    if (onToast) onToast.focus();
    if (focused && focused.id) {
      const node = [...list.children].find((c) => c.dataset && c.dataset.id === focused.id);
      const button = node && focused.button ? node.querySelector(`[data-act="${focused.button}"]`) : undefined;
      (button || node || document.getElementById('cmp-text')).focus();
    }
    if (editing && !items.some((i) => i.id === editing)) closeEditor();
    reopen();
    onChange();
  }

  // ---------- the Removed toast with Undo ----------

  function clearToast() {
    if (toastTimer !== undefined) clearTimeout(toastTimer);
    toastTimer = undefined;
    const focused = toast && toast.contains(document.activeElement);
    if (toast) toast.remove();
    toast = undefined;
    list.hidden = items.length === 0;
    if (focused) document.getElementById('cmp-text')?.focus();
  }

  function showToast(id) {
    clearToast();
    const undo = h('button', { type: 'button', class: 'qi-undo', text: t('queue.undo') });
    undo.addEventListener('click', () => {
      post('queue.undo', { id });
      clearToast();
      document.getElementById('cmp-text')?.focus();
    });
    toast = h('div', { class: 'qi-toast', role: 'status' }, h('span', { text: t('queue.removed') }), h('span', { 'aria-hidden': 'true', text: '·' }), undo);
    list.append(toast);
    list.hidden = false;
    toastTimer = setTimeout(clearToast, UNDO_MS);
  }

  // ---------- the edit dialog ----------

  function buildDialog() {
    const title = h('h2', { class: 'agt-title', id: 'qi-title', text: t('queue.edit.title') });
    const close = h('button', { type: 'button', class: 'icon-button agt-close', 'aria-label': t('queue.edit.cancel'), title: t('queue.edit.cancel') });
    close.append(markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg('close')));
    const label = h('label', { class: 'qi-label', for: 'qi-field', text: t('queue.edit.label') });
    const field = h('textarea', { class: 'qi-field', id: 'qi-field', rows: '6', spellcheck: 'false' });
    const files = h('div', { class: 'qi-files', role: 'list', 'aria-label': t('queue.edit.files'), hidden: true });
    const save = h('button', { type: 'button', class: 'dgs-btn dgs-rec qi-save', text: t('queue.edit.save') });
    const cancel = h('button', { type: 'button', class: 'dgs-btn qi-cancel', text: t('queue.edit.cancel') });
    const body = h('div', { class: 'agt-scroll qi-body' }, label, field, files);
    const box = h('div', { class: 'ui-dialog agt-dialog qi-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'qi-title', tabindex: '-1' }, h('div', { class: 'agt-head' }, title, close), body, h('div', { class: 'ui-foot' }, cancel, save));
    const layer = h('div', { class: 'agt-layer qi-layer', hidden: true }, box);
    root.append(layer);
    const modal = createModal({ root, layer, dialog: box, fallback: () => document.getElementById('cmp-text'), onHide: () => { editing = undefined; keepEdit(undefined); } });
    const submit = () => {
      if (editing === undefined) return;
      post('queue.edit', { id: editing, text: field.value });
      modal.hide();
    };
    save.addEventListener('click', submit);
    cancel.addEventListener('click', () => modal.hide());
    close.addEventListener('click', () => modal.hide());
    field.addEventListener('input', () => { keepEdit({ id: editing, text: field.value }); save.disabled = field.value.trim().length === 0 && files.children.length === 0; });
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        if (!save.disabled) submit();
      }
    });
    return { modal, field, files, save };
  }

  function openEditor(entry, text = entry.text) {
    if (!dialog) dialog = buildDialog();
    editing = entry.id;
    keepEdit({ id: entry.id, text });
    dialog.field.value = text;
    dialog.files.replaceChildren(...entry.files.map((f) => h('span', { class: 'qi-file', role: 'listitem', text: f.name })));
    dialog.files.hidden = entry.files.length === 0;
    dialog.save.disabled = text.trim().length === 0 && entry.files.length === 0;
    dialog.modal.show();
    dialog.field.focus();
    dialog.field.setSelectionRange(dialog.field.value.length, dialog.field.value.length);
  }

  function reopen() {
    if (!unsaved || !received) return;
    const { id, text } = unsaved;
    unsaved = undefined;
    const entry = items.find((i) => i.id === id);
    if (entry && typeof text === 'string') openEditor(entry, text);
    else keepEdit(undefined);
  }

  function closeEditor() {
    if (dialog && dialog.modal.isOpen()) dialog.modal.hide();
    editing = undefined;
  }

  // ---------- actions ----------

  function act(name, id) {
    const entry = items.find((i) => i.id === id);
    if (!entry) return;
    if (name === 'remove') {
      post('queue.remove', { id });
      showToast(id);
    } else if (name === 'edit') openEditor(entry);
    else if (name === 'sendNow') post('queue.sendNow', { id });
  }

  list.addEventListener('click', (event) => {
    const button = event.target.closest('.qi-btn');
    if (!button || !list.contains(button)) return;
    act(button.dataset.act, button.closest('.qi').dataset.id);
  });

  return {
    onItems(msg) {
      const next = cleanItems(msg);
      if (!next) return;
      items = next;
      received = true;
      render();
    },
    /** The transcript now shows these messages: their rows go. O(items). */
    settle(ids) {
      if (!items.some((i) => ids.includes(i.id))) return;
      items = items.filter((i) => !ids.includes(i.id));
      render();
    },
    /** The strings arrived after the items did: draw them now. */
    refresh: render,
    count: () => items.length,
  };
}

module.exports = { mountQueue, cleanItems, UNDO_MS };
