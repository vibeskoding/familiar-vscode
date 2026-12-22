'use strict';
// Styled runs as spans with text nodes. Named colours are classes (style.css takes the theme's terminal colours); a 256 or true colour is
// set through the CSSOM as a custom property that the style sheet mixes toward the theme's text colour, so it stays readable.
const { h } = require('../../dom');
const { runs } = require('./sgr');
const { visibleText } = require('../../../core/visible-text');
const { inSlices } = require('../queue');

const FLAG_NAMES = ['bold', 'dim', 'italic', 'underline', 'inverse', 'strike'];
/** Above this many runs the spans are built in slices, off the frame that draws the row. */
const SYNC_RUNS = 2000;

function span({ text, style }) {
  const shown = visibleText(text);
  const names = FLAG_NAMES.filter((flag) => style[flag]).map((flag) => `ansi-${flag}`);
  const custom = [];
  for (const layer of ['fg', 'bg']) {
    const colour = style[layer];
    if (colour === undefined) continue;
    if (typeof colour === 'string') names.push(`ansi-${layer}-${colour}`);
    else {
      names.push(`ansi-${layer}-rgb`);
      custom.push([`--ansi-${layer}`, `rgb(${colour.join(' ')})`]);
    }
  }
  if (!names.length) return document.createTextNode(shown);
  const el = h('span', { class: names.join(' '), text: shown });
  for (const [name, value] of custom) el.style.setProperty(name, value);
  return el;
}

/** Replace the content of `target` with `text` in its colours; `done` after spans built later. O(length). */
function paint(target, text, done = () => {}) {
  const list = runs(text);
  const out = document.createDocumentFragment();
  const add = (i) => out.append(span(list[i]));
  target.classList.add('ansi');
  if (list.length <= SYNC_RUNS) {
    for (let i = 0; i < list.length; i += 1) add(i);
    target.replaceChildren(out);
    return;
  }
  inSlices(list.length, add).then(() => {
    target.replaceChildren(out);
    done();
  });
}

module.exports = { paint, SYNC_RUNS };
