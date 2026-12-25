'use strict';
// Builds the fake machine of one end-to-end run under `root`: a HOME with a synthetic ~/.claude (projects and jobs), two
// project folders, the fake claude state, and the VS Code user settings that point Familiar at the fake CLI.
// Everything is synthetic; nothing reads or writes the real home folder.
const fs = require('fs');
const path = require('path');
const { BACKGROUND, ENDINGS, SAVED } = require('./data');

const FAKE_CLAUDE = path.join(__dirname, 'fake-claude.js');
const MS_PER_SECOND = 1000;
const FAKE_POLL_SECONDS = 2;

/**
 * The program `familiar.claudePath` points to. POSIX: a shell launcher that sets the terminal of `attach` raw and then
 * runs the fake CLI. Node can take hundreds of milliseconds to start on a loaded runner, and bytes written before raw
 * mode are changed by the terminal (CR becomes LF, so a paste is never submitted); the real CLI reads its input raw
 * within about 45 ms. Windows cannot run a script, so the fake is copied next to an npm-style `claude.cmd` shim;
 * Familiar runs such a shim as `node <entry>` (see `planShim` in src/core/host.js), as for a real npm-installed one.
 */
function installFakeCli(root) {
  const bin = folderOf(root, 'bin');
  if (process.platform !== 'win32') {
    const launcher = path.join(bin, 'claude');
    const entry = `'${FAKE_CLAUDE.replace(/'/g, "'\\''")}'`;
    const lines = ['#!/bin/sh', 'if [ "$1" = attach ] && [ -t 0 ]; then stty raw -echo; fi', `exec node ${entry} "$@"`, ''];
    fs.writeFileSync(launcher, lines.join('\n'), { mode: 0o755 });
    return launcher;
  }
  fs.copyFileSync(FAKE_CLAUDE, path.join(bin, 'fake-claude.js'));
  for (const name of ['fake-attach.js', 'replace-file.js']) fs.copyFileSync(path.join(__dirname, name), path.join(bin, name));
  const shim = path.join(bin, 'claude.cmd');
  fs.writeFileSync(shim, ['@ECHO off', 'SET dp0=%~dp0', 'node "%dp0%\\fake-claude.js" %*', ''].join('\r\n'));
  return shim;
}

