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

module.exports = { safeUrl, MAX_URL_CHARS };
