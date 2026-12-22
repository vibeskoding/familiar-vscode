'use strict';
// Our mapping of the decision digest to the three functions of the shared corpus (digestParse, digestBlock, digestRows; format: the corpus README and
// the source repository's conformance/FORMAT.md). It is a thin shape adapter over src/core/digest-*.js: no rule lives here, a difference from the corpus
// is fixed in the product code. Malformed input is "nothing", as the corpus says, and nothing throws.
const { validateBlock } = require('../../src/core/digest-schema');
const { parseMessage } = require('../../src/core/digest-parse');
const { DigestIndex } = require('../../src/core/digest-index');
const { wireRow } = require('../../src/core/digest-wire');
const { needsReview } = require('../../src/core/digest-text');

const NOTHING = { status: 'invalid', items: [], invalid: [], skipped: 0 };
const EMPTY_REPLY = { items: [], invalid: [], skipped: 0, notes: [], source: 'none' };

/** The result of one block of text; any other value is not a digest. */
function digestParse(text) {
  return typeof text === 'string' ? validateBlock(text) : { ...NOTHING };
}

/** The result of one assistant reply; any other value is an empty reply. */
function digestBlock(text) {
  return typeof text === 'string' ? parseMessage(text) : { ...EMPTY_REPLY };
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The fields the corpus pins for one row. */
function project(row) {
  const out = { key: row.key, kind: row.kind, section: row.section, state: row.state, msg: row.msg, text: row.text };
  if (row.answer !== undefined) out.answer = row.answer;
  if (row.stale) out.stale = true;
  if (row.tag !== undefined) out.tag = row.tag;
  if (row.kind === 'question') {
    out.safe = row.options.map((o) => o.safe);
    out.rec = row.options.map((o) => o.rec);
    out.sends = row.sends;
    out.draft = row.options.map((o) => needsReview(o.label));
  } else {
    out.undoText = row.undoText;
  }
  return out;
}

/** The rows of a session: events in transcript order in, `{ counts, rows }` out. */
function digestRows(events) {
  const index = new DigestIndex();
  const seen = new Set();
  /** Clicks of this client that are still on their way: key -> the reply of the revision the user clicked. */
  const sent = new Map();
  let at = 0;
  for (const event of Array.isArray(events) ? events : []) {
    if (!isObject(event)) continue;
    at += 1;
    if (Array.isArray(event.seen)) {
      for (const s of event.seen) if (isObject(s) && typeof s.key === 'string' && typeof s.rev === 'string') seen.add(`${s.key}@${s.rev}`);
    } else if (isObject(event.sent)) {
      if (typeof event.sent.key === 'string' && typeof event.sent.msg === 'string') sent.set(event.sent.key, event.sent.msg);
    } else if (event.role === 'assistant') {
      if (typeof event.id === 'string' && typeof event.text === 'string') index.addAssistant({ id: event.id, at, text: event.text });
    } else if (event.role === 'user') {
      if (typeof event.id !== 'string' || typeof event.text !== 'string') continue;
      const hit = index.match(event.text);
      const rev = index.addUser({ id: event.id, at, text: event.text, own: event.own === true, sentMsg: (key) => sent.get(key) });
      if (hit && (rev || index.stale.get(hit.rev.item.key) === hit.rev.id)) sent.delete(hit.rev.item.key);
    }
  }
  const isSeen = (key, msg) => seen.has(`${key}@${msg}`);
  return { counts: index.counts(isSeen), rows: index.rows(isSeen).map((row) => project(wireRow(row, undefined, { ok: true }))) };
}

module.exports = { digestParse, digestBlock, digestRows };
