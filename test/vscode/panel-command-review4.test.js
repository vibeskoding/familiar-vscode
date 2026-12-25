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

test('/mcp: no message from the page makes the panel approve a project server; Approve opens the plain CLI in the session\'s folder and types nothing', async () => {
  const s = setup({ cli: (args) => `${JSON.stringify({ command: args[1], outcome: 'ok', message: 'ok' })}\n` });
  try {
    fs.writeFileSync(path.join(s.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { tool: { command: 'node', args: ['server.js'] }, helper: { type: 'http', url: 'https://h.example/mcp', headersHelper: 'x' } } }));
    await s.commands.run(s.entry, 'mcp');
    await s.click('tool');
    const detail = s.view();
    // mcp.md "Server status" (read 2026-12-25): a pending server is approved by running `claude` in the project folder and approving when asked.
    assert.equal(detail.sections[0].rows.find((r) => r.label === 'Approval').hint, 'Approve opens the CLI in a new terminal in this folder: approve the server when it asks, then type /exit');
    await s.click('Approve');
    assert.deepEqual([s.cliOpened, s.typed], [[s.cwd], []], 'the plain CLI in the session\'s folder; nothing typed into the session');
    assert.deepEqual(written(s), [], 'nothing written');
    await crawl(s, 'mcp', 4, (steps) => {
      for (const json of written(s)) {
        assert.ok(!(json.enabledMcpjsonServers || []).length, `approved after ${JSON.stringify(steps)}`);
        assert.notEqual(json.enableAllProjectMcpServers, true, `all approved after ${JSON.stringify(steps)}`);
      }
    });
    // Only on, off, reconnect, and Manage in a terminal (the list's `/mcp`) type into the session; none of them approves a project server.
    assert.ok(s.typed.every((line) => line === 'mcp' || /^mcp (enable|disable|reconnect) /.test(line)), JSON.stringify(s.typed));
    assert.ok(s.cliOpened.every((folder) => folder === s.cwd));
  } finally {
    s.done();
  }
});

test('/mcp: a server you rejected names claude mcp reset-project-choices, which the panel never runs; one another file rejects has no Approve', async () => {
  const s = setup({ files: { 'work/.claude/settings.local.json': { disabledMcpjsonServers: ['tool'] } } });
  try {
    fs.writeFileSync(path.join(s.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { tool: { command: 'node' } } }));
    await s.commands.run(s.entry, 'mcp');
    const detail = await s.click('tool');
    assert.match(detail.sections[0].rows.find((r) => r.label === 'Approval').hint, /^You rejected it: run claude mcp reset-project-choices in a terminal in this folder .*then Approve, approve the server when it asks, and type \/exit$/);
    await s.click('Approve');
    assert.deepEqual([s.cliOpened, s.typed, s.calls.map((c) => c.args)], [[s.cwd], [], []], 'the CLI is opened; nothing is run or typed for it');
    assert.deepEqual(readJson(path.join(s.cwd, '.claude', 'settings.local.json')), { disabledMcpjsonServers: ['tool'] });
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

test('the extension opens the plain CLI for Approve: no prompt and no flag, in the folder it is given', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'vscode', 'extension.js'), 'utf8');
  const lines = source.split('\n').filter((line) => /\bopenCli:/.test(line));
  assert.deepEqual(lines.map((line) => line.trim()), ['openCli: (folder) => terminals.open(`cli:${folder}`, `claude \u00b7 ${path.basename(folder)}`, [], folder),']);
});
