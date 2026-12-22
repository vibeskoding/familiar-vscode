'use strict';
// Line numbers and hidden values of a source view. The numbers are empty markers with a pseudo-element, so they are never selected or
// copied, and they stay right when a long line wraps. `prepareSource` puts the text in before it is coloured (webview/colour.js);
// `decorateSource` is the colourer's `done` and works on each finished piece in order. O(length) over all pieces.
const { h } = require('./dom');
const { parseTree, isTreeJson } = require('./renderers/data/json-tree');
const { textSpans } = require('./secrets');

/** Stands for a hidden value. The invisible separators keep it apart from bullets a source holds itself. */
const MASK = '\u2063\u2022\u2022\u2022\u2022\u2022\u2022\u2063';

/** The language of a source view: a format's own, else the fence word, else the extension of the file name. */
const KIND_LANGUAGE = Object.freeze({ json: 'json', svg: 'xml', drawio: 'xml', excalidraw: 'json', notebook: 'json' });
const sourceWord = (kind, lang, name) => KIND_LANGUAGE[kind] || lang || /\.([A-Za-z0-9]+)$/.exec(name || '')?.[1] || '';

/** `text` with the values of `spans` replaced by MASK, and those values in order. */
function hide(text, spans) {
  const values = [];
  let out = '';
  let at = 0;
  for (const [from, to] of spans) {
    out += text.slice(at, from) + MASK;
    values.push(text.slice(from, to));
    at = to;
  }
  return { text: out + text.slice(at), values };
}

/** The ranges to hide: by the parsed tree for JSON (a list under a secret name is hidden too), else line by line. */
const spansOf = (source) => (isTreeJson(source) ? parseTree(source).spans : textSpans(source));

/** Put `source` into `code`, ready to be numbered; `reveal` (the preview panel) hides credential values behind a Show button. */
function prepareSource(code, source, { reveal } = {}) {
  const shown = reveal ? hide(source, spansOf(source)) : { text: source, values: [] };
  code.textContent = shown.text;
  begin(code, { lines: source.split('\n').length, length: shown.text.length, values: shown.values, label: reveal });
}

function begin(el, state) {
  el.classList.add('src');
  el.style.setProperty('--familiar-src-digits', String(state.lines).length);
  el.familiarSource = { line: 0, offset: 0, next: 0, ...state };
}

/** Number the lines of `el`, text that is already drawn (terminal output). */
function numberLines(el) {
  const text = el.textContent;
  begin(el, { lines: text.split('\n').length, length: text.length, values: [] });
  decorateSource(el, el);
}

const marker = (line) => h('span', { class: 'src-ln', 'data-n': String(line), 'aria-hidden': 'true' });

function secret(state) {
  const value = state.values[state.next];
  state.next += 1;
  const button = h('button', { type: 'button', class: 'src-show', 'data-label': state.label, 'aria-label': state.label });
  const node = h('span', { class: 'src-secret' }, MASK, button);
  button.addEventListener('click', () => node.replaceWith(value));
  return node;
}

/** Number the lines of `piece`, a finished part of `code`, and give each hidden value its button. */
function decorateSource(piece, code) {
  const state = code.familiarSource;
  if (!state) return;
  const walker = piece.ownerDocument.createTreeWalker(piece, 4);
  const texts = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node);
  if (!state.line) {
    state.line = 1;
    piece.prepend(marker(1));
  }
  const marks = /\n|\u2063\u2022{6}\u2063/g;
  for (const node of texts) {
    const { data } = node;
    const parts = [];
    let at = 0;
    for (const match of data.matchAll(marks)) {
      const end = match.index + match[0].length;
      if (match[0] === '\n') {
        // No number after a final line break: there is no line there.
        if (state.offset + end >= state.length) continue;
        state.line += 1;
        parts.push(data.slice(at, end), marker(state.line));
      } else {
        if (state.next >= state.values.length) continue;
        parts.push(data.slice(at, match.index), secret(state));
      }
      at = end;
    }
    state.offset += data.length;
    if (parts.length) node.replaceWith(...parts, data.slice(at));
  }
}

module.exports = { prepareSource, decorateSource, numberLines, sourceWord, MASK };
