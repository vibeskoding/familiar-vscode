'use strict';
// A small PNG reader for the page tests (8-bit, not interlaced, RGB or RGBA, the format Page.captureScreenshot returns), and the measure of subpixel
// antialiasing: the share of ink pixels of a text region that carry colour fringes. Greyscale antialiasing leaves R = G = B on every edge pixel; LCD
// (subpixel) antialiasing does not. No dependency (zlib is Node's own).
const zlib = require('zlib');

/** `{ width, height, channels, data }` of a PNG buffer; data is the unfiltered scanlines. O(pixels). */
function decodePng(buffer) {
  let at = 8;
  let width;
  let height;
  let channels;
  const parts = [];
  while (at < buffer.length) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString('latin1', at + 4, at + 8);
    const body = buffer.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[12] !== 0) throw new Error('only 8-bit, not interlaced PNG');
      channels = { 2: 3, 6: 4 }[body[9]];
      if (!channels) throw new Error('only RGB or RGBA PNG');
    } else if (type === 'IDAT') parts.push(body);
    else if (type === 'IEND') break;
    at += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? data[y * stride + x - channels] : 0;
      const b = y ? data[(y - 1) * stride + x] : 0;
      const c = x >= channels && y ? data[(y - 1) * stride + x - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = a;
      else if (filter === 2) predictor = b;
      else if (filter === 3) predictor = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      data[y * stride + x] = (line[x] + predictor) & 255;
    }
  }
  return { width, height, channels, data };
}

/** Chroma of one pixel: the spread between its largest and smallest channel. */
const chroma = (image, i) => {
  const d = image.data;
  return Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
};

/**
 * `{ ink, fringed, share }`: the ink pixels are those that differ from the background (the most common pixel colour) by more than `inkDelta` in some
 * channel; fringed ones have chroma above `fringe`. Text on a grey background with greyscale antialiasing has share 0. O(pixels).
 */
function fringeShare(image, { inkDelta = 24, fringe = 28 } = {}) {
  const { data, channels, width, height } = image;
  const counts = new Map();
  for (let i = 0; i < data.length; i += channels) {
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  let best = 0;
  let background = 0;
  for (const [key, n] of counts) if (n > best) { best = n; background = key; }
  const bg = [(background >> 16) & 255, (background >> 8) & 255, background & 255];
  let ink = 0;
  let fringed = 0;
  for (let i = 0; i < width * height * channels; i += channels) {
    const delta = Math.max(Math.abs(data[i] - bg[0]), Math.abs(data[i + 1] - bg[1]), Math.abs(data[i + 2] - bg[2]));
    if (delta <= inkDelta) continue;
    ink += 1;
    if (chroma(image, i) > fringe) fringed += 1;
  }
  return { ink, fringed, share: ink ? fringed / ink : 0 };
}

module.exports = { decodePng, fringeShare };
