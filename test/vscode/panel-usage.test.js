'use strict';
// /usage and /status in the panel and the Usage row of the command menu, with a fake editor and a fake CLI answer (no CLI, no real ~/.claude).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { setup, sid, DOCS } = require('./panel-fixture');
const { PlanUsage, normalizeReport } = require('../../src/core/plan-usage');
const { parseStatus } = require('../../src/core/account-status');

test.after(cleanup);

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'account');
const shapes = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'status-shapes.json'), 'utf8'));
const REPORT = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'usage-report.json'), 'utf8')).usage_report;
const parsed = (name) => parseStatus(shapes[name].json, shapes[name].text);

const row = { jobId: 'aa000001', cwd: DOCS, state: 'done', row: { id: 'aa000001', kind: 'background', pid: 7, state: 'done', sessionId: sid(1), cwd: DOCS } };
const input = () => ({
  available: true, tracking: false, agentRow: async () => row, records: async () => [], commands: async () => undefined, poll: async () => undefined,
  send: async () => ({ status: 'sent' }), reveal: async () => 'shown',
});

/** A PlanUsage whose CLI is `who()` and `limits()`; `clock` moves by hand. */
function planUsage({ who = () => 'claude', limits = () => ({ report: normalizeReport(REPORT) }), log, dir = tempDir('test-panel-usage-') } = {}) {
  const clock = { t: Date.now() };
  const calls = { probe: 0 };
  const service = new PlanUsage({
    claudePath: () => '/fake/claude', dir: path.join(dir, 'cli-account'), file: path.join(dir, 'plan-usage.json'), configDir: dir, clock: () => clock.t,
    stamp: async () => 'one', prepare: async (folder) => folder, cliVersion: () => '2.1.357', ...(log ? { log } : {}),
    account: async () => parsed(who()),
    probe: async () => { calls.probe += 1; return limits(); },
  });
  return { service, clock, calls, dir };
}

async function open({ typed = [], ...options } = {}) {
  const made = planUsage(options);
  const t = setup({ input: { ...input(), send: async (sessionId, text) => { typed.push(text); return { status: 'sent' }; } }, planUsage: made.service });
  const panel = await t.open(1);
  await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
  return { t, panel, ...made };
}

const views = (panel) => panel.got('command.view');
const ask = (panel, name) => panel.send({ v: 1, type: 'command.run', name });
/** The view drawn last once nothing newer is on its way. */
const settled = (panel, from = 0) => waitFor(() => views(panel).length > from && !views(panel)[views(panel).length - 1].more && views(panel)[views(panel).length - 1], 'the answer');
const section = (view, heading) => view.sections.find((s) => s.heading === heading);
const usageRow = (panel) => panel.got('composer.menu').at(-1)?.sections.flatMap((s) => s.rows).find((r) => r.id === 'usage');

test('a click on the first view that arrives after the answer was drawn does what the first view said', async () => {
  // Its one button opens the terminal; in the answer the first button is Refresh (found by CI on a slow machine, 2027-01-01).
  const typed = [];
  const { t, panel, calls } = await open({ typed });
  try {
    ask(panel, 'usage');
    const answer = await settled(panel);
    const [first] = views(panel);
    assert.deepEqual([first.buttons.map((b) => b.label), answer.buttons.map((b) => b.label)], [['Open /usage in Claude TUI'], ['Refresh', 'Open /usage in Claude TUI']]);
    const act = (action) => panel.send({ v: 1, type: 'command.act', seq: first.seq, id: action });
    act(first.buttons[0].action);
    await waitFor(() => typed.length > 0, 'the command in the session');
    act(first.buttons[0].action);
    act(answer.buttons[1].action);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(typed, ['/usage'], 'once per view');
    assert.equal(calls.probe, 1, 'nothing was refreshed');
  } finally {
    t.cleanup();
  }
});

