'use strict';
// What the person approves or reads as "what will run" is shown as written, in a real browser: a command row and a submitted plan never
// have terminal sequences painted (only program output is), and every hidden or controlling character is a visible token.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Transcript } = require('../core/transcript-fixture');
const { harness, skip, CLEAN } = require('./render-open');

const open = harness(test);
const E = '\u001b[';
const HIDDEN = `${E}8m‮​­\u{E0041}`;
const SHOWN = '<U+001B>[8m<U+202E><U+200B><U+00AD><U+E0041>';
const COMMAND = `echo ${HIDDEN}${E}31mred${E}0m`;
const PLAN = `Run this:\n\n\`\`\`ansi\nrm ${E}8mbuild${E}0m ${HIDDEN}\n\`\`\`\n\nthen &#x202E; see [docs](https://evil.example/x) for $\\phantom{rm}$, then stop.`;

function session() {
  const t = new Transcript();
  t.user('go');
  const run = t.tool('Bash', { command: COMMAND, description: 'Echo' });
  t.result(run.id, `${E}32mgreen${E}0m`);
  const plan = t.tool('ExitPlanMode', { plan: PLAN });
  t.result(plan.id, 'User has approved your plan.');
  return t;
}

test('a command and a plan are verbatim; only the output of the command is coloured', { skip }, async () => {
  const { page, clean, done } = await open(session(), { width: 600 });
  try {
    await page.waitFor("document.querySelector('pre.out.ansi span') && document.querySelector('.plan-block figure')", { what: 'the output colours and the plan' });
    await new Promise((resolve) => setTimeout(resolve, 700));
    const m = await page.evaluate(`(() => {
      const plan = document.querySelector('.plan-block');
      return { command: document.querySelector('.cmd-line code').textContent, painted: document.querySelectorAll('.cmd-line [class*="ansi"], .plan-block [class*="ansi"]').length,
        plan: plan.textContent, output: document.querySelector('pre.out').textContent };
    })()`);
    assert.ok(m.command.includes(`echo ${SHOWN}<U+001B>[31mred<U+001B>[0m`), m.command);
    assert.ok(m.plan.includes(`rm <U+001B>[8mbuild<U+001B>[0m ${SHOWN}`), m.plan);
    assert.ok(m.plan.includes('then &#x202E; see [docs](https://evil.example/x) for $\\phantom{rm}$'), m.plan);
    assert.equal(m.painted, 0);
    assert.equal(m.output, 'green');
    assert.deepEqual(await clean(), CLEAN);
  } finally {
    await done();
  }
});
