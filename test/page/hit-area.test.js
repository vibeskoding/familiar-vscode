'use strict';
// The click area of every row that opens and closes (docs/ui-standard.md section 5): from its icon or text to its chevron. The gate finds the rows
// itself (every shown `aria-expanded` control that is no menu button) on every surface of the panel and sweeps the pointer over the whole line, so a
// new kind of row is checked as soon as a fixture draws it: outside its own ink the line shows no pointer cursor and belongs to no control. Then real
// clicks: the empty side changes nothing, the text toggles once. Skipped, with the reason, when no browser is found.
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
const SHOTS = process.env.FAMILIAR_SHOT_DIR ? path.resolve(process.env.FAMILIAR_SHOT_DIR) : undefined;
const WIDTHS = [320, 400, 600];
/** How far a control may reach past its ink: the room of a 25 px chevron button around its 12 px glyph, or the padding of a row with a hover fill. */
const SLACK = 13;
/** The widest room between two parts of one row (its gaps are 6 to 10): more is an empty stretch inside the area, as before a figure at the row end. */
const HOLE = 20;
const LONG = 'npm run lint -- --max-warnings 0 && npm run typecheck && npm test -- --runInBand --coverage --reporter=spec --grep "retries the capture"';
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

const taskNotice = (id, summary, result) => `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n<summary>${summary}</summary>\n<result>${result}</result>\n</task-notification>`;

function transcript() {
  const t = new Transcript({ start: Date.now() - 600000 });
  const injected = (content) => t.add('user', { message: { role: 'user', content } });
  t.user('Think.');
  t.thinking('Weigh the options.');
  t.text('Data:\n\n```json\n{ "parser": { "depth": 1 }, "ok": true }\n```');
  t.compact({ trigger: 'auto', pre: 168000, post: 21000 });
  t.summary('What was done so far.');
  t.user('Run it.');
  const quick = t.tool('Bash', { command: 'ls', description: 'List files' });
  t.result(quick.id, 'a\nb\n<system-reminder>Injected text.</system-reminder>');
  const long = t.tool('Bash', { command: LONG });
  t.result(long.id, 'x\ny');
  const edit = t.tool('Edit', { file_path: '/workspace/a.js', old_string: 'a', new_string: 'b' });
  t.result(edit.id, 'The file has been updated.');
  const blocked = t.tool('Bash', { command: 'rm -rf build', description: 'Clean' });
  t.result(blocked.id, 'PreToolUse:Bash hook error: needs a ticket id.', { isError: true });
  const agent = t.tool('Agent', { description: 'Check hooks', prompt: 'Check it', subagent_type: 'general-purpose' });
  t.result(agent.id, 'Done.', { extra: { toolUseResult: { totalTokens: 12400, totalToolUseCount: 3, totalDurationMs: 42000 } } });
  t.text('Done.');
  injected(taskNotice('a1', 'Agent "Lexer" completed', 'One token per call.'));
  injected(taskNotice('a2', `Agent "${LONG}" completed`, 'All green.'));
  injected('<bash-input> ls</bash-input>');
  injected('<bash-stdout>out</bash-stdout><bash-stderr>err</bash-stderr>');
  t.text('End.');
  for (const id of ['b1', 'b2']) {
    injected(taskNotice(id, 'Background command completed', ''));
    t.text('Still running.');
  }
  return t.text_();
}

