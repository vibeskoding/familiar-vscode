'use strict';
const { detector } = require('../detect-input');

module.exports = detector([
  { kind: 'svg', langs: ['svg'], mimes: ['image/svg+xml'], exts: ['svg'], magic: (head) => /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[^]*?-->\s*)?<svg[\s>]/i.test(head) },
  {
    kind: 'image', mimes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], exts: ['png', 'jpg', 'jpeg', 'gif', 'webp'],
    magic: (head) => head.startsWith('\x89PNG\r\n\x1a\n') || head.startsWith('\xff\xd8\xff') || head.startsWith('GIF87a') || head.startsWith('GIF89a') || (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP'),
  },
]);
