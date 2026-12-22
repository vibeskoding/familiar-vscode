'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const auth = require('../../src/core/spool-auth');

const ID = '1766000000000000000-4242';
const DIGEST = auth.digestOf(Buffer.from('{"tool_name":"Bash"}'));
const TEXT = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}';

test('generateKeys: a public key that fits the hook argument shape and a private key that signs', () => {
  const keys = auth.generateKeys();
  assert.ok(auth.isPublicKey(keys.publicKey));
  assert.match(keys.privateKey, /^-----BEGIN PRIVATE KEY-----/);
  assert.notEqual(auth.generateKeys().publicKey, keys.publicKey, 'a new pair each time');
  const signature = auth.sign(keys.privateKey, ID, DIGEST, TEXT);
  assert.match(signature, /^[A-Za-z0-9+/]{86}==$/);
  assert.equal(auth.verify(keys.publicKey, ID, DIGEST, TEXT, signature), true);
});

test('verify: true positive, and every false positive is refused (other key, other id, other text, edited signature, malformed input)', () => {
  const keys = auth.generateKeys();
  const other = auth.generateKeys();
  const signature = auth.sign(keys.privateKey, ID, DIGEST, TEXT);
  assert.equal(auth.verify(other.publicKey, ID, DIGEST, TEXT, signature), false, 'another key');
  assert.equal(auth.verify(keys.publicKey, '1766000000000000001-4242', DIGEST, TEXT, signature), false, 'another request');
  assert.equal(auth.verify(keys.publicKey, ID, DIGEST, `${TEXT} `, signature), false, 'one byte more');
  assert.equal(auth.verify(keys.publicKey, ID, DIGEST, TEXT.replace('allow', 'deny'), signature), false, 'edited decision');
  const flipped = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  assert.equal(auth.verify(keys.publicKey, ID, DIGEST, TEXT, flipped), false, 'edited signature');
  assert.equal(auth.verify(keys.publicKey, ID, auth.digestOf(Buffer.from('{"tool_name":"Bash "}')), TEXT, signature), false, 'other request bytes: a swapped or replayed request');
  for (const digest of [undefined, '', 'abc', DIGEST.toUpperCase(), `${DIGEST}0`]) assert.equal(auth.verify(keys.publicKey, ID, digest, TEXT, signature), false, String(digest));
  for (const bad of [undefined, null, '', 'x', `${signature}A`, signature.slice(1), 5, {}]) assert.equal(auth.verify(keys.publicKey, ID, DIGEST, TEXT, bad), false, String(bad));
  for (const bad of [undefined, null, '', 'short', `${keys.publicKey}!`, 5]) assert.equal(auth.verify(bad, ID, DIGEST, TEXT, signature), false, String(bad));
});

test('a signature is bound to its purpose: a signature of the bare text without the domain does not verify', () => {
  const keys = auth.generateKeys();
  const naive = crypto.sign(null, Buffer.from(`${ID}\n${DIGEST}\n${TEXT}`), crypto.createPrivateKey(keys.privateKey)).toString('base64');
  assert.equal(auth.verify(keys.publicKey, ID, TEXT, naive), false);
});

test('Unicode text signs and verifies byte for byte', () => {
  const keys = auth.generateKeys();
  const text = '{"message":"é ü 日本語 ‮ 😀"}';
  assert.equal(auth.verify(keys.publicKey, ID, DIGEST, text, auth.sign(keys.privateKey, ID, DIGEST, text)), true);
  assert.equal(auth.verify(keys.publicKey, ID, DIGEST, text.normalize('NFD'), auth.sign(keys.privateKey, ID, DIGEST, text)), false);
});

test('decision file: the signature, a line break, the text; a file with no line break has no parts', () => {
  assert.equal(auth.encodeDecisionFile('SIG', TEXT), `SIG\n${TEXT}`);
  assert.deepEqual(auth.decodeDecisionFile(`SIG\n${TEXT}`), { signature: 'SIG', text: TEXT });
  assert.deepEqual(auth.decodeDecisionFile('\nrest'), { signature: '', text: 'rest' });
  assert.equal(auth.decodeDecisionFile(TEXT), undefined);
  assert.equal(auth.decodeDecisionFile(undefined), undefined);
});

test('signerOf: signs with the private key, exposes only the public key, refuses a broken pair', () => {
  const keys = auth.generateKeys();
  const signer = auth.signerOf(keys);
  assert.deepEqual(Object.keys(signer).sort(), ['publicKey', 'sign', 'signAck']);
  assert.equal(auth.verify(signer.publicKey, ID, DIGEST, TEXT, signer.sign(ID, DIGEST, TEXT)), true);
  assert.throws(() => signer.sign(ID, 'not a digest', TEXT), /request digest/);
  assert.throws(() => auth.signerOf({ publicKey: 'x', privateKey: keys.privateKey }), /not a key pair/);
  assert.throws(() => auth.signerOf({ publicKey: keys.publicKey }), /not a key pair/);
});

test('the hook program verifies exactly what this module signs (the two copies of the message agree)', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '..', '..', 'media', 'hook', 'familiar-hook.js'), 'utf8');
  assert.match(source, /const DOMAIN = 'familiar-decision-v2';/);
  assert.match(source, /`\$\{DOMAIN\}\\n\$\{id\}\\n\$\{digest\}\\n\$\{text\}`/);
});
