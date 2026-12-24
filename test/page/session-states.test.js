'use strict';
// The session-level states in a real browser: the welcome of a new session, the starting and loading lines, the deleted-session state with
// and without a transcript, the read-only line and its live switch, and the version-drift dot. The page is the real built script; the host is
// played by the test with the real protocol messages. Set FAMILIAR_SHOTS_DIR to also write dark-theme screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const panelCopy = require('../../src/core/panel-copy');
const protocol = require('../../src/core/panel-protocol');
const { composerSession } = require('../support/composer-session');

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

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SESSION = (extra = {}) => protocol.message('composer.session', composerSession(extra));

/** A page with the composer, `posted` collecting what it sends to the host, and a transcript of `status` with `n` rows. */
async function open(status, n = 0, width = 900) {
  const posted = [];
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  page.onMessage = (m) => posted.push(m.type);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  await init(page, status, n);
  return { page, posted };
}

async function init(page, status, n) {
  await page.post(protocol.message('transcript.init', { epoch: 1, status, n, est: Array(n).fill(40), from: 0, items: [], copy: panelCopy.transcriptCopy(), bookmarks: [], scroll: null, working: null }));
}

const text = (page, selector) => page.evaluate(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || ''`);
const shown = (page, selector) => page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return Boolean(e) && !e.hidden && getComputedStyle(e).display !== 'none'; })()`);

async function shoot(page, name) {
  const dir = process.env.FAMILIAR_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(dir, name), Buffer.from(data, 'base64'));
}

test('welcome: heading, line and tour link in the column, the composer focused, no brand mark; the link asks the host for the tour', { skip }, async () => {
  const { page, posted } = await open('empty');
  try {
    assert.equal(await text(page, '#tx-status .status-title'), 'No messages yet');
    assert.equal(await text(page, '#tx-status .status-body'), 'Ask about your code, or type / for commands');
    assert.equal(await text(page, '#tx-status .ses-link'), 'Take a quick tour');
    assert.equal(await page.evaluate('document.activeElement && document.activeElement.id'), 'cmp-text');
    assert.equal(await page.evaluate('document.querySelectorAll("#tx-status svg.ses-art").length'), 1);
    const centre = await page.evaluate('(() => { const r = document.getElementById("tx-status").getBoundingClientRect(); const s = document.getElementById("tx-scroller").getBoundingClientRect(); return Math.abs((r.left + r.width / 2) - (s.left + s.width / 2)); })()');
    assert.ok(centre < 1, 'centred in the column');
    await page.evaluate('document.querySelector("#tx-status .ses-link").click(), true');
    await wait(50);
    assert.ok(posted.includes('session.tour'));
    await shoot(page, 'welcome-900.png');
  } finally {
    await page.close();
  }
});

test('starting and loading: one bar and one line after 150 ms, and a ready session with rows hides both', { skip }, async () => {
  for (const [status, line] of [['starting', 'Starting the session…'], ['loading', 'Loading this session…']]) {
    const { page } = await open(status);
    try {
      await page.waitFor("document.querySelector('#tx-status .ses-line')", { what: 'the line' });
      assert.equal(await text(page, '#tx-status .ses-line'), line);
      assert.equal(await shown(page, '#load-bar'), true);
      assert.equal(await page.evaluate('document.querySelectorAll("#tx-status > *").length'), 1, 'nothing else in the column');
      await shoot(page, `${status}-900.png`);
      await init(page, 'ready', 1);
      assert.equal(await shown(page, '#tx-status'), false);
      assert.equal(await shown(page, '#load-bar'), false);
    } finally {
      await page.close();
    }
  }
});

