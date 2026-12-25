'use strict';
// The redaction and the fingerprint of a problem report, against the vectors the mobile app shares (docs/report-format.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const { redactReport, CLASSES } = require('../../src/core/redact');
const { reportFingerprint } = require('../../src/core/report');
const vectors = require('../fixtures/report-vectors.json');
const { cpuMs, bestCpuMs, averageCpuMs } = require('../support/cpu-time');

/** The CPU-time budget of one hostile 64k text (the wall-clock number an idle machine kept, now without a busy runner's waits). */
const HOSTILE_64K_MS = 1000;
/** Doubling an input's size: a linear cost doubles, a quadratic one quadruples; 3 lies between with room for noise. */
const GROWTH_LIMIT = 3;
/** CPU time of a few ms is mostly timer and JIT noise: a cost this small is linear enough whatever its ratio. */
const TIMER_SLACK_MS = 10;
/** The CPU-time budget of the whole set at full size. A ceiling against gross slowness only (growth is held above): 6 s failed on a loaded 16-core machine at 6.0 to 6.3 s with unchanged code (2026-12-25). */
const HOSTILE_SET_MS = 10000;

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

test('an accent or strike-through mark inside a token does not end it: no part of the token stays, wherever the marks are', () => {
  const body = 'Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2';
  const tokens = [`ghp_${body}`, `sk-ant-api03-${body}`, `glpat-${body.slice(0, 20)}`, 'AKIAABCDEFGH23456789'];
  /** The longest piece of `token` that `out` still shows, its marks taken away. */
  const visible = (out, token) => {
    const bare = out.normalize('NFKD').replace(/\p{M}/gu, '');
    let longest = 0;
    for (let i = 0; i < token.length; i += 1) while (i + longest < token.length && bare.includes(token.slice(i, i + longest + 1))) longest += 1;
    return longest;
  };
  // Composes with some letters, never composes, encloses; more marks on one letter than one run of the pattern takes.
  for (const mark of ['\u0301', '\u0336', '\u20dd', '\u0301'.repeat(70)]) {
    for (const token of tokens) {
      const prefix = /^(?:ghp_|sk-ant-|glpat-|AKIA)/.exec(token)[0].length;
      const marked = {
        'after the prefix': `${token.slice(0, prefix + 1)}${mark}${token.slice(prefix + 1)}`, 'inside the prefix': `${token[0]}${mark}${token.slice(1)}`,
        'every 10': token.replace(/.{10}/g, `$&${mark}`), 'on each': token.replace(/./g, `$&${mark}`), 'on the last': `${token}${mark}`,
      };
      for (const [where, text] of Object.entries(marked)) {
        for (const form of [text, text.normalize('NFC')]) {
          // The second text has a terminal colour as the token's only boundary: the start is found at the seam.
          for (const before of ['value ', 'value\x1b[32m']) {
            const out = redactReport(`${before}${form} !`, vectors.context);
            assert.ok(visible(out, token) <= 2, `${JSON.stringify(mark.slice(0, 1))} ${where}, ${prefix} characters of prefix: ${visible(out, token)} characters stay`);
            // Joined to the word before it, a long token takes that word along (`long-run`), as it does without marks.
            assert.match(out.replace(/\p{M}/gu, ''), before.endsWith(' ') ? /^value \[redacted\] !$/ : /^(?:value)?\[redacted\] !$/, 'the words around it stay');
          }
        }
      }
    }
  }
});

test('accented prose stays as it was written, composed or not, also beside a token that is taken out', () => {
  const prose = ['Le résumé a été envoyé à Zoë, où ça s\u2019arrête déjà.', 'Tiếng Việt: phiên làm việc không mở được sau khi cập nhật.', 'Crossed o\u0336u\u0336t\u0336 words, हिन्दी, ภาษาไทยที่นี่, é, 100 % n\u0303'];
  for (const text of prose.flatMap((each) => [each, each.normalize('NFD')])) assert.equal(redactReport(text, vectors.context), text);
  assert.equal(redactReport('Échec déjà vu : ghp_Ab1Cd2\u0301Ef3Gh4 arrêté', vectors.context), 'Échec déjà vu : [redacted] arrêté');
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
  const units = ['\x1b[', '\x1b]', '\x1b]8;', 'ghp_ ', 'ghp_a1b2 ', 'sk-ant- a1b2\n', 'eyJaaaa.', 'eyJaaaa \n', 'eyJ', 'pw ', 'tskey-', '\uFDFA', '\u200b', ' \n', 'a1b2 ', 'a\0b\x1b[0mc​d ', 'ghp_\0a1\x1b[0mb2​', 'a\x1b[0m', 'eyJ\x1b[0m', 'password=\x1b[0m', 'SG.\0', '1\0', 'a\0', 'A1/\0', 'ada\0', 'workbench\x1b[0m', '10.20.30.40\0', '1.2.3.4.5\x1b[0m', '%00', 'ada%00', 'a\0b\x1b[0mc\u200b%00d ', '1.\0\x1b[0m\u200b%00', 'ver.10.20.30.40 ', 'a\u0301', 'a\u0336\0', 'ghp_\0a1\u0301\x1b[0mb2\u200b', 'a\u0301\0b\x1b[0mc\u200b%00d '];
  for (const unit of units) {
    for (const head of ['', 'ghp_', 'eyJaaaa']) {
      const text = head + unit.repeat(Math.ceil(65536 / unit.length));
      // CPU time, the least of up to 3 runs (test/support/cpu-time.js): a backtracking pattern is slow in every run; a loaded runner only stretched the wall clock.
      const ms = bestCpuMs(() => redactReport(text, vectors.context), { enough: HOSTILE_64K_MS });
      assert.ok(ms <= HOSTILE_64K_MS, `${JSON.stringify(head + unit)}: ${ms} ms of CPU`);
    }
  }
});

