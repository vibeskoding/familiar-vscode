'use strict';
// Which links of a transcript may be opened (no `vscode` import, no Node-only module: the page uses it too). Transcript content is
// untrusted: only http, https and mailto links are ever offered, the page never navigates by itself, and the host checks again
// before it hands a link to the operating system (the page that sends a link is not trusted either).

const MAX_URL_CHARS = 2048;
const ALLOWED = new Set(['http:', 'https:', 'mailto:']);
// A control character, a space or any other character that must not appear in a link as written (a URL shows them percent-encoded).
const FORBIDDEN = /[\u0000-\u0020\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;

/**
 * The normalised link of `value` when it may be opened, else undefined: at most 2,048 characters, none of the forbidden
 * characters, a scheme of http, https or mailto, no user name or password in a web address (`https://bank.example@evil.example`
 * shows the wrong host), and a host for a web address. Never throws. O(length).
 */
function safeUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_URL_CHARS || FORBIDDEN.test(value)) return undefined;
  let url;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (!ALLOWED.has(url.protocol)) return undefined;
  if (url.protocol !== 'mailto:' && (!url.hostname || url.username || url.password)) return undefined;
  return url.href;
}

/** Characters that end an address written in running text or code. */
const URL_END = new Set([' ', '\t', '\n', '\r', '"', "'", '`', '<', '>', '|', '\\', '{', '}', '^']);
const URL_TAIL = new Set(['.', ',', ';', ':', '!', '?', '*']);
const CLOSERS = { ')': '(', ']': '[' };
const isWordChar = (c) => /[A-Za-z0-9]/.test(c || '');

/** Where the address that starts at `from` ends: at a delimiter, without the punctuation of the sentence or a bracket it did not open. O(length of the address). */
function urlEnd(text, from) {
  let end = from;
  while (end < text.length && !URL_END.has(text[end])) end++;
  const open = { '(': 0, '[': 0 };
  const close = { ')': 0, ']': 0 };
  for (let i = from; i < end; i++) {
    if (text[i] in open) open[text[i]]++;
    else if (text[i] in close) close[text[i]]++;
  }
  for (;;) {
    const last = text[end - 1];
    if (last in close && close[last] > open[CLOSERS[last]]) close[last]--;
    else if (!URL_TAIL.has(last)) return end;
    end--;
  }
}

/** `{ start, end, url }` of every http and https address in `text` that may be opened (`safeUrl`), in order. O(length). */
function scanUrls(text) {
  const out = [];
  const found = /https?:\/\//g;
  for (let match = found.exec(text); match; match = found.exec(text)) {
    if (isWordChar(text[match.index - 1])) continue;
    const end = urlEnd(text, match.index);
    const url = safeUrl(text.slice(match.index, end));
    if (url) out.push({ start: match.index, end, url });
    found.lastIndex = Math.max(end, found.lastIndex);
  }
  return out;
}

module.exports = { safeUrl, scanUrls, MAX_URL_CHARS };
