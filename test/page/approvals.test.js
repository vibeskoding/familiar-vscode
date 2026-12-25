'use strict';
// The approvals button of the header and its popover in a real browser: the three states in the glyph, the dot and the name; the popover's words and its
// at most two buttons for each state; what the buttons post; keyboard and focus; no strip above the composer; the header at 320, 360, 400 and 600 px.
// Set FAMILIAR_SHOTS=<folder> to also write a screenshot per state and width.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
const cardCopy = require('../../src/core/card-copy');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SHOTS = process.env.FAMILIAR_SHOTS;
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
});

const DIFF = { added: '+589', removed: '−77', aria: 'a', tip: 't' };
const C = cardCopy.COPY;
const STATES = {
  watching: { state: 'watching', route: 'hook', keys: true },
  pending: { state: 'pending', route: 'hook', keys: true },
  notCovered: { state: 'off', route: 'elsewhere', keys: true },
  notCoveredJob: { state: 'off', route: 'elsewhere', keys: true, attachable: true },
  terminalsOff: { state: 'off', route: 'terminalsOff', keys: true },
  unsupported: { state: 'off', route: 'terminalsUnsupported', keys: true },
  noKey: { state: 'off', route: 'nokey', keys: true },
  noSpool: { state: 'off', route: 'nospool', keys: true },
  keysOff: { state: 'watching', route: 'hook', keys: false },
  bypass: { state: 'watching', route: 'bypass', keys: true },
  bypassPending: { state: 'pending', route: 'bypass', keys: true },
};

async function open(width, approvals = STATES.watching, { diff = DIFF } = {}) {
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  const posted = [];
  page.onMessage = (message) => posted.push(message);
  await browser.load(page);
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post({ type: 'init', state: { title: 'Fix parser crash in the session list view' }, diff, controls: { addDir: 'enabled', newChat: 'enabled' } });
  await page.post({ type: 'card.init', notice: 'none' });
  if (approvals) await page.post({ type: 'card.approvals', ...approvals });
  await page.frames();
  return { page, posted };
}

