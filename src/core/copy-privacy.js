'use strict';
// What must never lie on the client (no `vscode` import; docs/chat-panel/local-first.md, "No secrets"). The client's storage is plain files of the
// user's own profile, so the rule denies whole: an item or a message in which a credential is recognised is not cut or masked, it is not stored
// at all. A wrong hit costs one item of the first screen; a miss would leave a credential behind. Runs on the host and in the page.
const { CLASSES, SEQUENCES, CONTROLS, IGNORABLE } = require('./redact');

/** The token shapes and key blocks the report redactor knows. Copies of its patterns, because a global one keeps its place between calls. */
const SECRETS = CLASSES.filter((each) => each.shape || each.id === 'private-key')
  .flatMap((each) => each.rules({}).map(([pattern]) => new RegExp(pattern.source, pattern.flags.replace('g', ''))));
/** Files that hold a sign-in: a call that names one is not stored, whatever it printed. `.env.example` and its like hold none. */
const SIGN_IN_FILE = /\.credentials\.json|\.claude\.json|(?<![\w.-])\.(?:netrc|pgpass|npmrc|git-credentials)\b|(?<![\w.-])\.env(?!\.(?:example|sample|template)\b)(?![\w-])|\bid_(?:rsa|dsa|ecdsa|ed25519)\b|\.(?:pem|p12|pfx|jks)\b/i;
/** The items that show calls and what they printed: a group of tool rows, a shell line. In prose the name of such a file is no secret. */
const CALLS = Object.freeze(['tools', 'shell']);
/** An escape written out, as in source code or in JSON that a tool printed: the `n` of `\n` would else count as the letter before a token. */
const WRITTEN_ESCAPE = /\\+(?:u[0-9a-f]{4}|x[0-9a-f]{2}|0[0-7]{2}|[a-z"'/])/gi;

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
  for (const read of readings(text)) if (SECRETS.some((pattern) => pattern.test(read)) || (ran && SIGN_IN_FILE.test(read))) return true;
  return false;
}

/**
 * True when `value` (an item, a message or a text) must not be stored on the client. Each text in it is read by itself, as it is and not as JSON writes it.
 * `ran`: it stands in an item that shows calls. O(patterns x length).
 */
function isPrivate(value, ran = false) {
  if (typeof value === 'string') return isPrivateText(value, ran);
  if (value === null || typeof value !== 'object') return false;
  const calls = ran || CALLS.includes(value.k);
  return Object.entries(value).some(([key, each]) => isPrivate(each, calls) || (!Array.isArray(value) && isPrivateText(key, calls)));
}

module.exports = { isPrivate };
