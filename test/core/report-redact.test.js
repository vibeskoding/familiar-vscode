'use strict';
// The redaction and the fingerprint of a problem report, against the vectors the mobile app shares (docs/report-format.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const { redactReport, CLASSES } = require('../../src/core/redact');
const { reportFingerprint } = require('../../src/core/report');
const vectors = require('../fixtures/report-vectors.json');

test('no hostile sample leaves its marked part or this machine\'s names behind', () => {
  for (const v of vectors.redact) assert.doesNotMatch(redactReport(v.in, vectors.context), /canary|\bada\b|workbench/i, v.in);
});

test('the marked part of every reviewer sample is gone', () => {
  for (const v of vectors.redact) for (const mark of v.gone || []) assert.ok(!redactReport(v.in, vectors.context).includes(mark), `${v.class}: ${mark}`);
});

test('every vector: the secret goes and the words around it stay', () => {
  for (const v of vectors.redact) assert.equal(redactReport(v.in, vectors.context), v.out, `${v.class}: ${v.in}`);
});

test('every class has at least one vector', () => {
  const covered = new Set(vectors.redact.map((v) => v.class));
  assert.deepEqual(CLASSES.map((c) => c.id).filter((id) => !covered.has(id)), []);
});

test('false positives: versions, times, code names and plain words stay as they are', () => {
  for (const text of vectors.keep) assert.equal(redactReport(text, vectors.context), text);
});

test('a second pass changes nothing, and nothing but a string gives nothing', () => {
  for (const v of vectors.redact) assert.equal(redactReport(v.out, vectors.context), v.out, v.in);
  for (const value of [undefined, null, 3, {}]) assert.equal(redactReport(value), '');
});

test('Windows home in both slash forms and as JSON, a short or missing name, and an extra class', () => {
  const context = { home: 'C:\\Users\\Ada', user: 'jo', host: '' };
  assert.equal(redactReport('C:\\Users\\Ada\\p c:/users/ada/q C:\\\\Users\\\\Ada\\\\r', context), '~/[path] ~/[path] ~/[path]');
  assert.equal(redactReport('jo said no', context), 'jo said no', 'a name under 3 characters is not a whole-word rule');
  const extra = [{ id: 'push-token', rules: () => [[/ExponentPushToken\[[^\]]*\]/g, '[push-token]']] }];
  assert.equal(redactReport('to ExponentPushToken[abc]', context, extra), 'to [push-token]');
});

test('secret rules run before extra classes: hiding a word that names a secret does not show its value', () => {
  const extra = [{ id: 'hidden-words', rules: () => [[/Reset password|password/gi, '[hidden]']] }];
  for (const text of ['password: Zq7canary', 'Reset password: Zq7canary']) assert.doesNotMatch(redactReport(text, vectors.context, extra), /canary|password/i);
});

