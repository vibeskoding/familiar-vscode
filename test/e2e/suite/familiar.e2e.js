'use strict';
// End-to-end tests of Familiar in a real VS Code window. Inputs are the synthetic fixture (test/e2e/fixtures): a fake claude
// CLI and a fake ~/.claude. Expected results come from the fixture data and the manifest, never from the extension's output.
// Each test starts from `reset()`: fixture sessions, default settings, no search, no notices.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { BACKGROUND, SAVED } = require('../fixtures/data');
const session = require('../lib/session');
const { REPEAT } = require('../lib/repeat');
const { waitFor } = require('../lib/wait');
const { INERT_ARGS } = require('../../../src/core/cli-capabilities');
const { STATUS_ARGS } = require('../../../src/core/account-status');

const [LOGIN, BILLING, NOTES, SPIKE] = BACKGROUND;
const ARCHIVE_DEFAULT_DAYS = 14;
const HALF_DAY = 0.5;
const SETTLE_CALLS = 2;
const GLOBAL = vscode.ConfigurationTarget.Global;

/** Rows of a pane as `Map(group row text -> session row texts)`: a level-1 row opens a group, deeper rows belong to it. */
function byGroup(rows) {
  const groups = new Map();
  let current;
  for (const row of rows) {
    if (row.level === 1) {
      current = row.text;
      groups.set(current, []);
    } else if (current) {
      groups.get(current).push(row.text);
    }
  }
  return groups;
}

/** The group row of `label` (rows read `<label>· <count>`) and its session rows. */
function groupNamed(groups, label) {
  for (const [key, sessions] of groups) {
    const match = new RegExp(`^${label}\\s*· (\\d+)$`).exec(key);
    if (match) return { count: Number(match[1]), sessions };
  }
  return undefined;
}

