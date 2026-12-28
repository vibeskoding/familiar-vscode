'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { checkRemoteImage } = require('../../tools/release/readme-image');

const BADGE = 'https://img.shields.io/badge/a-b-blue';
const answer = (status, type = 'image/svg+xml', body = '<svg><text>license MIT</text></svg>') => async () => ({ status, type, body });
const silent = (message) => async () => { throw new Error(message); };

test('a badge that draws is neither a problem nor a warning', async () => {
  assert.deepEqual(await checkRemoteImage(BADGE, answer(200)), { problems: [], warnings: [] });
});

test('a badge service that is down or asks to wait (timeout, refused, 408, 429, 5xx) is a warning, never a problem', async () => {
  const down = [silent('The operation was aborted due to timeout'), silent('fetch failed'), answer(500, 'text/html'), answer(503, 'text/html'), answer(520, 'text/html'), answer(408, 'text/html'), answer(429, 'text/plain')];
  for (const get of down) {
    const { problems, warnings } = await checkRemoteImage(BADGE, get);
    assert.deepEqual(problems, []);
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].includes(BADGE));
  }
});

test('a wrong answer is a problem: 4xx, not an image, a badge that says it is gone', async () => {
  const wrong = [answer(404), answer(407), answer(409), answer(410), answer(428), answer(430), answer(499), answer(200, 'text/html', '<html></html>'), answer(204, ''), answer(200, 'image/svg+xml', '<svg><text>badge not found</text></svg>')];
  for (const get of wrong) {
    const { problems, warnings } = await checkRemoteImage(BADGE, get);
    assert.equal(problems.length, 1);
    assert.deepEqual(warnings, []);
  }
});

test('a host that is not an approved badge provider is a problem, whether it answers or not', async () => {
  for (const src of ['https://example.com/a.png', 'https://img.shields.io.example.com/a.svg', 'https://evilgithub.com/a.png']) {
    for (const get of [answer(200, 'image/png', ''), silent('timeout')]) {
      const { problems } = await checkRemoteImage(src, get);
      assert.equal(problems.length, 1, src);
      assert.match(problems[0], /not an approved badge provider/);
    }
  }
  assert.deepEqual((await checkRemoteImage('https://raw.github.com/a.png', answer(200, 'image/png', ''))).problems, [], 'a sub-domain of an approved host');
});

test('the preflight judges every remote README image with this check', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'tools', 'release', 'preflight.js'), 'utf8');
  assert.match(source, /checkRemoteImage\(src, get\);\n {4}found\.problems\.forEach\(fail\);\n {4}warnings\.push\(\.\.\.found\.warnings\);/);
});
