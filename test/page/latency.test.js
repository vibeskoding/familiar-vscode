'use strict';
// The latency bench (tools/bench/latency.js) held in a test with generous limits, so a regression of the order of seconds, or of a stage that must be
// instant, fails while a loaded machine does not. Page half (real Chrome, real built page): Send pressed to the bubble, the snap to it, the working line
// and the Stop button, all in the frame of the press (frame 0, the same task), and a host append drawn within a few frames. Host half (the real
// PanelInput, PanelComposer, Transcripts and listing against a fake CLI and a modelled attach): the settle is shorter than the fixed 400 ms when the
// attach gives its signal, the transcript append follows the user record within 250 ms, and Sent follows within 400 ms. Skipped, with the reason, without a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const browser = require('./browser');
const { startFullServer } = require('./full-page');
const { StandIn } = require('./stand-in');
const { Transcript } = require('../core/transcript-fixture');
const pageBench = require('../../tools/bench/latency-page');
const { FakeRig, run: hostBench } = require('../../tools/bench/latency-host');
const { tempDir, cleanup } = require('../core/helpers');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const FACTOR = Number(process.env.FAMILIAR_BUDGET_FACTOR) || 1;

test.after(cleanup);

test('page: the bubble, the snap, the working line and Stop are all there in the frame of the press, and a host append is drawn within 4 frames', { skip }, async () => {
  const result = await pageBench.run({ runs: 3 });
  const load = os.loadavg()[0];
  for (const scenario of ['idle', 'queued']) {
    // A message sent while the session works is held by the host and drawn as a queue item above the box, not as a bubble: only Stop is the page's to show.
    const stages = scenario === 'queued' ? ['stop'] : ['bubble', 'snapped', 'stop'];
    if (scenario === 'queued') assert.equal(result.queued.bubble.frame_max, -1, 'queued: no bubble from the page, the host holds the message');
    for (const stage of stages) {
      assert.equal(result[scenario][stage].never, 0, `${scenario}: ${stage} shown`);
      assert.equal(result[scenario][stage].frame_max, 0, `${scenario}: ${stage} in the same task as the press (load ${load.toFixed(1)})`);
    }
    assert.equal(result[scenario].hostAppendDrawn.never, 0, `${scenario}: the host append is drawn`);
    assert.ok(result[scenario].hostAppendDrawn.frame_max <= 4, `${scenario}: append drawn after ${result[scenario].hostAppendDrawn.frame_max} frames`);
  }
  assert.equal(result.idle.working.never, 0, 'idle: the working line shows before the host has said anything');
  assert.equal(result.idle.working.frame_max, 0, 'idle: the working line is in the frame of the press');
  assert.ok(result.idle.working.p95 < 100 * FACTOR, `idle: the working line took ${result.idle.working.p95} ms`);
  process.stdout.write(`# page latency: ${JSON.stringify(result)} load1 ${load.toFixed(2)}\n`);
});

test('page: a promised working line is withdrawn with its promise, and the working state of the host keeps the line', { skip }, async () => {
  browser.ensureBuilt();
  const server = await startFullServer();
  const chrome = await browser.launchBrowser(executable);
  const t = new Transcript();
  t.user('hi');
  t.text('hello');
  const file = path.join(tempDir('test-latency-page-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 900, height: 700, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  try {
    await browser.load(page);
    await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
    const lines = () => page.evaluate("document.querySelectorAll('#tx-scroller .working').length");
    assert.equal(await lines(), 0);
    assert.equal(await page.evaluate('window.familiarTranscript.setHope(true), document.querySelectorAll("#tx-scroller .working").length'), 1, 'drawn in the same task');
    await page.evaluate('window.familiarTranscript.setHope(true)');
    assert.equal(await lines(), 1, 'a second promise does not draw a second line');
    await page.post({ type: 'transcript.working', working: { since: Date.now() - 3000, phase: 'think' }, live: true });
    await page.frames();
    assert.equal(await lines(), 1, 'the host state takes over the same line');
    await page.evaluate('window.familiarTranscript.setHope(false)');
    assert.equal(await lines(), 1, 'withdrawing the promise leaves what the host says');
    await page.post({ type: 'transcript.working', working: null, live: true });
    await page.frames();
    assert.equal(await lines(), 0, 'the host says idle and nothing is promised: the line goes');
    await page.evaluate('window.familiarTranscript.setHope(true)');
    await page.post({ type: 'transcript.working', working: null, live: true });
    await page.frames();
    assert.equal(await lines(), 1, 'an idle answer does not remove a promised line');
    await page.evaluate('window.familiarTranscript.setHope(false)');
    assert.equal(await lines(), 0);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
    await chrome.close();
    await server.close();
  }
});

test('host: the first byte is written well before the old fixed settle, and the transcript and the delivery follow the CLI within bounds', async () => {
  const rig = new FakeRig(tempDir('test-latency-host-'));
  const result = await hostBench({ rig, runs: 3, scenarios: ['idle'] });
  const { stages } = result.idle;
  assert.equal(stages.write.n, 3, 'every send wrote');
  assert.ok(stages.write.p95 < 450 * FACTOR, `first byte at ${stages.write.p95} ms (the old fixed settle needed above 480 ms; with the attach signal about 230 ms)`);
  assert.ok(stages.posted.p95 - stages.rec.p95 < 250 * FACTOR, `append posted ${stages.posted.p95 - stages.rec.p95} ms after the user record`);
  assert.ok(stages.sent.p95 - stages.rec.p95 < 400 * FACTOR, `Sent ${stages.sent.p95 - stages.rec.p95} ms after the user record`);
  assert.ok(stages.pwork.n >= 1, 'the host told the page the session works');
  process.stdout.write(`# host latency: ${JSON.stringify(stages)} load1 ${os.loadavg()[0].toFixed(2)}\n`);
});
