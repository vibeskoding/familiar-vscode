'use strict';
// What the preview panel hides until the reader asks: values that look like a credential. A value is one when its name says so (a token, a
// key, a password, an Authorization or Cookie header) or its shape does (a known token prefix, a JWT, `Bearer x`, a password in a URL).
// This only keeps a value off the screen; Copy source still gives the file as it is. Pure. O(length) per call.
const { CLASSES } = require('../core/redact');

const SECRET_NAME = /token|secret|passw|passphrase|passcode|pwd|credential|authorization|cookie|api[-_]?key|access[-_]?key|private[-_]?key|connection[-_]?string|[-_.](?:key|auth|pat)$/i;
/** A number is a secret only under a password-like name: `max_tokens: 4096` is a count. */
const NUMERIC_SECRET_NAME = /passw|passcode|passphrase|pwd/i;
/** A reference to a secret held elsewhere (`$TOKEN`, `${env:TOKEN}`) is not the secret. */
const REFERENCE = /^\$\{?[A-Za-z_][\w:.]*\}?$/;
const NOT_A_VALUE = /^(?:true|false|null|none|undefined)$/i;
const NUMBER = /^-?\d[\d.]*$/;

const shapesOf = (id) => CLASSES.find((each) => each.id === id).rules({}).map(([pattern]) => pattern);
/** Each pattern hides its whole match, or what follows group 1 when it has one. */
const SHAPES = [
  ...shapesOf('known-token'), ...shapesOf('jwt'),
  /\b((?:bearer|basic)[ \t]{1,8})[A-Za-z0-9._~+/=-]{8,}/gi,
  /(:\/\/[^\s:/?#@"']{0,128}:)[^\s/"'@]{1,256}(?=@)/g,
];

/** `name: value`, `"name": "value"`, `name=value` and header lines; a header hides the rest of its line. */
const ASSIGNMENT = /(?<![\w.-])(["']?)([A-Za-z0-9_.-]{1,80})\1([ \t]{0,8}(?::|=>?)[ \t]{0,8})("(?:[^"\\\r\n]|\\.)*"|'[^'\r\n]*'|[^\s,;{}[\]"'][^\r\n,;}\]]*)/g;

/** True when `value` (unquoted) under `name` is to be hidden. */
function isSecret(name, value) {
  if (!value || REFERENCE.test(value) || NOT_A_VALUE.test(value)) return false;
  if (name && SECRET_NAME.test(name) && (NUMERIC_SECRET_NAME.test(name) || !NUMBER.test(value))) return true;
  return SHAPES.some((pattern) => value.search(pattern) >= 0);
}

/** The `[from, to)` ranges of `text` to hide, sorted and apart, found line by line (not for JSON: see `jsonSpans`). O(length). */
function textSpans(text) {
  const found = [];
  for (const match of text.matchAll(ASSIGNMENT)) {
    const [all, , name, , raw] = match;
    const quoted = raw[0] === '"' || raw[0] === "'";
    const value = quoted ? raw.slice(1, -1) : raw.trimEnd();
    if (!isSecret(name, value)) continue;
    const from = match.index + all.length - raw.length + (quoted ? 1 : 0);
    found.push([from, from + value.length]);
  }
  for (const pattern of SHAPES) {
    for (const match of text.matchAll(pattern)) found.push([match.index + (match[1] || '').length, match.index + match[0].length]);
  }
  return merged(found);
}

function merged(ranges) {
  const out = [];
  for (const [from, to] of ranges.sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

module.exports = { isSecret, textSpans, SECRET_NAME };
