'use strict';
// Our mapping of the transcript view to the corpus function `transcriptView(records)` (format: the source repository's conformance/FORMAT.md).
// A thin shape adapter over the product code, as conformance-digest.js is: the lines go through the index (src/core/transcript-index.js), its
// entries through the item builder (transcript-items.js), and a prompt's text through the page's `viewText`. No rule lives here; a difference
// from the corpus is fixed in the product code. What the corpus does not pin is undone here: a row per record where we group tool calls,
// summaries and a shell command with its output. O(total characters of the records).
const { TranscriptIndex, K, E } = require('../../src/core/transcript-index');
const items = require('../../src/core/transcript-items');
const { splitImageMentions, viewText } = require('../../src/core/message-images');
const { contentOf } = require('../../src/core/queued-command');

/** The corpus leaves ids out; the CLI writes a `uuid` and `parentUuid` on every conversation record, so the cases get a linear chain. */
function indexOf(records) {
  const index = new TranscriptIndex();
  let parentUuid = null;
  records.forEach((record, line) => {
    const isRecord = record !== null && typeof record === 'object' && !Array.isArray(record);
    const uuid = `00000000-0000-4000-8000-${String(line).padStart(12, '0')}`;
    const view = Buffer.from(JSON.stringify(isRecord ? { ...record, uuid, parentUuid } : record));
    const before = index.records;
    index.add(line, view.length, view.subarray(0, 2048), view, false);
    if (index.records > before) parentUuid = uuid;
  });
  index.entries = [];
  index.buildFrom(0);
  index.markLast(0);
  return index;
}

/** The corpus item of a prompt: the bubble text as the page draws it, the pictures and files the host names. */
function userItem(record, item, doc) {
  const { names } = splitImageMentions(items.contentText(contentOf(doc)).text);
  return { kind: 'user', record, text: viewText(item.text), images: item.images, imagePaths: names, files: item.files || [] };
}

/** The corpus item of the row itself. */
function itemOf(record, item, doc) {
  if (item.k === 'user') return userItem(record, item, doc);
  if (item.k === 'assistant') return { kind: 'assistant', record, block: 'text', text: item.md };
  if (item.k === 'notice') return { kind: 'notice', record, variant: item.variant };
  return { kind: item.k === 'compact' ? 'compaction' : item.k, record };
}

/** The corpus items of one row of ours: the row, then the line under it for a block that cannot be shown. */
function rowsOf(record, item, doc) {
  return [itemOf(record, item, doc), ...(item.unread ? [{ kind: 'unsupported', record }] : [])];
}

/** The corpus items of entry `i` of `index`. */
function itemsOfEntry(index, i, records) {
  const entry = index.entries[i];
  const recs = index.recordsOf(i);
  const lineOf = (r) => index.off[r];
  if (entry.kind === E.TOOLS) {
    const block = { [K.THINK]: 'thinking', [K.TOOLUSE]: 'tool' };
    return recs.filter((r) => block[index.kind[r]]).map((r) => ({ kind: 'assistant', record: lineOf(r), block: block[index.kind[r]] }));
  }
  if (entry.kind === E.SHELL) return recs.map((r) => ({ kind: 'shell', record: lineOf(r), stream: index.kind[r] === K.SHELLIN ? 'input' : 'output' }));
  const docs = recs.map((r) => ({ rec: r, doc: records[lineOf(r)], size: index.len[r], big: false, time: index.time[r] }));
  const item = items.buildItem(i, entry, docs, index.idOf(i), { typeName: index.typeName.get(recs[0]) });
  return rowsOf(lineOf(recs[0]), item, docs[0].doc);
}

function transcriptView(records) {
  const index = indexOf(records);
  return index.entries.flatMap((_, i) => itemsOfEntry(index, i, records));
}

module.exports = { transcriptView };
