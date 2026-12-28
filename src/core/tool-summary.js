'use strict';
// The sentence of a finished tool-call group header (FC-TRN-29) and the figures that follow it (no `vscode` import, no Node module:
// the page bundles this file too). Rows are the objects of `transcript-items.js` (`kind`, `state`, `file`, `add`, `del`).
//
// Parts, in this order: read, searched, fetched, started commands, ran, started agents, agents, used (any other tool, a message
// included), created, edited, declined (the calls the user refused: they did nothing, so no other part counts them). A call sent to the background (`bg`) counts under "started", the others under "ran". A part appears only
// when the group holds such a call. Reads and edits count DISTINCT files, the other parts count calls. One reads
// "a" or "an" with the noun, more read the number; the first part starts with a capital, later parts in lowercase.

/** Part order and the catalogue key of each (the "(s)" of the key is the noun). */
const PARTS = Object.freeze([
  ['read', 'tool.sum.read'], ['search', 'tool.sum.search'], ['fetch', 'tool.sum.fetch'], ['startrun', 'tool.sum.startrun'], ['run', 'tool.sum.run'],
  ['startagent', 'tool.sum.startagent'], ['agent', 'tool.sum.agent'], ['other', 'tool.sum.other'], ['write', 'tool.sum.write'], ['edit', 'tool.sum.edit'],
  ['declined', 'tool.sum.declined'],
]);
const PART_OF_KIND = Object.freeze({ read: 'read', search: 'search', fetch: 'fetch', run: 'run', agent: 'agent', message: 'other', other: 'other', write: 'write', edit: 'edit' });
const DISTINCT = new Set(['read', 'edit']);
const STARTABLE = new Set(['run', 'agent']);
const VOWEL = /^[aeiou]/i;

/** `Read {n} file(s)` for `n`: "Read a file", "Read 3 files"; one time reads "once". `{n}` is followed by the noun with "(s)". */
function phrase(template, n) {
  const m = /\{n\} (\w+)\(s\)/.exec(template);
  if (!m) return template.replace('{n}', String(n));
  const noun = m[1];
  if (n === 1 && noun === 'time') return template.replace(m[0], 'once');
  const counted = n === 1 ? `${VOWEL.test(noun) ? 'an' : 'a'} ${noun}` : `${n} ${noun}s`;
  return template.replace(m[0], counted);
}

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * `{ sentence, added, removed, blocked, stopped, failed, count }` of a group's rows. `sentence` is the finished-group header text without
 * the figures; `added` and `removed` sum the edit and write rows; `count` is the number of calls (thinking rows excluded). O(rows).
 */
function summarize(rows, t) {
  const counts = new Map();
  const files = new Map();
  let added = 0;
  let removed = 0;
  let blocked = 0;
  let stopped = 0;
  let failed = 0;
  let count = 0;
  for (const row of rows) {
    if (row.kind === 'think') continue;
    count += 1;
    if (row.rejected) {
      counts.set('declined', (counts.get('declined') || 0) + 1);
      continue;
    }
    const base = Object.prototype.hasOwnProperty.call(PART_OF_KIND, row.kind) ? PART_OF_KIND[row.kind] : 'other';
    const part = row.bg && STARTABLE.has(base) ? `start${base}` : base;
    if (DISTINCT.has(part)) {
      if (!files.has(part)) files.set(part, new Set());
      files.get(part).add(row.file ? row.file.path : `#${count}`);
    } else {
      counts.set(part, (counts.get(part) || 0) + 1);
    }
    added += row.add || 0;
    removed += row.del || 0;
    if (row.state === 'blocked') blocked += 1;
    if (row.state === 'stopped') stopped += 1;
    if (row.state === 'failed') failed += 1;
  }
  const texts = [];
  for (const [part, key] of PARTS) {
    const n = DISTINCT.has(part) ? (files.get(part) || new Set()).size : counts.get(part) || 0;
    if (n > 0) texts.push(phrase(t(key), n));
  }
  const sentence = texts.map((text, i) => (i === 0 ? text : lowerFirst(text))).join(', ');
  return { sentence, added, removed, blocked, stopped, failed, count };
}

/** Rows of a group the page puts in the DOM; the calls after them are only counted. */
const MAX_DOM_ROWS = 100;

module.exports = { summarize, phrase, PARTS, MAX_DOM_ROWS };
