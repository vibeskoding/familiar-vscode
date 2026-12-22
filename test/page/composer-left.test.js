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

test('FC-CMP-06, LC-078: the agents chip shows only while agents run: three pulsing dots in the activity colour and the label, never a spinner', { skip }, async () => {
  const page = await open(900, {});
  try {
    assert.equal((await geometry(page, 'cmp-agents')).hidden, true);
    await page.post(SESSION({ agents: 3 }));
    await page.waitFor("!document.getElementById('cmp-agents').hidden", { what: 'the agents chip' });
    const chip = await page.evaluate(`(() => {
      const chip = document.getElementById('cmp-agents'); const dots = [...chip.querySelectorAll('.cmp-dots i')];
      return { hidden: chip.hidden, label: chip.textContent.trim(), dots: dots.length, names: dots.map((d) => getComputedStyle(d).animationName), delays: dots.map((d) => getComputedStyle(d).animationDelay),
        running: dots.map((d) => getComputedStyle(d).animationPlayState), svg: chip.querySelectorAll('svg').length, labelColor: getComputedStyle(chip.querySelector('.cmp-label')).color, chipColor: getComputedStyle(chip).color };
    })()`);
    assert.equal(chip.hidden, false);
    assert.equal(chip.label, '3 agents');
    assert.equal(chip.dots, 3);
    assert.deepEqual(chip.names, ['cmp-pulse', 'cmp-pulse', 'cmp-pulse']);
    assert.equal(new Set(chip.delays).size, 3);
    assert.deepEqual(chip.running, ['running', 'running', 'running']);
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

test('LC-077, LC-078: the order is commands, ring, agents, model; the ring and the agents mark sit 8 to 12 apart and the model text starts 16 after the agents label; the ring is purple, orange from 80 %, red from 95 %', { skip }, async () => {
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
      return page.evaluate("getComputedStyle(document.querySelector('#cmp-ring .cmp-ring-fill')).stroke");
    };
    const [neutral, warning, danger] = [await colour(50), await colour(85), await colour(97)];
    assert.equal(new Set([neutral, warning, danger]).size, 3);
    assert.equal(neutral, 'rgb(139, 108, 240)'); // the idle purple of docs/status-icons.md
    assert.equal(warning, 'rgb(209, 134, 22)');
    assert.equal(danger, 'rgb(248, 81, 73)');
    const fonts = await page.evaluate(`['#cmp-model-name', '#cmp-model-effort', '#cmp-agents-label'].map((s) => { const c = getComputedStyle(document.querySelector(s)); return [c.fontSize, c.color]; })`);
    assert.deepEqual(fonts, [['12px', 'rgb(204, 204, 204)'], ['12px', 'rgb(152, 152, 153)'], ['12px', 'rgb(204, 204, 204)']]); // the agents label is the muted role: the fixed #989899 in a dark theme (SR-04)
    const glyphs = await page.evaluate("['#cmp-add', '#cmp-cmds'].map((s) => getComputedStyle(document.querySelector(s)).color)");
    assert.deepEqual(glyphs, ['rgb(204, 204, 204)', 'rgb(204, 204, 204)'], 'add and commands glyphs use the text colour (colour sample 14)');
  } finally {
    await page.close();
  }
});

// The pie (owner, 2026-12-23): a purple ring and a translucent wedge clockwise from 12 o'clock, at every level and in every theme kind.
const PIE = [['vscode-dark', 'rgb(139, 108, 240)'], ['vscode-light', 'rgb(106, 69, 217)'], ['vscode-high-contrast', 'rgb(139, 108, 240)'], ['vscode-high-contrast vscode-high-contrast-light', 'rgb(106, 69, 217)']];
const PIE_STATE = `(() => { const b = document.getElementById('cmp-ring'); const ring = getComputedStyle(b.querySelector('.cmp-ring-track')); const wedge = b.querySelector('.cmp-ring-fill'); const w = getComputedStyle(wedge);
  const box = b.getBoundingClientRect(); const svg = b.querySelector('svg');
  return { hidden: b.hidden, ring: ring.stroke, wedge: w.stroke, opacity: w.strokeOpacity, share: 100 - parseFloat(w.strokeDashoffset), dash: parseFloat(w.strokeDasharray) || w.strokeDasharray, length: wedge.getAttribute('pathLength'), size: [box.width, box.height, svg.width.baseVal.value], name: b.getAttribute('aria-label'), wedgeShown: w.visibility }; })()`;

test('the context pie at 0, 1, 50, 97 and 100 %: always shown, the wedge is the share (never thinner than it can be seen), purple in dark, light and high contrast, the size as before', { skip }, async () => {
  const page = await open(900, { tokens: { used: 0, limit: 100 } });
  try {
    for (const [kind, purple] of PIE) {
      await page.evaluate(`document.body.className = ${JSON.stringify(kind)}, true`);
      for (const [used, share, dash] of [[0, 0, 100], [1, 4, 100], [50, 50, 100], [97, 96, 100], [100, 100, 'none']]) {
        await page.post(SESSION({ tokens: { used, limit: 100 } }));
        await page.frames();
        const pie = await page.evaluate(PIE_STATE);
        const at = `${kind} ${used} %`;
        assert.deepEqual([pie.hidden, pie.share, pie.dash, pie.length, pie.opacity], [false, share, dash, '100', '0.4'], at);
        assert.equal(pie.wedgeShown, used === 0 ? 'hidden' : 'visible', at);
        assert.equal(pie.wedge, pie.ring, `wedge and ring share the colour (${at})`);
        if (used < 80) assert.equal(pie.ring, purple, at);
        assert.deepEqual(pie.size, [24, 24, 17], at);
        assert.equal(pie.name, `${used}% of context used`);
      }
    }
    await page.post(SESSION({ tokens: null }));
    await page.frames();
    assert.equal((await page.evaluate(PIE_STATE)).hidden, true, 'unknown figures: no pie');
  } finally {
    await page.close();
  }
});

test('the context popover at 320 and 600 px: the figures and Compact now share one row, the bar is under them, nothing leaves the panel; a running turn leaves the button enabled and says it queues', { skip }, async () => {
  for (const width of [320, 600]) {
    for (const working of [false, true]) {
      const page = await open(width, { tokens: { used: 977000, limit: 1000000 }, working });
      try {
        await page.evaluate("document.getElementById('cmp-ring').click(), true");
        await page.frames();
        const g = await page.evaluate(`(() => {
          const r = (s) => document.querySelector(s).getBoundingClientRect();
          const pop = r('#cmp-pop'); const fig = r('.cmp-ctx-figures'); const btn = r('.cmp-pop-button'); const bar = r('.cmp-bar'); const b = document.querySelector('.cmp-pop-button');
          return { popL: pop.left, popR: pop.right, vw: innerWidth, figT: fig.top, figR: fig.right, btnL: btn.left, btnT: btn.top, btnB: btn.bottom, btnH: btn.height, btnW: btn.width, barT: bar.top, disabled: b.getAttribute('aria-disabled'), title: b.title, text: document.getElementById('cmp-pop').innerText };
        })()`);
        const at = `${width}px, working ${working}`;
        assert.ok(g.popL >= 0 && g.popR <= g.vw, `the popover stays inside the panel (${at}): ${g.popL}..${g.popR} of ${g.vw}`);
        assert.ok(g.btnL >= g.figR - 1, `the button is beside the figures, not under them (${at})`);
        assert.ok(Math.abs((g.btnT + g.btnB) / 2 - g.figT) < 40, `one row (${at})`);
        assert.ok(g.barT >= Math.max(g.btnB, g.figT) - 1, `the bar is under the row (${at})`);
        assert.ok(g.btnH <= 30 && g.btnW <= 140, `the button is compact (${at}): ${g.btnW} by ${g.btnH}`);
        assert.equal(g.disabled, 'false', `never disabled by a turn (${at})`);
        assert.equal(g.title, working ? 'Queued: runs when the turn ends' : '');
        assert.doesNotMatch(g.text, /Wait for the turn to end/);
        assert.match(g.text, /97% of context used/);
        assert.match(g.text, /977k of 1M tokens/);
      } finally {
        await page.close();
      }
    }
  }
});

test('the context ring while compacting: shown below its threshold, turning, still under reduced motion', { skip }, async () => {
  for (const reduced of [false, true]) {
    const page = await open(900, { tokens: { used: 20000, limit: 200000 }, compacting: true });
    try {
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
      await page.frames();
      const ring = await page.evaluate("(() => { const r = document.getElementById('cmp-ring'); const s = getComputedStyle(r.querySelector('.cmp-ring-svg')); return { hidden: r.hidden, state: r.dataset.compacting, name: r.getAttribute('aria-label'), anim: s.animationName }; })()");
      assert.deepEqual([ring.hidden, ring.state, ring.name], [false, 'true', 'Compacting conversation']);
      assert.equal(ring.anim, reduced ? 'none' : 'mo-ring-turn');
    } finally {
      await page.close();
    }
  }
});
