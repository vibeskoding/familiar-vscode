'use strict';
// The composer footer never overflows the box (FC-CMP-11, LC-082, N-62): at 320, 360, 400 and 600 px in the states that crowd it (idle, working with
// text so Queue and Stop show, the clock cold, a large agent count, the long Bypass permissions name, a long model name, the status row full), every item
// is inside the box on one row, the row does not scroll, every target is at least 24 px, what gives way gives way in the contract's order, and Stop is
// reachable by keyboard. Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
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

const BYPASS = { mode: 'bypassPermissions', modes: ['default', 'bypassPermissions'], modeNext: 'default' };
const STATES = {
  idle: { session: {}, text: 'hello', expect: 'send' },
  'working with text': { session: { working: true, ...BYPASS, clock: { visible: true, state: 'warm', minutes: 60 } }, text: 'hello', expect: 'queue' },
  'working, text empty': { session: { working: true, ...BYPASS, clock: { visible: true, state: 'warm', minutes: 60 } }, text: '', expect: 'stop' },
  'clock cold': { session: { working: true, clock: { visible: true, state: 'cold', minutes: null } }, text: 'hello', expect: 'queue' },
  '2 tasks and 19 agents': { session: { working: true, agents: 19, tasks: 2, ...BYPASS, clock: { visible: true, state: 'warm', minutes: 60 } }, text: 'hello', expect: 'queue' },
  '1 task, idle': { session: { agents: 0, tasks: 1 }, text: 'hello', expect: 'send' },
  'agents 999': { session: { working: true, agents: 999, tasks: 12, ...BYPASS }, text: 'hello', expect: 'queue' },
  'agents 17, bypass permissions, ring': { session: { working: true, agents: 17, ...BYPASS, tokens: { used: 90000, limit: 100000 }, ctx: '90k/100k 90%', clock: { visible: true, state: 'warm', minutes: 60 } }, text: 'hello', expect: 'queue' },
  'long model name': { session: { model: 'claude-sonnet-5-5-with-a-very-long-name-20261222', effort: 'xhigh', working: true, agents: 3, ...BYPASS }, text: 'hello', expect: 'queue' },
  'plan mode': { session: { working: true, mode: 'plan', modes: ['default', 'plan'], modeNext: 'default', agents: 5 }, text: 'x', expect: 'queue' },
};

async function open(width, { session, text }) {
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  page.onMessage = () => undefined;
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('window.familiarPanel && window.familiarComposer && document.getElementById("cmp-footer")', { what: 'the composer' });
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post({ type: 'composer.session', ...composerSession({ effort: 'high', ...session }) });
  await page.evaluate(`(() => { const t = document.getElementById('cmp-text'); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); })(), true`);
  await page.frames();
  return page;
}

const MEASURE = `(() => {
  const box = document.getElementById('cmp-box').getBoundingClientRect();
  const footer = document.getElementById('cmp-footer');
  const shown = [...footer.children].filter((c) => !c.hidden && getComputedStyle(c).display !== 'none' && c.className !== 'cmp-spacer');
  const rows = shown.map((c) => { const r = c.getBoundingClientRect(); return { id: c.id, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, cy: r.top + r.height / 2 }; });
  const moved = (document.getElementById('cmp-more').dataset.moved || '').split(' ').filter(Boolean);
  const vis = (id) => { const n = document.getElementById(id); return !n.hidden && getComputedStyle(n).display !== 'none'; };
  return { box: { left: box.left, right: box.right }, rows, client: footer.clientWidth, scroll: footer.scrollWidth, moved, more: vis('cmp-more'), docScroll: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth,
    clockText: vis('cmp-clock') && getComputedStyle(document.getElementById('cmp-clock-text')).display !== 'none', model: vis('cmp-model'), ring: vis('cmp-ring'), cmds: vis('cmp-cmds'),
    queueVisible: vis('cmp-queue'), stopVisible: vis('cmp-stop'), sendVisible: vis('cmp-send'), errors: window.__errors };
})()`;