async function shot(page, name) {
  if (!SHOTS) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

const KEYS = { Enter: 13, Escape: 27, Tab: 9, Space: 32 };
async function press(page, name, { shift = false } = {}) {
  const base = { key: name === 'Space' ? ' ' : name, code: name, windowsVirtualKeyCode: KEYS[name], modifiers: shift ? 8 : 0 };
  await page.send('Input.dispatchKeyEvent', name === 'Enter' ? { type: 'keyDown', text: '\r', ...base } : { type: 'rawKeyDown', ...base });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await page.frames();
}

const BUTTON = `(() => {
  const b = document.getElementById('approvals'); const s = getComputedStyle(b); const ok = b.querySelector('.appr-ok'); const off = b.querySelector('.appr-off'); const dot = b.querySelector('.appr-dot'); const d = getComputedStyle(dot);
  return { state: b.dataset.state, label: b.getAttribute('aria-label'), title: b.title, display: s.display, visibility: s.visibility, okShown: getComputedStyle(ok).display !== 'none', offShown: getComputedStyle(off).display !== 'none',
    dotShown: d.display !== 'none', dotWidth: parseFloat(d.width), dotColour: d.backgroundColor, expanded: b.getAttribute('aria-expanded'), haspopup: b.getAttribute('aria-haspopup'), hidden: ok.getAttribute('aria-hidden') === 'true' && off.getAttribute('aria-hidden') === 'true' };
})()`;
const POPOVER = `(() => { const p = document.getElementById('approvals-pop'); if (!p) return null; return { hidden: p.hidden, role: p.getAttribute('role'), name: p.getAttribute('aria-label'), lines: [...p.querySelectorAll('.appr-line')].map((n) => n.textContent), buttons: [...p.querySelectorAll('button')].map((n) => n.textContent), focus: document.activeElement.id || document.activeElement.className }; })()`;

test('the button stays unseen until the host names its state, then shows it; nothing of the popover is in the page at rest', { skip }, async () => {
  const { page } = await open(600, null);
  try {
    const before = await page.evaluate(BUTTON);
    assert.equal(before.state, 'unknown');
    assert.equal(before.display, 'none', 'no claim and no reserved slot before the host says');
    assert.equal(await page.evaluate("document.getElementById('approvals-pop')"), null, 'the popover is built on the first press');
    await page.post({ type: 'card.approvals', ...STATES.watching });
    assert.notEqual((await page.evaluate(BUTTON)).display, 'none');
    assert.equal(await page.evaluate("document.getElementById('approvals-pop')"), null, 'still not built');
  } finally {
    await page.close();
  }
});

test('watching: the shield with a check, no dot, the name and the tooltip say it in words; a waiting request adds the amber dot; not covered shows the slash and the warning dot', { skip }, async () => {
  const { page } = await open(600);
  try {
    const watching = await page.evaluate(BUTTON);
    assert.deepEqual([watching.state, watching.label, watching.title], ['watching', 'Approvals: watching this session', 'Approvals: watching this session']);
    assert.deepEqual([watching.okShown, watching.offShown, watching.dotShown], [true, false, false]);
    assert.equal(watching.haspopup, 'dialog');
    assert.equal(watching.expanded, 'false');
    assert.equal(watching.hidden, true, 'both glyphs are decorative');

    await page.post({ type: 'card.approvals', ...STATES.notCovered });
    const off = await page.evaluate(BUTTON);
    assert.equal(off.label, 'Approvals: not watched. Click for what to do');
    assert.deepEqual([off.okShown, off.offShown, off.dotShown, off.dotWidth], [false, true, true, 6]);

    await page.post({ type: 'card.approvals', ...STATES.pending });
    const pending = await page.evaluate(BUTTON);
    assert.equal(pending.label, 'Approvals: a request is waiting');
    assert.deepEqual([pending.okShown, pending.offShown, pending.dotShown, pending.dotWidth], [true, false, true, 8]);
    assert.notEqual(pending.dotColour, off.dotColour, 'the waiting dot is the card accent, the other one the warning colour');

    await page.post({ type: 'card.approvals', state: 'pending', route: 'elsewhere', keys: true });
    const both = await page.evaluate(BUTTON);
    assert.deepEqual([both.offShown, both.dotWidth, both.label], [true, 8, 'Approvals: a request is waiting'], 'a read-only card waits on a session that is not watched: the slash and the waiting dot');

    await page.post({ type: 'card.approvals', ...STATES.watching });
    assert.equal((await page.evaluate(BUTTON)).dotShown, false, 'resolved: back to watching at once');
    await page.post({ type: 'card.approvals', state: 'evil', route: 'hook', keys: true });
    assert.equal((await page.evaluate(BUTTON)).state, 'watching', 'a message of the wrong shape changes nothing');
  } finally {
    await page.close();
  }
});

const WORDS = {
  watching: { lines: [C['card.appr.s.watching']], buttons: [] },
  pending: { lines: [C['card.appr.s.pending']], buttons: [] },
  notCovered: { lines: [C['card.appr.r.elsewhere']], buttons: [] },
  notCoveredJob: { lines: [C['card.appr.r.elsewhere']], buttons: ['Open terminal'] },
  terminalsOff: { lines: [C['card.appr.r.terminalsOff']], buttons: ['Turn on for terminals'] },
  unsupported: { lines: [C['card.appr.r.terminalsUnsupported']], buttons: [] },
  noKey: { lines: [C['card.appr.r.nokey']], buttons: [] },
  noSpool: { lines: [C['card.appr.r.nospool']], buttons: [] },
  keysOff: { lines: [C['card.appr.s.watching'], C['card.appr.keys']], buttons: ['Open settings'] },
  bypass: { lines: [C['card.notice.bypass']], buttons: [] },
  bypassPending: { lines: [C['card.appr.s.pending']], buttons: [] },
};

for (const [name, words] of Object.entries(WORDS)) {
  test(`popover, ${name}: the words say what the session is and why, with only the buttons that apply (${words.buttons.length})`, { skip }, async () => {
    const { page } = await open(600, STATES[name]);
    try {
      await page.evaluate("document.getElementById('approvals').click(), true");
      const pop = await page.evaluate(POPOVER);
      assert.equal(pop.hidden, false);
      assert.equal(pop.role, 'dialog');
      assert.equal(pop.name, 'Approvals for this session');
      assert.deepEqual(pop.lines, words.lines);
      assert.deepEqual(pop.buttons, words.buttons);
      assert.equal((await page.evaluate(BUTTON)).expanded, 'true');
      assert.equal(await page.evaluate("document.getElementById('approvals-pop').getAttribute('aria-describedby')"), 'approvals-text');
      assert.equal(await page.evaluate("document.getElementById('approvals').getAttribute('aria-controls')"), 'approvals-pop');
      const geometry = await page.evaluate("(() => { const p = document.getElementById('approvals-pop').getBoundingClientRect(); const h = document.getElementById('header').getBoundingClientRect(); return { top: p.top - h.bottom, right: p.right, width: p.width, left: p.left, viewport: window.innerWidth }; })()");
      assert.ok(Math.abs(geometry.top) <= 1, `under the header: ${geometry.top}`);
      assert.ok(geometry.width <= 520 && geometry.left >= 0 && geometry.right <= geometry.viewport, `inside the panel: ${JSON.stringify(geometry)}`);
      await shot(page, `popover-${name}-600`);
    } finally {
      await page.close();
    }
  });
}

test('the one button posts its message and close the popover with the focus back on the header button; Esc closes with the focus back; nothing is posted by opening', { skip }, async () => {
  const { page, posted } = await open(600, STATES.terminalsOff);
  try {
    const before = posted.length;
    await page.evaluate("document.getElementById('approvals').click(), true");
    assert.equal(posted.length, before, 'opening posts nothing');
    assert.equal((await page.evaluate(POPOVER)).focus, 'crd-btn', 'the focus moves to the first button of the popover');
    await page.evaluate("document.querySelectorAll('#approvals-pop button')[0].click(), true");
    assert.deepEqual(posted.slice(before).map((m) => m.type), ['approvals.turnOn']);
    assert.equal((await page.evaluate(POPOVER)).hidden, true);
    assert.equal(await page.evaluate('document.activeElement.id'), 'approvals');
    await page.post({ type: 'card.approvals', ...STATES.notCoveredJob });
    await page.evaluate("document.getElementById('approvals').click(), true");
    await page.evaluate("document.querySelector('#approvals-pop button').click(), true");
    assert.deepEqual(posted.slice(before).map((m) => m.type), ['approvals.turnOn', 'approvals.openTerminal']);
    assert.deepEqual(Object.keys(posted.at(-1)).sort(), ['type', 'v'], 'no payload travels');
    await page.evaluate("document.getElementById('approvals').click(), true");
    await press(page, 'Escape');
    assert.equal((await page.evaluate(POPOVER)).hidden, true);
    assert.equal(await page.evaluate('document.activeElement.id'), 'approvals');
    assert.equal((await page.evaluate(BUTTON)).expanded, 'false');
    assert.equal(posted.slice(before).length, 2, 'Esc posts nothing');
  } finally {
    await page.close();
  }
});

test('keyboard: Enter on the button opens it with the focus inside; Tab out and a click outside close it; the button toggles it', { skip }, async () => {
  const { page } = await open(600, STATES.terminalsOff);
  try {
    await page.evaluate("document.getElementById('approvals').focus(), true");
    await press(page, 'Enter');
    assert.equal((await page.evaluate(POPOVER)).hidden, false);
    assert.equal(await page.evaluate('document.activeElement.textContent'), 'Turn on for terminals');
    await press(page, 'Tab');
    assert.equal((await page.evaluate(POPOVER)).hidden, true, 'Tab out of the last button closes it');

    await page.evaluate("document.getElementById('approvals').focus(), true");
    await press(page, 'Enter');
    await press(page, 'Enter');
    assert.equal((await page.evaluate(POPOVER)).hidden, true, 'the button toggles it');
    await page.evaluate("document.getElementById('approvals').click(), true");
    const { x, y } = await page.evaluate("(() => { const r = document.getElementById('cmp-box').getBoundingClientRect(); return { x: r.left + 20, y: r.top + 20 }; })()");
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    assert.equal((await page.evaluate(POPOVER)).hidden, true, 'a press outside closes it');
  } finally {
    await page.close();
  }
});

test('a popover with no button gets the focus itself (so its words are read); the host changing the state while it is open updates it in place and keeps the focus inside', { skip }, async () => {
  const { page } = await open(600, STATES.notCovered);
  try {
    await page.evaluate("document.getElementById('approvals').click(), true");
    assert.equal(await page.evaluate('document.activeElement.id'), 'approvals-pop');
    await page.post({ type: 'card.approvals', ...STATES.terminalsOff });
    let pop = await page.evaluate(POPOVER);
    assert.deepEqual(pop.buttons, ['Turn on for terminals']);
    assert.equal(pop.hidden, false);
    await page.evaluate("document.querySelector('#approvals-pop button').focus(), true");
    await page.post({ type: 'card.approvals', ...STATES.watching });
    pop = await page.evaluate(POPOVER);
    assert.deepEqual(pop.lines, WORDS.watching.lines);
    assert.deepEqual(pop.buttons, []);
    assert.equal(await page.evaluate('document.activeElement.id'), 'approvals-pop', 'the focused button went away: the focus stays in the popover');
  } finally {
    await page.close();
  }
});

test('opening History closes the popover, and opening the popover closes History: never both', { skip }, async () => {
  const { page } = await open(600, STATES.terminalsOff);
  try {
    await page.evaluate("document.getElementById('approvals').click(), true");
    for (const type of ['mousePressed', 'mouseReleased']) {
      const { x, y } = await page.evaluate("(() => { const r = document.getElementById('history').getBoundingClientRect(); return { x: r.left + 10, y: r.top + 10 }; })()");
      await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
    await page.frames();
    assert.equal((await page.evaluate(POPOVER)).hidden, true);
    assert.equal(await page.evaluate("document.getElementById('history-pop').hidden"), false);
    for (const type of ['mousePressed', 'mouseReleased']) {
      const { x, y } = await page.evaluate("(() => { const r = document.getElementById('approvals').getBoundingClientRect(); return { x: r.left + 10, y: r.top + 10 }; })()");
      await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('history-pop').hidden"), true);
    assert.equal((await page.evaluate(POPOVER)).hidden, false);
  } finally {
    await page.close();
  }
});

test('no strip above the composer: the old "allow Familiar" notice is gone in every state, and only the bypass words remain when the host says bypass', { skip }, async () => {
  const { page } = await open(600, STATES.notCovered);
  try {
    for (const notice of ['hookoff', 'none']) {
      await page.post({ type: 'card.init', notice });
      await page.frames();
      assert.equal(await page.evaluate("document.getElementById('crd-notice').hidden"), true, notice);
      assert.equal(await page.evaluate("document.getElementById('crd').hidden"), true, 'the region is empty and hidden');
      assert.equal(await page.evaluate("document.body.textContent.includes('once you allow Familiar')"), false);
    }
    await page.post({ type: 'card.init', notice: 'bypass' });
    // The popup's title line shows the short words; the full sentence is the tooltip and what a screen reader reads (owner, 2026-12-24).
    assert.deepEqual(await page.evaluate("(() => { const n = document.getElementById('crd-notice'); return [n.querySelector('.crd-notice-text').textContent, n.title, n.querySelector('.cmp-sr').textContent]; })()"),
      ['Bypass mode: rarely asks', 'Bypass mode: Claude Code rarely asks, but a request can still appear here', 'Bypass mode: Claude Code rarely asks, but a request can still appear here']);
    assert.equal(await page.evaluate("document.body.textContent.includes('No approvals needed')"), false, 'never says that no approval is needed');
  } finally {
    await page.close();
  }
});

for (const width of [320, 360, 400, 600]) {
  test(`${width} px: the header does not overflow with the pill and every button, the title truncates first, the popover stays inside the panel`, { skip }, async () => {
    const { page } = await open(width, STATES.terminalsOff);
    try {
      const m = await page.evaluate(`(() => {
        const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { left: b.left, right: b.right, width: b.width }; };
        const title = document.getElementById('title');
        return { ids: ['pill', 'bookmark', 'history', 'approvals', 'new-chat', 'session-menu-button'].map((id) => [id, r('#' + id)]), title: r('#title'), truncated: title.scrollWidth > title.clientWidth, inner: r('.header-inner'), doc: document.documentElement.scrollWidth, view: window.innerWidth };
      })()`);
      assert.ok(m.doc <= m.view, `the page is ${m.doc} wide in a ${m.view} wide viewport`);
      m.ids = m.ids.filter(([, box]) => box.width > 0);
      for (const [id, box] of m.ids) assert.ok(box.left >= m.inner.left - 0.5 && box.right <= m.inner.right + 8.5, `${id} ${JSON.stringify(box)} inside the header ${JSON.stringify(m.inner)}`);
      const lefts = m.ids.map(([, box]) => box.left);
      assert.deepEqual([...lefts].sort((a, b) => a - b), lefts, 'pill, bookmark, history, approvals, new chat, session menu from left to right');
      assert.ok(m.title.right <= m.ids[1][1].left + 0.5, 'the title (the leftover room) ends before the first button of the right group');
      assert.equal(m.ids.every(([id, box]) => id === 'pill' || box.width >= 25.9), true, 'every button keeps at least 26 (28, or 26 in the tight header)');
      await page.evaluate("document.getElementById('approvals').click(), true");
      const pop = await page.evaluate("(() => { const b = document.getElementById('approvals-pop').getBoundingClientRect(); return { left: b.left, right: b.right, width: b.width }; })()");
      assert.ok(pop.left >= 0 && pop.right <= width, `the popover ${JSON.stringify(pop)} stays inside ${width}`);
      await shot(page, `header-${width}`);
    } finally {
      await page.close();
    }
  });
}

test('the page keeps its element budget: one button with two glyphs and a dot, no popover until pressed, then one dialog of a few elements', { skip }, async () => {
  const { page } = await open(600, STATES.terminalsOff);
  try {
    const before = await page.evaluate("document.querySelectorAll('*').length");
    await page.evaluate("document.getElementById('approvals').click(), true");
    const after = await page.evaluate("document.querySelectorAll('*').length");
    assert.ok(after - before <= 8, `the popover adds ${after - before} elements`);
    assert.ok(before < 600, `${before} elements at rest, under the canary of 600`);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('watch all: the popover shows the scope and one button that only posts the request to the host; it fits at 320 px', { skip }, async () => {
  const { page, posted } = await open(320, { ...STATES.notCovered, all: 'off', terminals: 'on' });
  try {
    await page.evaluate("document.getElementById('approvals').click()");
    await page.frames();
    const pop = await page.evaluate(POPOVER);
    assert.deepEqual(pop.lines, [C['card.appr.r.elsewhere'], C['card.appr.all.editor'], C['card.appr.all.what']]);
    assert.equal(await page.evaluate("(() => { const b = document.querySelector('#approvals-pop button'); const hint = document.getElementById(b.getAttribute('aria-describedby')); return hint === b.previousElementSibling && hint.textContent; })()"), C['card.appr.all.what']);
    assert.deepEqual(pop.buttons, ['Watch all sessions']);
    assert.equal(await page.evaluate("(() => { const r = document.getElementById('approvals-pop').getBoundingClientRect(); return r.left >= 0 && r.right <= 320; })()"), true);
    await shot(page, 'watch-all-off-320');
    await page.evaluate("document.querySelector('#approvals-pop button').click()");
    await page.frames();
    assert.equal(posted.filter((m) => m.type === 'approvals.watchAll').length, 1);
    await page.post({ type: 'card.approvals', ...STATES.watching, all: 'on', terminals: 'on' });
    await page.evaluate("document.getElementById('approvals').click()");
    await page.frames();
    assert.deepEqual((await page.evaluate(POPOVER)).buttons, ['Stop watching all sessions']);
    await shot(page, 'watch-all-on-320');
    await page.evaluate("document.querySelector('#approvals-pop button').click()");
    await page.frames();
    assert.equal(posted.filter((m) => m.type === 'approvals.stopAll').length, 1);
  } finally {
    await page.close();
  }
});
