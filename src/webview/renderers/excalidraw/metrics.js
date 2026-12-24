'use strict';
// The fonts Excalidraw draws text with, by the `fontFamily` number of an element. `ascender`, `descender` and `em` place the baseline as
// Excalidraw does. `file` names the family in ./fonts (embedded in the drawing, so it looks the same without any network); a family without
// one (Helvetica) uses the machine's fonts.
const FAMILIES = Object.freeze({
  1: { name: 'Virgil', file: 'virgil', ascender: 886, descender: -374, em: 1000, lineHeight: 1.25, fallback: 'cursive' },
  2: { name: 'Helvetica', ascender: 1577, descender: -471, em: 2048, lineHeight: 1.15, fallback: 'Arial, sans-serif' },
  3: { name: 'Cascadia Code', file: 'cascadia', ascender: 1900, descender: -480, em: 2048, lineHeight: 1.2, fallback: 'Consolas, monospace' },
  5: { name: 'Excalifont', file: 'excalifont', ascender: 886, descender: -374, em: 1000, lineHeight: 1.25, fallback: 'cursive' },
  6: { name: 'Nunito', file: 'nunito', ascender: 1011, descender: -353, em: 1000, lineHeight: 1.25, fallback: 'sans-serif' },
  7: { name: 'Lilita One', file: 'lilita', ascender: 923, descender: -220, em: 1000, lineHeight: 1.15, fallback: 'sans-serif' },
  8: { name: 'Comic Shanns', file: 'comicshanns', ascender: 750, descender: -250, em: 1000, lineHeight: 1.25, fallback: 'cursive' },
});
const familyOf = (id) => (Number.isInteger(id) && FAMILIES[id]) || FAMILIES[5];

module.exports = { FAMILIES, familyOf };
