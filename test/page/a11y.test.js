'use strict';
// Accessibility of the chat panel in a real browser (WCAG 2.2 AA): names and roles from the browser's own accessibility tree, target size
// (2.5.8), the tab order of the layout contract (header, transcript, pane, cards, composer), focus given back when a popover, menu or pane
// closes, the box as no keyboard trap (O-6), live regions (nothing announced word by word), reflow at 320 and 640 px (1.4.10), reduced
// motion and forced colours. Real Tab and Escape keys go through the DevTools protocol, so the browser moves the focus itself.
// Skipped, with the reason, when no Chrome or Chromium is found. Colour pairs are in test/core/panel-contrast.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { DARK } = require('./dark-theme');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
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

const SESSION = (extra = {}) => ({
  type: 'composer.session', live: true, working: false, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan',
  modeNeedsConfirm: false, model: 'opus-4', effort: 'high', tokens: { used: 90000, limit: 200000 }, agents: 2, clock: { visible: true, state: 'warm', minutes: 4 }, drift: false,
  version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353', ...extra,
});
const ID = (n) => `17660000000000000${String(n).padStart(3, '0')}-${n}`;
const CARD = { id: ID(1), kind: 'permission', toolName: 'Bash', state: 'pending', t: 1766000000000, subject: 'rm', title: 'Run this command?', input: 'rm -rf build', risks: ['Deletes files'], options: [{ key: 'once', label: 'Allow once' }, { key: 'no', label: 'Deny' }], fields: [] };
const AGENT_ROWS = [
  { ref: 'a1', kind: 'main', depth: 0, label: '', task: '', state: 'working', last: 'Edit src/a.js', ms: 61000 },
  { ref: 'a2', kind: 'agent', depth: 1, label: 'reviewer', task: 'Check the parser', state: 'running', tokens: 221700, tools: 14, ms: 65000, last: 'Read /p/a.js' },
  { ref: 'a5', kind: 'command', depth: 0, label: 'Build', task: 'npm run build', state: 'running', ms: 3000 },
];

function transcript() {
  const t = new Transcript({ start: Date.now() - 600000 });
  t.user('Run the checks and start two agents.');
  t.thinking('Plan the order of the checks first.');
  const a = t.tool('Bash', { command: 'npm test', description: 'Run the tests' });
  t.result(a.id, 'line1\nline2\n');
  const r = t.tool('Read', { file_path: '/w/repo/src/a.js' });
  t.result(r.id, '1\tx\n2\ty\n');
  const e = t.tool('Edit', { file_path: '/w/repo/src/a.js', old_string: 'a', new_string: 'b\nc' });
  t.result(e.id, 'The file has been updated.');
  const td = t.tool('TodoWrite', { todos: [{ content: 'Do one', status: 'completed', activeForm: 'Doing one' }, { content: 'Do two', status: 'in_progress', activeForm: 'Doing two' }] });
  t.result(td.id, 'ok');
  t.text('Here is **text** with `code` and a [link](https://example.com).\n\n```js\nconst a = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- item\n- item two\n');
  t.user('A second, longer question. '.repeat(48));
  t.text('Answer two.');
  return t;
}

/** The page with a transcript, the composer, a pending card and the dark stand-in colours; `after` runs last. */
async function open({ width = 700, height = 900, theme = 'vscode-dark', working = null, session = {}, card = true, media = {} } = {}) {
  const file = path.join(tempDir('test-a11y-'), 's.jsonl');
  fs.writeFileSync(file, transcript().text_());
  const stand = new StandIn({ file, scroll: null, working, bookmarks: [], live: true });
  const page = await browser.openPage(chrome, server, { width, height, theme });
  page.sent = [];
  const handler = stand.attach(page);
  page.onMessage = (message) => {
    page.sent.push(message);
    handler(message);
  };
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  if (media.features) await page.send('Emulation.setEmulatedMedia', { features: media.features });
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 1", { what: 'the transcript' });
  await page.evaluate(`(() => { for (const [k, v] of Object.entries(${JSON.stringify(DARK)})) document.documentElement.style.setProperty(k, v); document.body.style.background = 'var(--vscode-editor-background)'; return true; })()`);
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  await page.post(SESSION(session));
  await page.post({ type: 'card.init', notice: 'none' });
  if (card) await page.post({ type: 'card.upsert', card: CARD });
  await page.evaluate(`(() => { for (const g of document.querySelectorAll('.group-head[aria-expanded="false"]')) g.click(); return true; })()`);
  await page.frames();
  await page.evaluate('document.body.focus(), true');
  page.stand = stand;
  return page;
}

