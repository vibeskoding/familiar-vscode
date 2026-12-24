'use strict';
// "Familiar: Report Issue" in a fake editor: the command and the menus, the silent local log, the dialog's messages up to the
// address that is opened, and the setting that switches all of it off.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MANIFEST } = require('./fake-vscode');
const { activateExtension, waitFor } = require('./harness');
const { STORE_KEY } = require('../../src/core/issue-log');
const { TESTED_CLI_VERSIONS } = require('../../src/core/cliversion');

const COMMAND = 'familiar.reportIssue';
const SETTING = 'familiar.reportIssue.enabled';
const HOSTILE = 'password=hunter2 ghp_0123456789abcdefgh bob@corp.example 10.8.0.35';

/** The notification helper the activated extension uses (the same module instance). */
const notifier = () => require('../../src/vscode/notify');
const stored = (run) => run.context.globalState.get(STORE_KEY);
const tabs = (run) => run.fake.state.panels.filter((p) => p.viewType === 'familiar.report');
const messagesOf = (tab) => tab.webview.posted;
const last = (tab, type) => [...messagesOf(tab)].reverse().find((m) => m.type === type);
const send = (tab, message) => tab.send({ v: 1, ...message });
const form = (extra) => ({ problem: '', feature: 'other', notes: '', include: true, diagnostics: 'Familiar: 2.0.0', ...extra });

/** As the page does: the preview first, then Submit of the same form. */
async function submit(tab, message, images = []) {
  send(tab, { type: 'report.preview', ...message, images: images.length, seq: 1 });
  await waitFor(() => last(tab, 'report.preview'), 'the preview');
  send(tab, { type: 'report.submit', ...message, images, confirmed: true });
  await waitFor(() => last(tab, 'report.done'), 'the answer');
}

async function openDialog(run) {
  await run.fake.vscode.commands.executeCommand(COMMAND);
  const [tab] = tabs(run);
  send(tab, { type: 'report.ready' });
  send(tab, { type: 'report.open', width: 600 });
  await waitFor(() => last(tab, 'report.data'), 'the dialog data');
  return tab;
}

const setEnabled = async (run, on) => {
  run.fake.state.userSettings[SETTING] = on;
  run.fake.state.configChanged.fire({ affectsConfiguration: (key) => SETTING === key || SETTING.startsWith(`${key}.`) });
  await new Promise((resolve) => setImmediate(resolve));
};

test('the manifest: the command, the sidebar title menu and the palette only while on, a machine setting on by default', () => {
  const { menus, configuration, commands } = MANIFEST.contributes;
  assert.ok(commands.some((c) => c.command === COMMAND && c.title === 'Report Issue'));
  const titles = menus['view/title'].filter((m) => m.command === COMMAND);
  assert.equal(titles.length, 4);
  for (const entry of [...titles, ...menus.commandPalette.filter((m) => m.command === COMMAND)]) assert.match(entry.when, /config\.familiar\.reportIssue\.enabled/);
  assert.equal(menus.commandPalette.filter((m) => m.command === COMMAND).length, 1);
  const { type, default: fallback, scope } = configuration.properties[SETTING];
  assert.deepEqual([type, fallback, scope], ['boolean', true, 'machine']);
});

test('errors and warnings are recorded silently, keep their own buttons and get Report last; Report opens the dialog on that problem', async () => {
  const run = activateExtension();
  try {
    run.fake.state.messages.length = 0;
    run.fake.state.answers.push('Report');
    const answer = await notifier().error('Could not move "Payroll secret": EACCES', 'Retry');
    assert.equal(answer, undefined, 'the caller is not told of Report');
    const [shown] = run.fake.state.messages;
    assert.deepEqual(shown.items, ['Retry', 'Report']);
    assert.equal(run.fake.state.messages.length, 1, 'no popup asks to report');
    assert.doesNotMatch(JSON.stringify(stored(run)), /Payroll|EACCES/);
    const [tab] = tabs(run);
    send(tab, { type: 'report.ready' });
    const show = last(tab, 'report.show');
    assert.equal(show.code, 'move.failed');
    send(tab, { type: 'report.open', width: 600, code: show.code });
    await waitFor(() => last(tab, 'report.data'), 'the data');
    const data = last(tab, 'report.data');
    assert.equal(data.selected, 'move.failed||');
    assert.equal(data.feature, 'manage');
    assert.match(data.diagnostics, /^Familiar: /);
    assert.match(data.diagnostics, /^Panel width: 600 px$/m);
  } finally {
    run.cleanup();
  }
});

test('submit with nothing typed opens a prefilled issue as a string; nothing is opened before', async () => {
  const run = activateExtension();
  try {
    await notifier().warn('Rename failed: boom');
    const tab = await openDialog(run);
    assert.equal(run.fake.state.opened.length, 0);
    await submit(tab, form({ problem: 'rename.failed||', feature: 'manage' }));
    assert.equal(last(tab, 'report.done').state, 'opened');
    const [url] = run.fake.state.opened;
    assert.equal(run.fake.state.opened.length, 1);
    const params = new URL(url).searchParams;
    assert.equal(params.get('title'), '[Move, rename, delete and restore] Rename a session → The rename failed');
    assert.equal(params.get('notes'), 'Not provided');
  } finally {
    run.cleanup();
  }
});

