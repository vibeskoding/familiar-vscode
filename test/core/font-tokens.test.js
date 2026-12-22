'use strict';
// The font families of the chat panel live in one place: the two stacks of src/core/panel-tokens.js. No stylesheet or page script names a family.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const tokens = require('../../src/core/panel-tokens');

const root = path.join(__dirname, '..', '..');
const files = (dir, ext) => fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith(ext)).map((f) => path.join(root, dir, f));
const sheets = files('media/panel', '.css');
const scripts = [...files('src/webview', '.js'), ...files('media/panel', '.js')];

/** The declarations of `font-family` and `font` in a stylesheet: [value, file]. */
function fontDeclarations(source, file) {
  return [...source.matchAll(/(?:^|[;{\s])font(?:-family)?\s*:\s*([^;}]+)/g)].map((m) => [m[1].trim(), file]);
}

test('the stacks: sans for text and controls, mono for code; generic families last; no web font, no quoted host name that is not a system family', () => {
  for (const name of ['font-sans', 'font-mono']) {
    const value = tokens.SIZES[name];
    assert.ok(value, name);
    assert.doesNotMatch(value, /url\(|@font-face|\.woff|\.ttf/i, `${name} loads no font file`);
    assert.match(value, /^[-\w\s,"'()]+$/, `${name} is a plain font list`);
  }
  assert.match(tokens.SIZES['font-sans'], /sans-serif|var\(--vscode-font-family\)/);
  assert.match(tokens.SIZES['font-mono'], /monospace/);
});

test('the sans stack holds no host font; the mono stack starts with the editor font (OD-21) and always ends in the fixed stack', () => {
  assert.doesNotMatch(tokens.SIZES['font-sans'], /--vscode/);
  const mono = tokens.SIZES['font-mono'];
  assert.match(mono, /^var\(--vscode-editor-font-family, /, 'the editor font leads');
  assert.ok(mono.endsWith('), "DejaVu Sans Mono", "Liberation Mono", Menlo, Consolas, monospace'), 'the fixed stack follows it');
  assert.doesNotMatch(mono.replace(/^var\([^)]*\)/, ''), /--vscode/, 'no other host variable');
});

test('no stylesheet names a font family or a font shorthand other than inherit or a token', () => {
  const bad = [];
  for (const file of sheets) {
    for (const [value] of fontDeclarations(fs.readFileSync(file, 'utf8'), file)) {
      if (value === 'inherit' || /^var\(--familiar-font-(?:sans|mono)\)$/.test(value)) continue;
      bad.push(`${path.basename(file)}: ${value}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('no page script or stylesheet reads a host font family directly: only the token file does', () => {
  const offenders = [...sheets, ...scripts].filter((f) => /--vscode-(?:editor-|chat-)?font-family/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(offenders.map((f) => path.relative(root, f)), []);
});

test('LC-TYPE-02, 03 (provisional): the stacks are the measured families, Arial-metric sans and plain monospace', () => {
  assert.equal(tokens.SIZES['font-sans'], 'Arial, "Liberation Sans", Arimo, Helvetica, sans-serif');
  const fixed = '"DejaVu Sans Mono", "Liberation Mono", Menlo, Consolas, monospace';
  assert.equal(tokens.SIZES['font-mono'], `var(--vscode-editor-font-family, ${fixed}), ${fixed}`);
  assert.doesNotMatch(tokens.SIZES['font-sans'], /system-ui|ubuntu|cantarell|--vscode/i);
});
