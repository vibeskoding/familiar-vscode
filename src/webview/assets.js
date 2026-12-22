'use strict';
// Loading one of the page's own bundled scripts (a language file, the diagram library) on demand. The page's policy admits a script
// only with the page's nonce, so the element carries it; nothing is fetched from anywhere but the extension's own folder.
const pending = new Map();

/** Load `src` once; resolves when it ran, rejects when it did not load. `nonce` is the page's script nonce. */
function loadScript(src, nonce) {
  if (pending.has(src)) return pending.get(src);
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.nonce = nonce;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      pending.delete(src);
      reject(new Error('script not loaded'));
    };
    script.src = src;
    document.head.append(script);
  });
  pending.set(src, promise);
  return promise;
}

module.exports = { loadScript };
