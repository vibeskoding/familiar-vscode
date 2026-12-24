'use strict';
// The page half of the latency bench: what the user sees between pressing Send and the conversation moving, in the real built page in a
// real headless Chrome with the real host stand-in. Stages (all in the page's own clock, `performance.now()`, so no cross-process skew):
//   T0 Enter is pressed in the box (the keydown is dispatched);
//   T1 the optimistic bubble ("Sending") is in the DOM and the list is snapped to it (read in the same task, then per frame);
//   T2 the working line (verb and dots) and the Stop button are shown (before any host message: the optimistic state);
//   T6d a `transcript.append` message posted by the host is drawn (the message is dispatched; the text must be in the DOM).
// Each stage is reported as ms after T0 and as the animation frame (0 = the same task, 1 = next frame, ...) in which it first held.
// Time O(runs x frames); the page work is O(1) per run.
const fs = require('fs');
const path = require('path');
const browser = require('../../test/page/browser');
const { startFullServer } = require('../../test/page/full-page');
const { StandIn } = require('../../test/page/stand-in');
const { Transcript } = require('../../test/core/transcript-fixture');
const { tempDir, cleanup } = require('../../test/core/helpers');
const protocol = require('../../src/core/panel-protocol');

const VIEW = Object.freeze({ width: 900, height: 700 });
const FRAMES = 30;
const FILLER_TURNS = 40;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SESSION = (extra = {}) => ({
  type: 'composer.session', live: true, working: false, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan',
  modeNeedsConfirm: false, model: 'opus-4', effort: 'high', tokens: null, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false,
  version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353', ...extra,
});

/** Runs in the page: press Enter with `text`, then watch the stages for FRAMES frames. Resolves ms and frame of each stage (null = never). */
const PRESS = (text, working) => `new Promise((resolve) => {
  const box = document.getElementById('cmp-text');
  box.value = ${JSON.stringify(text)};
  box.dispatchEvent(new Event('input', { bubbles: true }));
  box.focus();
  const stages = { bubble: () => Boolean(document.querySelector('.tx-item.pending')),
    snapped: () => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight < 4; },
    working: () => Boolean(document.querySelector('.working')),
    stop: () => Boolean(document.querySelector('#cmp-stop:not([hidden])')) };
  const seen = {};
  const check = (frame, now) => { for (const [k, fn] of Object.entries(stages)) if (!(k in seen) && fn()) seen[k] = { ms: now - t0, frame }; };
  const t0 = performance.now();
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  check(0, performance.now());
  let frame = 0;
  const tick = () => {
    frame += 1;
    check(frame, performance.now());
    if (frame < ${FRAMES}) return requestAnimationFrame(tick);
    resolve({ ...Object.fromEntries(Object.keys(stages).map((k) => [k, seen[k] || null])), working_expected: ${working} });
  };
  requestAnimationFrame(tick);
})`;

/** Post `message` and measure when `needle` is in the transcript DOM. */
const APPEND = (message, needle) => `new Promise((resolve) => {
  const t0 = performance.now();
  window.postMessage(${JSON.stringify({ v: protocol.PROTOCOL_VERSION || browser.PROTOCOL, ...message })}, '*');
  let frame = 0;
  const hit = () => document.getElementById('tx-rows').textContent.includes(${JSON.stringify(needle)});
  const tick = () => {
    frame += 1;
    if (hit()) return resolve({ ms: performance.now() - t0, frame });
    if (frame < ${FRAMES}) return requestAnimationFrame(tick);
    resolve(null);
  };
  requestAnimationFrame(tick);
})`;

/** One sample: a fresh page on a short transcript, one send (idle, or while a turn runs), then one host append. */
async function sample(chrome, server, { queued }) {
  const t = new Transcript();
  for (let i = 0; i < FILLER_TURNS; i += 1) {
    t.user(`question ${i}`);
    t.text(`answer ${i} `.repeat(30));
  }
  const file = path.join(tempDir('bench-latency-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  stand.file = file;
  const page = await browser.openPage(chrome, server, VIEW);
  const handler = stand.attach(page);
  page.sent = [];
  page.onMessage = (m) => { page.sent.push(m); handler(m); };
  await browser.load(page);
  try {
    await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
    await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
    await page.post(SESSION({ working: queued }));
    await page.frames();
    const press = await page.evaluate(PRESS('hello from the bench', queued));
    await sleep(50);
    t.user('hello from the bench');
    t.text('reply from the bench');
    fs.writeFileSync(file, t.text_());
    const result = await stand.session.refresh();
    stand.seq += 1;
    const message = { type: 'transcript.append', ...(await stand.session.appendPayload(result.from, stand.seq)) };
    const append = await page.evaluate(APPEND(message, 'reply from the bench'));
    return { press, append };
  } finally {
    await page.close();
  }
}

const percentile = (values, q) => {
  const sorted = values.filter((v) => v !== null && v !== undefined).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null;
};
const round = (n) => (n === null ? null : Math.round(n * 10) / 10);

/** Run `runs` samples per scenario. Resolves `{ scenario: { stage: { p50, p95, never } } }` (ms after T0; `never` counts runs where the stage did not hold). */
async function run({ runs = 20 } = {}) {
  const executable = browser.findBrowser();
  if (!executable) throw new Error('no Chrome or Chromium found (set FAMILIAR_BROWSER)');
  browser.ensureBuilt();
  const server = await startFullServer();
  const chrome = await browser.launchBrowser(executable, { ttlMs: 900000 });
  const out = {};
  try {
    for (const [name, queued] of [['idle', false], ['queued', true]]) {
      const samples = [];
      for (let i = 0; i < runs; i += 1) samples.push(await sample(chrome, server, { queued }));
      const stat = (pick) => {
        const values = samples.map(pick);
        return { p50: round(percentile(values.map((v) => (v ? v.ms : null)), 0.5)), p95: round(percentile(values.map((v) => (v ? v.ms : null)), 0.95)), frame_max: Math.max(...values.map((v) => (v ? v.frame : -1))), never: values.filter((v) => !v).length };
      };
      out[name] = { bubble: stat((s) => s.press.bubble), snapped: stat((s) => s.press.snapped), working: stat((s) => s.press.working), stop: stat((s) => s.press.stop), hostAppendDrawn: stat((s) => s.append) };
    }
  } finally {
    await chrome.close();
    await server.close();
    cleanup();
  }
  return out;
}

module.exports = { run };