for (const width of [320, 360, 400, 600]) {
  for (const [name, state] of Object.entries(STATES)) {
    test(`footer at ${width} px, ${name}: every item inside the box on one row, no scroll, targets 24 or more, the contract's overflow order`, { skip }, async () => {
      const page = await open(width, state);
      try {
        const m = await page.evaluate(MEASURE);
        const need = { send: 'sendVisible', queue: 'queueVisible', stop: 'stopVisible' };
        assert.equal(m[need[state.expect]], true, `${state.expect} shows`);
        for (const r of m.rows) {
          assert.ok(r.left >= m.box.left - 0.5 && r.right <= m.box.right + 0.5, `${r.id} [${r.left}, ${r.right}] is inside the box [${m.box.left}, ${m.box.right}]`);
          assert.ok(r.width >= 24 && r.height >= 24 || r.id === 'cmp-clock' || r.id === 'cmp-agents', `${r.id} target ${r.width} x ${r.height}`);
        }
        assert.equal(new Set(m.rows.map((r) => Math.round(r.cy))).size, 1, `one row: ${JSON.stringify(m.rows.map((r) => [r.id, r.cy]))}`);
        assert.ok(m.scroll <= m.client, `the footer does not scroll (${m.scroll} over ${m.client})`);
        assert.ok(m.docScroll <= m.viewport, 'no horizontal page scroll');
        const action = m.rows.filter((r) => ['cmp-send', 'cmp-stop'].includes(r.id));
        for (const r of action) assert.ok(Math.abs(r.width - 26) < 0.6 && Math.abs(r.height - 26) < 0.6, `${r.id} keeps 26 x 26: ${r.width} x ${r.height}`);
        // The contract's order: the clock text, the model, the ring, the commands button. An item goes only after every present item before it has gone.
        const sess = composerSession({ effort: 'high', ...state.session });
        const present = { clock: sess.clock.visible, model: Boolean(sess.model), ring: Boolean(sess.tokens) && (100 * sess.tokens.used) / sess.tokens.limit >= sess.ringAt, commands: true, tasks: (sess.tasks || 0) > 0 };
        const ORDER = ['clock', 'model', 'ring', 'commands', 'tasks'];
        assert.deepEqual(m.moved, ORDER.filter((n) => m.moved.includes(n)), 'moved items are listed in the contract order (the tasks chip goes into the menu after every contract item)');
        for (const name of m.moved) for (const earlier of ORDER.slice(0, ORDER.indexOf(name))) assert.ok(!present[earlier] || m.moved.includes(earlier), `${name} moved before ${earlier}`);
        const tasksRow = m.rows.find((r) => r.id === 'cmp-tasks');
        const agentsRow = m.rows.find((r) => r.id === 'cmp-agents');
        if (tasksRow && agentsRow) assert.ok(tasksRow.right <= agentsRow.left, 'the tasks chip is before the agents chip');
        if (sess.tasks > 0) assert.ok(tasksRow || m.moved.includes('tasks'), 'the tasks are in the footer or in the menu, never lost');
        assert.equal(m.more, m.moved.length > 0, 'the menu button shows only when something moved');
        assert.deepEqual(m.errors, []);
      } finally {
        await page.close();
      }
    });
  }
}

for (const width of [320, 400]) {
  test(`at ${width} px Stop is reachable by keyboard and keeps its place at the right end`, { skip }, async () => {
    const page = await open(width, STATES['working, text empty']);
    try {
      const r = await page.evaluate(`(() => { const s = document.getElementById('cmp-stop'); s.focus(); const box = document.getElementById('cmp-box').getBoundingClientRect(); const b = s.getBoundingClientRect();
        return { focused: document.activeElement === s, tag: s.tagName, tabindex: s.getAttribute('tabindex'), disabled: s.disabled === true, right: box.right - b.right }; })()`);
      assert.deepEqual([r.focused, r.tag, r.tabindex, r.disabled], [true, 'BUTTON', null, false]);
      assert.ok(r.right >= 6 && r.right <= 8, `Stop is 7 inside the box right edge: ${r.right}`);
    } finally {
      await page.close();
    }
  });
}

test('the narrowest steps are taken in order: the mode to its glyph, the agents chip to its count, Queue to its glyph; Queue keeps its name', { skip }, async () => {
  const page = await open(320, STATES['agents 17, bypass permissions, ring']);
  try {
    const r = await page.evaluate(`(() => ({ mode: document.getElementById('cmp-mode').dataset.short, queue: document.getElementById('cmp-queue').dataset.short, agents: document.getElementById('cmp-agents-label').textContent,
      queueName: document.getElementById('cmp-queue').getAttribute('aria-label'), agentsName: document.getElementById('cmp-agents').getAttribute('aria-label') }))()`);
    assert.equal(r.mode, 'icon');
    assert.equal(r.agents, '17');
    assert.equal(r.queue, 'true');
    assert.equal(r.queueName, 'Queue', 'an icon-only Queue keeps its name');
    assert.ok(r.agentsName.startsWith('17 agents'), 'the count-only chip keeps its name');
  } finally {
    await page.close();
  }
  const wide = await open(600, STATES.idle);
  try {
    const r = await wide.evaluate("({ mode: document.getElementById('cmp-mode').dataset.short, queue: document.getElementById('cmp-queue').dataset.short })");
    assert.deepEqual(r, { mode: 'false', queue: 'false' }, 'a wide footer takes no step');
  } finally {
    await wide.close();
  }
});