const KEYS = { Tab: 9, Escape: 27, Enter: 13, ArrowDown: 40, ArrowUp: 38 };

/** A real key (down and up) through the browser: Tab moves focus, Enter clicks a button, as for a user. */
async function press(page, name, { shift = false } = {}) {
  const base = { key: name, code: name, windowsVirtualKeyCode: KEYS[name], modifiers: shift ? 8 : 0 };
  await page.send('Input.dispatchKeyEvent', name === 'Enter' ? { type: 'keyDown', text: '\r', ...base } : { type: 'rawKeyDown', ...base });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

/** A real mouse click on the centre of `selector` (detail 1), as opposed to `click()` from script. */
async function mouseClick(page, selector) {
  const { x, y } = await page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
}

const focusOn = (page, selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus(), true`);
const active = (page) => page.evaluate(`(() => { const e = document.activeElement; return e ? (e.id || e.className.toString().split(' ')[0] || e.tagName.toLowerCase()) : ''; })()`);
const exists = (page, selector) => page.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);

const INTERACTIVE_ROLES = new Set(['button', 'link', 'textbox', 'combobox', 'checkbox', 'radio', 'option', 'switch', 'menuitem', 'tab', 'searchbox', 'slider']);

/** The accessibility tree of the page as the browser computes it: `{ role, name, ... }` of every node that is not ignored. */
async function axNodes(page) {
  const { nodes } = await page.send('Accessibility.getFullAXTree');
  return nodes.filter((n) => !n.ignored).map((n) => ({ role: n.role && n.role.value, name: (n.name && n.name.value) || '', props: Object.fromEntries((n.properties || []).map((p) => [p.name, p.value.value])) }));
}

/**
 * Every control the user can hit, with its box and whether it is inline in a sentence. A target under 24 px passes only when a circle of 24 px
 * centred on it touches no other target (WCAG 2.5.8 spacing exception); inline links in running text are exempt.
 */
const SMALL_TARGETS = `(() => {
  const MIN = 24;
  const sel = 'button, a[href], input:not([type=hidden]), textarea, select, [role=option], [role=radio], [role=link], [role=button]';
  const shown = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !e.closest('[hidden], [aria-hidden=true]'); };
  const all = [...document.querySelectorAll(sel)].filter(shown);
  const inline = (e) => e.matches('a.link, .fn-link, .fn-back') && e.closest('p, li, td, th, figcaption, .footnotes');
  const out = [];
  for (const e of all) {
    const r = e.getBoundingClientRect();
    if (r.width >= MIN && r.height >= MIN) continue;
    if (inline(e)) continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const clash = all.find((o) => {
      if (o === e || o.contains(e) || e.contains(o)) return false;
      const b = o.getBoundingClientRect();
      const dx = Math.max(b.left - cx, 0, cx - b.right);
      const dy = Math.max(b.top - cy, 0, cy - b.bottom);
      return Math.hypot(dx, dy) < MIN / 2;
    });
    if (clash) out.push({ target: e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0] + ' ' + Math.round(r.width * 10) / 10 + 'x' + Math.round(r.height * 10) / 10 + ' ' + (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 24), near: clash.tagName.toLowerCase() + '.' + String(clash.className).split(' ')[0] });
  }
  return out;
})()`;

test('every control has a role and an accessible name in the browser\'s own tree; every id an aria attribute points to exists', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate("document.getElementById('history').click(), true");
    const nodes = await axNodes(page);
    const unnamed = nodes.filter((n) => INTERACTIVE_ROLES.has(n.role) && !n.name.trim());
    assert.deepEqual(unnamed, [], 'every control is named');
    const dangling = await page.evaluate(`(() => {
      const out = [];
      for (const e of document.querySelectorAll('[aria-controls], [aria-labelledby], [aria-describedby], [aria-activedescendant]')) {
        for (const attr of ['aria-controls', 'aria-labelledby', 'aria-describedby', 'aria-activedescendant']) {
          for (const id of (e.getAttribute(attr) || '').split(/\\s+/).filter(Boolean)) if (!document.getElementById(id)) out.push(attr + ' ' + id + ' on ' + e.tagName.toLowerCase() + '#' + e.id);
        }
      }
      return out;
    })()`);
    assert.deepEqual(dangling, []);
    const ids = await page.evaluate("(() => { const seen = new Set(); const dup = []; for (const e of document.querySelectorAll('[id]')) { if (seen.has(e.id)) dup.push(e.id); seen.add(e.id); } return dup; })()");
    assert.deepEqual(ids, [], 'no duplicate ids');
    const names = nodes.filter((n) => n.role === 'button').map((n) => n.name);
    for (const required of ['Bookmarks', 'Chat history', 'Send', 'Commands']) assert.ok(names.some((n) => n.startsWith(required)), `a button named ${required}`);
    assert.ok(nodes.some((n) => n.role === 'log' && n.name), 'the transcript is a named log');
    assert.ok(nodes.some((n) => n.role === 'heading' && n.name), 'the title is a heading');
    assert.ok(nodes.some((n) => n.role === 'main'), 'the transcript is in the main landmark');
  } finally {
    await page.close();
  }
});

test('tool rows and groups say which tool and which state: name, expanded and pressed state', { skip }, async () => {
  const page = await open();
  try {
    const nodes = await axNodes(page);
    const groups = nodes.filter((n) => n.role === 'button' && 'expanded' in n.props);
    assert.ok(groups.length >= 3, 'expandable buttons are exposed with their expanded state');
    const rows = await page.evaluate(`[...document.querySelectorAll('.row-line .chev')].map((b) => ({ label: b.getAttribute('aria-label'), line: b.closest('.row-line').textContent.replace(/\\s+/g, ' ').trim().slice(0, 60) }))`);
    assert.ok(rows.length >= 3);
    for (const row of rows) assert.ok(row.label.length > 0 && !/^\s*$/.test(row.label), JSON.stringify(row));
    const labels = rows.map((r) => r.label);
    assert.equal(new Set(labels).size, labels.length, `no two row buttons share one name: ${labels.join(' | ')}`);
    const bookmark = nodes.find((n) => n.name === 'Bookmark this reply');
    assert.equal(bookmark.props.pressed, 'false', 'the bookmark button exposes its pressed state');
  } finally {
    await page.close();
  }
});

test('the tab order follows the layout contract: header (the task list button included), transcript, pane, cards, composer, and every stop is a control', { skip }, async () => {
  const page = await open();
  try {
    const regionOf = `(() => { const e = document.activeElement; if (e.closest('header')) return 0; if (e.closest('main')) return 1; if (e.closest('aside:not([hidden])')) return 2; if (e.closest('#crd')) return 3; if (e.closest('#composer-region')) return 4; return -1; })()`;
    const seen = [];
    let last = -1;
    for (let i = 0; i < 60; i += 1) {
      await press(page, 'Tab');
      const region = await page.evaluate(regionOf);
      if (region === -1) break;
      assert.ok(region >= last, `stop ${i} (${await active(page)}) is in region ${region} after region ${last}`);
      last = region;
      seen.push(region);
    }
    for (const region of [0, 1, 3, 4]) assert.ok(seen.includes(region), `region ${region} is reachable`);
    assert.ok(seen.length < 60, 'the cycle ends: focus leaves the page');
  } finally {
    await page.close();
  }
});

test('the Bookmarks pane: a keyboard open puts focus in the pane, it comes after the transcript, Escape returns to the header button', { skip }, async () => {
  const page = await open({ card: false });
  try {
    await focusOn(page, '#bookmark');
    await press(page, 'Enter');
    await page.waitFor("!document.getElementById('pane').hidden", { what: 'the pane' });
    assert.equal(await page.evaluate("document.getElementById('pane').contains(document.activeElement)"), true, 'focus is inside the pane');
    assert.equal(await page.evaluate("document.querySelector('main').compareDocumentPosition(document.getElementById('pane')) & Node.DOCUMENT_POSITION_FOLLOWING"), 4, 'the pane follows the transcript in the DOM');
    await press(page, 'Tab');
    assert.equal(await page.evaluate("document.getElementById('pane').contains(document.activeElement)"), true, 'Tab moves on inside the pane first');
    await press(page, 'Escape');
    assert.equal(await active(page), 'bookmark');
    assert.equal(await page.evaluate("document.getElementById('bookmark').getAttribute('aria-pressed')"), 'false');
    await mouseClick(page, '#bookmark');
    await mouseClick(page, '#bookmark');
    assert.notEqual(await active(page), 'pane', 'a mouse click does not move focus into the pane');
  } finally {
    await page.close();
  }
});

test('the History popover: Enter opens it with focus in the search, Escape returns to its button, choosing a row returns there too', { skip }, async () => {
  const page = await open({ card: false });
  try {
    await focusOn(page, '#history');
    await press(page, 'Enter');
    assert.equal(await active(page), 'history-search');
    assert.equal(await page.evaluate("document.getElementById('history').getAttribute('aria-expanded')"), 'true');
    await press(page, 'Escape');
    assert.equal(await active(page), 'history');
    assert.equal(await page.evaluate("document.getElementById('history').getAttribute('aria-expanded')"), 'false');
    await press(page, 'Enter');
    await page.post(protocol.message('history', { query: '', state: 'ready', mode: 'recent', more: false, rows: [{ n: 0, i: 0, label: 'Fix the parser', time: '2h', role: 'you', marks: [], lead: false, trail: false, pics: 0, tip: '2026-12-22 09:05 +07:00' }] }));
    await page.waitFor("document.querySelector('.history-option')", { what: 'a row' });
    await press(page, 'ArrowDown');
    await press(page, 'Enter');
    assert.equal(await active(page), 'history', 'after choosing, focus is back on the History button');
  } finally {
    await page.close();
  }
});

test('a picker opened from its button by keyboard takes the arrows and Enter, names its highlighted row, and Escape returns to that button', { skip }, async () => {
  const page = await open({ card: false });
  try {
    // The mode in use is known, so its row is named at once; no model is known here, so none is named before a key shows one.
    for (const [button, kind, current] of [['cmp-mode', 'mode', true], ['cmp-model', 'model', false]]) {
      await focusOn(page, `#${button}`);
      await press(page, 'Enter');
      assert.equal(await page.evaluate("document.getElementById('cmp-pop').dataset.kind"), kind);
      assert.equal(await page.evaluate("document.getElementById('cmp-pop').contains(document.activeElement)"), true, `${kind}: focus is in the popover`);
      const owner = await page.evaluate("document.activeElement.getAttribute('aria-activedescendant')");
      assert.equal(owner !== null, current, `${kind}: a row is named on open only when it is the current choice`);
      await press(page, 'ArrowDown');
      const next = await page.evaluate("document.activeElement.getAttribute('aria-activedescendant')");
      assert.notEqual(next, owner, `${kind}: ArrowDown moves the highlight`);
      assert.ok(next && await page.evaluate(`document.getElementById(${JSON.stringify(next)}).getAttribute('aria-selected')`) === 'true', `${kind}: the focused control names the highlighted row`);
      await press(page, 'Escape');
      assert.equal(await active(page), button, `${kind}: Escape returns to the button`);
      assert.equal(await page.evaluate("document.getElementById('cmp-pop').hidden"), true);
    }
  } finally {
    await page.close();
  }
});

