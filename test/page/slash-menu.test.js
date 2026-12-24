'use strict';
// Every item of the composer's `/` menu and of the typed `/` command list, with real mouse clicks and keys in the real page. The table below
// names what each row must visibly do; a row that is added to the menu without a line here fails the first test (owner, 2026-12-23: nothing
// in the menu may silently do nothing). What the host does with a posted row is in test/vscode/slash-menu.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const menu = require('../../src/core/composer-menu');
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

const ROWS = Object.values(menu.ROWS).flat();
const EVENTS = new Set(ROWS.map((r) => r.action.event).filter(Boolean));
const CAPS = { ultracode: true, fallback: true, effort: true, fast: { listed: true, available: true } };
const COMMANDS = Array.from({ length: 120 }, (_, i) => `cmd-${String(i).padStart(3, '0')}`).concat(['compact', 'model', 'mcp', 'famspike-ping']);

/** What a click on each row must do: `posts` a message, or a `check` of the page (an expression that must be true). */
const hasPicker = "document.getElementById('cmp-pop').dataset.kind === 'model' && document.activeElement.matches('#cmp-pop .cmp-list')";
const hostRow = (id) => ({ posts: { type: 'composer.command', id } });
const EXPECT = {
  attach: { posts: { type: 'composer.attach' } },
  mention: { posts: { type: 'composer.mention' }, check: "document.getElementById('cmp-text').value === '@'" },
  shell: { check: "document.getElementById('cmp-text').value === '!' && !document.getElementById('cmp-shell').hidden" },
  rewind: hostRow('rewind'),
  bookmarks: { posts: { type: 'bookmarks.toggle' } },
  export: hostRow('export'),
  clear: hostRow('clear'),
  compact: hostRow('compact'),
  agents: hostRow('agents'),
  digest: hostRow('digest'),
  btw: hostRow('btw'),
  model: { check: hasPicker },
  effort: { check: `${hasPicker} && document.querySelector('#cmp-opt-effort[aria-selected="true"]') !== null` },
  workflows: hostRow('workflows'),
  fast: hostRow('fast'),
  fallback: hostRow('fallback'),
  mcp: hostRow('mcp'),
  plugins: hostRow('plugins'),
  slash: { check: "document.querySelector('.cmp-filter').value === '/' && document.querySelectorAll('[id^=\"cmp-opt-cmd-\"]').length === 124 && document.getElementById('cmp-text').value === ''" },
  hooks: hostRow('hooks'),
  instr: hostRow('instr'),
  memory: hostRow('memory'),
  styles: hostRow('styles'),
  perms: hostRow('perms'),
  sandbox: hostRow('sandbox'),
  terminal: hostRow('terminal'),
  extSettings: hostRow('extSettings'),
  focus: { check: "document.body.dataset.focus === 'true' && !document.getElementById('cmp-notice').hidden" },
  usage: hostRow('usage'),
  status: hostRow('status'),
  help: hostRow('help'),
  report: hostRow('report'),
};

async function open() {
  const page = await browser.openPage(chrome, server, { width: 900, height: 900 });
  const sent = [];
  page.onMessage = (m) => sent.push(m);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-text')", { what: 'the composer' });
  await page.post({ type: 'composer.session', ...composerSession({ model: 'Opus', effort: 'high', efforts: ['low', 'medium', 'high'] }) });
  await page.post({ type: 'composer.menu', sections: menu.build({ handled: EVENTS, facts: { caps: CAPS, live: true, model: 'Opus', effort: 'high', switches: { workflows: true, fallback: true } } }), version: 'v' });
  await page.post({ type: 'composer.commands', names: COMMANDS });
  await page.frames();
  return { page, sent };
}

