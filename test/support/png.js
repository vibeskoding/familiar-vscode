'use strict';
// A solid-colour PNG of any size, built with zlib only (for tests that need a picture the browser really decodes).
const zlib = require('zlib');

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let r = 0xffffffff;
  for (const x of buf) r = TABLE[(r ^ x) & 255] ^ (r >>> 8);
  return (r ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
}

/** A `width` x `height` RGB PNG whose pixel (x, y) is `colorAt(x, y)` ([r, g, b]). O(width x height). */
function paintedPng(width, height, colorAt) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const rgb = colorAt(x, y);
      for (let i = 0; i < 3; i += 1) raw[y * stride + 1 + x * 3 + i] = rgb[i];
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A `width` x `height` RGB PNG filled with `rgb` ([r, g, b]). */
const png = (width, height, rgb = [200, 60, 60]) => paintedPng(width, height, () => rgb);

const pngUrl = (width, height, rgb) => `data:image/png;base64,${png(width, height, rgb).toString('base64')}`;

module.exports = { png, pngUrl, paintedPng };