test('the Command menu: the filter owns the highlighted row, Escape from Ctrl+K returns to the box, from its button to the button', { skip }, async () => {
  const page = await open({ card: false });
  try {
    await page.post({ type: 'composer.menu', sections: [{ id: 'a', label: 'Context', rows: [{ id: 'x', label: 'Add a file', hint: '', icon: 'file', state: 'enabled' }, { id: 'y', label: 'Clear', hint: '', icon: 'file', state: 'enabled' }] }], commands: [], version: '2.0.0' });
    await focusOn(page, '#cmp-cmds');
    await press(page, 'Enter');
    assert.equal(await page.evaluate("document.activeElement.classList.contains('cmp-filter')"), true);
    const named = () => page.evaluate("document.activeElement.getAttribute('aria-activedescendant')");
    assert.equal(await named(), null, 'no row is named before a key shows one');
    await press(page, 'ArrowDown');
    assert.ok(await named(), 'the filter names the highlighted row');
    assert.equal(await page.evaluate("document.getElementById('cmp-text').hasAttribute('aria-activedescendant')"), false, 'the box does not also claim it');
    assert.equal(await page.evaluate("document.activeElement.getAttribute('role')"), 'combobox');
    await press(page, 'Escape');
    assert.equal(await active(page), 'cmp-cmds');
    await focusOn(page, '#cmp-text');
    await page.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })), true");
    await press(page, 'Escape');
    assert.equal(await active(page), 'cmp-text');
  } finally {
    await page.close();
  }
});

