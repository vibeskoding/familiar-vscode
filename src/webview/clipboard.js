'use strict';
// A copied prompt on the clipboard (panel-transcript.js `transcript.clipboard`). A message that is one picture is copied as that picture
// (Chromium writes PNG only, so others are drawn to PNG). Any other as plain text plus HTML with the pictures in it, the HTML marked so the
// composer asks the host for the files again (the plain text holds no marker). A webview cannot put files on the clipboard, nor a picture and
// text that every program reads as both.
const { h } = require('./dom');
const { TOKEN } = require('../core/message-images');

/** What the composer's paste looks for in the HTML. */
const MARK = 'data-familiar-copy';

const bytesOf = (data) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

async function pngOf({ mime, data }) {
  const blob = new Blob([bytesOf(data)], { type: mime });
  if (mime === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

/** The HTML of `text`: each `[Image #N]` of a picture is that picture, the rest of the pictures follow. O(length). */
function htmlOf(text, pictures) {
  const byN = new Map(pictures.map((p) => [p.n, p]));
  const image = (p) => h('img', { src: `data:${p.mime};base64,${p.data}`, alt: `[Image #${p.n}]` });
  const box = h('div', { [MARK]: '1', style: 'white-space: pre-wrap' });
  let at = 0;
  for (const match of text.matchAll(TOKEN)) {
    const found = byN.get(Number(match[1]));
    if (!found) continue;
    box.append(text.slice(at, match.index), image(found));
    byN.delete(found.n);
    at = match.index + match[0].length;
  }
  box.append(text.slice(at), ...[...byN.values()].map(image));
  return new XMLSerializer().serializeToString(box);
}

/** Text, and HTML with it when given, at once, inside the user's click: the page's own `copy` event, ahead of every other listener. */
function writeRich(text, html) {
  const onCopy = (event) => {
    event.clipboardData.setData('text/plain', text);
    if (html !== undefined) event.clipboardData.setData('text/html', html);
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  document.addEventListener('copy', onCopy, true);
  try {
    return document.execCommand('copy');
  } finally {
    document.removeEventListener('copy', onCopy, true);
  }
}

/** True once the clipboard holds the message; `text` is '' for a lone picture. Never rejects. */
async function writeMessage({ text, pictures }) {
  try {
    if (text) return writeRich(text, htmlOf(text, pictures));
    const png = await pngOf(pictures[0]);
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': png })]);
    return true;
  } catch {
    return false;
  }
}

module.exports = { writeMessage, writeRich, htmlOf, MARK };
