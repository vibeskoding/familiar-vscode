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

// Section titles are read with `textContent`, not `innerText`: VS Code 1.94 draws them in upper case through CSS
// (`text-transform`), and `innerText` returns the transformed text (`PROJECTS`), `textContent` the title as written.
// A section whose `when` clause is false is not in the DOM. A lone section keeps its (hidden) header, so the header
// elements of the sidebar are the sections that are on: their titles and rows are read whether the header is drawn or not.

/** Titles of the sections of the sidebar that are on, in order. */
function paneTitles(cdp) {
  return cdp.evaluate(() => [...document.querySelectorAll('.part.sidebar .pane-header')]
    .map((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim()));
}

/** Opens the section titled `title` when it is collapsed (a collapsed section draws no rows), by clicking its header. */
async function openPane(cdp, title) {
  const point = await cdp.evaluate((wanted) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
      .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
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
      .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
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
      .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
    if (!header) return null;
    const row = [...header.closest('.pane').querySelectorAll('.monaco-list-row')].find((r) => r.innerText.replace(/\s+/g, ' ').includes(needle));
    if (!row) return null;
    const box = (wantTwistie ? row.querySelector('.monaco-tl-twistie') || row : row).getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  }, title, text, Boolean(twistie));
}

/**
 * Remembers the row of section `title` whose text includes `text` and, with `label`, its inline button of that name, in the page, so that
 * `trackedRowReplaced` can tell whether the view has replaced the row or the button since (a MutationObserver sees the removal even when
 * the same element is put back later). A redraw can keep the row element and still rebuild the button bar inside it, which drops a click
 * on the button (traced in the renderer log of a failing window: no command was executed). One target is tracked at a time. False when
 * there is no such row.
 */
function trackRow(cdp, title, text, label) {
  return cdp.evaluate((wanted, needle, name) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
      .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
    const row = header && [...header.closest('.pane').querySelectorAll('.monaco-list-row')].find((r) => r.innerText.replace(/\s+/g, ' ').includes(needle));
    if (!row) return false;
    if (window.familiarRowTrack) window.familiarRowTrack.observer.disconnect();
    const button = name ? [...row.querySelectorAll('.actions .action-label')].find((a) => (a.getAttribute('aria-label') || a.getAttribute('title')) === name) : undefined;
    const track = { row, button, replaced: false };
    const gone = (node) => node === row || (node.contains && node.contains(row)) || (button && (node === button || (node.contains && node.contains(button))));
    track.observer = new MutationObserver((records) => {
      for (const record of records) for (const node of record.removedNodes) if (gone(node)) track.replaced = true;
    });
    track.observer.observe(document.querySelector('.part.sidebar'), { childList: true, subtree: true });
    window.familiarRowTrack = track;
    return true;
  }, title, text, label);
}

/** True when the row (or button) remembered by `trackRow` has been removed from the page since (or is not in it); undefined when none is tracked. */
function trackedRowReplaced(cdp) {
  return cdp.evaluate(() => {
    const track = window.familiarRowTrack;
    return track ? track.replaced || !track.row.isConnected || Boolean(track.button && !track.button.isConnected) : undefined;
  });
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

/** Moves the mouse over the row of section `title` whose text includes `text`, as a user does to reveal its inline buttons; false when there is no such row. */
async function hoverRow(cdp, title, text) {
  const point = await rowPoint(cdp, title, text, false);
  if (!point) return false;
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  return true;
}

/** True while the mouse is over the row of section `title` whose text includes `text` (the page has applied its hover state, which is what shows the buttons). */
function rowHovered(cdp, title, text) {
  return cdp.evaluate((wanted, needle) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
      .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
    const row = header && [...header.closest('.pane').querySelectorAll('.monaco-list-row')].find((r) => r.innerText.replace(/\s+/g, ' ').includes(needle));
    return Boolean(row && row.matches(':hover'));
  }, title, text);
}

/**
 * The inline buttons the row of section `title` whose text includes `text` draws right now (a user sees them while the mouse is
 * over the row, or the row has the focus), in drawn order, each `{ label, x, y }`: the accessible name of the button and the
 * centre of its icon, and `hit` (a click at that point reaches it). `null` when there is no such row. A button that is in the page but hidden is not listed.
 */
