'use strict';
// A short fingerprint of what a tree view shows and of what its commands read from a row. A view fires `onDidChangeTreeData` only when
// the fingerprint changed: VS Code rebuilds every row on a fire, and a click that lands during the rebuild loses the row it was
// aimed at (the command then runs without its argument: an inline Delete opens the "Session" picker).
const crypto = require('crypto');

/** The fields of a session row that a command reads from the row it was given: its identity, process and state. */
const SESSION_FIELDS = ['kind', 'id', 'sessionId', 'pid', 'startKey', 'startedAt', 'cwd', 'name', 'state', 'status', 'waitingFor', 'inPanel', 'inOtherWindow', 'endState', 'rewoundTo'];
const SEPARATOR = '\u0000';

/** The text of a label, description or tooltip, whether a string, a `{ label }` or a MarkdownString (`value`). */
function textOf(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  return String(value.label !== undefined ? value.label : (value.value !== undefined ? value.value : ''));
}

/** A theme icon as `id/colour id`, any other icon (a light and dark pair of files) by its JSON. */
function iconOf(icon) {
  if (!icon) return '';
  if (typeof icon.id === 'string') return `${icon.id}/${icon.color ? icon.color.id : ''}`;
  try {
    return JSON.stringify(icon);
  } catch {
    return '?';
  }
}

const sessionOf = (s) => SESSION_FIELDS.map((k) => String(s[k])).join(',');

/** What a row's command reads besides what it shows: its session, or the folder and the sessions a batch action applies to. */
function dataOf(item) {
  const parts = [];
  if (item.session) parts.push(sessionOf(item.session));
  if (item.folder) {
    const { section, path, key, label, unknown, sessions = [] } = item.folder;
    parts.push([section, path, key, label, unknown].map(String).join(','), ...sessions.map(sessionOf));
  }
  return parts.join(';');
}

/**
 * The fingerprint (SHA-1 hex) of `items` and every row below them, collapsed or not: id, label, description (it holds the
 * relative age), collapsible state, icon and colour, context value, tooltip, accessible name, and the command data of the row.
 * A row whose display did not change keeps the fingerprint, so a poll that changes nothing fires nothing; an age that
 * moves to the next minute, a state change or a new row changes it.
 * O(total text of the rows) time, O(depth) space: one walk, no comparison of two trees.
 */
function renderSignature(items) {
  const hash = crypto.createHash('sha1');
  const walk = (list) => {
    for (const item of list) {
      const a11y = item.accessibilityInformation;
      hash.update([item.id, textOf(item.label), textOf(item.description), item.collapsibleState, iconOf(item.iconPath), item.contextValue,
        textOf(item.tooltip), a11y ? a11y.label : '', dataOf(item)].map(String).join(SEPARATOR));
      hash.update('\u0001');
      const below = typeof item.children === 'function' ? item.children() : undefined;
      if (Array.isArray(below)) walk(below);
      hash.update('\u0002');
    }
  };
  walk(items);
  return hash.digest('hex');
}

module.exports = { renderSignature };
