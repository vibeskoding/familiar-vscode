'use strict';
// A clamped text whose "Show more" is part of the last line: the text is cut where the button still fits, an ellipsis and the button follow
// it directly, and "Show less" follows the whole text the same way. CSS line clamping cannot place a control after its ellipsis, so the cut is
// measured. It is done again when the width changes.
// Time per fit: O(log characters) layout reads and O(nodes) to copy the text; space O(text).
const { h } = require('./dom');

const LINES = 3;
/** Words dropped one at a time when the button still wraps (a code chip is wider than its letters). */
const RETRIES = 4;
const SPACE = /\s/;

/** The text nodes of `root` with the offset each starts at, and the length of all of them. O(nodes). */
function textNodes(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let length = 0;
  while (walker.nextNode()) {
    nodes.push({ node: walker.currentNode, from: length });
    length += walker.currentNode.length;
  }
  return { nodes, length };
}

/** The node and offset of character `k` (0-based) of `list`. O(log nodes). */
function locate(list, k) {
  let low = 0;
  let high = list.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (list[mid].from <= k) low = mid;
    else high = mid - 1;
  }
  return { node: list[low].node, offset: k - list[low].from };
}

/** The element at the end of which something lands on the last line of `root`: the last block, through lists. */
function tailBlock(root) {
  let block = root;
  while (block.lastElementChild && /^(P|UL|OL|LI|DIV|BLOCKQUOTE)$/.test(block.lastElementChild.tagName)) block = block.lastElementChild;
  return block;
}

/**
 * How many leading characters of `text` fit in LINES lines with `reserve` pixels left at the end of the last one. A character with no box
 * (collapsed white space) counts as the one before it. O(log characters) layout reads.
 */
function fitting(text, found, reserve, height) {
  const box = text.getBoundingClientRect();
  const range = document.createRange();
  const fits = (count) => {
    for (let k = count - 1; k >= 0; k -= 1) {
      const at = locate(found.nodes, k);
      range.setStart(at.node, at.offset);
      range.setEnd(at.node, at.offset + 1);
      const r = range.getBoundingClientRect();
      if (r.width === 0) continue;
      const bottom = r.bottom - box.top;
      return bottom <= height * LINES + 1 && (bottom <= height * (LINES - 1) + 1 || r.right <= box.right - reserve);
    }
    return true;
  };
  let low = 0;
  let high = found.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** The last word boundary at or before `count` characters of `all`; `count` itself when the word is very long. O(word). */
function wordEnd(all, count) {
  if (count >= all.length || SPACE.test(all[count])) return count;
  for (let k = count - 1; k > Math.max(0, count - 24); k -= 1) if (SPACE.test(all[k])) return k;
  return count;
}

/** Cut `text` after `count` characters and put the ellipsis and `button` there. */
function cut(text, count, button) {
  const found = textNodes(text);
  const at = locate(found.nodes, Math.max(0, count - 1));
  const range = document.createRange();
  range.setStart(at.node, count === 0 ? 0 : at.offset + 1);
  range.setEnd(text, text.childNodes.length);
  range.deleteContents();
  at.node.data = `${at.node.data.trimEnd()}…`;
  tailBlock(text).append(' ', button);
}

/**
 * Draw `text` (whose whole content is `full`, a detached copy) as it stands now: open with "Show less" after it, or cut with the button
 * after the ellipsis; a text of LINES lines or fewer has no button. `words` (folded search words): a match only in the cut part opens it.
 * Returns true when it is drawn open. No layout (not shown yet) changes nothing.
 */
function fitText(text, options) {
  if (!text.clientWidth) return options.open;
  // The text is drawn anew around the button: the focus it held stays on it.
  const focused = document.activeElement === options.button;
  const drawn = draw(text, options);
  if (focused && options.button.isConnected) options.button.focus({ preventScroll: true });
  return drawn;
}

function draw(text, { full, button, open, hidden }) {
  text.replaceChildren(...full.cloneNode(true).childNodes);
  text.classList.remove('dgs-clamp');
  const style = getComputedStyle(text);
  const height = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4;
  if (text.scrollHeight <= height * LINES + 1) return open;
  const showFull = () => {
    text.replaceChildren(...full.cloneNode(true).childNodes);
    button.textContent = button.dataset.less;
    button.setAttribute('aria-expanded', 'true');
    tailBlock(text).append(' ', button);
    return true;
  };
  if (open) return showFull();
  button.textContent = button.dataset.more;
  button.setAttribute('aria-expanded', 'false');
  tailBlock(text).append(button);
  const reserve = button.offsetWidth + height;
  button.remove();
  const found = textNodes(text);
  const all = found.nodes.map((n) => n.node.data).join('');
  let count = wordEnd(all, fitting(text, found, reserve, height));
  if (hidden && hidden(all, count)) return showFull();
  for (let attempt = 0; ; attempt += 1) {
    cut(text, count, button);
    if (attempt >= RETRIES || button.getBoundingClientRect().bottom - text.getBoundingClientRect().top <= height * LINES + 4) return false;
    text.replaceChildren(...full.cloneNode(true).childNodes);
    count = wordEnd(all, Math.max(0, count - 6));
  }
}

/** The button of a clamped text; `more` and `less` are its two labels. */
const toggleButton = ({ act, more, less }) => h('button', { type: 'button', class: 'dgs-link dgs-more', 'data-act': act, 'data-fid': act, 'data-more': more, 'data-less': less, 'aria-expanded': 'false', text: more });

module.exports = { fitText, toggleButton, LINES };
