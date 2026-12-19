'use strict';
// Readers and keys for the rendered VS Code workbench (DOM of the window under test, over DevTools). Each reader returns
// plain data so a test asserts on what a user sees: pane titles, tree rows, notices, the quick input list.
const { waitFor } = require('./wait');

const WINDOW = { width: 1600, height: 1200 };
const KEY_CODES = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, F1: 112 };

/** Gives the window a size that fits every Familiar section at once, so no row is virtualised away. */
async function prepare(cdp) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { ...WINDOW, deviceScaleFactor: 1, mobile: false });
}

// A section whose `when` clause is false is not in the DOM. A lone section keeps its (hidden) header, so the header
// elements of the sidebar are the sections that are on: their titles and rows are read whether the header is drawn or not.

/** Titles of the sections of the sidebar that are on, in order. */
function paneTitles(cdp) {
  return cdp.evaluate(() => [...document.querySelectorAll('.part.sidebar .pane-header')]
    .map((h) => (h.querySelector('.title') || h).innerText.split('\n')[0].trim()));
}

/** Opens the section titled `title` when it is collapsed (a collapsed section draws no rows), by clicking its header. */
async function openPane(cdp, title) {
  const point = await cdp.evaluate((wanted) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
      .find((h) => (h.querySelector('.title') || h).innerText.split('\n')[0].trim() === wanted);
    if (!header || header.getAttribute('aria-expanded') === 'true') return null;
    const box = (header.querySelector('.title') || header).getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  }, title);
  if (point) await cdp.click(point.x, point.y);
}

/**
 * The rows of the tree under the section titled `title`, each `{ level, text, label, expanded }` (`text` is the row as drawn,
 * whitespace collapsed; `label` is what a screen reader says); `null` when no such section is on.
 */
function paneRows(cdp, title) {
  return cdp.evaluate((wanted) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
      .find((h) => (h.querySelector('.title') || h).innerText.split('\n')[0].trim() === wanted);
    if (!header) return null;
    return [...header.closest('.pane').querySelectorAll('.monaco-list-row')].map((row) => ({
      level: Number(row.getAttribute('aria-level') || 1),
      text: row.innerText.replace(/\s+/g, ' ').trim(),
      label: row.getAttribute('aria-label') || '',
      expanded: row.getAttribute('aria-expanded'),
    }));
  }, title);
}

/**
 * Where the row of section `title` whose text includes `text` is drawn: the centre of the row, or of its twistie when `twistie`
 * is set; `null` when there is no such row.
 */
function rowPoint(cdp, title, text, twistie) {
  return cdp.evaluate((wanted, needle, wantTwistie) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
      .find((h) => (h.querySelector('.title') || h).innerText.split('\n')[0].trim() === wanted);
    if (!header) return null;
    const row = [...header.closest('.pane').querySelectorAll('.monaco-list-row')].find((r) => r.innerText.replace(/\s+/g, ' ').includes(needle));
    if (!row) return null;
    const box = (wantTwistie ? row.querySelector('.monaco-tl-twistie') || row : row).getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  }, title, text, Boolean(twistie));
}

/** Clicks the row of section `title` whose text includes `text` (a single click runs the row's default action); false when absent. */
async function clickRow(cdp, title, text, { twistie = false } = {}) {
  const point = await rowPoint(cdp, title, text, twistie);
  if (!point) return false;
  await cdp.click(point.x, point.y);
  return true;
}

/**
 * Opens the folder row of section `title` whose text includes `text` when it is closed (a version may draw groups closed or
 * open), and waits until its sessions are drawn.
 */
async function expandRow(cdp, title, text) {
  const isRow = (r) => r.text.includes(text) && r.expanded !== null;
  const rows = await waitFor(`the folder row "${text}" in ${title}`, async () => {
    const found = await paneRows(cdp, title);
    return found && found.some(isRow) ? found : undefined;
  });
  if (rows.find(isRow).expanded !== 'true') await clickRow(cdp, title, text, { twistie: true });
  await waitFor(`"${text}" open in ${title}, with its sessions drawn`, async () => {
    const now = (await paneRows(cdp, title)) || [];
    const at = now.findIndex(isRow);
    return at >= 0 && now[at].expanded === 'true' && now[at + 1] !== undefined && now[at + 1].level > now[at].level;
  });
}

/** The notices currently shown as toasts. */
function toasts(cdp) {
  return cdp.evaluate(() => [...document.querySelectorAll('.notifications-toasts .notification-toast')]
    .map((t) => t.innerText.replace(/\s+/g, ' ').trim()));
}

/**
 * The notices currently shown as toasts that contain `text`, each `{ text, buttons: [{ label, primary }] }` with the buttons in
 * the order they are drawn (VS Code draws the first one as the primary button and the others as secondary ones).
 */
function notices(cdp, text = '') {
  return cdp.evaluate((needle) => [...document.querySelectorAll('.notifications-toasts .notification-toast')]
    .map((t) => ({
      text: (t.querySelector('.notification-list-item-message') || t).innerText.replace(/\s+/g, ' ').trim(),
      buttons: [...t.querySelectorAll('.notification-list-item-buttons-container .monaco-button')]
        .map((b) => ({ label: b.innerText.trim(), primary: !b.classList.contains('secondary') })),
    }))
    .filter((n) => n.text.includes(needle)), text);
}

/**
 * Presses the button labelled `label` of the toast that contains `text`; false when there is no such button. The button is
 * activated in the page (its own click handler), not with the mouse: toasts stack and slide, so a point read a moment ago can
 * belong to another toast by the time the mouse arrives.
 */
function clickNoticeButton(cdp, text, label) {
  return cdp.evaluate((needle, wanted) => {
    const toast = [...document.querySelectorAll('.notifications-toasts .notification-toast')]
      .find((t) => (t.querySelector('.notification-list-item-message') || t).innerText.replace(/\s+/g, ' ').includes(needle));
    const button = toast && [...toast.querySelectorAll('.notification-list-item-buttons-container .monaco-button')].find((b) => b.innerText.trim() === wanted);
    if (!button) return false;
    button.click();
    return true;
  }, text, label);
}

/** The entries of the open quick input (command palette or quick pick), as drawn. */
function quickRows(cdp) {
  return cdp.evaluate(() => {
    const widget = document.querySelector('.quick-input-widget');
    if (!widget || widget.offsetParent === null) return [];
    return [...widget.querySelectorAll('.quick-input-list .monaco-list-row')].map((r) => r.innerText.replace(/\s+/g, ' ').trim());
  });
}

/** The placeholder of the open quick input's text box (the question a quick pick asks), '' when none is open. */
function quickPlaceholder(cdp) {
  return cdp.evaluate(() => {
    const input = document.querySelector('.quick-input-widget .quick-input-box input');
    return input && input.offsetParent !== null ? input.placeholder || '' : '';
  });
}

/** True when the input of the open quick input or input box has the keyboard focus. */
function quickInputFocused(cdp) {
  return cdp.evaluate(() => Boolean(document.activeElement && document.activeElement.matches('.quick-input-box input')));
}

/** Presses `key` (`Enter`, `Escape`, `ArrowDown`, `ArrowUp`, `F1`) in the focused element. */
function press(cdp, key) {
  return cdp.press(key, KEY_CODES[key]);
}

module.exports = { prepare, paneTitles, openPane, paneRows, clickRow, expandRow, notices, clickNoticeButton, toasts, quickRows, quickPlaceholder, quickInputFocused, press };