test('deleted session without a transcript: centred glyph, sentence and Go to sessions; with a transcript: the composer slot holds them', { skip }, async () => {
  const bare = await open('missing', 0);
  try {
    assert.equal(await text(bare.page, '#tx-status .ses-sentence'), 'This session no longer exists');
    assert.equal(await shown(bare.page, '#ses-slot'), false);
    await bare.page.evaluate('document.querySelector("#tx-status .ses-button").click(), true');
    await wait(50);
    assert.ok(bare.posted.includes('session.goSessions'));
  } finally {
    await bare.page.close();
  }
  const kept = await open('missing', 1);
  try {
    assert.equal(await shown(kept.page, '#tx-status'), false);
    assert.equal(await shown(kept.page, '#ses-slot'), true);
    assert.equal(await shown(kept.page, '#cmp-box'), false, 'the composer is replaced');
    assert.equal(await text(kept.page, '#ses-slot .ses-slot-text'), 'This session no longer exists');
    const box = await kept.page.evaluate('(() => { const r = document.getElementById("ses-slot").getBoundingClientRect(); const b = document.querySelector("#ses-slot .ses-button").getBoundingClientRect(); return { h: r.height, b: b.height }; })()');
    assert.deepEqual([box.h, box.b], [56, 24]);
    await kept.page.evaluate('document.querySelector("#ses-slot .ses-button").click(), true');
    await wait(50);
    assert.ok(kept.posted.includes('session.goSessions'));
    await shoot(kept.page, 'deleted-900.png');
  } finally {
    await kept.page.close();
  }
});

const sendState = (page) => page.evaluate(`(() => {
  const box = document.getElementById('cmp-text');
  box.value = 'go on';
  box.dispatchEvent(new Event('input', { bubbles: true }));
  return document.getElementById('cmp-send').getAttribute('aria-disabled');
})()`);

test('an old session that Send continues has an enabled Send and no line', { skip }, async () => {
  const { page } = await open('ready', 1);
  try {
    await page.post(SESSION({ live: false, sendContinues: true, blocked: null }));
    assert.equal(await sendState(page), 'false');
    assert.equal(await shown(page, '#ses-slot'), false);
  } finally {
    await page.close();
  }
});

test('a session Send cannot continue: one sentence above the box, one button, Send off; the line goes when it can send again', { skip }, async () => {
  const { page, posted } = await open('ready', 1);
  try {
    for (const blocked of ['cli', 'noConversation', 'noFolder', 'untrusted']) {
      await page.post(SESSION({ live: false, sendContinues: false, blocked }));
      assert.equal(await sendState(page), 'true', blocked);
      assert.equal(await shown(page, '#cmp-box'), true, 'the box stays, with its draft');
      assert.equal(await text(page, '#ses-slot .ses-slot-text'), panelCopy.copy(`st.blocked.${blocked}`));
      assert.equal(await text(page, '#ses-slot .ses-button'), panelCopy.copy(`st.blocked.${blocked}.fix`));
    }
    await shoot(page, 'blocked-900.png');
    await page.evaluate('document.querySelector("#ses-slot .ses-button").click(), true');
    await wait(50);
    assert.ok(posted.includes('session.fix'));
    await page.post(SESSION({ live: true, blocked: null }));
    assert.equal(await shown(page, '#ses-slot'), false);
    assert.equal(await sendState(page), 'false');
  } finally {
    await page.close();
  }
});