test('the box is no keyboard trap: Shift+Tab steps the mode, Esc then Shift+Tab moves focus back, Tab moves on', { skip }, async () => {
  const page = await open({ card: false });
  try {
    await focusOn(page, '#cmp-text');
    page.sent.length = 0;
    await press(page, 'Tab', { shift: true });
    assert.equal(await active(page), 'cmp-text', 'Shift+Tab alone steps the mode and keeps focus (contract P2-082)');
    assert.deepEqual(page.sent.map((m) => m.type), ['composer.mode']);
    await press(page, 'Escape');
    await press(page, 'Tab', { shift: true });
    assert.notEqual(await active(page), 'cmp-text', 'Esc then Shift+Tab leaves the box backwards');
    assert.equal(page.sent.filter((m) => m.type === 'composer.mode').length, 1, 'and does not step the mode');
    await focusOn(page, '#cmp-text');
    await press(page, 'Escape');
    await press(page, 'ArrowDown');
    await press(page, 'Tab', { shift: true });
    assert.equal(await active(page), 'cmp-text', 'any other key in between cancels the release');
    await focusOn(page, '#cmp-text');
    await press(page, 'Tab');
    assert.notEqual(await active(page), 'cmp-text', 'Tab moves on');
  } finally {
    await page.close();
  }
});