async function open(width) {
  const file = path.join(tempDir('test-hit-area-'), 's.jsonl');
  fs.writeFileSync(file, transcript());
  const stand = new StandIn({ file, live: true });
  const page = await browser.openPage(chrome, server, { width, height: 1300, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.group-head').length === 2 && document.querySelector('[role=treeitem]')", { what: 'the groups and the data tree' });
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.frames();
  return page;
}

/** Every shown disclosure control: a new kind is found by its state attribute, not by a list of classes. */
const CONTROLS = "[...document.querySelectorAll('[aria-expanded]:not([aria-haspopup]):not([role=combobox])')].filter((c) => c.getClientRects().length && !c.closest('[inert]'))";

/** Per control: its ink (what the reader sees of it), the widest hole in that ink and where on its line the pointer meets it. O(controls x width). */
const SWEEP = (root) => `(() => ${CONTROLS}.filter((c) => c.closest(${JSON.stringify(root)})).map((c) => {
  c.scrollIntoView({ block: 'center' });
  const area = c.closest('.ui-hit') || c.querySelector(':scope > .ui-hit') || c;
  const box = area.getBoundingClientRect();
  const y = box.top + Math.min(box.height / 2, 12);
  const ink = [];
  const walk = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(walk.currentNode);
    ink.push(...range.getClientRects());
  }
  for (const drawn of area.querySelectorAll('svg, .mark, .dot, .dgs-mark')) if (!drawn.closest('.ghost')) ink.push(drawn.getBoundingClientRect());
  const shown = ink.filter((r) => r.width > 0);
  let end = -Infinity;
  let hole = 0;
  for (const r of [...shown].sort((a, b) => a.left - b.left)) {
    if (end > -Infinity) hole = Math.max(hole, r.left - end);
    end = Math.max(end, r.right);
  }
  const live = [];
  for (let x = 1; x < window.innerWidth; x += 2) {
    const at = document.elementFromPoint(x, y);
    const other = at && at.closest('button, a, [data-linked]');
    if (!at || (other && other !== c)) continue;
    const acts = at.closest('[data-act]');
    if (getComputedStyle(at).cursor === 'pointer' || other === c || (acts && acts.contains(c))) live.push(x);
  }
  return {
    kind: [...c.classList].find((n) => n !== 'icon-button' && n !== 'ui-icon-button') || c.getAttribute('data-act') || c.getAttribute('role'),
    text: (area.textContent || c.getAttribute('aria-label') || '').trim().slice(0, 30), from: live[0], to: live[live.length - 1],
    left: Math.max(box.left, Math.min(...shown.map((r) => r.left))), right: Math.min(box.right, Math.max(...shown.map((r) => r.right))),
    hole,
  };
}))()`;

/** Sweep the controls under `root`, check each, and check that every kind of `kinds` was among them (a fixture that lost its row proves nothing). */
async function sweep(page, root, kinds) {
  const found = await page.evaluate(SWEEP(root));
  for (const kind of kinds) assert.ok(found.some((f) => f.kind === kind), `a ${kind} row is drawn: ${found.map((f) => f.kind).join(', ')}`);
  const bad = found.filter((f) => f.from === undefined || f.from < f.left - SLACK || f.to > f.right + SLACK || f.hole > HOLE);
  assert.deepEqual(bad, [], 'the pointer meets a row only from its icon or text to its chevron');
  assert.equal(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, 'no sideways scroll');
  return found;
}

const mouse = (page, type, x, y) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
async function clickAt(page, x, y) {
  await mouse(page, 'mousePressed', x, y);
  await mouse(page, 'mouseReleased', x, y);
  await page.frames();
}
const press = (page, selector, index = 0) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${index}].click(), true`);

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

/** The open state of the control whose area is `find`, the area's text start and a point of the empty line after it (none when the line is full). */
const PLACE = (find) => `(() => {
  const area = ${find};
  area.scrollIntoView({ block: 'center' });
  const c = area.matches('[aria-expanded]') ? area : area.closest('[role=treeitem]') || area.querySelector('[aria-expanded]');
  const r = area.getBoundingClientRect();
  const line = area.parentElement.getBoundingClientRect();
  return { open: c.getAttribute('aria-expanded'), x: r.left + 24, y: r.top + Math.min(r.height / 2, 12), side: r.right + 16 < line.right ? r.right + 14 : null };
})()`;
const areaOf = (selector, text) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)}))`;

for (const width of WIDTHS) {
  test(`transcript rows at ${width} px: the pointer, the cursor and the click belong to the text up to the chevron, the rest of the line is dead`, { skip }, async () => {
    const page = await open(width);
    try {
      await sweep(page, '#tx-rows', ['group-head', 'shell-label', 'notice-toggle', 'compact', 'data-line', 'fold-toggle']);
      await press(page, '.group-head', 1);
      await page.waitFor("document.querySelectorAll('.row-line').length >= 5", { what: 'the tool rows' });
      await page.frames();
      const rows = await sweep(page, '#tx-rows', ['chev', 'notice-toggle']);
      assert.equal(rows.filter((r) => r.kind === 'chev').length, 5, 'every tool row is swept: short, long, edit, blocked, agent');
      if (width === 600) assert.equal(await page.evaluate("(() => { const l = document.querySelector('.divider .label'); return l.scrollWidth <= l.clientWidth; })()"), true, 'the wave leaves the label of a compaction its room');
      await shot(page, `rows-${width}`);
      const places = {
        'thought group': areaOf('.group-head.think-only', ''), 'tool group': areaOf('.group-head:not(.think-only)', ''), 'tool row': areaOf('.row-line > .ui-hit', 'List files'),
        'blocked row': areaOf('.row-line > .ui-hit', 'Clean'), 'agent row': areaOf('.row-line > .ui-hit', 'Check hooks'), 'system note': areaOf('.sys-note .ui-hit', ''),
        'agent finished': areaOf('.tx-item.notice .ui-hit', 'Lexer'), 'command output': areaOf('button.shell-label', ''), 'repeated lines': areaOf('.fold-toggle', ''), compaction: areaOf('.divider > .ui-hit', ''), 'data branch': areaOf('[role=treeitem] > .ui-hit', 'parser'),
      };
      for (const [name, find] of Object.entries(places)) {
        const before = await page.evaluate(PLACE(find));
        if (before.side !== null) {
          await clickAt(page, before.side, before.y);
          assert.equal((await page.evaluate(PLACE(find))).open, before.open, `${name}: a click on the empty side changes nothing`);
        } else assert.ok(width < 600, `${name}: the line has an empty side at ${width} px`);
        const text = await page.evaluate(PLACE(find));
        await clickAt(page, text.x, text.y);
        const after = await page.evaluate(PLACE(find));
        assert.notEqual(after.open, before.open, `${name}: a click on the text toggles it`);
        await clickAt(page, after.x, after.y);
        assert.equal((await page.evaluate(PLACE(find))).open, before.open, `${name}: and back`);
      }
    } finally {
      await page.close();
    }
  });

  test(`dialogs and cards at ${width} px: the finished agents, an answered decision, an earlier side question and a settled request end with their text`, { skip }, async () => {
    const page = await open(width);
    try {
      const post = (type, body) => page.post(protocol.message(type, body));
      await page.post({ type: 'card.init', notice: 'none' });
      await page.post({ type: 'card.upsert', card: { id: '1766000000000010-1', kind: 'permission', toolName: 'Bash', state: 'answered', t: 1766000000000, subject: 'ls', title: 'Run this command?', input: 'ls', options: [], fields: [], outcome: 'Allowed once', resolvedAt: 1766000060000 } });
      await press(page, '#cmp-log');
      await page.frames();
      await sweep(page, '#crd-log', ['crd-line']);
      await shot(page, `requests-${width}`);
      await press(page, '#cmp-log');

      await post('digest.counts', { waiting: 0, decided: 1, scanning: false, enabled: true });
      await press(page, '#decisions');
      await post('digest.items', { scanning: false, rows: [{ key: 'q:O-1', kind: 'question', id: 'O-1', text: 'Allow it?', options: [{ label: 'yes', rec: true, safe: true }], undoable: false, section: 'earlier', state: 'answered', answer: 'O-1: yes', at: Date.now() - 7200000, rev: 'a1.1', msg: 'a1', sends: ['O-1: yes'], canSend: true }] });
      await page.waitFor("document.querySelector('.dgs-summary')", { what: 'the answered decision' });
      await page.frames();
      await sweep(page, '.dgs-pop', ['dgs-summary']);
      await shot(page, `decisions-${width}`);
      await press(page, '#decisions');

      const item = (id) => ({ id, q: `question ${id}`, a: `answer ${id}`, err: null });
      await post('sq.state', { open: true, items: [item(1), item(2)], pending: null, reason: null, undo: false });
      await page.waitFor("document.querySelector('.sq-earlier')", { what: 'the earlier question' });
      await page.frames();
      await sweep(page, '#sq', ['sq-earlier']);
      await shot(page, `side-question-${width}`);
      await post('sq.state', { open: false, items: [], pending: null, reason: null, undo: false });

      await post('agents.show', {});
      await post('agents.rows', { rev: 1, running: 0, rows: [{ ref: 'a1', kind: 'main', depth: 0, label: '', task: '', state: 'idle', ms: 1000 }, { ref: 'a2', kind: 'agent', depth: 1, label: 'explorer', task: 'Look around', state: 'done', tokens: 4200, tools: 1, ms: 12000 }] });
      await page.waitFor("document.querySelector('.agt-done-toggle:not([hidden])')", { what: 'the finished agents' });
      await page.frames();
      await sweep(page, '.agt-layer', ['agt-toggle']);
      await shot(page, `agents-${width}`);
    } finally {
      await page.close();
    }
  });
}

test('keyboard at 400 px: the ring of a tool row, a compaction and a notice stands on the same area the pointer has', { skip }, async () => {
  const page = await open(400);
  try {
    await press(page, '.group-head', 1);
    await page.waitFor("document.querySelectorAll('.row-line').length >= 5", { what: 'the tool rows' });
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
    for (const find of [areaOf('.row-line > .ui-hit', 'List files'), areaOf('.row-line > .ui-hit', 'Check hooks'), areaOf('.divider > .ui-hit', ''), areaOf('.tx-item.notice .ui-hit', 'Lexer')]) {
      const ring = await page.evaluate(`(() => { const a = ${find}; const c = a.querySelector('[aria-expanded]'); c.focus(); const s = (e) => getComputedStyle(e).outlineStyle; return { focused: document.activeElement === c, area: s(a), toggle: s(c), opacity: getComputedStyle(c).opacity }; })()`);
      assert.deepEqual(ring, { focused: true, area: 'solid', toggle: 'none', opacity: '1' }, find);
    }
    await page.evaluate(`${areaOf('.row-line > .ui-hit', 'Check hooks')}.querySelector('[aria-expanded]').focus(), true`);
    await shot(page, 'focus-agent-400');
    await page.evaluate(`${areaOf('.row-line > .ui-hit', 'List files')}.querySelector('[aria-expanded]').focus(), true`);
    await shot(page, 'focus-row-400');
  } finally {
    await page.close();
  }
});