/** Creates `<base>/<name>` (and parents) and returns its path. */
function folderOf(base, name) {
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Claude Code's folder name for a project: every character outside A-Za-z0-9 becomes `-`. */
const encode = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');

const INTERRUPT_TEXT = '[Request interrupted by user]';

/**
 * The records of one transcript: the prompt (with its folder), Claude's reply and the title record. Optional fields:
 * `prompt` (the first prompt when it differs from the title), `forkedFrom` (a session id: the first two records are the
 * copies a fork makes, each naming its origin, followed by one new exchange), `ending` (`unanswered`: a last prompt with
 * no reply; `interrupted`: the record written when the user stops a turn), `extra` (records appended as they are).
 */
function recordsOf({ sessionId, cwd, title, name, prompt, reply, forkedFrom, ending, extra = [] }) {
  const mark = forkedFrom ? { forkedFrom: { sessionId: forkedFrom, messageUuid: '00000000-0000-4000-8000-000000000000' } } : {};
  // CLI-shaped records: every prompt and reply has a uuid and the parentUuid of the record before it, so the transcript is a chain (a
  // record without them is not what the CLI writes, and the panel can only draw it as an unknown item).
  let count = 0;
  let previous = null;
  const link = (record) => {
    count += 1;
    const uuid = `${sessionId.slice(0, 24)}${String(count).padStart(12, '0')}`;
    const linked = { parentUuid: previous, isSidechain: false, uuid, timestamp: new Date(Date.UTC(2026, 11, 1, 10, 0, count)).toISOString(), ...record };
    previous = uuid;
    return linked;
  };
  const user = (content, more = {}) => link({ type: 'user', cwd, sessionId, message: { role: 'user', content }, ...more });
  const assistant = (text, more = {}) => link({ type: 'assistant', cwd, sessionId, message: { role: 'assistant', content: [{ type: 'text', text }] }, ...more });
  const after = {
    unanswered: [user('Now add the filter')],
    interrupted: [user(INTERRUPT_TEXT)],
  }[ending] || [];
  return [
    user(prompt || title || name, mark),
    assistant(reply, mark),
    ...(forkedFrom ? [user('Try the CSV variant'), assistant('CSV needs quoting rules for commas.')] : []),
    ...after,
    ...(title ? [{ type: 'ai-title', aiTitle: title, sessionId }] : []),
    ...extra,
  ];
}

/** One transcript file in the project folder of its `cwd`; its mtime is `now - ageMs`. */
function writeTranscript(configDir, row, now) {
  const dir = path.join(configDir, 'projects', encode(row.cwd));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${row.sessionId}.jsonl`);
  fs.writeFileSync(file, `${recordsOf(row).map((l) => JSON.stringify(l)).join('\n')}\n`);
  const at = (now - row.ageMs) / MS_PER_SECOND;
  fs.utimesSync(file, at, at);
  return file;
}

/** The state file of a background job, the only job file Familiar reads (summary fields, and `bgIsolation`: `none` = no worktree of its own, so `claude rm` may run for it). */
function writeJob(configDir, row, now) {
  const dir = folderOf(path.join(configDir, 'jobs'), row.id);
  const state = { state: row.state, detail: row.detail, updatedAt: new Date(now - row.ageMs).toISOString(), bgIsolation: 'none' };
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state));
}

/** The `agents --json --all` row of a background fixture session. */
function agentRow(row, cwd, now, pid) {
  return {
    kind: 'background', id: row.id, sessionId: row.sessionId, cwd, name: row.name, state: row.state, hasJobFolder: true,
    pid: row.alive ? pid : undefined, startedAt: now - row.ageMs,
  };
}

/** The user settings: familiar.claudePath is machine-scoped, so only the user settings (not the workspace) may set it. */
function userSettings(claudePath) {
  return {
    'familiar.claudePath': claudePath,
    'familiar.pollSeconds': FAKE_POLL_SECONDS,
    // Both approval settings default to true (owner order 2026-12-22). The suites are about other things: the terminal variable and its one-time
    // notice (a second notification in every window) and the key route's cards (extra cards for the fake rows that wait) stay off unless a test turns them on.
    'familiar.cards.terminalSessions': false,
    'familiar.cards.keyAnswers': false,
    // The chat panel stand-in receives the open URIs; without this VS Code asks first whether it may open them.
    'extensions.confirmedUriHandlerExtensionIds': ['anthropic.claude-code'],
    // HTML context menus on Linux and Windows (a native title bar, the Linux default under X, makes them native: not in the page, so a
    // test cannot read them). macOS always draws native context menus.
    'window.titleBarStyle': 'custom',
    'workbench.startupEditor': 'none',
    'workbench.tips.enabled': false,
    'update.mode': 'none',
    'telemetry.telemetryLevel': 'off',
    'security.workspace.trust.enabled': false,
    'window.restoreWindows': 'none',
    // Newer builds (the `stable` leg, 1.151.1) open a Chat side bar with Copilot's sign-in page a moment after start; its input takes the
    // keyboard focus when it has loaded, which is after the palette opened (CI runs 50690087092 and 50731474545: "waiting for the quick
    // input to take the focus", the screenshot shows the Chat side bar). Familiar's tests have no use for it. Older builds ignore both keys.
    'chat.disableAIFeatures': true,
    'workbench.secondarySideBar.defaultVisibility': 'hidden',
  };
}

/**
 * Creates the fixture under `root` (a new folder) and returns its paths. `livePid` is the pid shown for running
 * sessions: a process that exists for the whole run (the test launcher).
 */
function buildFixture(root, { livePid = process.pid, now = Date.now() } = {}) {
  const home = folderOf(root, 'home');
  const configDir = path.join(home, '.claude');
  const work = folderOf(root, 'work');
  const workspace = folderOf(work, 'alpha');
  folderOf(work, 'alpha/docs');
  const other = folderOf(work, 'beta');
  // An empty .git entry makes beta a repository of its own, so Background's folder grouping never depends on a repository above the fixture.
  folderOf(other, '.git');
  const fakeClaude = installFakeCli(root);
  const userData = folderOf(root, 'user-data');
  const extensions = folderOf(root, 'extensions');

  const cwdOf = (folder) => path.join(work, folder);
  for (const s of [...SAVED, ...ENDINGS]) writeTranscript(configDir, { ...s, cwd: cwdOf(s.folder) }, now);
  for (const b of BACKGROUND) {
    writeTranscript(configDir, { ...b, cwd: cwdOf(b.folder) }, now);
    writeJob(configDir, b, now);
  }
  const stateFile = path.join(root, 'fake-claude-state.json');
  const sessions = BACKGROUND.map((b) => agentRow(b, cwdOf(b.folder), now, livePid));
  fs.writeFileSync(stateFile, JSON.stringify({ sessions }, null, 2));

  const settingsFile = path.join(folderOf(userData, 'User'), 'settings.json');
  fs.writeFileSync(settingsFile, JSON.stringify(userSettings(fakeClaude), null, 2));

  return {
    root, home, configDir, pollSeconds: FAKE_POLL_SECONDS, work, workspace, other, userData, extensions, stateFile, settingsFile, sessions, fakeClaude,
    logFile: path.join(root, 'fake-claude-calls.jsonl'),
    panelLog: path.join(root, 'chat-panel-uris.txt'),
  };
}

module.exports = { buildFixture, writeTranscript, writeJob, agentRow, FAKE_CLAUDE, encode };
