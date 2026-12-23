'use strict';
// The unit test runner (tools/test/unit.js): every test file runs once, and the files that measure time run one at a time.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { plan } = require('../../tools/test/unit');

const ROOT = path.resolve(__dirname, '..', '..');

// `test/page/` is `npm run test:page`; every other test file, `test/security/` included, is in the unit run.
test('every unit test file is in one of the two passes, once', () => {
  const { shared, alone } = plan();
  const all = fs.readdirSync(path.join(ROOT, 'test'), { recursive: true })
    .map((file) => `test/${file.split(path.sep).join('/')}`)
    .filter((file) => file.endsWith('.test.js') && !/^test\/page\//.test(file));
  assert.deepEqual([...shared, ...alone].sort(), all.sort());
});

test('the files with a time limit run alone', () => {
  const { alone } = plan();
  for (const file of ['test/core/report-redact.test.js', 'test/webview/renderers/math/syntax.test.js',
    'test/webview/renderers/drawio/drawio.test.js', 'test/vscode/nonblocking.test.js']) assert.ok(alone.includes(file), file);
});