/** A real mouse click on the middle of the element, after it is scrolled into view. */
async function click(page, selector) {
  const at = await page.evaluate(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n) return null; n.scrollIntoView({ block: 'nearest' }); const r = n.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }; })()`);
  assert.ok(at, `${selector} is on the page`);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  await page.frames();
}

async function press(page, key, code = key) {
  const virtual = { Enter: 13, ArrowDown: 40, ArrowUp: 38, ArrowRight: 39, Escape: 27 }[key];
  const text = key === 'Enter' ? '\r' : undefined;
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: virtual, text });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtual });
  await page.frames();
}

const type = async (page, text) => {
  await page.evaluate("document.getElementById('cmp-text').focus(), true");
  await page.send('Input.insertText', { text });
  await page.frames();
};

const openMenu = async (page) => {
  await click(page, '#cmp-cmds');
  await page.waitFor("document.querySelector('.cmp-row')", { what: 'the menu' });
};

const value = (page) => page.evaluate("document.getElementById('cmp-text').value");
const posted = (sent, want) => sent.some((m) => Object.entries(want).every(([k, v]) => m[k] === v));

test('every row of the menu has an expectation', () => {
  assert.deepEqual(Object.keys(EXPECT).sort(), ROWS.map((r) => r.id).filter((id) => id !== 'signin').sort());
});

for (const [id, expected] of Object.entries(EXPECT)) {
  test(`menu row ${id}: a click does something the user can see or the host is asked`, { skip }, async () => {
    const { page, sent } = await open();
    try {
      await openMenu(page);
      await click(page, `#cmp-opt-${id}`);
      if (expected.posts) await page.waitFor('true', {});
      if (expected.check) await page.waitFor(expected.check, { what: `what ${id} shows` });
      await page.frames();
      if (expected.posts) assert.ok(posted(sent, expected.posts), `${id} posted ${JSON.stringify(expected.posts)}: ${JSON.stringify(sent.map((m) => m.type))}`);
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  });
}

test('the mention row keeps the list the @ asks for: the reply opens it and Enter takes the file', { skip }, async () => {
  const { page, sent } = await open();
  try {
    await openMenu(page);
    await click(page, '#cmp-opt-mention');
    const asked = sent.find((m) => m.type === 'composer.mention');
    await page.post({ type: 'composer.mentions', seq: asked.seq, items: [{ path: 'src/a.js', dir: false, name: 'a.js', hint: 'src' }] });
    await page.waitFor("document.querySelector('#cmp-pop .cmp-row')", { what: 'the file list' });
    await press(page, 'Enter');
    assert.equal(await value(page), '@src/a.js ');
  } finally {
    await page.close();
  }
});

test('a typed / lists every command of the session below the menu, with no cap, and a chosen one goes into the box', { skip }, async () => {
  const { page } = await open();
  try {
    await type(page, '/');
    await page.waitFor("document.querySelectorAll('[id^=\"cmp-opt-cmd-\"]').length === 124", { what: 'all commands' });
    await type(page, 'famspike');
    await press(page, 'Enter');
    assert.equal(await value(page), '/famspike-ping ');
  } finally {
    await page.close();
  }
});

test('the Slash commands row keeps a draft, and the chosen command takes it as its argument', { skip }, async () => {
  const { page } = await open();
  try {
    await type(page, 'the login page');
    await openMenu(page);
    await click(page, '#cmp-opt-slash');
    await click(page, '#cmp-opt-cmd-famspike-ping');
    assert.equal(await value(page), '/famspike-ping the login page');
  } finally {
    await page.close();
  }
});

test('a row reached by typing /name leaves no /name behind in the box', { skip }, async () => {
  const { page, sent } = await open();
  try {
    await type(page, '/sandb');
    await click(page, '#cmp-opt-sandbox');
    assert.ok(posted(sent, { type: 'composer.command', id: 'sandbox' }));
    assert.equal(await value(page), '');
  } finally {
    await page.close();
  }
});

test('a command the panel has its own control for opens that control, not the terminal', { skip }, async () => {
  for (const [command, check] of [['/model', hasPicker], ['/effort', `${hasPicker} && document.querySelector('#cmp-opt-effort[aria-selected="true"]') !== null`], ['/focus', "document.body.dataset.focus === 'true'"]]) {
    const { page, sent } = await open();
    try {
      await type(page, command);
      await press(page, 'Enter');
      await page.waitFor(check, { what: `${command} opens its control` });
      assert.equal(await value(page), '');
      assert.equal(sent.filter((m) => m.type === 'composer.send').length, 0, `${command} is not typed into the session`);
    } finally {
      await page.close();
    }
  }
});

