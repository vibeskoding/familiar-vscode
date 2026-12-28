'use strict';
// The motion layer in a real browser: each animated part gets its animation from motion.css with the token durations, the pane slides only
// when the user opens it, and under prefers-reduced-motion nothing animates and the durations are zero.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

async function open(reduced) {
  const page = await browser.openPage(chrome, server, { width: 900, height: 700, theme: 'vscode-dark' });
  page.onMessage = () => undefined;
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('window.familiarPanel && document.getElementById("pane")', { what: 'the panel' });
  return page;
}

/** Computed animation and transition of a probe element made with `html` and given `cls` inside the panel. */
const probe = (page, html) => page.evaluate(`(() => {
  const host = document.createElement('div');
  host.innerHTML = ${JSON.stringify(html)};
  document.body.append(host);
  const el = host.firstElementChild.querySelector('i') || host.firstElementChild;
  const s = getComputedStyle(el);
  const out = { name: s.animationName, duration: s.animationDuration, delay: s.animationDelay, transition: s.transitionDuration };
  host.remove();
  return out;
})()`);

test('the marks of a working session have no animation of their own; each step lights other dots, and without a step all are lit', { skip }, async () => {
  const page = await open(false);
  try {
    const dots = await page.evaluate(`(() => { const host = document.createElement('div'); host.innerHTML = '<span class="dots"><i></i><i></i><i></i></span><span class="cmp-dots"><i></i><i></i><i></i></span>'; document.body.append(host);
      const lit = (sel) => [...host.querySelectorAll(sel)].map((e) => (getComputedStyle(e).opacity === '1' ? 1 : 0)).join('');
      const root = document.documentElement; const steps = {};
      for (const beat of [undefined, '0', '1', '2', '3']) { if (beat === undefined) delete root.dataset.beat; else root.dataset.beat = beat; steps[beat || 'still'] = [lit('.dots i'), lit('.cmp-dots i')]; }
      delete root.dataset.beat;
      const names = [...host.querySelectorAll('i')].map((e) => getComputedStyle(e).animationName); host.remove(); return { steps, names }; })()`);
    assert.deepEqual(new Set(dots.names), new Set(['none']));
    assert.deepEqual(dots.steps, { still: ['111', '111'], 0: ['100', '100'], 1: ['110', '110'], 2: ['111', '111'], 3: ['110', '110'] });
  } finally {
    await page.close();
  }
});

test('enter, expand, chevron and flash classes get their animations; hover fades have a transition', { skip }, async () => {
  const page = await open(false);
  try {
    assert.deepEqual(await probe(page, '<div class="mo-enter"></div>'), { name: 'mo-rise-in', duration: '0.15s', delay: '0s', transition: '0s' });
    assert.equal((await probe(page, '<div class="mo-expand"></div>')).name, 'mo-drop-in');
    assert.equal((await probe(page, '<div class="mo-chev-open"></div>')).name, 'mo-chev-open');
    assert.equal((await probe(page, '<div class="mo-chev-close"></div>')).name, 'mo-chev-close');
    const flash = await probe(page, '<div class="tx-flash"></div>');
    assert.deepEqual([flash.name, flash.duration], ['mo-flash', '1.5s']);
    // The parts of the action row fade (the row itself only delays its pointer-events switch), so the probe reads a child.
    assert.equal((await probe(page, '<div class="actions-row"><i></i></div>')).transition.split(', ')[0], '0.1s');
  } finally {
    await page.close();
  }
});

test('the pane slides in when the user opens it and does not move when it is only shown', { skip }, async () => {
  const page = await open(false);
  try {
    const before = await page.evaluate('document.getElementById("pane").classList.contains("mo-slide")');
    assert.equal(before, false);
    await page.evaluate('document.getElementById("bookmark").click(), true');
    await page.frames();
    const after = await page.evaluate('(() => { const p = document.getElementById("pane"); return [p.hidden, p.classList.contains("mo-slide"), getComputedStyle(p).animationName, getComputedStyle(p).animationDuration]; })()');
    assert.deepEqual(after, [false, true, 'mo-slide-in', '0.2s']);
  } finally {
    await page.close();
  }
});

test('under reduced motion nothing animates and the durations are zero', { skip }, async () => {
  const page = await open(true);
  try {
    const html = ['<div class="mo-enter"></div>', '<div class="mo-expand"></div>', '<div class="mo-chev-open"></div>', '<div class="tx-flash"></div>', '<span class="dots"><i></i></span>', '<span class="cmp-dots"><i></i></span>'];
    for (const item of html) assert.equal((await probe(page, item)).name, 'none', item);
    assert.equal((await probe(page, '<div class="actions-row"></div>')).transition, '0s');
    assert.equal(await page.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--familiar-mo-dur-pane").trim()'), '0s');
    await page.evaluate('document.getElementById("bookmark").click(), true');
    await page.frames();
    assert.equal(await page.evaluate('getComputedStyle(document.getElementById("pane")).animationName'), 'none');
  } finally {
    await page.close();
  }
});