test('typed and edited text is redacted, with this machine\'s home, user and host; a long report goes to the clipboard', async () => {
  const run = activateExtension();
  try {
    const tab = await openDialog(run);
    const notes = `${'word '.repeat(2000)}\n${os.homedir()}/project/file.txt on ${os.hostname()}\n${HOSTILE.split(' ').join('\n')}`;
    await submit(tab, form({ notes, diagnostics: 'Edited: api_key=abcd1234' }));
    assert.equal(last(tab, 'report.done').state, 'clipboard');
    const [copied] = run.fake.state.clipboard.slice(-1);
    assert.match(copied, /### User notes/);
    assert.doesNotMatch(copied, /hunter2|ghp_|corp\.example|10\.8\.0\.35|abcd1234/);
    assert.ok(!copied.includes(os.homedir()) && !copied.includes(os.hostname()));
    assert.ok(run.fake.state.opened[0].length < 6000);
  } finally {
    run.cleanup();
  }
});

test('images are saved under our own names with the diagnostics, the folder is opened and the files are listed', async () => {
  const run = activateExtension();
  try {
    const tab = await openDialog(run);
    const png = Buffer.from('not really a picture').toString('base64');
    await submit(tab, form(), [png, png]);
    const done = last(tab, 'report.done');
    assert.deepEqual(done.files, ['screenshot-1.png', 'screenshot-2.png', 'familiar-diagnostics.md']);
    const root = path.join(run.context.globalStorageUri.fsPath, 'reports');
    const [folder] = fs.readdirSync(root);
    assert.deepEqual(fs.readdirSync(path.join(root, folder)).sort(), [...done.files].sort());
    assert.equal(run.fake.state.opened.length, 2);
    assert.match(new URL(run.fake.state.opened[1]).searchParams.get('attachments'), /screenshot-2\.png/);
  } finally {
    run.cleanup();
  }
});

test('a Submit that is not what the preview showed is not sent', async () => {
  const run = activateExtension();
  try {
    const tab = await openDialog(run);
    send(tab, { type: 'report.submit', ...form(), images: [], confirmed: true });
    await waitFor(() => last(tab, 'report.done'), 'the refusal');
    send(tab, { type: 'report.preview', ...form(), images: 0, seq: 1 });
    await waitFor(() => last(tab, 'report.preview'), 'the preview');
    send(tab, { type: 'report.submit', ...form({ notes: 'typed after the preview' }), images: [], confirmed: true });
    await waitFor(() => messagesOf(tab).filter((m) => m.type === 'report.done').length === 2, 'the second refusal');
    send(tab, { type: 'report.submit', ...form(), images: [], confirmed: false });
    await waitFor(() => messagesOf(tab).filter((m) => m.type === 'report.done').length === 3, 'the unconfirmed refusal');
    assert.deepEqual(messagesOf(tab).filter((m) => m.type === 'report.done').map((m) => m.state), ['review', 'review', 'review']);
    assert.equal(run.fake.state.opened.length, 0);
  } finally {
    run.cleanup();
  }
});

test('Clear empties the list', async () => {
  const run = activateExtension();
  try {
    await notifier().error('boom');
    const tab = await openDialog(run);
    assert.equal(last(tab, 'report.data').problems.length > 0, true);
    send(tab, { type: 'report.clear', width: 600 });
    await waitFor(() => last(tab, 'report.data').problems.length === 0, 'the empty list');
    assert.deepEqual(stored(run), []);
  } finally {
    run.cleanup();
  }
});

/**
 * A window whose `claude` answers like a healthy, tested CLI. With the harness's missing CLI, the start-up probe and the poll that every
 * setting change starts fail at a time of the spawn's choosing and record `cli.failed` and `cli.missing` (and show the missing-CLI
 * notification once): under load they land inside a test's own steps. Returns `restore()`.
 */
function healthyCli() {
  const { host } = require('../../src/core');
  const original = host.run;
  host.run = async (file, args) => {
    if (args[0] === '--version') return `${TESTED_CLI_VERSIONS[0]} (Claude Code)`;
    return args[0] === 'agents' ? '[]' : '';
  };
  return () => { host.run = original; };
}

test('off: silent. No record, the old log is deleted, no Report button, the command does nothing; on again without a reload', async () => {
  const restore = healthyCli();
  const run = activateExtension({
    settings: { 'familiar.claudePath': process.execPath }, claudeInstalled: true, globalState: { [STORE_KEY]: [{ at: Date.now(), code: 'move.failed' }] },
  });
  try {
    await setEnabled(run, false);
    assert.equal(stored(run), undefined);
    run.fake.state.messages.length = 0;
    await notifier().error('Rename failed: boom', 'Retry');
    notifier().record('send.failed');
    notifier().step('composer.send');
    assert.deepEqual(run.fake.state.messages.map((m) => [m.message, m.items]), [['Rename failed: boom', ['Retry']]], 'the error still shows as before');
    assert.equal(stored(run), undefined);
    await run.fake.vscode.commands.executeCommand(COMMAND);
    assert.equal(tabs(run).length, 0);
    await setEnabled(run, true);
    await notifier().error('Rename failed: boom');
    assert.equal(stored(run).length, 1);
    assert.deepEqual(run.fake.state.messages.at(-1).items, ['Report']);
  } finally {
    run.cleanup();
    restore();
  }
});

test('off from the start: nothing is kept from an earlier session', async () => {
  const run = activateExtension({ settings: { [SETTING]: false }, globalState: { [STORE_KEY]: [{ at: Date.now(), code: 'move.failed' }] } });
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(stored(run), undefined);
  } finally {
    run.cleanup();
  }
});
