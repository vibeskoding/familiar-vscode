'use strict';
// Drawing the formulas the Markdown extension left as source. Once the library is in, short work is done at once, so a reply that is
// still streaming does not flash its source; what is left waits for the screen and the render queue. A formula that cannot be drawn
// keeps its source and says why.
const { toMath, loaded } = require('./typeset');
const { bodyOf } = require('./syntax');
const { errorLine } = require('../shell');

/** The longest stretch of drawing done at once in one item, in ms. */
const SYNC_MS = 8;
const FILE = 'temml.js';

const load = (env) => (loaded() ? Promise.resolve() : env.loadAsset(FILE));

/** A display formula wider than its box scrolls: then it takes the keyboard too. */
const focusIfScrolls = (holder) => requestAnimationFrame(() => {
  if (holder.scrollWidth > holder.clientWidth) holder.tabIndex = 0;
});

/** Replace the source in `holder` with the formula; on failure the source stays, marked with the reason. */
function draw(holder, env) {
  const source = holder.querySelector('.math-tex');
  if (!source) return;
  const { tex, display } = bodyOf(source.textContent);
  try {
    holder.replaceChildren(toMath(tex, display));
    if (display) focusIfScrolls(holder);
  } catch (error) {
    holder.classList.add('math-error');
    holder.title = env.t('render.error', { message: errorLine(error) });
  }
}

/** Draw every formula under `node`. O(formulas). */
function typesetAll(node, env) {
  const end = performance.now() + SYNC_MS;
  for (const holder of node.querySelectorAll('.math')) {
    if (loaded() && performance.now() < end) {
      draw(holder, env);
      continue;
    }
    env.queue.whenVisible(holder, () => env.queue.run(() => load(env).then(() => {
      draw(holder, env);
      env.resized();
    })).catch(() => undefined));
  }
}

module.exports = { typesetAll, load };