test('normalisation only adds redaction: with controls and width forms put anywhere, nothing the plain rules take out survives', () => {
  const inserts = ['\0', '\f', '\x0b', '\x85', '\x1b[0m', '\u200b', '\u2063', '\u00b4', '\u00a8', '\uff41', '\uff1d', ' ', '\n', '\x1b[32m', '\x1b]0;t\x07', '\x9b1m', '️', '\r\n', '=', ':'];
  // The rules on the text as it is: what Familiar took out before any normalisation.
  const plainRules = (text) => CLASSES.filter((c) => !c.alone)
    .reduce((out, c) => c.rules(vectors.context).reduce((t, [pattern, mark]) => t.replace(pattern, mark), out), text);
  const seen = (text) => text.replace(/\r\n/g, '\n').replace(/\x1b\][^\x07\x1b\n]*\x07|(?:\x1b\[|\x9b)[0-9;]*m/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').replace(/\[[a-z-]+\]/g, ' ').replace(/\p{Default_Ignorable_Code_Point}/gu, '').normalize('NFKC');
  const words = (text) => seen(text).match(/[A-Za-z0-9]{4,}/g) || [];
  let state = 1;
  const next = (n) => (state = (state * 48271) % 2147483647) % n;
  for (const v of vectors.redact) {
    for (let round = 0; round < 80; round += 1) {
      let text = v.in;
      for (let i = next(3); i >= 0; i -= 1) {
        const at = next(text.length + 1);
        text = text.slice(0, at) + inserts[next(inserts.length)] + text.slice(at);
      }
      const before = seen(plainRules(text));
      const after = seen(redactReport(text, vectors.context));
      for (const word of words(text)) if (!before.includes(word)) assert.ok(!after.includes(word), `${JSON.stringify(text)} shows ${word}`);
    }
  }
});

test('noise at the start of a token and inside it, of any kinds: the token is still taken out', () => {
  const kinds = ['\x1b[0m', '\x1b[32m', '\x1b]0;t\x07', '\0', '\f', '\x85', '​', '⁣', '️'];
  const tokens = ['AKIAZQ7LEAK7ABCDEFGH', 'ghp_Zq7leakAbCdEf12', 'tskey-auth-Zq7leak13'];
  let state = 1;
  const next = (n) => (state = (state * 48271) % 2147483647) % n;
  for (let round = 0; round < 1500; round += 1) {
    // Noise goes between two characters of the token, never inside another sequence.
    const parts = [...tokens[next(tokens.length)]];
    for (let i = next(3); i >= 0; i -= 1) parts[next(parts.length - 1)] += kinds[next(kinds.length)];
    const token = parts.join('');
    const word = next(2) ? 'see' : 'log';
    const text = `${word}${kinds[next(kinds.length)]}${token}`;
    assert.equal(redactReport(text, vectors.context), `${word}[redacted]`, JSON.stringify(text));
  }
});

test('this machine\'s names and an IPv4 are taken out where noise is their only boundary, at either end', () => {
  const kinds = ['\x1b[0m', '\x1b[32m', '\x1b]0;t\x07', '\0', '\f', '\x85', '​', '⁣', '️', '%00', '%1B', '%7f', '%C2%85'];
  const known = [['ada', '[user]', ''], ['workbench', '[host]', ''], ['workbench.example.net', '[host]', ''], ['10.20.30.40', '[ip]', ''], ['10.20.30.40', '[ip]', '.22']];
  let state = 1;
  const next = (n) => (state = (state * 48271) % 2147483647) % n;
  const noise = () => kinds[next(kinds.length)];
  for (let round = 0; round < 1500; round += 1) {
    const [name, mark, port] = known[next(known.length)];
    const parts = [...name];
    for (let i = next(3); i >= 0; i -= 1) parts[next(parts.length - 1)] += noise();
    const text = `see${noise()}${parts.join('')}${port}${noise()}more`;
    // Noise can make four of the five dotted parts an address too; then the port goes with it.
    // An encoded control byte beside the name is ordinary text and stays.
    const out = redactReport(text, vectors.context).replace(/%(?:00|1B|7f|C2%85)/g, '');
    assert.ok([`see${mark}${port}more`, `see${mark}more`].includes(out), `${JSON.stringify(text)} gave ${JSON.stringify(out)}`);
  }
});

test('every hostile 64k text is redacted quickly', () => {
  const units = ['\x1b[', '\x1b]', '\x1b]8;', 'ghp_ ', 'ghp_a1b2 ', 'sk-ant- a1b2\n', 'eyJaaaa.', 'eyJaaaa \n', 'eyJ', 'pw ', 'tskey-', '\uFDFA', '\u200b', ' \n', 'a1b2 ', 'a\0b\x1b[0mc​d ', 'ghp_\0a1\x1b[0mb2​', 'a\x1b[0m', 'eyJ\x1b[0m', 'password=\x1b[0m', 'SG.\0', '1\0', 'a\0', 'A1/\0', 'ada\0', 'workbench\x1b[0m', '10.20.30.40\0', '1.2.3.4.5\x1b[0m', '%00', 'ada%00', 'a\0b\x1b[0mc\u200b%00d ', '1.\0\x1b[0m\u200b%00', 'ver.10.20.30.40 '];
  for (const unit of units) {
    for (const head of ['', 'ghp_', 'eyJaaaa']) {
      const text = head + unit.repeat(Math.ceil(65536 / unit.length));
      const started = Date.now();
      redactReport(text, vectors.context);
      assert.ok(Date.now() - started < 1000, `${JSON.stringify(head + unit)}: ${Date.now() - started} ms`);
    }
  }
});

test('hostile sizes stay linear', () => {
  const inputs = ['a'.repeat(200000), 'password='.repeat(20000), '-----BEGIN '.repeat(20000), 'a.'.repeat(100000), '1.'.repeat(100000), 'a:'.repeat(100000), `${'a'.repeat(100000)}@`, `http://${'a'.repeat(100000)}`, '-eyJ'.repeat(40000), 'aa://'.repeat(40000), 'a@'.repeat(80000), 'mysql '.repeat(20000), ' -u '.repeat(40000), '/home/'.repeat(30000), '_key'.repeat(40000), 'A1/'.repeat(60000), 'password '.repeat(40000), 'aa://a:'.repeat(20000), 'password:\n '.repeat(20000), '/a/'.repeat(60000), '+1 '.repeat(60000), '1 '.repeat(100000), 'a@a:'.repeat(40000), '<token'.repeat(40000), 'sshpass '.repeat(20000), 'define("'.repeat(20000), `define("${'KEY'.repeat(40)} `.repeat(1500), '<a.'.repeat(60000), '<'.repeat(200000), `<${'token'.repeat(30)}`.repeat(1500), 'AUTH a '.repeat(30000), '>'.repeat(200000), 'net use '.repeat(20000), 'vault login -a '.repeat(12000), 'mongo '.repeat(30000), 'keytool '.repeat(20000), '-key-'.repeat(40000), 'login '.repeat(30000), 'redis-cli '.repeat(20000), 'name="key'.repeat(20000), 'secrets:\n- '.repeat(20000), ' -p'.repeat(60000), 'a:1:'.repeat(50000), '~/a'.repeat(60000), '\\\\a\\'.repeat(40000)];
  const started = Date.now();
  for (const text of inputs) redactReport(text, vectors.context);
  assert.ok(Date.now() - started < 6000, `${Date.now() - started} ms`);
});

test('fingerprint vectors', () => {
  for (const v of vectors.fingerprint) assert.equal(reportFingerprint(v.feature, v.code), v.out);
});
