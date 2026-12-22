'use strict';
// Who may answer an approval request (no `vscode` import). A decision file is signed by the extension host with an Ed25519 private key that
// lives only in the host (VS Code's secret storage, never in the environment, a settings file or the spool). The hook program holds the
// matching public key as one of its arguments and prints a decision only when the signature holds. So a process of the session itself (the
// agent's own shell) cannot approve its own permission request by writing into the spool: it can read the spool path and the public key,
// and neither lets it sign. The signature covers the request id and the exact decision text, so a signed decision cannot be moved to another
// request or edited. Complexity: O(decision size) per sign or verify. The hook program carries its own copy of `verify` (media/hook cannot
// import from src/); test/core/spool-auth.test.js pins the two together.
const crypto = require('crypto');

const DOMAIN = 'familiar-decision-v1';
const KEY_B64 = /^[A-Za-z0-9+/]{40,120}={0,2}$/;
const SIGNATURE_B64 = /^[A-Za-z0-9+/]{86}==$/;

/** A new key pair: `{ publicKey, privateKey }`, the public key as base64 of its SPKI DER (safe in arguments), the private key as PKCS8 PEM. */
function generateKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

/** True when `value` looks like a public key as `generateKeys` writes it. */
const isPublicKey = (value) => typeof value === 'string' && KEY_B64.test(value);

const message = (id, text) => Buffer.from(`${DOMAIN}\n${id}\n${text}`, 'utf8');

/** The base64 signature of `text` for request `id`. */
function sign(privateKeyPem, id, text) {
  return crypto.sign(null, message(id, text), crypto.createPrivateKey(privateKeyPem)).toString('base64');
}

/** True when `signature` is a valid signature of `text` for request `id` under `publicKey`; any malformed input is false, never a throw. */
function verify(publicKey, id, text, signature) {
  if (!isPublicKey(publicKey) || typeof signature !== 'string' || !SIGNATURE_B64.test(signature)) return false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    return crypto.verify(null, message(id, text), key, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

/** The content of a decision file: the signature, a line break, the decision JSON. */
const encodeDecisionFile = (signature, text) => `${signature}\n${text}`;

/** `{ signature, text }` of a decision file's content, or undefined when it has no signature line. */
function decodeDecisionFile(content) {
  if (typeof content !== 'string') return undefined;
  const at = content.indexOf('\n');
  return at < 0 ? undefined : { signature: content.slice(0, at), text: content.slice(at + 1) };
}

/** A signer for the host: `{ publicKey, sign(id, text) }` over one key pair. */
function signerOf({ publicKey, privateKey }) {
  if (!isPublicKey(publicKey) || typeof privateKey !== 'string') throw new Error('not a key pair');
  return { publicKey, sign: (id, text) => sign(privateKey, id, text) };
}

module.exports = { generateKeys, isPublicKey, sign, verify, encodeDecisionFile, decodeDecisionFile, signerOf };