test('live regions: the transcript is a silent log, the working line is silent, one polite region says a new reply once', { skip }, async () => {
  const page = await open({ working: { since: Date.now() - 5000, phase: 'run' }, card: false });
  try {
    const regions = await page.evaluate(`[...document.querySelectorAll('[aria-live], [role=status], [role=alert], [role=log]')].map((e) => ({ cls: e.className.toString().split(' ')[0] || e.id, role: e.getAttribute('role'), live: e.getAttribute('aria-live') }))`);
    const log = regions.find((r) => r.role === 'log');
    assert.equal(log.live, 'off', 'the log does not announce rows as they are drawn');
    assert.equal(regions.find((r) => r.cls === 'working').live, 'off', 'the working line (elapsed time, verb) is silent');
    for (const r of regions) assert.notEqual(r.live, 'assertive', `no assertive region: ${JSON.stringify(r)}`);
    // Streaming: the same reply grows; the polite regions must not change per word.
    await page.evaluate(`(() => {
      window.__said = [];
      const polite = [...document.querySelectorAll('[aria-live=polite], [role=status]:not([aria-live=off])')];
      const seen = new MutationObserver((list) => { for (const m of list) window.__said.push((m.target.textContent || '').slice(0, 40)); });
      for (const e of polite) seen.observe(e, { childList: true, characterData: true, subtree: true });
      return true;
    })()`);
    await page.waitFor("document.querySelector('.working .elapsed')?.textContent", { what: 'the working line' });
    await new Promise((resolve) => setTimeout(resolve, 2300));
    assert.deepEqual(await page.evaluate('window.__said'), [], 'two seconds of working (the elapsed time and the verb change) announce nothing');
  } finally {
    await page.close();
  }
});

