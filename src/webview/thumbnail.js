'use strict';
// A small cover-fit thumbnail of a picture, made in the page: the picture is decoded off the main thread (`createImageBitmap`), drawn once
// into a small canvas and kept as a short data URL, so a large picture never stays in the page and never blocks it. Page code (no `vscode`).

/** Thumbnail size in pixels: twice the chip's 25 x 18, for sharp edges on a dense screen. */
const THUMB_W = 50;
const THUMB_H = 36;

/** `source` (an ImageBitmap or a decoded Image of `width` x `height`) drawn cover-fit into a thumbnail canvas, as a PNG data URL, or undefined. */
function paint(source) {
  const width = source.width;
  const height = source.height;
  if (!width || !height) return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_W;
  canvas.height = THUMB_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  const scale = Math.max(THUMB_W / width, THUMB_H / height);
  const w = width * scale;
  const h = height * scale;
  ctx.drawImage(source, (THUMB_W - w) / 2, (THUMB_H - h) / 2, w, h);
  return canvas.toDataURL('image/png');
}

/**
 * The thumbnail (a `THUMB_W` x `THUMB_H` PNG data URL) of the picture `blob`, cropped to fill, or undefined when it does not decode (a type the
 * browser cannot read, a damaged file). Async: the decode runs off the page thread; the page thread only draws the small canvas. O(thumbnail pixels).
 */
async function thumbnailOf(blob) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    return undefined;
  }
  try {
    return paint(bitmap);
  } finally {
    if (bitmap.close) bitmap.close();
  }
}

/** The thumbnail of a base64 picture of type `mime`: an `Image` on a data URL (the page's CSP allows `img-src data:`, not `connect-src`), decoded with `decode()` off the page thread. */
async function thumbnailOfBase64(mime, base64) {
  const image = new Image();
  image.src = `data:${mime};base64,${base64}`;
  try {
    await image.decode();
  } catch {
    return undefined;
  }
  return paint(image);
}

module.exports = { thumbnailOf, thumbnailOfBase64, THUMB_W, THUMB_H };
