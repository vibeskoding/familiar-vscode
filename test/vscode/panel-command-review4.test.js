'use strict';
// Confirmations that let code run or widen what runs (2026-12-25). Approving a project MCP server and turning on sandbox auto-allow are the CLI's
// own dialogs (owner, 2026-12-25): their buttons open the session's terminal on /mcp or /sandbox, and no message the page can send makes the panel
// write `enabledMcpjsonServers`, `enableAllProjectMcpServers` or `autoAllowBashIfSandboxed: true`. A widening permission change is offered only for
// a rule shown exactly as written (printable ASCII, nothing masked).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { setup, readJson } = require('./command-edits-harness');
const data = require('../../src/core/command-data');

test.after(cleanup);

/** Every settings file a change of the panel can write, as parsed JSON (missing ones left out). */
const written = (s) => [path.join(s.cwd, '.claude', 'settings.local.json'), path.join(s.cwd, '.claude', 'settings.json'), path.join(s.configDir, 'settings.json')]
  .filter((file) => fs.existsSync(file)).map((file) => readJson(file));

/** What a field of a view is given when the crawl takes a step that reads one. */
const TEXT = Object.freeze({ Name: 'docs', Address: 'https://mcp.example.com/mcp' });

/**
 * Every path of clicks of `command`'s view up to `depth` steps, each replayed from a fresh view, with `check()` after each; also every action number
 * from 0 to 30 on each view drawn, as a page could post. O(paths x depth), bounded by MAX_PATHS.
 */
async function crawl(s, command, depth, check) {
  const MAX_PATHS = 400;
  const paths = [[]];
  for (let done = 0; paths.length && done < MAX_PATHS; done += 1) {
    const steps = paths.shift();
    await s.commands.run(s.entry, command);
    for (const id of steps) {
      const v = s.view();
      const text = v.input ? TEXT[v.input.label] : undefined;
      await s.commands.act(s.entry, { seq: v.seq, id, ...(text === undefined ? {} : { text }) });
    }
    check(steps);
    const v = s.view();
    const ids = new Set([...v.sections.flatMap((x) => x.rows), ...v.buttons].map((x) => x.action).filter(Number.isInteger));
    if (steps.length < depth) for (const id of ids) paths.push([...steps, id]);
  }
  for (let id = 0; id <= 30; id += 1) {
    await s.commands.run(s.entry, command);
    await s.commands.act(s.entry, { seq: s.view().seq, id, text: TEXT.Name });
    check([`forged ${id}`]);
  }
}

test('/mcp: no message from the page makes the panel approve a project server; Approve opens the terminal on /mcp', async () => {
  const s = setup({ cli: (args) => `${JSON.stringify({ command: args[1], outcome: 'ok', message: 'ok' })}\n` });
  try {
    fs.writeFileSync(path.join(s.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { tool: { command: 'node', args: ['server.js'] }, helper: { type: 'http', url: 'https://h.example/mcp', headersHelper: 'x' } } }));
    await s.commands.run(s.entry, 'mcp');
    await s.click('tool');
    const detail = s.view();
    assert.equal(detail.sections[0].rows.find((r) => r.label === 'Approval').hint, 'Approve opens /mcp in the session\u2019s terminal: pick this server there and approve it in the CLI\u2019s own dialog');
    await s.click('Approve');
    // /mcp has a screen of its own: the composer shows the terminal when that screen opens (panel-commands.js inTerminal), as Manage in a terminal does.
    assert.deepEqual(s.typed, ['mcp']);
    assert.deepEqual(written(s), [], 'nothing written');
    await crawl(s, 'mcp', 4, (steps) => {
      for (const json of written(s)) {
        assert.ok(!(json.enabledMcpjsonServers || []).length, `approved after ${JSON.stringify(steps)}`);
        assert.notEqual(json.enableAllProjectMcpServers, true, `all approved after ${JSON.stringify(steps)}`);
      }
    });
    assert.ok(s.typed.every((line) => line === 'mcp' || /^mcp (enable|disable|reconnect) /.test(line)), JSON.stringify(s.typed));
  } finally {
    s.done();
  }
});

test('/sandbox: no message from the page makes the panel write auto-allow on; the Auto-allow segment opens the terminal on /sandbox', async () => {
  const s = setup({ files: { 'work/.claude/settings.json': { sandbox: { enabled: true, autoAllowBashIfSandboxed: false } } } });
  s.commands.sandboxProbe = { platform: 'linux', find: async () => '/usr/bin/x' };
  try {
    await s.commands.run(s.entry, 'sandbox');
    assert.match(s.view().note, /Auto-allow opens \/sandbox in the session\u2019s terminal/);
    await s.click('Auto-allow');
    assert.deepEqual(s.typed, ['sandbox'], 'typed into the session, whose /sandbox screen shows the terminal');
    assert.ok(!fs.existsSync(path.join(s.cwd, '.claude', 'settings.local.json')), 'nothing written');
    await crawl(s, 'sandbox', 3, (steps) => {
      for (const json of written(s)) assert.notEqual(json.sandbox && json.sandbox.autoAllowBashIfSandboxed, true, `auto-allow written after ${JSON.stringify(steps)}`);
    });
  } finally {
    s.done();
  }
});

test('look-alikes: a widening permission change is offered only for printable ASCII', async () => {
  assert.equal(data.shownExactly('Bash(g\u0456t push)'), false);
  assert.equal(data.shownExactly('Bash(git push)'), true);
  const s = setup({ files: { 'config/settings.json': { permissions: { deny: ['Bash(g\u0456t push *)'] } } } });
  try {
    await s.commands.run(s.entry, 'permissions');
    const shown = s.view().sections.find((x) => x.heading === 'Deny').rows[0].label;
    const deny = await s.click(shown);
    assert.ok(!deny.buttons.some((b) => b.label === 'Remove rule'), 'removing it widens');
    await s.click('Back');
    await s.click('Add rule');
    await s.click('Allow');
    await s.click('User settings: every project');
    const refused = await s.click('Add rule', 'Bash(g\u0456t push *)');
    assert.equal(refused.tone, 'error');
    assert.match(refused.note, /plain ASCII/);
    assert.deepEqual(readJson(path.join(s.configDir, 'settings.json')).permissions, { deny: ['Bash(g\u0456t push *)'] }, 'nothing added');
  } finally {
    s.done();
  }
});
