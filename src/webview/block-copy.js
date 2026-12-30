'use strict';
// The copy buttons of drawn Markdown, for every surface that draws it (the transcript, the side question, the Bookmarks pane, the plan review):
// code as written, a table as a real table (Markdown or CSV in its menu), a document card as formatted text (Markdown or plain text in its menu),
// and, where the surface has a reply's row, the reply the same way. `actions` is keyed by `data-act`.
const { markup } = require('./dom');
const { documentPayload, tablePayload } = require('./rich-copy');
const { unmarked } = require('./markdown-verbatim');
const { writtenText } = require('./renderers/code');

/** The other formats of each kind: `[copy key, format]`. */
const TABLE_FORMATS = Object.freeze([['trn.copyMarkdown', 'markdown'], ['trn.copyCsv', 'csv']]);
const DOCUMENT_FORMATS = Object.freeze([['trn.copyMarkdown', 'markdown'], ['trn.copyPlain', 'plain']]);

/**
 * The block Copy reads for `box`, one of the blocks `selector` names: `box` itself or, where the page shows characters as tokens (a plan, drawn
 * verbatim), the same block drawn again from its source with the characters themselves. O(text of the message or of its part).
 */
function asWritten(box, selector) {
  let holder = box.parentElement;
  while (holder && !holder.drawnFrom) holder = holder.parentElement;
  if (!holder) return box;
  const { source, head, tail, copy } = holder.drawnFrom;
  const boxes = [...holder.querySelectorAll(selector)];
  const index = boxes.indexOf(box);
  // A table cut between parts is copied whole (long-text.js).
  const whole = selector === '.table' && ((index === 0 && head) || (index === boxes.length - 1 && tail));
  const drawn = markup(document.createElement('div'), copy(whole || source));
  // A long run of text is parsed into several nodes: a token must not lie across two.
  drawn.normalize();
  const walker = document.createTreeWalker(drawn, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) node.data = unmarked(node.data);
  for (const table of drawn.querySelectorAll('.table')) table.dataset.md = unmarked(table.dataset.md);
  return drawn.querySelectorAll(selector)[whole ? 0 : index];
}

/**
 * `{ actions, copyReply(button, source, format) }`. `copier` (copy-feedback.js) shows each result, `menu` (copy-menu.js) lists the other formats,
 * `replyOf(button)` gives the Markdown of the reply a row's button belongs to (only a surface with such rows), `renderMarkdown` draws it.
 */
function createBlockCopy({ t, copier, menu, replyOf, renderMarkdown }) {
  const menuOf = (button, formats, run) => menu.open(button, formats.map(([key, format]) => ({ label: t(key), run: () => run(format) })));

  function copyTable(wrapper, format) {
    const written = asWritten(wrapper, '.table');
    // A block drawn again holds every row already.
    copier.rich(wrapper.querySelector('[data-act="table-copy"]'), tablePayload(written, format, written === wrapper ? renderMarkdown : () => ''));
  }

  function copyDocument(figure, format) {
    const payload = documentPayload({ source: figure.querySelector('.doc-source code').textContent, preview: figure.querySelector('.doc-preview'), format, markdown: figure.dataset.doc === 'markdown' });
    copier.rich(figure.querySelector('[data-act="doc-copy"]'), payload);
  }

  function copyReply(button, source, format) {
    const preview = document.createElement('div');
    // The closed-list renderer's own output, as the page draws it (never the source as markup).
    if (format !== 'markdown') markup(preview, renderMarkdown(source));
    copier.rich(button, documentPayload({ source, preview, format, markdown: true }));
  }

  const actions = {
    'code-copy': (button) => copier.plain(button, writtenText(asWritten(button.closest('figure'), 'figure.code').querySelector('code'))),
    'table-copy': (button) => copyTable(button.closest('.table'), 'rich'),
    'doc-copy': (button) => copyDocument(button.closest('figure.doc'), 'rich'),
    'copy-menu': (button) => {
      const table = button.closest('.table');
      const figure = button.closest('figure.doc');
      if (table) menuOf(button, TABLE_FORMATS, (format) => copyTable(table, format));
      else if (figure) menuOf(button, DOCUMENT_FORMATS, (format) => copyDocument(figure, format));
      else {
        const main = button.parentElement.querySelector('[data-act="copy"]');
        menuOf(button, DOCUMENT_FORMATS, (format) => copyReply(main, replyOf(main), format));
      }
    },
  };
  return { actions, copyReply };
}

module.exports = { createBlockCopy };