test('typed /export and /tasks use the panel\'s own export and tasks view; a command with an argument is sent as typed', { skip }, async () => {
  const { page, sent } = await open();
  try {
    await type(page, '/export');
    await press(page, 'Enter');
    assert.ok(posted(sent, { type: 'composer.command', id: 'export' }));
    await type(page, '/tasks');
    await press(page, 'Enter');
    assert.ok(posted(sent, { type: 'composer.command', id: 'agents', text: 'tasks' }));
    await type(page, '/model sonnet');
    await press(page, 'Enter');
    assert.ok(posted(sent, { type: 'composer.send', text: '/model sonnet' }));
  } finally {
    await page.close();
  }
});

test('the picker opened by the keyboard is usable by the keyboard: Enter picks the highlighted model', { skip }, async () => {
  const { page, sent } = await open();
  try {
    await page.post({ type: 'composer.capabilities', picker: { default: { key: 'default', name: 'Opus', title: 'Default' }, families: [], other: [{ key: 'opus-x', name: 'Opus X' }] }, toggles: CAPS });
    await type(page, '/model');
    await press(page, 'Enter');
    await press(page, 'ArrowDown');
    await press(page, 'Enter');
    assert.ok(sent.some((m) => m.type === 'composer.model'), JSON.stringify(sent.map((m) => m.type)));
  } finally {
    await page.close();
  }
});

test('before the command list has arrived the Slash commands row says so', { skip }, async () => {
  const { page } = await open();
  try {
    await page.post({ type: 'composer.commands', names: [] });
    await openMenu(page);
    await click(page, '#cmp-opt-slash');
    assert.equal(await page.evaluate("document.querySelector('#cmp-pop .cmp-note-row').textContent"), 'The command list is still loading');
  } finally {
    await page.close();
  }
});

test('the reason for a terminal screen stays while the session waits, and the general one returns after it', { skip }, async () => {
  const { page } = await open();
  try {
    const session = (waiting) => ({ type: 'composer.session', ...composerSession({ waiting }) });
    const shown = () => page.evaluate("document.getElementById('cmp-notice').textContent");
    await page.post({ type: 'composer.notice', text: '/mcp opens a screen', tone: 'wait', action: 'terminal' });
    await page.post(session(true));
    await page.frames();
    assert.match(await shown(), /\/mcp opens a screen.*Open terminal/);
    await page.post(session(false));
    await page.post(session(true));
    await page.frames();
    assert.match(await shown(), /^Answer the request first/);
  } finally {
    await page.close();
  }
});

test('the version-drift row, shown only when the CLI is newer than the tested one, explains itself and offers the terminal', { skip }, async () => {
  const { page, sent } = await open();
  try {
    await page.post({ type: 'composer.menu', sections: menu.build({ handled: EVENTS, facts: { caps: CAPS, live: true, drift: true } }), version: 'v' });
    await openMenu(page);
    await click(page, '#cmp-opt-drift');
    await click(page, '#cmp-pop .cmp-pop-button');
    assert.ok(posted(sent, { type: 'composer.terminal' }));
  } finally {
    await page.close();
  }
});

test('a menu opened before the host\'s rows arrived draws them when they come', { skip }, async () => {
  const page = await browser.openPage(chrome, server, { width: 900, height: 900 });
  try {
    page.onMessage = () => {};
    await browser.load(page);
    await page.waitFor("document.getElementById('cmp-text')", { what: 'the composer' });
    await page.evaluate("document.getElementById('cmp-cmds').click(), true");
    await page.post({ type: 'composer.menu', sections: menu.build({ handled: EVENTS, facts: { caps: CAPS, live: true } }), version: 'v' });
    await page.waitFor("document.querySelector('#cmp-opt-mcp') !== null", { what: 'the rows' });
  } finally {
    await page.close();
  }
});

// G-06: the host reads the folder's list again only when it is told the menu opened.
test('each opening of the menu, by its button or a typed /, asks the host for the current command list', { skip }, async () => {
  const { page, sent } = await open();
  const asked = () => sent.filter((m) => m.type === 'composer.commandsWanted').length;
  try {
    await openMenu(page);
    assert.equal(asked(), 1);
    await press(page, 'Escape');
    await type(page, '/');
    await type(page, 'fam');
    assert.equal(asked(), 2, 'filtering an open menu asks nothing more');
  } finally {
    await page.close();
  }
});
