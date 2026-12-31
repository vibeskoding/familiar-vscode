'use strict';
// What the chat history keeps of one transcript record (no `vscode` import): the words of a prompt, of a reply, or of a slash command the user
// typed, and how many pictures a prompt had. Thinking, tool calls, tool results, meta, compaction summaries and notices other than a typed
// command carry no text here. Complexity: O(length of the record's text).
const notice = require('./notice');
const { contentOf } = require('./queued-command');
const { E } = require('./transcript-index');
const { contentText, fullText } = require('./transcript-items');
const { viewText } = require('./message-images');
const { canonical, fold } = require('./chat-fold');

/** The mark the CLI leaves in a prompt for each pasted picture; the picture itself is never kept. */
const IMAGE_MARK = /\[Image #\d+\]/g;
/** A mark with one blank next to it (the one after it, else the one before it), so removing it leaves no gap. */
const IMAGE_MARK_WITH_BLANK = /\[Image #\d+\][ \t]?|[ \t]\[Image #\d+\]/g;
// The lookbehind starts the trailing run only at its first break: without it every break of a long run inside the text restarts the match (quadratic).
const EDGE_BREAKS = /^[\r\n]+|(?<![\r\n])[\r\n]+$/g;

/** The words of a prompt as typed (the CLI's wrapper around a long paste is not: given back by the Up key it would be sent again): picture marks and the line breaks around the text are gone, its own indentation and inner spaces stay (the Up key gives it back as it was). */
const typed = (text) => {
  const clean = text.replace(IMAGE_MARK_WITH_BLANK, '').replace(EDGE_BREAKS, '');
  return clean.trim() ? clean : '';
};

const ROLE = Object.freeze({ user: 'you', assistant: 'ai' });

/** The text of the record `doc` of an entry of kind `kind`, as `{ role, text, pics }`, or undefined when the entry has no words to find. */
function messageOf(kind, doc) {
  const content = contentOf(doc);
  if (content === undefined) return undefined;
  if (kind === E.USER) {
    const { text, images } = contentText(content);
    const marks = (text.match(IMAGE_MARK) || []).length;
    // The CLI writes a picture as an image block and as a mark in the text: the larger of the two counts is the number of pictures.
    return { role: ROLE.user, text: typed(viewText(text)), pics: Math.max(images, marks) };
  }
  if (kind === E.ASSISTANT || kind === E.LARGE) return { role: ROLE.assistant, text: fullText(E.ASSISTANT, [{ doc }]).trim(), pics: 0 };
  if (kind === E.NOTICE) {
    const raw = typeof content === 'string' ? content : Array.isArray(content) && content[0] && typeof content[0].text === 'string' ? content[0].text : '';
    const tag = notice.outerTag(raw);
    if (notice.variantOf(tag) !== 'command') return undefined;
    const parsed = notice.parseNotice(raw, 'command');
    return { role: ROLE.user, text: [parsed.name, parsed.detail].filter(Boolean).join(' ').trim(), pics: 0 };
  }
  return undefined;
}

/** The index item of a record: `{ i, id, role, at, text, norm, pics }` or undefined for an empty message (a prompt with only pictures stays, to draw its marker). */
function itemOf(i, id, at, kind, doc) {
  const message = messageOf(kind, doc);
  if (!message || (!message.text && !message.pics)) return undefined;
  const text = canonical(message.text);
  return { i, id: id || '', role: message.role, at: Number.isFinite(at) ? at : 0, text, norm: fold(text), pics: message.pics };
}

module.exports = { messageOf, itemOf, ROLE, IMAGE_MARK };