test('hostile sizes stay linear: doubling each hostile input at most triples its cost (linear doubles it, quadratic quadruples it)', () => {
  /** The hostile inputs at `scale` of their full size (about 200,000 characters each). */
  const inputsAt = (scale) => {
    const n = (count) => Math.round(count * scale);
    return ['a'.repeat(n(200000)), 'password='.repeat(n(20000)), '-----BEGIN '.repeat(n(20000)), 'a.'.repeat(n(100000)), '1.'.repeat(n(100000)), 'a:'.repeat(n(100000)), `${'a'.repeat(n(100000))}@`, `http://${'a'.repeat(n(100000))}`, '-eyJ'.repeat(n(40000)), 'aa://'.repeat(n(40000)), 'a@'.repeat(n(80000)), 'mysql '.repeat(n(20000)), ' -u '.repeat(n(40000)), '/home/'.repeat(n(30000)), '_key'.repeat(n(40000)), 'A1/'.repeat(n(60000)), 'password '.repeat(n(40000)), 'aa://a:'.repeat(n(20000)), 'password:\n '.repeat(n(20000)), '/a/'.repeat(n(60000)), '+1 '.repeat(n(60000)), '1 '.repeat(n(100000)), 'a@a:'.repeat(n(40000)), '<token'.repeat(n(40000)), 'sshpass '.repeat(n(20000)), 'define("'.repeat(n(20000)), `define("${'KEY'.repeat(40)} `.repeat(n(1500)), '<a.'.repeat(n(60000)), '<'.repeat(n(200000)), `<${'token'.repeat(30)}`.repeat(n(1500)), 'AUTH a '.repeat(n(30000)), '>'.repeat(n(200000)), 'net use '.repeat(n(20000)), 'vault login -a '.repeat(n(12000)), 'mongo '.repeat(n(30000)), 'keytool '.repeat(n(20000)), '-key-'.repeat(n(40000)), 'login '.repeat(n(30000)), 'redis-cli '.repeat(n(20000)), 'name="key'.repeat(n(20000)), 'secrets:\n- '.repeat(n(20000)), ' -p'.repeat(n(60000)), 'a:1:'.repeat(n(50000)), '~/a'.repeat(n(60000)), '\\\\a\\'.repeat(n(40000))];
  };
  // A ratio of two CPU times taken side by side (test/support/cpu-time.js): a loaded or slower runner stretches both alike,
  // so the check does not depend on the machine, where the earlier 6 s wall-clock bound on the whole set failed on loaded runners
  // (2026-12-25) and could still pass a quadratic input that was fast at this size. The absolute cost of the set is held in CPU time below.
  const [half, full] = [inputsAt(0.5), inputsAt(1)];
  const slow = [];
  const linear = (halfMs, fullMs) => fullMs <= GROWTH_LIMIT * halfMs + TIMER_SLACK_MS;
  let fullTotalMs = 0;
  for (let i = 0; i < full.length; i += 1) {
    let [halfMs, fullMs] = [cpuMs(() => redactReport(half[i], vectors.context)), cpuMs(() => redactReport(full[i], vectors.context))];
    // Measured again only when the pair looks super-linear: each side averaged over many clock ticks (averageCpuMs), the least of 3 decides.
    for (let again = 1; again <= 3 && !linear(halfMs, fullMs); again += 1) {
      const [h, f] = [averageCpuMs(() => redactReport(half[i], vectors.context)), averageCpuMs(() => redactReport(full[i], vectors.context))];
      [halfMs, fullMs] = again === 1 ? [h, f] : [Math.min(halfMs, h), Math.min(fullMs, f)];
    }
    if (!linear(halfMs, fullMs)) slow.push(`${JSON.stringify(full[i].slice(0, 24))}: ${halfMs.toFixed(1)} -> ${fullMs.toFixed(1)} ms`);
    fullTotalMs += fullMs;
  }
  assert.deepEqual(slow, [], 'inputs whose cost grew faster than linear');
  assert.ok(fullTotalMs <= HOSTILE_SET_MS, `the full-size set took ${fullTotalMs.toFixed(0)} ms of CPU`);
});

test('fingerprint vectors', () => {
  for (const v of vectors.fingerprint) assert.equal(reportFingerprint(v.feature, v.code), v.out);
});

test('averageCpuMs: a coarse CPU clock (Windows ticks of 15.6 ms) no longer turns a linear pair into a super-linear one', () => {
  // A fake clock that only moves in 15.625 ms ticks, and work of 25 ms (half) and 50 ms (full), as the Windows runner read 16 -> 62 ms.
  const TICK_US = 15625;
  let now = 0;
  const usage = (start) => {
    const ticks = Math.floor(now / TICK_US) * TICK_US;
    return start ? { user: ticks - start.user, system: 0 } : { user: ticks, system: 0 };
  };
  const work = (us) => () => { now += us; };
  now = TICK_US + 1;
  const halfOnce = cpuMs(work(25000), usage);
  now = 4 * TICK_US - 1;
  const fullOnce = cpuMs(work(50000), usage);
  assert.ok(fullOnce > GROWTH_LIMIT * halfOnce + TIMER_SLACK_MS, `one call each reads ${halfOnce} -> ${fullOnce} ms: the ticks alone look super-linear`);
  const [half, full] = [averageCpuMs(work(25000), { usage }), averageCpuMs(work(50000), { usage })];
  assert.ok(Math.abs(half - 25) < 4 && Math.abs(full - 50) < 4, `averaged: ${half} and ${full} ms`);
  assert.ok(full <= GROWTH_LIMIT * half + TIMER_SLACK_MS);
});
