'use strict';
// The redraw budget of the chat panel (the battery gate, 2026-12-29): how many frames a second the browser draws for the real page. An idle page draws none;
// a working one steps about once a second beside its clock; in a window without the focus, or under reduced motion, only the clock is left. The loops this
// replaced drew 61 of 61 possible frames for as long as a session worked, on a laptop with a 120 Hz display twice that.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SECONDS = 4;
/** The clock's tick and the step of the marks, once a second each, and half a frame for the edges of the measured time. */
const WORKING_FRAMES = 2.5;
const CLOCK_FRAMES = 1.5;
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true, cards: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

/** Frames the page drew per second over SECONDS, from the browser's trace: those of a page's own compositor, as the browser's window draws some of its own. */
async function framesPerSecond() {
  const { cdp } = chrome;
  let drawn = 0;
  const count = ({ value }) => { drawn += value.filter((e) => e.name === 'DrawFrame').length; };
  cdp.listeners.set('Tracing.dataCollected', [count]);
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['disabled-by-default-devtools.timeline.frame', 'devtools.timeline.frame'] } });
  await new Promise((resolve) => setTimeout(resolve, SECONDS * 1000));
  const complete = new Promise((resolve) => cdp.listeners.set('Tracing.tracingComplete', [resolve]));
  await cdp.send('Tracing.end');
  await complete;
  return drawn / SECONDS;
}

const FACTS = { type: 'composer.session', live: true, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan', modeNeedsConfirm: false, model: 'claude-opus-5-5', effort: 'medium', tokens: { used: 90000, limit: 200000 }, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false, version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353' };

async function open({ working }) {
  const file = path.join(tempDir('test-redraw-'), 's.jsonl');
  const t = new Transcript();
  t.user('Look at the repository');
  for (let i = 0; i < 20; i += 1) t.text(`Paragraph ${i} of the answer.`);
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working: working ? { since: Date.now() - 60000, phase: 'run' } : null, bookmarks: [], live: true });
  const page = await browser.openPage(chrome, server, { width: 900, height: 700, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelector('.tx-item')", { what: 'the transcript' });
  await page.post({ ...FACTS, working, agents: working ? 2 : 0 });
  if (working) await page.waitFor("document.querySelector('.working') && document.documentElement.dataset.beat !== undefined", { what: 'the working line and its first step' });
  // What appears on open (fades, late measurements) is over before the count starts.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  return page;
}

const beat = (page) => page.evaluate('document.documentElement.dataset.beat || null');

test('the count sees a loop: one dot that fades for ever is far over every budget', { skip }, async () => {
  const page = await open({ working: false });
  try {
    await page.evaluate("document.body.append(Object.assign(document.createElement('i'), { id: 'loop', style: 'position:fixed;inset:0 auto auto 0;width:9px;height:9px;background:red' })), document.getElementById('loop').animate([{ opacity: 1 }, { opacity: 0.3 }], { duration: 1200, iterations: Infinity }), true");
    const frames = await framesPerSecond();
    assert.ok(frames > 20, `${frames} frames a second`);
  } finally {
    await page.close();
  }
});

test('an idle chat draws nothing and has no step', { skip }, async () => {
  const page = await open({ working: false });
  try {
    assert.equal(await framesPerSecond(), 0);
    assert.equal(await beat(page), null);
  } finally {
    await page.close();
  }
});

test('a working chat with agents moves, and draws about two frames a second', { skip }, async () => {
  const page = await open({ working: true });
  try {
    const seen = new Set();
    const frames = await framesPerSecond();
    assert.ok(frames > 0 && frames <= WORKING_FRAMES, `${frames} frames a second`);
    for (let i = 0; i < 24 && seen.size < 4; i += 1) {
      seen.add(await beat(page));
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.deepEqual([...seen].sort(), ['0', '1', '2', '3'], 'every step is shown');
  } finally {
    await page.close();
  }
});

test('a window without the focus stops the steps and keeps the clock; the marks stay lit, and the steps come back with the focus', { skip }, async () => {
  const page = await open({ working: true });
  try {
    await page.post({ type: 'window.focus', focused: false });
    await page.waitFor('document.documentElement.dataset.beat === undefined', { what: 'the end of the steps' });
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.working .dots i')].map((e) => getComputedStyle(e).opacity)"), ['1', '1', '1']);
    const before = await page.evaluate("document.querySelector('.working .elapsed').textContent");
    const frames = await framesPerSecond();
    assert.ok(frames <= CLOCK_FRAMES, `${frames} frames a second`);
    assert.notEqual(await page.evaluate("document.querySelector('.working .elapsed').textContent"), before, 'the time goes on');
    await page.post({ type: 'window.focus', focused: true });
    await page.waitFor('document.documentElement.dataset.beat !== undefined', { what: 'the steps again' });
  } finally {
    await page.close();
  }
});

test('the steps end with the turn, and reduced motion has none', { skip }, async () => {
  const page = await open({ working: true });
  try {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await page.waitFor('document.documentElement.dataset.beat === undefined', { what: 'no step under reduced motion' });
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await page.waitFor('document.documentElement.dataset.beat !== undefined', { what: 'the steps again' });
    await page.post({ type: 'transcript.working', working: null, live: true });
    await page.post({ ...FACTS, working: false, agents: 0 });
    await page.waitFor('document.documentElement.dataset.beat === undefined', { what: 'the end of the steps' });
    assert.equal(await framesPerSecond(), 0);
  } finally {
    await page.close();
  }
});
