'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const motion = require('../../src/core/motion-tokens');
const tokens = require('../../src/core/panel-tokens');

const MEDIA = path.join(__dirname, '..', '..', 'media', 'panel');
const read = (name) => fs.readFileSync(path.join(MEDIA, name), 'utf8');
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

test('every motion token is merged into the panel tokens and written under --familiar-', () => {
  for (const [name, value] of Object.entries(motion.SIZES)) {
    assert.match(name, /^mo-/);
    assert.equal(tokens.ALL[name], value);
  }
  assert.match(tokens.toCss(), /--familiar-mo-dur-toggle: 150ms;/);
});

test('a duration is a positive time and every duration is listed for reduced motion', () => {
  const timed = Object.entries(motion.SIZES).filter(([, v]) => /^\d+(\.\d+)?m?s$/.test(v)).map(([k]) => k);
  // The loading bar is switched off in motion.css under reduced motion, so its period is the one timed token that is not zeroed.
  assert.deepEqual([...motion.DURATIONS].sort(), timed.filter((k) => k !== 'mo-load-turn').sort());
  assert.ok(!motion.DURATIONS.includes('mo-load-turn'));
  for (const name of timed) assert.ok(parseFloat(motion.SIZES[name]) > 0, name);
});

test('reduced motion sets every duration to 0s and nothing else', () => {
  const css = motion.reducedMotionCss();
  assert.match(css, /^@media \(prefers-reduced-motion: reduce\) \{/);
  const set = [...css.matchAll(/--familiar-(mo-[a-z0-9-]+): ([^;]+);/g)];
  assert.deepEqual(set.map((m) => m[1]).sort(), [...motion.DURATIONS].sort());
  for (const m of set) assert.equal(m[2], '0s');
  assert.ok(tokens.toCss().includes(css), 'the page gets the block after :root');
});

test('no token holds a literal colour', () => {
  for (const value of Object.values(motion.SIZES)) assert.deepEqual(tokens.literalColours(value), []);
});

test('motion.css uses only defined motion tokens and no literal time', () => {
  const css = strip(read('motion.css'));
  for (const m of css.matchAll(/var\(--familiar-(mo-[a-z-]+)\)/g)) assert.ok(motion.SIZES[m[1]] !== undefined, `undefined token ${m[1]}`);
  assert.deepEqual(css.match(/\b\d*\.?\d+m?s\b/g) || [], [], 'a literal duration');
  assert.deepEqual(tokens.literalColours(css), []);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('the other panel stylesheets hold no animation or transition: motion.css is the one layer', () => {
  for (const file of fs.readdirSync(MEDIA).filter((f) => f.endsWith('.css') && f !== 'motion.css')) {
    assert.deepEqual(strip(read(file)).match(/@keyframes|\banimation(-[a-z]+)?\s*:|\btransition(-[a-z]+)?\s*:/g) || [], [], file);
  }
});

test('the animated parts of the page each have a rule in motion.css', () => {
  const css = strip(read('motion.css'));
  for (const selector of ['.dots i', '.cmp-dots i', '.cmp-pop', '.history:not([hidden])', '.pane.mo-slide', '.tx-latest:not([hidden])', '.mo-enter', '.mo-expand', '.mo-chev-open', '.mo-chev-close', '.tx-flash', '.actions-row', '.code-copy', '.rewind', '.crd-fold-glyph', '.icon-button', '.cmp-box', '.mark[data-state="running"]']) {
    assert.ok(css.includes(selector), selector);
  }
});

// A loop redraws the window at the display's rate for as long as it is on the page (measured 2026-12-29: 61 frames a second for three dots).
test('no stylesheet of the panel, nor the boot page, has an endless animation', () => {
  const styles = fs.readdirSync(MEDIA).filter((f) => f.endsWith('.css')).map((f) => [f, strip(read(f))]);
  styles.push(['panel-boot.js', fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'core', 'panel-boot.js'), 'utf8')]);
  for (const [name, css] of styles) assert.doesNotMatch(css, /\binfinite\b/, name);
});

test('no page test waits for every animation of the page: the load bar takes ten turns, so it waits with page.settled()', () => {
  const pages = path.join(__dirname, '..', 'page');
  const all = /Promise\.all\(document\.getAnimations\(\)|document\.getAnimations\(\)\.length === 0/;
  const found = fs.readdirSync(pages).filter((f) => f.endsWith('.test.js') && all.test(fs.readFileSync(path.join(pages, f), 'utf8')));
  assert.deepEqual(found, []);
});