test('a step draws the view again with new numbers: a late click on the view before it does nothing', async () => {
  const typed = [];
  const { t, panel } = await open({ typed });
  try {
    ask(panel, 'usage');
    const answer = await settled(panel);
    const [refresh, terminal] = answer.buttons;
    const from = views(panel).length;
    panel.send({ v: 1, type: 'command.act', seq: answer.seq, id: refresh.action });
    const again = await settled(panel, from + 1);
    const numbers = [...answer.buttons, ...again.buttons].map((b) => b.action);
    assert.equal(new Set(numbers).size, numbers.length, 'no number is used twice');
    panel.send({ v: 1, type: 'command.act', seq: answer.seq, id: terminal.action });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(typed, []);
    panel.send({ v: 1, type: 'command.act', seq: again.seq, id: again.buttons[1].action });
    await waitFor(() => typed.length > 0, 'the button of the view on screen');
  } finally {
    t.cleanup();
  }
});

test('/usage says it is reading, then shows each limit with its meter and the session\'s own figures', async () => {
  const { t, panel, calls } = await open();
  try {
    ask(panel, 'usage');
    const view = await settled(panel);
    const first = views(panel)[0];
    assert.deepEqual([first.more, /Reading your plan limits/.test(first.note), section(first, 'Plan limits')], [true, true, undefined]);
    assert.equal(first.seq, view.seq, 'the same view is drawn again');
    assert.match(view.note, /^Checked just now$/);
    assert.deepEqual(section(view, 'Plan limits').rows.map((r) => [r.label, r.value, r.meter.used]), [['5-hour limit', '0%', 0], ['Weekly limit', '17%', 17], ['Weekly limit · Fable', '0%', 0]]);
    assert.ok(section(view, 'Plan limits').rows.every((r) => /(Resets|Was due to reset) \{when\}/.test(r.hint) && Number.isFinite(r.when)));
    assert.deepEqual(section(view, 'This session').rows.map((r) => r.label), ['Model', 'Context used']);
    assert.deepEqual(view.buttons.map((b) => b.label), ['Refresh', 'Open /usage in Claude TUI']);
    assert.equal(calls.probe, 1);
  } finally {
    t.cleanup();
  }
});

test('the next time the last answer is there at once with its age; Refresh within a minute asks nothing, after it asks again', async () => {
  const { t, panel, calls, clock } = await open();
  try {
    ask(panel, 'usage');
    await settled(panel);
    const before = views(panel).length;
    ask(panel, 'usage');
    const view = await settled(panel, before);
    assert.match(views(panel)[before].note, /^Checked just now\. Updating…$/);
    assert.equal(section(views(panel)[before], 'Plan limits').rows.length, 3);
    assert.equal(calls.probe, 1);
    const refresh = view.buttons.find((b) => b.label === 'Refresh');
    clock.t += 61000;
    const count = views(panel).length;
    panel.send({ v: 1, type: 'command.act', seq: view.seq, id: refresh.action });
    const again = await settled(panel, count);
    assert.equal(again.seq, view.seq);
    assert.equal(calls.probe, 2);
  } finally {
    t.cleanup();
  }
});

test('a gateway token gets the true reason and no question; a failed question keeps the last rows and says why', async () => {
  const gateway = await open({ who: () => 'gateway' });
  try {
    ask(gateway.panel, 'usage');
    const view = await settled(gateway.panel);
    assert.equal(view.note, 'Plan limits come with a subscription login. This session uses a gateway token');
    assert.equal(section(view, 'Plan limits'), undefined);
    assert.equal(gateway.calls.probe, 0);
  } finally {
    gateway.t.cleanup();
  }
  let fail = false;
  const slow = await open({ limits: () => { if (fail) throw Object.assign(new Error('x'), { code: 'ETIMEOUT' }); return { report: normalizeReport(REPORT) }; } });
  try {
    ask(slow.panel, 'usage');
    await settled(slow.panel);
    fail = true;
    slow.clock.t += 61000;
    const before = views(slow.panel).length;
    ask(slow.panel, 'usage');
    const view = await settled(slow.panel, before);
    assert.match(view.note, /^Checked 1 min ago\. The CLI did not answer in time$/);
    assert.equal(section(view, 'Plan limits').rows.length, 3);
  } finally {
    slow.t.cleanup();
  }
});