test('agent view off: the line says why, Continue in Terminal and Set up; kept off by choice drops Set up; each button asks the host', { skip }, async () => {
  const { page, posted } = await open('ready', 1);
  try {
    await page.post(SESSION({ live: false, sendContinues: false, blocked: 'agentView' }));
    assert.equal(await text(page, '#ses-slot .ses-slot-text'), 'Background sessions are off, so this chat cannot continue here.');
    const labels = await page.evaluate('[...document.querySelectorAll("#ses-slot .ses-button")].map((b) => b.textContent)');
    assert.deepEqual(labels, ['Continue in Terminal', 'Set up']);
    assert.equal(await sendState(page), 'true', 'Send is off, the box and its draft stay');
    assert.equal(await shown(page, '#cmp-box'), true);
    const box = await page.evaluate('(() => { const s = document.getElementById("ses-slot").getBoundingClientRect(); const b = [...document.querySelectorAll("#ses-slot .ses-button")].map((e) => e.getBoundingClientRect()); return { h: s.height, tops: b.map((r) => Math.round(r.top)) }; })()');
    assert.equal(new Set(box.tops).size, 1, `both buttons on one line at 900 px: ${JSON.stringify(box)}`);
    await shoot(page, 'agent-view-chat-tab-900.png');
    await page.evaluate('document.querySelectorAll("#ses-slot .ses-button")[1].click(), true');
    await page.evaluate('document.querySelectorAll("#ses-slot .ses-button")[0].click(), true');
    await wait(50);
    assert.ok(posted.includes('session.setup') && posted.includes('session.fix'), JSON.stringify(posted));
    await page.post(SESSION({ live: false, sendContinues: false, blocked: 'agentViewKept' }));
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll("#ses-slot .ses-button")].map((b) => b.textContent)'), ['Continue in Terminal']);
    await shoot(page, 'agent-view-chat-tab-kept-off-900.png');
  } finally {
    await page.close();
  }
});

test('agent view off at 320 px: the line and both buttons stay inside the panel, nothing is cut', { skip }, async () => {
  const { page } = await open('ready', 1, 320);
  try {
    await page.post(SESSION({ live: false, sendContinues: false, blocked: 'agentView' }));
    const fit = await page.evaluate('(() => { const w = document.documentElement.clientWidth; return [...document.querySelectorAll("#ses-slot .ses-slot-text, #ses-slot .ses-button")].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= w + 0.5; }) && document.documentElement.scrollWidth <= w; })()');
    assert.equal(fit, true);
    await shoot(page, 'agent-view-chat-tab-320.png');
  } finally {
    await page.close();
  }
});

test('held by a terminal with nothing to take over: the line says what to do and offers no button', { skip }, async () => {
  const { page } = await open('ready', 1);
  try {
    await page.post(SESSION({ live: false, readOnly: true, holder: 'a terminal', canTakeOver: false }));
    assert.equal(await text(page, '#ses-slot .ses-slot-text'), 'Open in a terminal. You can read it here. To send, exit it there first.');
    assert.equal(await page.evaluate('document.querySelectorAll("#ses-slot button").length'), 0);
  } finally {
    await page.close();
  }
});

test('read-only: the line names the holder, Continue here brings the box back and asks the host; no live line follows a takeover', { skip }, async () => {
  const { page, posted } = await open('ready', 1);
  try {
    await page.post(SESSION({ readOnly: true, holder: 'Claude Code' }));
    await page.waitFor('document.getElementById("ses-slot") && !document.getElementById("ses-slot").hidden', { what: 'the read-only line' });
    assert.equal(await text(page, '#ses-slot .ses-slot-text'), 'Open in Claude Code. You can read it here.');
    assert.equal(await shown(page, '#cmp-box'), false);
    await shoot(page, 'readonly-900.png');
    await page.evaluate('document.querySelector("#ses-slot .ses-button").click(), true');
    await wait(50);
    assert.ok(posted.includes('session.takeover'));
    await page.post(SESSION({ readOnly: false, holder: 'Claude Code' }));
    assert.equal(await shown(page, '#ses-slot'), false);
    assert.equal(await shown(page, '#cmp-box'), true);
  } finally {
    await page.close();
  }
});

test('read-only: an unknown holder reads "another program" with the wait sentence; when the holder lets go the live line shows 4 seconds, then the box', { skip }, async () => {
  const { page } = await open('ready', 1);
  try {
    await page.post(SESSION({ readOnly: true, holder: null }));
    await page.waitFor('!document.getElementById("ses-slot").hidden', { what: 'the line' });
    assert.match(await text(page, '#ses-slot .ses-slot-text'), /^Open in another program\. You can read it here\.If nothing else has it open/);
    await page.post(SESSION({ readOnly: false, holder: null }));
    assert.equal(await text(page, '#ses-slot .ses-slot-text'), 'Now running in the background. You can continue here.');
    assert.equal(await shown(page, '#cmp-box'), false);
    await wait(4300);
    assert.equal(await shown(page, '#ses-slot'), false);
    assert.equal(await shown(page, '#cmp-box'), true);
  } finally {
    await page.close();
  }
});

