'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fenceInfo, editorLanguage } = require('../../src/core/code-language');

test('the info string of a fence gives the language and the file it names', () => {
  assert.deepEqual(fenceInfo('js'), { language: 'js', file: '' });
  assert.deepEqual(fenceInfo('JS src/a.js'), { language: 'js', file: 'src/a.js' });
  assert.deepEqual(fenceInfo('ts title="src/b.ts"'), { language: 'ts', file: 'src/b.ts' });
  assert.deepEqual(fenceInfo('py:tools/run.py'), { language: 'py', file: 'tools/run.py' });
  assert.deepEqual(fenceInfo('src/core/model.js'), { language: 'js', file: 'src/core/model.js' });
  assert.deepEqual(fenceInfo(''), { language: '', file: '' });
  assert.deepEqual(fenceInfo(undefined), { language: '', file: '' });
  assert.deepEqual(fenceInfo('<img> {1,3}'), { language: '', file: '' });
});

test('the editor language id of a fence word; an unknown word is passed as it is, none stays empty', () => {
  assert.deepEqual(['sh', 'tsx', 'py', 'html', 'go', ''].map(editorLanguage), ['shellscript', 'typescriptreact', 'python', 'html', 'go', '']);
});
