'use strict';
// The widths of the chat column (no `vscode` import): `normal` is the column-max of the tokens, `wide` is column-wide, `full` the whole panel.
const WIDTHS = Object.freeze(['normal', 'wide', 'full']);

/** `value` when it is a width, else `normal` (a missing or mistyped setting). */
const normalizeWidth = (value) => (WIDTHS.includes(value) ? value : 'normal');

module.exports = { WIDTHS, normalizeWidth };
