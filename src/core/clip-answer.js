'use strict';
// A page matches the answers about its clipboard writes to its Copy buttons by order (webview/copy-feedback.js): the answers leave in the order the
// writes were asked for, also when a later one fails at once. No `vscode` import. O(1) per write.

/** The last answer of each owner (a page). */
const tails = new WeakMap();

/** `write()`, then `tell(ok)` once every earlier answer of `owner` is out. A refused write is `ok: false`. */
function answerInOrder(owner, write, tell) {
  const written = new Promise((resolve) => resolve(write())).then(() => true, () => false);
  const answered = (tails.get(owner) || Promise.resolve()).then(() => written).then(tell);
  tails.set(owner, answered.catch(() => {}));
  return answered;
}

module.exports = { answerInOrder };
