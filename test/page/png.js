'use strict';
// A minimal PNG reader for the page tests (8-bit RGB or RGBA, no interlace: what Page.captureScreenshot returns), so a test can measure pixels without a dependency.
const zlib = require('zlib');

/** `{ width, height, channels, data }` of a PNG buffer; O(pixels). */
function decodePng(buf) {
  let pos = 8;
  let width;
  let height;
  let channels = 4;
  const idat = [];
  while (pos < buf.length) {
    const length = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const chunk = buf.subarray(pos + 8, pos + 8 + length);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      if (chunk[8] !== 8 || (chunk[9] !== 6 && chunk[9] !== 2) || chunk[12] !== 0) throw new Error(`unsupported PNG: ${[...chunk.subarray(8, 13)]}`);
      channels = chunk[9] === 6 ? 4 : 3;
    }
    if (type === 'IDAT') idat.push(chunk);
    pos += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? data[y * stride + x - channels] : 0;
      const b = y ? data[(y - 1) * stride + x] : 0;
      const c = x >= channels && y ? data[(y - 1) * stride + x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      data[y * stride + x] = v & 255;
    }
  }
  return { width, height, channels, data };
}

/**
 * The ink height of the glyphs inside `rect` (device pixels): the sum over rows of the strongest ink coverage in the row, where coverage is the distance of a pixel
 * from the background at the rect's top-left corner, relative to the strongest distance in the rect. It reads anti-aliased edges as fractions of a pixel. O(rect).
 */
function inkHeight(img, rect) {
  const at = (x, y) => (y * img.width + x) * img.channels;
  const bg = [0, 1, 2].map((k) => img.data[at(rect.x, rect.y) + k]);
  const dist = (x, y) => Math.max(...[0, 1, 2].map((k) => Math.abs(img.data[at(x, y) + k] - bg[k])));
  let peak = 0;
  for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) peak = Math.max(peak, dist(x, y));
  if (peak < 40) return 0;
  let sum = 0;
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    let row = 0;
    for (let x = rect.x; x < rect.x + rect.w; x++) row = Math.max(row, dist(x, y) / peak);
    sum += row;
  }
  return sum;
}

module.exports = { decodePng, inkHeight };
