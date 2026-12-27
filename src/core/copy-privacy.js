'use strict';
// What must never lie on the client (no `vscode` import; docs/chat-panel/local-first.md, "No secrets"). The client's storage is plain files of the
// user's own profile, so the rule denies whole: an item in which a credential is recognised is not cut or masked, it is not stored at all, and
// the page asks the host for it. A wrong hit costs one item of the first screen; a miss would leave a credential behind.
const { CLASSES } = require('./redact');

/** The token shapes and key blocks the report redactor knows. Copies of its patterns, because a global one keeps its place between calls. */
const SECRETS = CLASSES.filter((each) => each.shape || each.id === 'private-key')
  .flatMap((each) => each.rules({}).map(([pattern]) => new RegExp(pattern.source, pattern.flags.replace('g', ''))));
/** Files that hold a sign-in: a call that names one is not stored, whatever it printed. `.env.example` and its like hold none. */
const SIGN_IN_FILE = /\.credentials\.json|\.claude\.json|(?<![\w.-])\.(?:netrc|pgpass|npmrc|git-credentials)\b|(?<![\w.-])\.env(?!\.(?:example|sample|template)\b)(?![\w-])|\bid_(?:rsa|dsa|ecdsa|ed25519)\b|\.(?:pem|p12|pfx|jks)\b/i;
/** The items that show calls and what they printed: a group of tool rows, a shell line. In prose the name of such a file is no secret. */
const CALLS = /"k":"(?:tools|shell)"/;

/** True when `text`, the JSON of an item or a message, must not be stored on the client. O(patterns x length). */
function isPrivate(text) {
  return SECRETS.some((pattern) => pattern.test(text)) || (CALLS.test(text) && SIGN_IN_FILE.test(text));
}

module.exports = { isPrivate };