function rowActions(cdp, title, text) {
  return cdp.evaluate((wanted, needle) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
      .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
    if (!header) return null;
    const row = [...header.closest('.pane').querySelectorAll('.monaco-list-row')].find((r) => r.innerText.replace(/\s+/g, ' ').includes(needle));
    if (!row) return null;
    return [...row.querySelectorAll('.actions .action-label')]
      .map((a) => ({ a, box: a.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && box.height > 0)
      .map(({ a, box }) => {
        const x = Math.round(box.left + box.width / 2);
        const y = Math.round(box.top + box.height / 2);
        // `hit`: the button is the element at its own centre, so a mouse click there presses it (nothing covers it, it is not moving).
        return { label: a.getAttribute('aria-label') || a.getAttribute('title') || '', x, y, hit: a.contains(document.elementFromPoint(x, y)) };
      });
  }, title, text);
}

/**
 * What the page shows around the inline button `label` of the row of section `title` whose text includes `text`, as plain data for a
 * failure message: whether the button is there, drawn, disabled, and what is at its centre; the focus of the document; the toasts;
 * the quick input. Read-only.
 */
function actionDiagnostics(cdp, title, text, label) {
  return cdp.evaluate((wanted, needle, name) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
      .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
    const row = header && [...header.closest('.pane').querySelectorAll('.monaco-list-row')].find((r) => r.innerText.replace(/\s+/g, ' ').includes(needle));
    const button = row && [...row.querySelectorAll('.actions .action-label')].find((a) => (a.getAttribute('aria-label') || a.getAttribute('title')) === name);
    const box = button && button.getBoundingClientRect();
    const at = box && document.elementFromPoint(Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2));
    const quick = document.querySelector('.quick-input-widget .quick-input-box input');
    return {
      row: Boolean(row), rowClass: row ? row.className : '', rowHovered: Boolean(row && row.matches(':hover')),
      button: Boolean(button), buttonClass: button ? button.className : '', itemClass: button && button.parentElement ? button.parentElement.className : '',
      drawn: Boolean(box && box.width > 0 && box.height > 0), hit: Boolean(button && at && button.contains(at)),
      documentFocused: document.hasFocus(), active: document.activeElement ? `${document.activeElement.tagName}.${String(document.activeElement.className).slice(0, 60)}` : '',
      toasts: [...document.querySelectorAll('.notifications-toasts .notification-toast')].map((t) => t.innerText.replace(/\s+/g, ' ').slice(0, 80)),
      quickInput: quick && quick.offsetParent !== null ? quick.placeholder : '',
    };
  }, title, text, label);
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

/** The text in the box of the open quick input or input box, '' when none is open. */
function quickValue(cdp) {
  return cdp.evaluate(() => {
    const input = document.querySelector('.quick-input-widget .quick-input-box input');
    return input && input.offsetParent !== null ? input.value : '';
  });
}

/** Moves the mouse to a point over the editor area, away from every row and button of the sidebar, so no row keeps a hover from an earlier test. */
function parkMouse(cdp) {
  return cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(WINDOW.width * 0.6), y: Math.round(WINDOW.height * 0.5) });
}

/** True when the input of the open quick input or input box has the keyboard focus. */
function quickInputFocused(cdp) {
  return cdp.evaluate(() => Boolean(document.activeElement && document.activeElement.matches('.quick-input-box input')));
}

/** What has the keyboard focus, as `TAG.class`, for a failure message. */
function activeElementOf(cdp) {
  return cdp.evaluate(() => (document.activeElement ? `${document.activeElement.tagName}.${String(document.activeElement.className).slice(0, 80)}` : 'nothing'));
}

/** Presses `key` (`Enter`, `Escape`, `ArrowDown`, `ArrowUp`, `F1`) in the focused element. */
function press(cdp, key) {
  return cdp.press(key, KEY_CODES[key]);
}

module.exports = { prepare, paneTitles, openPane, paneRows, rowPoint, trackRow, trackedRowReplaced, actionDiagnostics, clickRow, expandRow, hoverRow, rowHovered, rowActions, notices, clickNoticeButton, toasts, quickRows, quickPlaceholder, quickValue, parkMouse, quickInputFocused, activeElementOf, press };
