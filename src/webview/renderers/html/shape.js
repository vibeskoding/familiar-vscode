'use strict';
// Whether a source has a shape no real page has, and that the browser's parser or `tidy` would take seconds or minutes to get through:
// a very deep nesting (the parser looks through its open elements for each tag) or very many attributes on one element (each is looked
// for among the others). There is no limit on size. A single pass over the tags: O(length), space O(open elements).

/** A real page nests some tens of elements deep. */
const MAX_DEPTH = 5000;
/** A real element has some tens of attributes. */
const MAX_ATTRIBUTES = 1000;

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
/** The parser closes these by itself, so leaving them open nests nothing. */
const SELF_ENDING = new Set(['html', 'head', 'body', 'p', 'li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'colgroup', 'option', 'optgroup', 'rt', 'rp']);
/** Their content is text: a `<` in it starts no tag. */
const TEXT_ONLY = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes']);
const SPACE = /[\s/]/;

/** The end of the attribute value that starts at `at`. */
function valueEnd(source, at) {
  const quote = source[at];
  if (quote === '"' || quote === "'") {
    const close = source.indexOf(quote, at + 1);
    return close < 0 ? source.length : close + 1;
  }
  let end = at;
  while (end < source.length && source[end] !== '>' && !/\s/.test(source[end])) end += 1;
  return end;
}

/** `{ end, attributes, selfClosed }` of the tag whose name ends at `at`. */
function readTag(source, at) {
  let i = at;
  let attributes = 0;
  while (i < source.length && source[i] !== '>') {
    if (SPACE.test(source[i])) {
      i += 1;
      continue;
    }
    attributes += 1;
    // A name runs to white space, a slash, `=` or the end of the tag; its first character may be `=`.
    do i += 1; while (i < source.length && !/[\s/=>]/.test(source[i]));
    while (/\s/.test(source[i] || '')) i += 1;
    if (source[i] !== '=') continue;
    do i += 1; while (/\s/.test(source[i] || ''));
    i = valueEnd(source, i);
  }
  return { end: i + 1, attributes, selfClosed: source[i - 1] === '/' };
}

/** `{ reason: 'nested' | 'attributes', limit }`, or undefined for a page that can be drawn. */
function unusualShape(source) {
  const open = [];
  const counts = new Map();
  // `<html>` and `<body>` tags met again add their attributes to the one element.
  const merged = { html: 0, body: 0 };
  let foreign = 0;
  let i = source.indexOf('<');
  while (i >= 0) {
    if (source.startsWith('<!--', i)) {
      const close = source.indexOf('-->', i + 4);
      i = close < 0 ? -1 : source.indexOf('<', close + 3);
      continue;
    }
    const closing = source[i + 1] === '/';
    const start = i + (closing ? 2 : 1);
    let end = start;
    if (/[A-Za-z]/.test(source[start] || '')) while (end < source.length && !/[\s/>]/.test(source[end])) end += 1;
    if (end === start) {
      i = source.indexOf('<', i + 1);
      continue;
    }
    const name = source.slice(start, end).toLowerCase();
    const tag = readTag(source, end);
    i = source.indexOf('<', tag.end);
    if (closing) {
      // An end tag closes its element and what was left open inside it. Amortised O(1): each element is popped once.
      if (counts.get(name)) {
        let popped;
        do {
          popped = open.pop();
          counts.set(popped, counts.get(popped) - 1);
          if (popped === 'svg' || popped === 'math') foreign -= 1;
        } while (popped !== name);
      }
      continue;
    }
    const attributes = name in merged ? (merged[name] += tag.attributes) : tag.attributes;
    if (attributes > MAX_ATTRIBUTES) return { reason: 'attributes', limit: MAX_ATTRIBUTES };
    // Only inside a drawing does `<x/>` close itself.
    if (VOID.has(name) || SELF_ENDING.has(name) || (tag.selfClosed && (foreign > 0 || name === 'svg' || name === 'math'))) continue;
    if (TEXT_ONLY.has(name) && !foreign) {
      const close = new RegExp(`</${name}(?=[\\s/>])`, 'ig');
      close.lastIndex = tag.end;
      const found = close.exec(source);
      i = found ? source.indexOf('<', found.index + 2) : -1;
      continue;
    }
    open.push(name);
    counts.set(name, (counts.get(name) || 0) + 1);
    if (name === 'svg' || name === 'math') foreign += 1;
    if (open.length > MAX_DEPTH) return { reason: 'nested', limit: MAX_DEPTH };
  }
  return undefined;
}

module.exports = { unusualShape, MAX_DEPTH, MAX_ATTRIBUTES };
