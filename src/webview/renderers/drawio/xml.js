'use strict';
// A small XML reader for diagram files (pure, so it runs in Node tests too). It never expands a DTD entity and never loads anything:
// only the five named entities and numeric references are decoded, so entity bombs and external entities cannot exist. Iterative, so a
// deeply nested file cannot overflow the stack. O(length).
const NAMED = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" });
const MAX_CODE_POINT = 0x10ffff;

const decodeEntities = (text) => text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, name) => {
  if (name[0] !== '#') return Object.prototype.hasOwnProperty.call(NAMED, name) ? NAMED[name] : whole;
  const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return code <= MAX_CODE_POINT ? String.fromCodePoint(code) : whole;
});

/** The index of the `>` that closes the tag starting at `from`, skipping quoted values; -1 when the text ends first. */
function tagEnd(text, from) {
  let quote = '';
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i;
  }
  return -1;
}

/** The index after a `<!DOCTYPE …>` with an optional `[ … ]` subset. */
function skipDoctype(text, from) {
  const open = text.indexOf('[', from);
  const close = text.indexOf('>', from);
  if (open >= 0 && open < close) {
    const end = text.indexOf(']', open);
    return end < 0 ? text.length : text.indexOf('>', end) + 1 || text.length;
  }
  return close < 0 ? text.length : close + 1;
}

const ATTRIBUTE = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function element(body) {
  const name = /^[^\s/>]+/.exec(body);
  if (!name) throw new Error('invalid XML');
  const attrs = Object.create(null);
  ATTRIBUTE.lastIndex = name[0].length;
  for (let m = ATTRIBUTE.exec(body); m; m = ATTRIBUTE.exec(body)) attrs[m[1]] = decodeEntities(m[2] === undefined ? m[3] : m[2]);
  return { name: name[0], attrs, children: [], text: '' };
}

/** The root element `{ name, attrs, children, text }` of an XML document. Throws on a document that does not close. */
function parseXml(source) {
  const text = String(source).replace(/^﻿/, '');
  const stack = [];
  let root;
  let at = 0;
  const append = (chunk) => {
    if (stack.length) stack[stack.length - 1].text += chunk;
  };
  while (at < text.length) {
    const open = text.indexOf('<', at);
    if (open < 0) break;
    append(decodeEntities(text.slice(at, open)));
    if (text.startsWith('<!--', open)) {
      const end = text.indexOf('-->', open + 4);
      at = end < 0 ? text.length : end + 3;
    } else if (text.startsWith('<![CDATA[', open)) {
      const end = text.indexOf(']]>', open + 9);
      append(text.slice(open + 9, end < 0 ? text.length : end));
      at = end < 0 ? text.length : end + 3;
    } else if (text.startsWith('<!', open)) {
      at = skipDoctype(text, open);
    } else if (text.startsWith('<?', open)) {
      const end = text.indexOf('?>', open + 2);
      at = end < 0 ? text.length : end + 2;
    } else {
      const end = tagEnd(text, open + 1);
      if (end < 0) throw new Error('invalid XML');
      const body = text.slice(open + 1, end);
      at = end + 1;
      if (body[0] === '/') {
        const closed = stack.pop();
        if (!closed || closed.name !== body.slice(1).trim()) throw new Error('invalid XML');
      } else {
        const node = element(body);
        if (stack.length) stack[stack.length - 1].children.push(node);
        else if (!root) root = node;
        else throw new Error('invalid XML');
        if (!body.endsWith('/')) stack.push(node);
      }
    }
  }
  if (!root || stack.length) throw new Error('invalid XML');
  return root;
}

const child = (node, name) => node.children.find((c) => c.name === name);
const childrenOf = (node, name) => node.children.filter((c) => c.name === name);

module.exports = { parseXml, decodeEntities, child, childrenOf };
