'use strict';
// The paths and addresses inside a code block are links, with the two link looks and the same gate (link-gesture.js). Run after the block is
// coloured: only text nodes are split, so the colours, the text of the block (Copy, selection) and its columns stay as they were. A link that
// crosses token spans is drawn as several pieces; the first one is the keyboard's. O(length of the block + text nodes + links).
const { scanPaths } = require('../core/path-scan');
const { scanUrls } = require('../core/panel-links');

/** The links of `text` in order, none overlapping: an address wins over a path inside it. Both lists are already sorted. */
function linksOf(text) {
  const urls = scanUrls(text);
  const out = [...urls];
  let u = 0;
  for (const hit of scanPaths(text)) {
    while (u < urls.length && urls[u].end <= hit.start) u++;
    if (u === urls.length || urls[u].start >= hit.end) out.push(hit);
  }
  return out.sort((a, b) => a.start - b.start);
}

function address(doc, url, text, first) {
  const a = doc.createElement('a');
  a.className = 'code-url';
  a.href = '#';
  a.dataset.url = url;
  a.draggable = false;
  a.textContent = text;
  if (!first) a.tabIndex = -1;
  return a;
}

/** Make the links of the code element `code`; `files` (file-links.js) draws the piece of a path. Does nothing for a block already done. */
function linkCode(code, files) {
  if (code.querySelector('.fpath, a[data-url]')) return;
  const hits = linksOf(code.textContent);
  if (!hits.length) return;
  const doc = code.ownerDocument;
  const walker = doc.createTreeWalker(code, 4);
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
  let at = 0;
  let k = 0;
  for (const node of nodes) {
    const from = at;
    const to = from + node.data.length;
    at = to;
    while (k < hits.length && hits[k].end <= from) k++;
    if (k === hits.length || hits[k].start >= to) continue;
    const frag = doc.createDocumentFragment();
    let pos = from;
    for (let i = k; i < hits.length && hits[i].start < to; i++) {
      const hit = hits[i];
      const a = Math.max(hit.start, from);
      const b = Math.min(hit.end, to);
      if (a > pos) frag.append(node.data.slice(pos - from, a - from));
      const text = node.data.slice(a - from, b - from);
      frag.append(hit.url ? address(doc, hit.url, text, a === hit.start) : files.piece(hit, text, a === hit.start));
      pos = b;
    }
    if (pos < to) frag.append(node.data.slice(pos - from));
    node.replaceWith(frag);
  }
}

module.exports = { linkCode, linksOf };
