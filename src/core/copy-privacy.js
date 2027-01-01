'use strict';
// What must never lie on the client (no `vscode` import; docs/chat-panel/local-first.md, "No secrets"). The client's storage is plain files of the
// user's own profile, so the rule denies whole: an item or a message in which a credential is recognised is not cut or masked, it is not stored
// at all. A wrong hit costs one item of the first screen; a miss would leave a credential behind. Runs on the host and in the page.
const { CLASSES, SEQUENCES, CONTROLS, IGNORABLE } = require('./redact');

/**
 * Every class of credentials the report redactor has (redact.js, `credential`), as `[pattern, mark]`: a rule whose mark is a function decides each match itself
 * (`tokens: 12` is a count).
 */
const SECRETS = CLASSES.filter((each) => each.credential).flatMap((each) => each.rules({}));
const finds = (text, [pattern, mark]) => (typeof mark !== 'function' ? text.search(pattern) >= 0 : [...text.matchAll(pattern)].some((match) => mark(...match) !== match[0]));
/** Files that hold a sign-in: a call that names one is not stored, whatever it printed. `.env.example` and its like hold none. */
const SIGN_IN_FILES = Object.freeze([
  /\.claude\.json|\b(?:credentials?|creds)\.(?:json|csv|ya?ml|ini|txt|md)\b/i,
  /(?<![\w.-])\.(?:netrc|pgpass|npmrc|pypirc|htpasswd|git-credentials)\b/i,
  /(?<![\w.-])\.env(?:rc)?(?!\.(?:example|sample|template)\b)(?![\w-])/i,
  /\.(?:aws[\\/]+credentials|kube[\\/]+config|docker[\\/]+config\.json)\b|\bgh[\\/]+hosts\.yml\b/i,
  /\bid_(?:rsa|dsa|ecdsa|ed25519)\b|\.(?:pem|p12|pfx|jks)\b/i,
  // `server.key` as a file: not a field of an object, which code compares, calls, reads on from or passes along.
  /(?<![\w.$)\]-])[\w-]{1,64}(?:\.[\w-]{1,64}){0,4}\.key(?![\w.([-]|["'`]?\s*(?:[=!<>]?=|[?:,+)\]}]))/i,
]);
/** True when the path `file` names a sign-in file. Its folder counts (`.aws/credentials`), the folders above it do not. O(length). */
function isSignInFile(file) {
  const name = String(file).split(/[\\/]/).slice(-2).join('/');
  return SIGN_IN_FILES.some((pattern) => pattern.test(name));
}

/** The items that show calls and what they printed: a group of tool rows, a shell line. In prose the name of such a file is no secret. */
const CALLS = Object.freeze(['tools', 'shell']);
/** An escape written out, as in source code or in JSON that a tool printed: the `n` of `\n` would else count as the letter before a token. */
const WRITTEN_ESCAPE = /(?<!\\)\\+(?:u[0-9a-f]{4}|x[0-9a-f]{2}|0[0-7]{2}|[a-z"'/])/gi;

/** `text` as it is, and read without what the eye does not see (colours, controls, invisible characters): that may join a token's parts or end the word before it. */
function* readings(text) {
  yield text;
  for (const gap of ['', ' ']) {
    const plain = text.replace(SEQUENCES, gap).replace(CONTROLS, gap).replace(IGNORABLE, gap);
    if (plain === text) break;
    yield plain;
  }
  if (text.includes('\\')) yield text.replace(WRITTEN_ESCAPE, ' ');
}

function isPrivateText(text, ran) {
  for (const read of readings(text)) if (SECRETS.some((rule) => finds(read, rule)) || (ran && SIGN_IN_FILES.some((pattern) => pattern.test(read)))) return true;
  return false;
}

/**
 * True when `value` (an item, a message or a text) must not be stored on the client. Each text in it is read by itself, as it is and not as JSON writes it.
 * `ran`: it stands in an item that shows calls. O(patterns x length): every pattern is bounded, or starts where no other match can.
 */
function isPrivate(value, ran = false) {
  if (typeof value === 'string') return isPrivateText(value, ran);
  if (value === null || typeof value !== 'object') return false;
  const calls = ran || CALLS.includes(value.k);
  if (Array.isArray(value)) return value.some((each) => isPrivate(each, calls));
  // A name and its value say it together: a field, and a `{ k, v }` row of a call's input.
  if (typeof value.k === 'string' && typeof value.v === 'string' && isPrivateText(`${value.k}: ${value.v}`, calls)) return true;
  return Object.entries(value).some(([key, each]) => (typeof each === 'string' ? isPrivateText(`${key}: ${each}`, calls) : isPrivateText(key, calls) || isPrivate(each, calls)));
}

module.exports = { isPrivate, isSignInFile };