test('the Usage row of the command menu shows the active figure once known, and no question is asked for it', async () => {
  const { t, panel, calls } = await open();
  try {
    // The menu follows the footer facts: a busy machine posts it later.
    await waitFor(() => usageRow(panel), 'the menu');
    assert.equal(usageRow(panel).value, '');
    ask(panel, 'usage');
    await settled(panel);
    await waitFor(() => usageRow(panel).value === '17% of the week', 'the figure in the menu');
    assert.equal(calls.probe, 1);
  } finally {
    t.cleanup();
  }
});

test('/status says who is signed in; the e-mail and the organization are in that view only', async () => {
  const logs = [];
  const { t, panel, dir } = await open({ log: (line) => logs.push(line) });
  try {
    ask(panel, 'usage');
    await settled(panel);
    const before = views(panel).length;
    ask(panel, 'status');
    const view = await settled(panel, before);
    assert.deepEqual(section(view, 'Account').rows.map((r) => r.label), ['Signed in as', 'Organization', 'Plan', 'Signs in with', 'Login ends']);
    assert.ok(['Folder', 'Session id'].every((label) => section(view, 'This session').rows.some((r) => r.label === label)));
    const others = panel.got().filter((m) => m.type !== 'command.view');
    assert.ok(others.length > 0);
    assert.ok(!/person@example\.test|Example Org/.test(JSON.stringify(others) + logs.join('\n')));
    const stored = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).map((n) => fs.readFileSync(path.join(dir, n), 'utf8')).join('\n');
    assert.ok(!/person@example\.test|Example Org/.test(stored));
    assert.ok(!/person@example\.test|Example Org/.test(JSON.stringify([...t.context.globalState.keys()].map((k) => t.context.globalState.get(k)))));
  } finally {
    t.cleanup();
  }
});

test('a signed-out CLI is said so, and an account that cannot be read is said so', async () => {
  const out = await open({ who: () => 'signedOut' });
  try {
    ask(out.panel, 'status');
    const view = await settled(out.panel);
    assert.deepEqual(section(view, 'Account').rows.map((r) => [r.label, r.value]), [['Signs in with', 'Not signed in']]);
  } finally {
    out.t.cleanup();
  }
  const broken = await open({ who: () => { throw new Error('no CLI'); } });
  try {
    ask(broken.panel, 'status');
    assert.deepEqual(section(await settled(broken.panel), 'Account').rows.map((r) => r.value), ['Could not be read']);
    const before = views(broken.panel).length;
    ask(broken.panel, 'usage');
    assert.equal((await settled(broken.panel, before)).note, 'The plan limits could not be read');
  } finally {
    broken.t.cleanup();
  }
});

test('an open /status or /usage view is drawn again when the login changes; another view, and a closed tab, are left alone', async () => {
  let who = 'claude';
  const { t, panel } = await open({ who: () => who });
  try {
    const commands = [...t.panels.entries.values()][0];
    ask(panel, 'status');
    await settled(panel);
    const shown = views(panel).length;
    who = 'gateway';
    t.panels.onLogin({ account: true, names: false });
    const again = await settled(panel, shown);
    assert.equal(again.seq, views(panel)[shown - 1].seq, 'the same view');
    assert.ok(JSON.stringify(again).includes('gw.example.test'), JSON.stringify(again));
    ask(panel, 'fast');
    await waitFor(() => views(panel).at(-1).title === '/fast', 'another view');
    const count = views(panel).length;
    t.panels.composer.commands.redraw(commands);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(views(panel).length, count);
  } finally {
    t.cleanup();
  }
});