// Extension host log entries start with a timestamp; the lines after one (a stack) belong to it.
const ENTRY_START = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} \[/;
const ERROR_ENTRY = /^\S+ \S+ \[error\]/;
// The one error entry the test tolerates: VS Code's own tree-view bookkeeping when a refresh and a request for a node's
// children cross (seen once in ten rounds, in the window with the folder groups; harmless on screen). Reported as
// observation O1 in docs/testing-e2e.md; remove this line to make the log check strict.
const KNOWN_HOST_NOISE = /\[error\] No tree item with id '/;

/** The `[error]` entries of a log text, each with its stack lines. */
function errorEntries(text) {
  const entries = [];
  for (const line of text.split('\n')) {
    if (ENTRY_START.test(line)) entries.push(line);
    else if (entries.length) entries[entries.length - 1] += `\n${line}`;
  }
  return entries.filter((e) => ERROR_ENTRY.test(e));
}

/** The manifest title of a command, the text its palette entry shows after `Familiar: `. */
const titleOf = (command) => session.MANIFEST.contributes.commands.find((c) => c.command === command).title;
const has = (texts, name) => texts.some((t) => t.includes(name));
const index = (texts, name) => texts.findIndex((t) => t.includes(name));
const agentsCalls = () => session.cliCalls().filter((c) => c.args[0] === 'agents').length;

/** Opens the command palette, types `query` and returns its rows once `expected` (a text one row must contain) is listed. */
async function paletteRows(query, expected) {
  await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
  await vscode.commands.executeCommand('workbench.action.showCommands');
  await session.type(query);
  return waitFor(`the palette to list "${expected}" for "${query}"`, async () => {
    const rows = await session.quickRows();
    return rows.some((r) => r.includes(expected)) ? rows : undefined;
  });
}

/** The whole file is one suite, registered once per repetition (see lib/repeat.js); the run is over when all of them reported. */
for (let round = 1; round <= REPEAT; round += 1) describe(REPEAT > 1 ? `Familiar in VS Code (round ${round} of ${REPEAT})` : 'Familiar in VS Code', () => {
  let callsBefore;
  before(async () => {
    await session.open();
    callsBefore = session.cliCalls().length;
  });
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(async () => {
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
    session.close();
  });

  it('activates and registers every command the manifest contributes', async () => {
    const extension = vscode.extensions.getExtension('vibeskoding.familiar');
    assert.equal(extension.isActive, true);
    const registered = new Set(await vscode.commands.getCommands(true));
    const missing = session.MANIFEST.contributes.commands.map((c) => c.command).filter((c) => !registered.has(c));
    assert.deepEqual(missing, []);
  });

  it('lists Familiar commands in the palette and hides the ones whose context key is off', async () => {
    const shown = await paletteRows('Familiar: Re', 'Familiar: Refresh');
    assert.ok(has(shown, 'Familiar: Restore Deleted Session'), 'a palette command is listed');
    assert.ok(!has(shown, 'Rename Alias') && !has(shown, 'Reset Alias'), 'commands the manifest hides (when: false) are not listed');

    const folderMode = await paletteRows('Familiar: Move', `Familiar: ${titleOf('familiar.moveHere')}`);
    assert.ok(!has(folderMode, 'Move to Group'), 'Move to Group needs familiar.grouping.custom, which is off');

    await vscode.commands.executeCommand('familiar.groupByCustom.background');
    const customMode = await paletteRows('Familiar: Move', 'Familiar: Move to Group');
    assert.ok(has(customMode, titleOf('familiar.moveHere')));
  });

  it('shows Projects, Background and Archived, and Projects lists the saved conversations', async () => {
    assert.deepEqual(await session.titles(), ['Projects', 'Background', 'Archived']);
    // The tree fills as the saved conversations are read: wait for them before judging what is and is not drawn.
    const projects = await waitFor('Projects to list the saved conversations', async () => {
      const texts = (await session.rows('Projects')).map((r) => r.text);
      return SAVED.filter((s) => s.folder === 'alpha').every((s) => has(texts, s.title)) && texts.some((t) => t.startsWith('docs')) ? texts : undefined;
    });
    for (const saved of SAVED.filter((s) => s.folder === 'alpha')) assert.ok(has(projects, saved.title), `Projects lists "${saved.title}"`);
    assert.ok(projects.some((t) => t.startsWith('docs')), 'the docs subfolder is a node of the Projects tree');
    assert.ok(!has(projects, SAVED[1].title), 'a conversation of a collapsed subfolder is not drawn before it is opened');
    assert.ok(!has(projects, NOTES.name), 'a session of a folder this window does not have open is not in Projects');
  });

  it("shows this window's sessions at the top of Background and groups the other folders, and the setting switches to custom groups", async () => {
    await session.expand('Background', 'beta');
    const rows = await session.rows('Background');
    const topLevel = rows.filter((r) => r.level === 1).map((r) => r.text);
    assert.equal(topLevel.length, 3, `two sessions and one folder group, got ${JSON.stringify(topLevel)}`);
    assert.ok(topLevel[0].includes(LOGIN.name) && topLevel[1].includes(BILLING.name), "this window's two live sessions come first, by name, without a folder row");
    assert.ok(!topLevel.some((t) => t.startsWith('alpha')), 'a window with one folder shows no row for its own folder');
    const beta = groupNamed(byGroup(rows), 'beta');
    assert.ok(beta, `the other folder is a group, got ${JSON.stringify(topLevel)}`);
    assert.equal(beta.count, 1);
    assert.ok(has(beta.sessions, NOTES.name));
    assert.ok(!has(rows.map((r) => r.text), SPIKE.name), 'an archived session is not in Background');

    await session.familiar().update('background.groupBy', 'custom', GLOBAL);
    // No group of the user's own yet: the live sessions are listed directly, with no Ungrouped row and no folder groups.
    const custom = await waitFor('the custom grouping', async () => {
      const found = (await session.rows('Background')).filter((r) => r.level === 1).map((r) => r.text);
      return found.some((t) => t.startsWith('beta')) ? undefined : found;
    });
    assert.equal(custom.length, 3, `three live sessions, got ${JSON.stringify(custom)}`);
    assert.ok(!custom.some((t) => t.startsWith('Ungrouped')));
  });

  it('sorts from the sort picker and keeps the choice in settings', async () => {
    const before = (await session.rows('Background')).map((r) => r.text);
    assert.ok(index(before, LOGIN.name) < index(before, BILLING.name), 'default is name A to Z');
    const topBefore = (await session.rows('Background')).filter((r) => r.level === 1).length;

    const picking = vscode.commands.executeCommand('familiar.sort');
    await waitFor('the sort picker', async () => (await session.quickRows()).some((r) => r.includes('Name Z')));
    await session.type('Name Z');
    await waitFor('the picker narrowed to Name Z', async () => (await session.quickRows()).length === 1);
    await session.press('Enter');
    await picking;

    assert.equal(session.familiar().get('sortBy'), 'nameDesc');
    const after = await waitFor('Background in Z to A order', async () => {
      const texts = (await session.rows('Background')).map((r) => r.text);
      return index(texts, BILLING.name) < index(texts, LOGIN.name) ? texts : undefined;
    });
    assert.equal((await session.rows('Background')).filter((r) => r.level === 1).length, topBefore, 'no row was lost by sorting');
    assert.ok(after.length > 0);
  });

  it('searches transcripts and shows only the matching sessions', async () => {
    const [match] = SAVED;
    await vscode.commands.executeCommand('familiar.search');
    await session.type('idempotency');
    await waitFor('the search results', async () => (await session.titles()).includes('Search'));
    const found = await waitFor(`"${match.title}" in the search results`, async () => {
      const rows = (await session.rows('Search')).map((r) => r.text);
      return has(rows, match.title) ? rows : undefined;
    });
    assert.ok(found.some((t) => t.includes('1 match')), 'the row says how many sentences matched');
    assert.ok(!has(found, LOGIN.name) && !has(found, SAVED[1].title), 'sessions without the word are not listed');
    assert.ok(!(await session.titles()).includes('Projects'), 'Projects gives way to Search while searching');
    await session.press('Enter');

    await vscode.commands.executeCommand('familiar.clearSearch');
    await waitFor('Projects back after clearing', async () => (await session.titles()).includes('Projects'));
    assert.ok(!(await session.titles()).includes('Search'));

    await vscode.commands.executeCommand('familiar.search');
    await session.type('zzzqqqxx');
    await waitFor('the search for an absent word', async () => (await session.titles()).includes('Search'));
    await waitFor('no result rows for an absent word', async () => (await session.rows('Search')).length === 0);
  });

  it('archives idle background sessions after familiar.archiveAfterDays', async () => {
    await vscode.commands.executeCommand('familiar.archived.focus');
    assert.equal(session.familiar().get('archiveAfterDays'), ARCHIVE_DEFAULT_DAYS);
    await waitFor(`"${SPIKE.name}" archived by default`, async () => has((await session.rows('Archived')).map((r) => r.text), SPIKE.name));
    assert.ok(!has(await session.backgroundTexts(), SPIKE.name), 'and gone from Background');

    await session.familiar().update('archiveAfterDays', 0, GLOBAL);
    await waitFor('the spike back in Background, nothing archived, at 0', async () => has(await session.backgroundTexts(), SPIKE.name)
      && (await session.rows('Archived')).length === 0);

    await session.familiar().update('archiveAfterDays', HALF_DAY, GLOBAL);
    await waitFor('both beta sessions (40 days and 1 day idle) in Archived at half a day', async () => (await session.rows('Archived')).some((r) => /^beta\s*· 2/.test(r.text)));
    await session.expand('Archived', 'beta');
    assert.ok(has((await session.rows('Archived')).map((r) => r.text), NOTES.name), `"${NOTES.name}" (1 day idle) is archived at half a day`);
    const background = await session.backgroundTexts();
    assert.ok(has(background, LOGIN.name) && has(background, BILLING.name), 'running sessions are never archived by age');
  });

  it('drops a background session from the view when the CLI stops listing it', async () => {
    assert.ok(has(await session.backgroundTexts(), LOGIN.name));
    session.changeSessions((all) => all.filter((s) => s.id !== LOGIN.id));
    await vscode.commands.executeCommand('familiar.refresh');
    const rows = await waitFor(`"${LOGIN.name}" gone from Background`, async () => {
      const texts = await session.backgroundTexts();
      return has(texts, LOGIN.name) ? undefined : texts;
    });
    assert.ok(has(rows, BILLING.name) && rows.some((t) => /^beta\s*· 1/.test(t)), 'the other sessions stay');
  });

  it('tells the user when a background session needs input, unless notices are off', async () => {
    session.changeSessions((all) => all.map((s) => (s.id === BILLING.id ? { ...s, status: 'waiting' } : s)));
    await vscode.commands.executeCommand('familiar.refresh');
    const notice = await waitFor('the needs-input notice', async () => (await session.toasts()).find((t) => t.includes('needs input')));
    assert.ok(notice.includes(`"${BILLING.name}" needs input`), notice);
    assert.ok(notice.includes('Open'), 'the notice offers an Open button');

    await vscode.commands.executeCommand('notifications.clearAll');
    await session.familiar().update('notify', false, GLOBAL);
    session.changeSessions((all) => all.map((s) => (s.id === LOGIN.id ? { ...s, status: 'waiting' } : s)));
    const calls = agentsCalls();
    await vscode.commands.executeCommand('familiar.refresh');
    await waitFor('two more refreshes after the change', () => agentsCalls() >= calls + SETTLE_CALLS);
    assert.deepEqual((await session.toasts()).filter((t) => t.includes(LOGIN.name)), [], 'no notice with familiar.notify off');
  });

  it('logs no extension host error, and only ever asks the fake CLI to list sessions', async () => {
    const logs = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === 'exthost.log') logs.push(full);
      }
    };
    walk(session.fixture.logsPath);
    assert.ok(logs.length > 0, 'the extension host wrote a log');
    const errors = logs.flatMap((f) => errorEntries(fs.readFileSync(f, 'utf8'))).filter((e) => !KNOWN_HOST_NOISE.test(e));
    assert.deepEqual(errors, [], 'the extension host log holds no error entry');

    const calls = session.cliCalls().slice(callsBefore);
    assert.ok(calls.length > 0, 'the extension used the fake CLI from familiar.claudePath');
    // The capability probe (`--no-session-persistence`, no tools) and the version check start no session: they may run here when the suites
    // before this one opened a panel. Who is signed in is asked once after installing (docs/privacy.md), which starts none either.
    const probes = [INERT_ARGS, ['--version'], STATUS_ARGS, [...STATUS_ARGS, '--text']].map((args) => JSON.stringify(args));
    const probe = (c) => probes.includes(JSON.stringify(c.args));
    const other = calls.filter((c) => !probe(c) && !(c.args[0] === 'agents' && c.args.includes('--json') && c.args.includes('--all')));
    assert.deepEqual(other, [], `viewing sessions never starts, stops or removes one: ${JSON.stringify(other.map((c) => c.args))}`);
  });
});
