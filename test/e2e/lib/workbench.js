'use strict';
// Readers and keys for the rendered VS Code workbench (DOM of the window under test, over DevTools). Each reader returns
// plain data so a test asserts on what a user sees: pane titles, tree rows, notices, the quick input list.
const WINDOW = { width: 1600, height: 1200 };
const KEY_CODES = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38 };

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

/**
 * The rows of the tree under the section titled `title`, each `{ level, text, expanded }` (`text` is the row as drawn,
 * whitespace collapsed); `null` when no such section is on.
 */
function paneRows(cdp, title) {
  return cdp.evaluate((wanted) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
      .find((h) => (h.querySelector('.title') || h).innerText.split('\n')[0].trim() === wanted);
    if (!header) return null;
    return [...header.closest('.pane').querySelectorAll('.monaco-list-row')].map((row) => ({
      level: Number(row.getAttribute('aria-level') || 1),
      text: row.innerText.replace(/\s+/g, ' ').trim(),
      expanded: row.getAttribute('aria-expanded'),
    }));
  }, title);
}

/** The notices currently shown as toasts. */
function toasts(cdp) {
  return cdp.evaluate(() => [...document.querySelectorAll('.notifications-toasts .notification-toast')]
    .map((t) => t.innerText.replace(/\s+/g, ' ').trim()));
}

/** The entries of the open quick input (command palette or quick pick), as drawn. */
function quickRows(cdp) {
  return cdp.evaluate(() => {
    const widget = document.querySelector('.quick-input-widget');
    if (!widget || widget.offsetParent === null) return [];
    return [...widget.querySelectorAll('.quick-input-list .monaco-list-row')].map((r) => r.innerText.replace(/\s+/g, ' ').trim());
  });
}

/** True when the input of the open quick input or input box has the keyboard focus. */
function quickInputFocused(cdp) {
  return cdp.evaluate(() => Boolean(document.activeElement && document.activeElement.matches('.quick-input-box input')));
}

/** Presses `key` (`Enter`, `Escape`, `ArrowDown`, `ArrowUp`) in the focused element. */
function press(cdp, key) {
  return cdp.press(key, KEY_CODES[key]);
}

module.exports = { prepare, paneTitles, paneRows, toasts, quickRows, quickInputFocused, press };
