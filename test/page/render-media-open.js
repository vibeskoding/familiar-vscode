'use strict';
// One open panel with a transcript, for the page tests of the media formats (tool-images, images, data): the real page, the panel's own
// policy, the real session and the real media handlers behind the stand-in. Records every address the page asked for.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { tempDir } = require('../core/helpers');

async function openTranscript(chrome, server, transcript, { width = 600, height = 900, theme = 'vscode-dark', cwd, vars } = {}) {
  const dir = tempDir('render-media-page-');
  const file = path.join(dir, 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file, cwd: cwd || dir });
  const page = await browser.openPage(chrome, server, { width, height, theme });
  const requests = [];
  chrome.cdp.on('Network.requestWillBeSent', (params, session) => { if (session === page.sessionId) requests.push(params.request.url); });
  await page.send('Network.enable');
  page.onMessage = stand.attach(page);
  await browser.load(page);
  if (vars) await page.evaluate(`(() => { const v = ${JSON.stringify(vars)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); return true; })()`);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.frames();
  return { page, stand, requests, done: () => page.close() };
}

/** No policy violation, no script error, and no address outside the page's own origin and `data:`. */
async function assertClean({ page, requests, stand }, server) {
  assert.deepEqual(await page.evaluate('window.__csp'), []);
  assert.deepEqual(await page.evaluate('window.__errors'), []);
  assert.deepEqual(requests.filter((url) => !url.startsWith(server.origin) && !url.startsWith('data:')), []);
  assert.equal(stand.failure, undefined);
}

/** Open the groups of tool rows. */
const openGroups = (page) => page.evaluate("[...document.querySelectorAll('.group-head[aria-expanded=\"false\"]')].forEach((b) => b.click()), true");

const key = (page, name) => page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, windowsVirtualKeyCode: { Enter: 13, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, Tab: 9, Escape: 27 }[name], ...(name === 'Enter' ? { text: '\r' } : {}) })
  .then(() => page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name }));

module.exports = { openTranscript, assertClean, openGroups, key };