test('reflow: nothing scrolls sideways at 320 and 640 px with the pane, a card, a menu or the History popover open', { skip }, async () => {
  for (const width of [320, 640]) {
    const page = await open({ width, height: 700 });
    try {
      const over = () => page.evaluate('document.documentElement.scrollWidth - window.innerWidth');
      assert.ok(await over() <= 0, `${width}: base`);
      for (const [label, click] of [['model menu', '#cmp-model'], ['mode menu', '#cmp-mode'], ['history', '#history'], ['pane', '#bookmark']]) {
        if (!await exists(page, click)) continue;
        await page.evaluate(`document.querySelector(${JSON.stringify(click)}).click(), true`);
        await page.frames();
        assert.ok(await over() <= 0, `${width}: ${label} open (${await over()} px over)`);
        await page.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), true');
      }
      await page.evaluate('Promise.all(document.getAnimations().filter((a) => a.effect.getTiming().iterations !== Infinity).map((a) => a.finished)).then(() => true)');
      const clipped = await page.evaluate(`[...document.querySelectorAll('button, [role=option], textarea')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && !e.closest('[hidden]') && (r.right > window.innerWidth + 1 || r.left < -1); }).map((e) => e.id || e.className)`);
      assert.deepEqual(clipped, [], `${width}: no control sits outside the viewport`);
    } finally {
      await page.close();
    }
  }
});

test('target size: every control is 24 x 24 px or has no other target within 24 px of its centre (2.5.8)', { skip }, async () => {
  const page = await open();
  try {
    assert.deepEqual(await page.evaluate(SMALL_TARGETS), [], 'base');
    await page.evaluate("document.getElementById('cmp-model').click(), true");
    assert.deepEqual(await page.evaluate(SMALL_TARGETS), [], 'model menu');
    await page.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
    await page.evaluate("document.getElementById('history').click(), true");
    await page.post(protocol.message('history', { query: '', state: 'ready', mode: 'recent', more: false, rows: [{ n: 0, i: 0, label: 'Fix the parser', time: '2h', role: 'you', marks: [], lead: false, trail: false, pics: 0, tip: '2026-12-22 09:05 +07:00' }, { n: 1, i: 2, label: 'Second', time: '3h', role: 'you', marks: [], lead: false, trail: false, pics: 0, tip: '2026-12-22 09:05 +07:00' }] }));
    await page.waitFor("document.querySelector('.history-option')", { what: 'rows' });
    assert.deepEqual(await page.evaluate(SMALL_TARGETS), [], 'history');
  } finally {
    await page.close();
  }
});

