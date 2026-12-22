'use strict';
// The key pair that signs approval decisions, kept in the editor's secret storage (the operating system's keychain where there is one). The
// private key never leaves the extension host: not the environment, not a settings file, not the spool (src/core/spool-auth.js). One pair
// per editor profile, shared by its windows, so every window signs what every hook of that profile verifies.
const spoolAuth = require('../core/spool-auth');

const SECRET_NAME = 'familiar.hookKeys';

/** `{ publicKey, privateKey }` from the secret storage, made and stored on first use. A stored value that is not a usable pair is replaced. */
async function loadKeys(secrets) {
  if (!secrets || typeof secrets.get !== 'function') throw new Error('no secret storage');
  const stored = await secrets.get(SECRET_NAME);
  if (stored) {
    try {
      const keys = JSON.parse(stored);
      spoolAuth.signerOf(keys).sign('1-1', 'probe');
      return { publicKey: keys.publicKey, privateKey: keys.privateKey };
    } catch {
      // Not a usable pair: a new one replaces it (hooks that held the old public key fall open until they are refreshed).
    }
  }
  const made = spoolAuth.generateKeys();
  await secrets.store(SECRET_NAME, JSON.stringify(made));
  return made;
}

module.exports = { loadKeys, SECRET_NAME };
