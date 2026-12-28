'use strict';
// The left half of the composer footer in a real browser (LC-075 to LC-079, LC-087, FC-CMP-03, FC-CMP-04, FC-CMP-06, FC-CMP-11): positions,
// the commands glyph, the animated pair of dots, the friendly model name. Skipped, with the reason, when no Chrome or Chromium is found.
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

const SESSION = (extra = {}) => ({ type: 'composer.session', ...composerSession({ model: 'Opus 5.5', effort: 'medium', ...extra }) });

async function open(width, session) {
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  page.onMessage = () => undefined;
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('window.familiarPanel && window.familiarComposer && document.getElementById("cmp-footer")', { what: 'the composer' });
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post(SESSION(session));
  await page.frames();
  if (session && session.agents) await page.waitFor("!document.getElementById('cmp-agents').hidden", { what: 'the agents chip' });
  return page;
}

const geometry = (page, id) => page.evaluate(`(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); const b = document.getElementById('cmp-box').getBoundingClientRect(); return { cx: r.left + r.width / 2 - b.left, left: r.left - b.left, right: r.right - b.left, height: r.height, hidden: document.getElementById(${JSON.stringify(id)}).hidden }; })()`);

test('LC-075, LC-076, LC-087: add and commands glyph centres sit 19 and 47 from the box left (within 1 px); the commands glyph is the slash square', { skip }, async () => {
  const page = await open(900, { agents: 3 });
  try {
    const add = await geometry(page, 'cmp-add');
    const cmds = await geometry(page, 'cmp-cmds');
    assert.ok(Math.abs(add.cx - 19) <= 1, `add centre ${add.cx}`);
    assert.ok(Math.abs(cmds.cx - 47) <= 1, `commands centre ${cmds.cx}`);
    const mark = await geometry(page, 'cmp-agents');
    const dots = await page.evaluate("(() => { const r = document.querySelector('#cmp-agents .cmp-dots').getBoundingClientRect(); return r.left + r.width / 2 - document.getElementById('cmp-box').getBoundingClientRect().left; })()");
    assert.ok(Math.abs(dots - 75) <= 1.5, `agents mark centre ${dots} (chip at ${mark.left})`);
    const name = await page.evaluate("document.getElementById('cmp-model-name').getBoundingClientRect().left - document.getElementById('cmp-box').getBoundingClientRect().left");
    assert.ok(Math.abs(name - 147) <= 1.5, `model text starts ${name} from the box left (LC-078)`);
    assert.equal(await page.evaluate("document.querySelector('#cmp-cmds use').getAttribute('href')"), '#ci-slash-box');
    assert.equal(await page.evaluate("document.querySelectorAll('#ci-slash-box').length"), 1);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('FC-CMP-06, LC-078: the agents chip shows only while agents run: three dots in the activity colour and the label, never a spinner', { skip }, async () => {
  const page = await open(900, {});
  try {
    assert.equal((await geometry(page, 'cmp-agents')).hidden, true);
    await page.post(SESSION({ agents: 3 }));
    await page.waitFor("!document.getElementById('cmp-agents').hidden", { what: 'the agents chip' });
    const chip = await page.evaluate(`(() => {
      const chip = document.getElementById('cmp-agents'); const dots = [...chip.querySelectorAll('.cmp-dots i')];
      return { hidden: chip.hidden, label: chip.textContent.trim(), dots: dots.length, names: dots.map((d) => getComputedStyle(d).animationName), svg: chip.querySelectorAll('svg').length, labelColor: getComputedStyle(chip.querySelector('.cmp-label')).color, chipColor: getComputedStyle(chip).color };
    })()`);
    assert.equal(chip.hidden, false);
    assert.equal(chip.label, '3 agents');
    assert.equal(chip.dots, 3);
    assert.deepEqual(chip.names, ['none', 'none', 'none'], 'the steps are beat.js, not a loop');
    await page.waitFor("document.documentElement.dataset.beat !== undefined", { what: 'the first step' });
    assert.equal(chip.svg, 0);
    assert.equal(chip.labelColor, chip.chipColor);
    await page.post(SESSION({ agents: 1 }));
    assert.equal(await page.evaluate("document.getElementById('cmp-agents-label').textContent"), '1 agent');
    await page.post(SESSION({ agents: 0 }));
    assert.equal((await geometry(page, 'cmp-agents')).hidden, true);
  } finally {
    await page.close();
  }
});

test('LC-079, FC-CMP-04: the model shows a friendly name in the text colour and the effort muted, 5 apart; clicking it opens the model picker', { skip }, async () => {
  const page = await open(900, {});
  try {
    const model = await page.evaluate(`(() => {
      const name = document.getElementById('cmp-model-name'); const effort = document.getElementById('cmp-model-effort');
      const a = name.getBoundingClientRect(); const b = effort.getBoundingClientRect();
      return { name: name.textContent, effort: effort.textContent, gap: b.left - a.right, nameColor: getComputedStyle(name).color, effortColor: getComputedStyle(effort).color, size: getComputedStyle(name).fontSize };
    })()`);
    assert.equal(model.name, 'Opus 5.5');
    assert.equal(model.effort, 'Medium');
    assert.ok(Math.abs(model.gap - 5) <= 1, `gap ${model.gap}`);
    assert.notEqual(model.nameColor, model.effortColor);
    assert.equal(model.size, '12px');
    await page.evaluate("document.getElementById('cmp-model').click(), true");
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('cmp-pop').hidden"), false);
    assert.match(await page.evaluate("document.getElementById('cmp-pop').getAttribute('aria-label')"), /Model and effort/);
    await page.post(SESSION({ model: 'Fable 5.2', effort: 'xhigh' }));
    assert.equal(await page.evaluate("document.getElementById('cmp-model').textContent.trim()"), 'Fable 5.2Extra high');
  } finally {
    await page.close();
  }
});

test('FC-CMP-11: at 400 px the footer never wraps; overflow follows the contract order; add and agents stay', { skip }, async () => {
  const page = await open(400, { agents: 2, clock: { visible: true, state: 'warm', minutes: 42 }, tokens: { used: 100000, limit: 200000 } });
  try {
    const row = await page.evaluate(`(() => {
      const f = document.getElementById('cmp-footer'); const tops = [...f.children].filter((c) => c.getBoundingClientRect().width > 0 && c.getBoundingClientRect().height > 0).map((c) => Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2));
      const visible = (id) => document.getElementById(id).getBoundingClientRect().width > 0;
      return { tops: [...new Set(tops)].length, overflow: f.scrollWidth > f.clientWidth, moved: document.getElementById('cmp-more').dataset.moved, more: document.getElementById('cmp-more').hidden, add: visible('cmp-add'), agents: visible('cmp-agents'), cmds: visible('cmp-cmds'), model: visible('cmp-model') };
    })()`);
    assert.equal(row.tops, 1);
    assert.equal(row.overflow, false);
    assert.deepEqual([row.add, row.agents, row.more], [true, true, false]);
    assert.equal(row.model, false);
    assert.match(row.moved, /^clock model( ring)?( commands)?$/, 'the clock text, the model text, the ring and the commands button overflow in that order (FC-CMP-11)');
    assert.equal(row.cmds, !row.moved.includes('commands'));
  } finally {
    await page.close();
  }
});

test('FC-CMP-11 while a reply runs: the clock stays and, from 320 to 600 px, the footer keeps one row and the clock text leaves first', { skip }, async () => {
  for (const width of [320, 400, 600]) {
    const page = await open(width, { working: true, agents: 2, clock: { visible: true, state: 'warm', minutes: 4 }, tokens: { used: 100000, limit: 200000 } });
    try {
      const row = await page.evaluate(`(() => {
        const f = document.getElementById('cmp-footer'); const more = document.getElementById('cmp-more'); const clock = document.getElementById('cmp-clock');
        const tops = [...f.children].filter((c) => c.getBoundingClientRect().width > 0 && c.getBoundingClientRect().height > 0).map((c) => Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2));
        return { rows: new Set(tops).size, overflow: f.scrollWidth > f.clientWidth, moved: more.dataset.moved || '', clockWidth: clock.getBoundingClientRect().width, textHidden: document.getElementById('cmp-clock-text').hidden };
      })()`);
      assert.equal(row.rows, 1, `one row at ${width}`);
      assert.equal(row.overflow, false, `no overflow at ${width}`);
      assert.ok(row.clockWidth > 0, `the clock glyph stays at ${width}`);
      assert.equal(row.textHidden, row.moved.split(' ').includes('clock'), `the clock text is hidden exactly when it overflowed at ${width}`);
      if (row.moved) assert.match(row.moved, /^clock/, `the clock text is the first to overflow at ${width}`);
    } finally {
      await page.close();
    }
  }
});

test('LC-077, LC-078: the order is commands, ring, agents, model; the ring and the agents mark sit 8 to 12 apart and the model text starts 16 after the agents label; the ring is purple at every level', { skip }, async () => {
  const page = await open(900, { agents: 3, tokens: { used: 100000, limit: 200000 } });
  try {
    const run = await page.evaluate(`(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      const ids = [...document.getElementById('cmp-footer').children].filter((c) => c.getBoundingClientRect().width > 0).map((c) => c.id);
      const ring = rect('#cmp-ring .cmp-ring-svg'); const dots = rect('#cmp-agents .cmp-dots'); const label = rect('#cmp-agents-label'); const name = rect('#cmp-model-name');
      return { ids, ringToDots: dots.left - ring.right, labelToName: name.left - label.right };
    })()`);
    assert.deepEqual(run.ids.slice(0, 4), ['cmp-add', 'cmp-cmds', 'cmp-ring', 'cmp-agents']);
    assert.ok(run.ids.indexOf('cmp-agents') < run.ids.indexOf('cmp-model'));
    assert.ok(run.ringToDots >= 8 && run.ringToDots <= 12, `ring to dots ${run.ringToDots}`);
    assert.ok(Math.abs(run.labelToName - 16) <= 1, `label to model ${run.labelToName}`);
    const colour = async (used) => {
      await page.post(SESSION({ agents: 3, tokens: { used, limit: 100 } }));
      return page.evaluate("['.cmp-ring-arc', '.cmp-ring-track'].map((s) => getComputedStyle(document.querySelector('#cmp-ring ' + s)).stroke).concat(getComputedStyle(document.querySelector('#cmp-ring .cmp-ring-fill')).fill)");
    };
    for (const used of [50, 85, 97]) assert.deepEqual(await colour(used), Array(3).fill('rgb(139, 108, 240)'), `the idle purple of docs/status-icons.md at ${used} %`);
    const fonts = await page.evaluate(`['#cmp-model-name', '#cmp-model-effort', '#cmp-agents-label'].map((s) => { const c = getComputedStyle(document.querySelector(s)); return [c.fontSize, c.color]; })`);
    assert.deepEqual(fonts, [['12px', 'rgb(204, 204, 204)'], ['12px', 'rgb(152, 152, 153)'], ['12px', 'rgb(204, 204, 204)']]); // the agents label is the muted role: the fixed #989899 in a dark theme (SR-04)
    const glyphs = await page.evaluate("['#cmp-add', '#cmp-cmds'].map((s) => getComputedStyle(document.querySelector(s)).color)");
    assert.deepEqual(glyphs, ['rgb(204, 204, 204)', 'rgb(204, 204, 204)'], 'add and commands glyphs use the text colour (colour sample 14)');
  } finally {
    await page.close();
  }
});

// The pie (owner, 2026-12-23): an arc and a translucent wedge clockwise from 12 o'clock to the exact share, purple at every level and in every theme kind.
const PIE = [['vscode-dark', 'rgb(139, 108, 240)'], ['vscode-light', 'rgb(106, 69, 217)'], ['vscode-high-contrast', 'rgb(139, 108, 240)'], ['vscode-high-contrast vscode-high-contrast-light', 'rgb(106, 69, 217)']];
const PIE_STATE = `(() => { const b = document.getElementById('cmp-ring'); const part = (s) => b.querySelector(s); const style = (s) => getComputedStyle(part(s));
  const arc = part('.cmp-ring-arc'); const box = b.getBoundingClientRect();
  return { hidden: b.hidden, colours: [style('.cmp-ring-arc').stroke, style('.cmp-ring-track').stroke, style('.cmp-ring-fill').fill], opacity: [style('.cmp-ring-track').strokeOpacity, style('.cmp-ring-fill').fillOpacity],
    share: arc.getAttribute('d') ? (100 * arc.getTotalLength()) / part('.cmp-ring-track').getTotalLength() : 0, size: [box.width, box.height, part('svg').width.baseVal.value] }; })()`;

test('the context pie at 0, 1, 50, 87, 97 and 100 %: the arc is the share, purple in dark, light and high contrast at every level, the size as before', { skip }, async () => {
  const page = await open(900, { tokens: { used: 0, limit: 100 } });
  try {
    for (const [kind, purple] of PIE) {
      await page.evaluate(`document.body.className = ${JSON.stringify(kind)}, true`);
      for (const used of [0, 1, 50, 87, 97, 100]) {
        await page.post(SESSION({ tokens: { used, limit: 100 } }));
        await page.frames();
        const pie = await page.evaluate(PIE_STATE);
        const at = `${kind} ${used} %`;
        assert.deepEqual([pie.hidden, pie.colours, pie.opacity, pie.size], [false, Array(3).fill(purple), ['0.2', '0.4'], [24, 24, 17]], at);
        assert.ok(Math.abs(pie.share - used) < 1, `the arc is ${pie.share} % (${at})`);
      }
    }
    await page.post(SESSION({ tokens: null }));
    await page.frames();
    assert.equal((await page.evaluate(PIE_STATE)).hidden, true, 'unknown figures: no pie');
  } finally {
    await page.close();
  }
});

test('the context popover at 320 and 600 px: the figures and Compact now share one row, the bar is under them, nothing leaves the panel; a running turn leaves the button enabled and the line under it says it queues', { skip }, async () => {
  for (const width of [320, 600]) {
    for (const working of [false, true]) {
      const page = await open(width, { tokens: { used: 977000, limit: 1000000 }, working });
      try {
        await page.evaluate("document.getElementById('cmp-ring').click(), true");
        await page.frames();
        const g = await page.evaluate(`(() => {
          const r = (s) => document.querySelector(s).getBoundingClientRect();
          const pop = r('#cmp-pop'); const fig = r('.cmp-ctx-figures'); const btn = r('.cmp-pop-button'); const bar = r('.cmp-bar'); const b = document.querySelector('.cmp-pop-button');
          return { popL: pop.left, popR: pop.right, vw: innerWidth, figT: fig.top, figR: fig.right, btnL: btn.left, btnT: btn.top, btnB: btn.bottom, btnH: btn.height, btnW: btn.width, barT: bar.top, disabled: b.getAttribute('aria-disabled'), hint: document.querySelector('.cmp-compact-hint').innerText, described: b.getAttribute('aria-describedby'), fg: getComputedStyle(b).color, bg: getComputedStyle(b).backgroundColor, text: document.getElementById('cmp-pop').innerText };
        })()`);
        const at = `${width}px, working ${working}`;
        assert.ok(g.popL >= 0 && g.popR <= g.vw, `the popover stays inside the panel (${at}): ${g.popL}..${g.popR} of ${g.vw}`);
        assert.ok(g.btnL >= g.figR - 1, `the button is beside the figures, not under them (${at})`);
        assert.ok(Math.abs((g.btnT + g.btnB) / 2 - g.figT) < 40, `one row (${at})`);
        assert.ok(g.barT >= Math.max(g.btnB, g.figT) - 1, `the bar is under the row (${at})`);
        assert.ok(g.btnH <= 30 && g.btnW <= 140, `the button is compact (${at}): ${g.btnW} by ${g.btnH}`);
        assert.equal(g.disabled, 'false', `never disabled by a turn (${at})`);
        assert.match(g.hint, working ? /waits in the queue and runs when this turn ends/ : /^Summarises the conversation to free up context\.$/);
        assert.equal(g.described, 'cmp-compact-hint', 'the line is the button\'s description');
        assert.notEqual(g.bg, 'rgba(0, 0, 0, 0)', `a filled button, not a link (${at})`);
        assert.doesNotMatch(g.text, /Wait for the turn to end/);
        assert.match(g.text, /97% of context used/);
        assert.match(g.text, /977k of 1M tokens/);
      } finally {
        await page.close();
      }
    }
  }
});

// The busy ring (owner, 2026-12-24): the running mark of the session list, three quarters bright arc and a dim quarter, in the running orange of each theme kind.
const BUSY = [['vscode-dark', 'rgb(242, 123, 33)'], ['vscode-light', 'rgb(184, 90, 0)'], ['vscode-high-contrast', 'rgb(242, 123, 33)'], ['vscode-high-contrast vscode-high-contrast-light', 'rgb(184, 90, 0)']];
const BUSY_STATE = `(() => { const r = document.getElementById('cmp-ring'); const part = (s) => r.querySelector(s); const style = (s) => getComputedStyle(part(s));
  return { hidden: r.hidden, state: r.dataset.compacting, name: r.getAttribute('aria-label'), beats: document.documentElement.dataset.beat !== undefined, turn: getComputedStyle(part('.cmp-ring-svg')).rotate,
    spin: [style('.cmp-ring-spin').display, style('.cmp-ring-spin').stroke], track: [style('.cmp-ring-track').stroke, style('.cmp-ring-track').strokeOpacity],
    pie: [style('.cmp-ring-fill').display, style('.cmp-ring-arc').display], share: (100 * part('.cmp-ring-spin').getTotalLength()) / part('.cmp-ring-track').getTotalLength() }; })()`;

test('the context ring while compacting: the busy mark at 75:25 in the running orange of every theme kind, shown below its threshold, turning by quarters, still under reduced motion', { skip }, async () => {
  for (const reduced of [false, true]) {
    const page = await open(900, { tokens: { used: 20000, limit: 200000 }, compacting: true });
    try {
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
      for (const [kind, orange] of BUSY) {
        await page.evaluate(`document.body.className = ${JSON.stringify(kind)}, true`);
        await page.frames();
        const ring = await page.evaluate(BUSY_STATE);
        const at = `${kind}, reduced ${reduced}`;
        assert.deepEqual([ring.hidden, ring.state, ring.name], [false, 'true', 'Compacting conversation'], at);
        assert.deepEqual([ring.spin, ring.track, ring.pie], [['inline', orange], [orange, '0.3'], ['none', 'none']], at);
        assert.ok(Math.abs(ring.share - 75) < 1, `the bright arc is ${ring.share} % of the circle (${at})`);
      }
      if (reduced) assert.deepEqual([(await page.evaluate(BUSY_STATE)).beats, (await page.evaluate(BUSY_STATE)).turn], [false, 'none']);
      else await page.waitFor("getComputedStyle(document.querySelector('#cmp-ring .cmp-ring-svg')).rotate === '90deg'", { what: 'the first quarter turn' });
      await page.evaluate("document.getElementById('cmp-ring').click(), true");
      await page.frames();
      const button = await page.evaluate("(() => { const b = document.querySelector('.cmp-compact-button'); const s = getComputedStyle(b.querySelector('.cmp-busy-ring')); return { text: b.innerText, busy: b.getAttribute('aria-busy'), anim: s.animationName, opacity: getComputedStyle(b.querySelector('.cmp-busy-track')).strokeOpacity }; })()");
      assert.deepEqual(button, { text: 'Compacting…', busy: 'true', anim: 'none', opacity: '0.3' });
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  }
});

// The auto-compact window of the context popover (owner, 2026-12-24): reachable by keyboard only, typed sizes checked before anything is posted, nothing
// outside the panel at 320 px.
const WINDOW = { value: null, source: 'default', model: 'claude-opus-5-5', saved: null, all: null, override: null, writable: true };
const key = async (page, name, code, vk, text) => {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk });
};

test('the window choice at 320 and 600 px: inside the panel, by keyboard only; a typed size is checked before it is posted, a letter typed there does not close it', { skip }, async () => {
  for (const width of [320, 600]) {
    const page = await open(width, { tokens: { used: 120000, limit: 400000 }, compactWindow: WINDOW });
    const posted = [];
    page.onMessage = (m) => posted.push(m);
    try {
      await page.post({ type: 'command.open', target: 'window' });
      await page.frames();
      const layout = await page.evaluate(`(() => { const pop = document.getElementById('cmp-pop').getBoundingClientRect();
        const parts = [...document.querySelectorAll('#cmp-pop .cmp-win-option, #cmp-pop .cmp-win-field, #cmp-pop .cmp-win-save, #cmp-pop .cmp-compact-button')].map((n) => n.getBoundingClientRect());
        return { pop: [pop.left, pop.right], vw: innerWidth, inside: parts.every((r) => r.left >= pop.left - 0.5 && r.right <= pop.right + 0.5 && r.width > 0), focused: document.activeElement.innerText,
          pressed: [...document.querySelectorAll('#cmp-pop .cmp-win-option[aria-pressed="true"]')].map((n) => n.innerText.trim()), group: document.querySelector('.cmp-win-choices').getAttribute('aria-labelledby') }; })()`);
      assert.ok(layout.pop[0] >= 0 && layout.pop[1] <= layout.vw, `the popover stays inside the panel at ${width}`);
      assert.ok(layout.inside, `every control is inside the popover at ${width}`);
      assert.deepEqual([layout.focused.trim(), layout.pressed, layout.group], ['Auto', ['Auto'], 'cmp-win-title'], '/autocompact focuses the current size');
      // Tab from Auto through the four sizes to the field, type a size below the minimum: refused here, nothing posted.
      for (let i = 0; i < 5; i += 1) await key(page, 'Tab', 'Tab', 9);
      assert.equal(await page.evaluate("document.activeElement.className"), 'cmp-win-field');
      await page.send('Input.insertText', { text: '90k' });
      await key(page, 'Enter', 'Enter', 13, '\r');
      await page.frames();
      const refused = await page.evaluate("({ error: document.querySelector('.cmp-win-error').innerText, invalid: document.querySelector('.cmp-win-field').getAttribute('aria-invalid'), value: document.querySelector('.cmp-win-field').value, open: !document.getElementById('cmp-pop').hidden, focused: document.activeElement.className })");
      assert.deepEqual(refused, { error: 'The CLI needs at least 100k tokens', invalid: 'true', value: '90k', open: true, focused: 'cmp-win-field' });
      assert.equal(posted.filter((m) => m.type === 'composer.compactWindow').length, 0);
      await page.evaluate("document.querySelector('.cmp-win-field').select(), true");
      await page.send('Input.insertText', { text: '500k' });
      await key(page, 'Enter', 'Enter', 13, '\r');
      await page.frames();
      assert.deepEqual(posted.filter((m) => m.type === 'composer.compactWindow').map((m) => m.size), ['500k']);
      assert.equal(await page.evaluate("document.querySelector('.cmp-win-status').innerText"), 'Saving…');
      await key(page, 'Escape', 'Escape', 27);
      await page.frames();
      assert.equal(await page.evaluate("document.getElementById('cmp-pop').hidden"), true, 'Escape leaves the field and closes');
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  }
});

// Auto-compact off (owner, 2026-12-25): one line with Turn On inside the popover at 320 px, reached by keyboard, nothing posted before the press.
test('auto-compact off at 320 and 600 px: one state line with Turn On inside the popover, the window drawn as not in effect, posted only on Enter', { skip }, async () => {
  for (const width of [320, 600]) {
    const auto = { on: false, source: 'user', name: null, canToggle: true, scale: 'context', at: null };
    const page = await open(width, { tokens: { used: 940000, limit: 1000000 }, compactWindow: { ...WINDOW, value: 700000, source: 'user', saved: '700k' }, autoCompact: auto });
    const posted = [];
    page.onMessage = (m) => posted.push(m);
    try {
      await page.post({ type: 'command.open', target: 'context' });
      await page.frames();
      const layout = await page.evaluate(`(() => { const pop = document.getElementById('cmp-pop').getBoundingClientRect();
        const row = document.querySelector('.cmp-auto-row'); const state = document.querySelector('.cmp-auto-state'); const button = document.querySelector('.cmp-auto-toggle');
        const r = (n) => n.getBoundingClientRect(); const line = parseFloat(getComputedStyle(state).lineHeight) || 20;
        const field = document.querySelector('.cmp-win-field');
        return { inside: [r(row), r(button)].every((b) => b.left >= pop.left - 0.5 && b.right <= pop.right + 0.5 && b.width > 0), oneLine: r(state).height <= line * 1.5,
          text: state.innerText, button: button.innerText, height: r(button).height, save: r(document.querySelector('.cmp-win-save')).height, options: [...document.querySelectorAll('.cmp-win-option')].map((n) => getComputedStyle(n).color), fieldCurrent: field.dataset.current,
          fieldEdge: getComputedStyle(field).borderTopColor, groupEdge: getComputedStyle(document.querySelector('.cmp-win-choices')).borderTopColor,
          muted: getComputedStyle(state).color, figures: document.querySelector('.cmp-ctx-figures').innerText }; })()`);
      assert.ok(layout.inside, `the state line and Turn On stay inside the popover at ${width}`);
      assert.ok(layout.oneLine, `the state is one line at ${width}`);
      assert.deepEqual([layout.text, layout.button], ['Auto-compact is off (your user settings)', 'Turn On']);
      assert.equal(layout.height, layout.save, 'Turn On is the popover\'s own button, as high as Save');
      assert.ok(layout.options.every((c) => c === layout.muted), 'the sizes are muted while auto-compact is off');
      assert.deepEqual([layout.fieldCurrent, layout.fieldEdge], ['true', layout.groupEdge], 'the saved 700k in the field is not marked as in effect');
      assert.match(layout.figures, /94% of the model's context \(1M\)/);
      assert.equal(posted.filter((m) => m.type === 'composer.autoCompact').length, 0, 'nothing before the press');
      await page.evaluate("document.querySelector('.cmp-auto-toggle').focus(), true");
      await key(page, 'Enter', 'Enter', 13, '\r');
      await page.frames();
      assert.deepEqual(posted.filter((m) => m.type === 'composer.autoCompact').map((m) => m.on), [true]);
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  }
});
