'use strict';
// The session menu (the three dots at the end of the header) and the Manage Directory dialog. The markup is the host's
// (panel-html.js); this script opens and closes it, switches items off with the reason, and posts the item's name. It never
// waits for the host: the menu opens at once with the last known state and the host's answer updates it.
const { createModal } = require('./modal');
const { isMac } = require('../core/link-gesture');

const TOAST_MS = 1500;

/** Why each `controls` field switches an item off: the value of the field to the name of the reason (the `data-off-*` attributes of the menu). */
const REASONS = Object.freeze({
  session: { none: 'session' },
  dismiss: { notBackground: 'notbackground' },
  terminal: { off: 'terminal', none: 'elsewhere' },
  move: { none: 'elsewhere' },
  addDir: { noLive: 'nolive', soon: 'soon' },
  compact: { none: 'compact' },
  fork: { none: 'fork', untrusted: 'untrusted', outside: 'outside', busy: 'forking' },
});

/** The default binding of `familiar.panel.terminal` as `aria-keyshortcuts` names it, per platform. */
const TERMINAL_SHORTCUT = Object.freeze({ mac: 'Meta+Shift+T', other: 'Control+Shift+T' });

/** Wire the menu inside `root` (the panel element; `post(type, payload)` talks to the host). Does nothing when the page has no menu. */
function mountSessionMenu({ root, post, protocol }) {
  const byId = (id) => root.querySelector(`#${id}`);
  const button = byId('session-menu-button');
  const menu = byId('session-menu');
  if (!button || !menu) return;
  const toast = byId('smn-toast');
  const layer = byId('dirs-layer');
  const dialog = byId('dirs-dialog');
  const list = byId('dirs-list');
  const add = byId('dirs-add');
  const terminal = byId('dirs-terminal');
  const items = [...menu.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')];
  const shortcut = menu.querySelector('.smn-key');
  const platform = isMac(navigator.platform) ? 'mac' : 'other';
  if (shortcut) shortcut.textContent = shortcut.dataset[platform];
  let controls = {};
  let toastTimer;

  const off = (node) => node.getAttribute('aria-disabled') === 'true';

  function reasonOf(gate) {
    const name = gate && REASONS[gate][controls[gate]];
    return name ? menu.getAttribute(`data-off-${name}`) : '';
  }

  function gate(node, field) {
    const reason = reasonOf(field);
    node.setAttribute('aria-disabled', String(Boolean(reason)));
    node.title = reason;
  }

  function showControls(next) {
    controls = { ...controls, ...next };
    for (const item of items) gate(item, item.dataset.gate);
    gate(add, 'addDir');
    gate(terminal, 'terminal');
    showShortcut();
  }

  /** The key does its VS Code job while Open in Terminal is off, so the item names none then. */
  function showShortcut() {
    if (!shortcut) return;
    const item = shortcut.parentElement;
    shortcut.hidden = controls.terminal === 'off';
    if (shortcut.hidden) item.removeAttribute('aria-keyshortcuts');
    else item.setAttribute('aria-keyshortcuts', TERMINAL_SHORTCUT[platform]);
  }

  // An item the host switched off altogether (Report Issue with reporting off) is hidden and not part of the keyboard order.
  const shown = () => items.filter((item) => !item.hidden);
  const focusItem = (at) => {
    const list = shown();
    list[(at + list.length) % list.length].focus();
  };

  function close(focusButton) {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    if (focusButton) button.focus();
  }

  function onOutside(event) {
    if (!menu.contains(event.target) && !button.contains(event.target)) close(false);
  }

  const popup = { isOpen: () => !menu.hidden, close: () => close(false), contains: (node) => menu.contains(node) || button.contains(node) };

  function open(at) {
    window.familiarPanel.opened(popup);
    menu.hidden = false;
    window.familiarPanel.placePopover(menu, button, 'content');
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    post('menu.open');
    focusItem(at);
  }

  function choose(item) {
    if (off(item)) return;
    const name = item.dataset.item;
    const { choice } = item.dataset;
    close(true);
    // Pressing the width the chat has takes it back to normal.
    if (choice) post('panel.setWidth', { width: item.getAttribute('aria-checked') === 'true' ? 'normal' : choice });
    else if (name === 'addDir') post('addDir.pick');
    else if (name === 'manageDir') showDirs();
    // Report Issue is the page's own: the dialog opens on the click itself (report-dialog.js).
    else if (name === 'report') return;
    else post('menu.run', { item: name });
  }

  button.addEventListener('click', () => (menu.hidden ? open(0) : close(true)));
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    open(event.key === 'ArrowUp' ? -1 : 0);
  });
  menu.addEventListener('keydown', (event) => {
    const at = shown().indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      focusItem(to);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') close(false);
  });
  for (const item of items) item.addEventListener('click', () => choose(item));

  const modal = createModal({ root, layer, dialog, fallback: () => button, onHide: () => post('dirs.close') });

  /** One directory on one line: the short path (the whole one in the tooltip) and a small badge that says where it comes from. */
  function row(path, { short, badge, tip } = {}) {
    const node = document.createElement('li');
    node.className = 'ui-row dirs-row';
    const name = document.createElement('span');
    name.className = 'dirs-path';
    name.textContent = short || path;
    name.title = tip ? `${path}\n${tip}` : path;
    node.append(name);
    if (badge) {
      const label = document.createElement('span');
      label.className = 'dirs-note';
      label.textContent = badge;
      label.title = tip || '';
      node.append(label);
    }
    return node;
  }

  function fill(msg) {
    if (!modal.isOpen() || !Array.isArray(msg.rows)) return;
    const primary = msg.primary ? [row(String(msg.primary), { short: msg.primaryShort, badge: dialog.dataset.primary, tip: dialog.dataset.primaryTip })] : [];
    const added = msg.rows.map((r) => row(String(r.path), { short: r.short, badge: r.source === 'settings' ? dialog.dataset.settings : dialog.dataset.session }));
    const none = added.length ? [] : [row(dialog.dataset.none)];
    list.replaceChildren(...primary, ...added, ...none);
  }

  function showDirs() {
    close(false);
    list.replaceChildren(row(dialog.dataset.loading));
    modal.show();
    dialog.focus();
    post('dirs.open');
  }

  byId('dirs-close').addEventListener('click', () => modal.hide());
  add.addEventListener('click', () => {
    if (!off(add)) post('addDir.pick');
  });
  terminal.addEventListener('click', () => {
    if (!off(terminal)) post('menu.run', { item: 'terminal' });
  });

  const handlers = {
    init: (msg) => msg.controls && showControls(msg.controls),
    controls: showControls,
    dirs: fill,
    'dirs.show': showDirs,
    'menu.copied': () => {
      toast.textContent = toast.dataset.copied;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { toast.textContent = ''; }, TOAST_MS);
    },
  };
  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (msg && typeof msg === 'object' && msg.v === protocol && Object.prototype.hasOwnProperty.call(handlers, msg.type)) handlers[msg.type](msg);
  });
}

module.exports = { mountSessionMenu };
