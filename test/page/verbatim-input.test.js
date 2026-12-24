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

// Copy takes the source, the screen keeps the tokens: Persian words and joined emoji must reach the clipboard as they were written.
const WORD = 'می‌خواهم';
const LINE = `echo "${WORD} \u{1F468}‍\u{1F469}‍\u{1F467}"`;
/** The last line holds the words of a token as written: they are not a character. */
const CODE = `${LINE}\nprintf '<U+200C>'`;
const TABLE = `| word | note |\n|---|---|\n| ${WORD} | <U+200D> |`;
const COPIED = `Run:\n\n\`\`\`bash\n${CODE}\n\`\`\`\n\n${TABLE}`;

async function enter(page, selector) {
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus(), true`);
  for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
}

for (const [name, filler] of [['a plan', ''], ['a plan drawn in parts', 'A step of the plan.\n\n'.repeat(2500)]]) {
  test(`${name}: Copy of a code block and of a table gives the characters as written; the page shows tokens`, { skip }, async () => {
    const t = new Transcript();
    t.user('go');
    const plan = t.tool('ExitPlanMode', { plan: `${filler}${COPIED}` });
    t.result(plan.id, 'User has approved your plan.');
    const { page, stand, done } = await open(t, { width: 600 });
    try {
      await page.waitFor("document.querySelector('.plan-block figure.code [data-act=\"code-copy\"]') && document.querySelector('.plan-block .table')", { what: 'the code block and the table' });
      assert.ok((await page.evaluate("document.querySelector('.plan-block figure.code code').textContent")).includes('<U+200C>خ'), 'the token stays on screen');
      await page.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
      await enter(page, '.plan-block figure.code [data-act="code-copy"]');
      await page.waitFor('true');
      for (let i = 0; i < 100 && !stand.received.some((m) => m.type === 'transcript.clip'); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(stand.received.filter((m) => m.type === 'transcript.clip').map((m) => m.text), [CODE]);
      await enter(page, '.plan-block .table [data-act="table-copy"]');
      await page.waitFor(`navigator.clipboard.readText().then((v) => v.includes(${JSON.stringify(`${WORD}\t<U+200D>`)}))`, { what: 'the table' });
      const html = await page.evaluate("navigator.clipboard.read().then(async (items) => (await items[0].getType('text/html')).text())");
      assert.ok(html.includes(WORD) && !html.includes('&lt;U+200C'), html);
    } finally {
      await done();
    }
  });
}
