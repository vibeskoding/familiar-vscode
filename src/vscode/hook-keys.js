'use strict';
// The key pair that signs approval decisions, kept in the editor's secret storage (the operating system's keychain where there is one). The
// private key never leaves the extension host: not the environment, not a settings file, not the spool (src/core/spool-auth.js). One pair
// per editor profile, shared by its windows, so every window signs what every hook of that profile verifies. Two windows that start at the
// same moment must end with the same pair: the first use is serialised by a lock file made with `wx` (it fails when the file exists), and the
// pair that ends up in the storage is read back and is the one returned.
const fs = require('fs');
const spoolAuth = require('../core/spool-auth');

const SECRET_NAME = 'familiar.hookKeys';
const LOCK_TRIES = 100;
const LOCK_WAIT_MS = 50;
/** A lock older than this was left by a window that died inside the critical section (it holds the lock for one secret-storage write). */
const LOCK_STALE_MS = 30000;
/** How long the secret storage may take before the panel says approvals are unavailable (a working keychain answers in milliseconds). */
const KEYS_WAIT_MS = 5000;
const PROBE_DIGEST = '0'.repeat(64);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The stored pair when it is usable, else undefined. */
async function readPair(secrets) {
  const stored = await secrets.get(SECRET_NAME);
  if (!stored) return undefined;
  try {
    const keys = JSON.parse(stored);
    spoolAuth.signerOf(keys).sign('1-1', PROBE_DIGEST, 'probe');
    return { publicKey: keys.publicKey, privateKey: keys.privateKey };
  } catch {
    return undefined;
  }
}

/** Take the lock file, waiting for another window that holds it; a stale lock is removed. Resolves a release function, or undefined when the lock stayed busy. */
async function takeLock(lockFile) {
  for (let attempt = 0; attempt < LOCK_TRIES; attempt += 1) {
    try {
      const handle = await fs.promises.open(lockFile, 'wx', 0o600);
      await handle.close();
      return () => fs.promises.unlink(lockFile).catch(() => {});
    } catch (e) {
      if (!e || e.code !== 'EEXIST') return undefined;
      const age = await fs.promises.stat(lockFile).then((st) => Date.now() - st.mtimeMs, () => 0);
      if (age > LOCK_STALE_MS) await fs.promises.unlink(lockFile).catch(() => {});
      else await delay(LOCK_WAIT_MS);
    }
  }
  return undefined;
}

/**
 * `{ publicKey, privateKey }` from the secret storage, made and stored on first use. A stored value that is not a usable pair is replaced.
 * `lockFile` is a path in the extension's own storage, shared by all windows of the profile. The returned pair is read back from the storage.
 */
async function loadKeys(secrets, { lockFile } = {}) {
  if (!secrets || typeof secrets.get !== 'function') throw new Error('no secret storage');
  const found = await readPair(secrets);
  if (found) return found;
  const release = lockFile ? await takeLock(lockFile) : undefined;
  try {
    const again = await readPair(secrets);
    if (again) return again;
    await secrets.store(SECRET_NAME, JSON.stringify(spoolAuth.generateKeys()));
    const stored = await readPair(secrets);
    if (!stored) throw new Error('the signing key could not be stored');
    return stored;
  } finally {
    if (release) await release();
  }
}

/**
 * `loadKeys` bounded: calls `onKeys(keys)` when the pair arrives, whenever that is, and `onUnavailable(reason)` when the storage failed or has not answered
 * within `waitMs` (a Linux machine with no working keyring never answers). Nothing here blocks: the caller starts without keys and learns later.
 * There is no fallback key in a file: a key the agent's own shell can read would let it forge the decisions this signature protects.
 * Resolves when the first of the two outcomes is delivered; a late answer after a timeout still reaches `onKeys`. Timers are cleared.
 */
function loadKeysBounded(secrets, { lockFile, waitMs = KEYS_WAIT_MS, onKeys, onUnavailable, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer;
  const wait = new Promise((resolve) => {
    timer = setTimer(() => {
      onUnavailable('the secret storage did not answer');
      resolve();
    }, waitMs);
  });
  const load = loadKeys(secrets, { lockFile }).then((keys) => {
    clearTimer(timer);
    onKeys(keys);
  }, (error) => {
    clearTimer(timer);
    onUnavailable(error && error.message ? error.message : 'the secret storage failed');
  });
  return Promise.race([wait, load]);
}

module.exports = { loadKeys, loadKeysBounded, SECRET_NAME, KEYS_WAIT_MS };