test('version drift: a 6 px info-colour dot 2 px from the upper right of the commands button', { skip }, async () => {
  const { page } = await open('ready', 1);
  try {
    await page.post(SESSION({ drift: true }));
    await page.waitFor('document.getElementById("cmp-cmds").dataset.dot === "true"', { what: 'the dot' });
    const dot = JSON.parse(await page.evaluate(`JSON.stringify((() => {
      const s = getComputedStyle(document.getElementById('cmp-cmds'), '::after');
      return { w: s.width, h: s.height, top: s.top, right: s.right, position: s.position, radius: s.borderRadius, bg: s.backgroundColor };
    })())`));
    assert.deepEqual([dot.w, dot.h, dot.top, dot.right, dot.position], ['6px', '6px', '2px', '2px', 'absolute']);
    await page.post(SESSION({ drift: false }));
    assert.equal(await page.evaluate('document.getElementById("cmp-cmds").dataset.dot'), 'false');
    await shoot(page, 'drift-900.png');
  } finally {
    await page.close();
  }
});

test('narrow panel: at 320 px the read-only line wraps and nothing scrolls sideways', { skip }, async () => {
  const { page } = await open('ready', 1, 320);
  try {
    await page.post(SESSION({ readOnly: true, holder: null }));
    await page.waitFor('!document.getElementById("ses-slot").hidden', { what: 'the line' });
    assert.equal(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0);
    await shoot(page, 'readonly-320.png');
  } finally {
    await page.close();
  }
});

test('held by the Claude Code panel: a banner above a usable composer; Continue here and Show tab only for a tab of this window', { skip }, async () => {
  const { page, posted } = await open('ready', 1, 320);
  try {
    await page.post(SESSION({ live: false, readOnly: true, holder: 'Claude Code', claudePanel: { where: 'here', tab: true }, sendContinues: true }));
    await page.waitFor('!document.getElementById("ses-slot").hidden', { what: 'the banner' });
    assert.equal(await text(page, '#ses-slot .ses-slot-text'), 'This chat is open in the Claude Code panel.');
    assert.equal(await shown(page, '#cmp-box'), true);
    await page.evaluate('(() => { const b = document.getElementById("cmp-text"); b.value = "go on"; b.dispatchEvent(new Event("input", { bubbles: true })); })()');
    assert.equal(await page.evaluate('document.getElementById("cmp-send").getAttribute("aria-disabled")'), 'false');
    assert.equal(await page.evaluate('[...document.querySelectorAll("#ses-slot .ses-button")].map((b) => b.textContent).join("|")'), 'Continue here|Show tab');
    assert.equal(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
    await page.evaluate('document.querySelectorAll("#ses-slot .ses-button").forEach((b) => b.click()), true');
    await wait(50);
    assert.ok(posted.includes('session.takeover') && posted.includes('session.showTab'));
    await shoot(page, 'held-320.png');
    await page.post(SESSION({ live: false, readOnly: true, holder: 'Claude Code', claudePanel: { where: 'other', tab: false }, sendContinues: false }));
    assert.match(await text(page, '#ses-slot .ses-slot-text'), /of another window\. Close it there/);
    assert.equal(await page.evaluate('document.querySelectorAll("#ses-slot .ses-button").length'), 0);
    assert.equal(await page.evaluate('document.getElementById("cmp-text").value'), 'go on', 'the draft is kept');
    await page.post(SESSION({ claudePanel: null, sendContinues: true }));
    assert.equal(await shown(page, '#ses-slot'), false);
    assert.equal(await page.evaluate('document.getElementById("cmp-text").value'), 'go on');
  } finally {
    await page.close();
  }
});
