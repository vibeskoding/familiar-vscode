'use strict';
// Export of a whole session (FC-MNU-09; no `vscode` import): the messages in order, each with who wrote it and the time; a tool call as one line
// (kind and target); a compaction as its label; thinking and tool results left out. Two renderings of the same lines: plain text (for the clipboard) and
// Markdown (for a file). The file is read as a stream, line by line: memory holds the output, not the transcript. O(bytes of the transcript).
const fs = require('fs');
const readline = require('readline');
const { userText } = require('./input-probe');
const { viewText } = require('./message-images');

const WHO = Object.freeze({ user: 'You', assistant: 'Assistant' });
const COMPACT_LABEL = 'Conversation compacted';
/** The input keys that name what a tool call acts on, in the order they are tried. */
const TARGET_KEYS = Object.freeze(['file_path', 'path', 'notebook_path', 'command', 'pattern', 'url', 'query', 'description']);
const WRAPPED = /^<(local-command-|command-name>|command-message>|system-reminder)/;

/** What a tool call acts on, one line (at most 200 characters), or an empty string. */
function targetOf(input) {
  if (!input || typeof input !== 'object') return '';
  const key = TARGET_KEYS.find((k) => typeof input[k] === 'string' && input[k]);
  return key ? input[key].replace(/\s+/g, ' ').slice(0, 200) : '';
}

/** The entries one record gives: `[{ kind: 'message'|'tool'|'compact', who?, text }]`. */
function entriesOf(record) {
  if (!record || record.isSidechain) return [];
  if (record.type === 'system' && record.subtype === 'compact_boundary') return [{ kind: 'compact', text: COMPACT_LABEL }];
  if (record.isMeta || (record.type !== 'user' && record.type !== 'assistant')) return [];
  if (record.type === 'user') {
    const text = viewText(userText(record)).trim();
    return text && !WRAPPED.test(text) ? [{ kind: 'message', who: WHO.user, text }] : [];
  }
  const content = record.message && record.message.content;
  if (typeof content === 'string') return content.trim() ? [{ kind: 'message', who: WHO.assistant, text: content.trim() }] : [];
  const out = [];
  for (const block of Array.isArray(content) ? content : []) {
    if (block && block.type === 'text' && typeof block.text === 'string' && block.text.trim()) out.push({ kind: 'message', who: WHO.assistant, text: block.text.trim() });
    else if (block && block.type === 'tool_use') out.push({ kind: 'tool', text: [block.name, targetOf(block.input)].filter(Boolean).join(': ') });
  }
  return out;
}

const stamp = (iso) => (Number.isFinite(Date.parse(iso)) ? new Date(iso).toISOString().replace('T', ' ').slice(0, 16) : '');

/**
 * `{ text, markdown, count }` from an async iterable of transcript lines (a malformed line is skipped). `title` heads the Markdown. O(total length).
 */
async function render(lines, { title = '' } = {}) {
  const plain = [];
  const md = title ? [`# ${title}`, ''] : [];
  let count = 0;
  for await (const line of lines) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    const when = stamp(record && record.timestamp);
    for (const e of entriesOf(record)) {
      count += 1;
      if (e.kind === 'message') {
        plain.push(`${e.who}${when ? ` (${when})` : ''}:`, e.text, '');
        md.push(`## ${e.who}${when ? ` · ${when}` : ''}`, '', e.text, '');
      } else if (e.kind === 'tool') {
        plain.push(`  [${e.text}]`, '');
        md.push(`- \`${e.text.replace(/`/g, "'")}\``, '');
      } else {
        plain.push(`--- ${e.text} ---`, '');
        md.push(`*${e.text}*`, '');
      }
    }
  }
  return { text: `${plain.join('\n').trimEnd()}\n`, markdown: `${md.join('\n').trimEnd()}\n`, count };
}

/** Render the transcript file at `file`, streamed. */
async function renderFile(file, options) {
  const stream = fs.createReadStream(file, { encoding: 'utf8' });
  try {
    return await render(readline.createInterface({ input: stream, crlfDelay: Infinity }), options);
  } finally {
    stream.destroy();
  }
}

module.exports = { entriesOf, render, renderFile, COMPACT_LABEL };