test('target size in the panes: Bookmarks rows and buttons, Agents rows and buttons', { skip }, async () => {
  const page = await open({ card: false });
  try {
    await page.evaluate("document.getElementById('bookmark').click(), true");
    await page.post(protocol.message('bookmarks.rows', { scope: 'this', rev: 1, total: 2, rows: [{ ref: 'b1', first: 'First line', state: 'ok', title: 'A', time: '2h' }, { ref: 'b2', first: 'Another', state: 'ok', title: 'B', time: '3h' }] }));
    await page.waitFor("document.querySelector('.bm-row')", { what: 'rows' });
    assert.deepEqual(await page.evaluate(SMALL_TARGETS), [], 'bookmarks');
    await page.evaluate("document.getElementById('pane-close').click(), true");
    await page.post(protocol.message('agents.show', {}));
    await page.post(protocol.message('agents.rows', { rev: 1, rows: AGENT_ROWS, running: 2 }));
    await page.waitFor("document.querySelector('.agt-row')", { what: 'rows' });
    assert.deepEqual(await page.evaluate(SMALL_TARGETS), [], 'agents');
  } finally {
    await page.close();
  }
});

test('reduced motion: nothing moves except the loading spinner, which the icon map keeps as a loading cue', { skip }, async () => {
  const page = await open({ working: { since: Date.now() - 5000, phase: 'run' }, media: { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] } });
  try {
    await page.evaluate("document.getElementById('cmp-model').click(), true");
    await page.frames();
    const moving = await page.evaluate(`document.getAnimations().filter((a) => a.playState === 'running' && !(a.effect.target && a.effect.target.closest('.ses-spinner'))).map((a) => (a.animationName || a.transitionProperty) + ' on ' + (a.effect.target && String(a.effect.target.className).split(' ')[0]))`);
    assert.deepEqual(moving, []);
  } finally {
    await page.close();
  }
});

test('forced colours: a focused control and a selected row keep an outline, which the system colours do not remove', { skip }, async () => {
  const page = await open({ card: false, media: { features: [{ name: 'forced-colors', value: 'active' }] } });
  try {
    await page.evaluate("document.getElementById('cmp-model').click(), true");
    // The highlighted row shows once the keys move (owner, 2026-12-25).
    await page.evaluate("document.getElementById('cmp-pop').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })), true");
    const outline = await page.evaluate("(() => { const s = getComputedStyle(document.querySelector('.cmp-row[aria-selected=true]')); return s.outlineStyle + ' ' + s.outlineWidth; })()");
    assert.match(outline, /^solid [1-9]/, 'the highlighted menu row has an outline');
    await focusOn(page, '#bookmark');
    await press(page, 'Tab');
    await press(page, 'Tab', { shift: true });
    const focus = await page.evaluate("(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1; })()");
    assert.equal(focus, true, 'the focus ring is drawn');
    const pressed = await page.evaluate("(() => { const b = document.getElementById('bookmark'); b.setAttribute('aria-pressed', 'true'); const s = getComputedStyle(b); return s.outlineStyle !== 'none' || s.borderStyle !== 'none'; })()");
    assert.equal(pressed, true, 'a pressed toggle shows more than a fill');
  } finally {
    await page.close();
  }
});

test('entering Shell state is announced once, politely, and typing on does not announce it again', { skip }, async () => {
  const page = await open({ card: false });
  try {
    const type = (value) => page.evaluate(`(() => { const t = document.getElementById('cmp-text'); t.focus(); t.value = ${JSON.stringify(value)}; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await page.evaluate("(() => { window.__shell = []; new MutationObserver((l) => l.forEach(() => window.__shell.push(document.getElementById('cmp-shell-live').textContent))).observe(document.getElementById('cmp-shell-live'), { childList: true, characterData: true, subtree: true }); return true; })()");
    await type('hello');
    await type('!ls');
    await type('!ls -la');
    await type('!ls -la /tmp');
    assert.deepEqual(await page.evaluate('window.__shell'), ['Shell command']);
    const region = await page.evaluate("(() => { const e = document.getElementById('cmp-shell-live'); return [e.getAttribute('role'), e.getAttribute('aria-live')]; })()");
    assert.deepEqual(region, ['status', 'polite']);
    await type('ls');
    assert.equal(await page.evaluate("document.getElementById('cmp-shell-live').textContent"), '');
  } finally {
    await page.close();
  }
});
