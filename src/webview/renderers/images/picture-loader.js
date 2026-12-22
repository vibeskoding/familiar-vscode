'use strict';
// Pictures the page asks the host for (tool results, replies): each is asked once, every box waiting for it is filled by the answer, and
// an answer is kept while it fits the memory bound so a row scrolled back draws at once. A box dropped by the list is skipped.

/** Characters of picture data kept for redraws (about 24 MiB of pictures); the newest answer always stays. A memory bound, not a limit on what is shown. */
const CACHE_CHARS = 32 * 1024 * 1024;

/** `fill(box, answer)` draws an answer into a box; `send(details)` posts the request. */
function createPictureLoader({ fill, send, maxChars = CACHE_CHARS }) {
  const cache = new Map();
  const waiting = new Map();
  let held = 0;
  const sizeOf = (answer) => (answer.url ? answer.url.length : 0);

  const forget = (key) => {
    const old = cache.get(key);
    if (!old) return;
    held -= sizeOf(old);
    cache.delete(key);
  };

  /** Put `box` under `key`: filled now from the cache, else when the answer arrives. True when the host was asked. */
  function want(key, box, details) {
    const known = cache.get(key);
    if (known) {
      fill(box, known);
      return false;
    }
    const boxes = waiting.get(key);
    if (boxes) {
      boxes.add(box);
      return false;
    }
    waiting.set(key, new Set([box]));
    send(details);
    return true;
  }

  /** Ask again for a key whose answer only offered the picture (the user clicked). */
  function ask(key, box, details) {
    forget(key);
    return want(key, box, details);
  }

  function answer(key, value) {
    forget(key);
    cache.set(key, value);
    held += sizeOf(value);
    while (held > maxChars && cache.size > 1) forget(cache.keys().next().value);
    const boxes = waiting.get(key) || [];
    waiting.delete(key);
    for (const box of boxes) if (box.isConnected) fill(box, value);
  }

  function clear() {
    cache.clear();
    waiting.clear();
    held = 0;
  }

  return { want, ask, answer, clear };
}

/** A `data:` address of a host answer that carries a picture. */
const dataUrl = (msg) => (typeof msg.mime === 'string' && typeof msg.data === 'string' ? `data:${msg.mime};base64,${msg.data}` : undefined);

module.exports = { createPictureLoader, dataUrl, CACHE_CHARS };
