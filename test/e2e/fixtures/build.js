'use strict';
// Builds the fake machine of one end-to-end run under `root`: a HOME with a synthetic ~/.claude (projects and jobs), two
// project folders, the fake claude state, and the VS Code user settings that point Familiar at the fake CLI.
// Everything is synthetic; nothing reads or writes the real home folder.
const fs = require('fs');
const path = require('path');
const { BACKGROUND, SAVED } = require('./data');

const FAKE_CLAUDE = path.join(__dirname, 'fake-claude.js');
const MS_PER_SECOND = 1000;
const FAKE_POLL_SECONDS = 2;

/**
 * The program `familiar.claudePath` points to. POSIX: the fake CLI itself (a script with a shebang). Windows cannot run
 * a script, so the fake is copied next to an npm-style `claude.cmd` shim; Familiar runs such a shim as `node <entry>`
 * (see `planShim` in src/core/host.js), which is the path a real npm-installed `claude.cmd` takes too.
 */
function installFakeCli(root) {
  if (process.platform !== 'win32') return FAKE_CLAUDE;
  const bin = folderOf(root, 'bin');
  fs.copyFileSync(FAKE_CLAUDE, path.join(bin, 'fake-claude.js'));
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

/** One transcript: the prompt (with its folder), Claude's reply, and the title record; its mtime is `now - ageMs`. */
function writeTranscript(configDir, { sessionId, cwd, title, name, reply, ageMs }, now) {
  const dir = path.join(configDir, 'projects', encode(cwd));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sessionId}.jsonl`);
  const lines = [
    { type: 'user', cwd, sessionId, message: { role: 'user', content: title || name } },
    { type: 'assistant', cwd, sessionId, message: { role: 'assistant', content: [{ type: 'text', text: reply }] } },
    ...(title ? [{ type: 'ai-title', aiTitle: title, sessionId }] : []),
  ];
  fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  const at = (now - ageMs) / MS_PER_SECOND;
  fs.utimesSync(file, at, at);
}

/** The state file of a background job, the only job file Familiar reads (summary fields). */
function writeJob(configDir, row, now) {
  const dir = folderOf(path.join(configDir, 'jobs'), row.id);
  const state = { state: row.state, detail: row.detail, updatedAt: new Date(now - row.ageMs).toISOString() };
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state));
}

/** The `agents --json --all` row of a background fixture session. */
function agentRow(row, cwd, now, pid) {
  return {
    kind: 'background', id: row.id, sessionId: row.sessionId, cwd, name: row.name, state: row.state,
    pid: row.alive ? pid : undefined, startedAt: now - row.ageMs,
  };
}

/** The user settings: familiar.claudePath is machine-scoped, so only the user settings (not the workspace) may set it. */
function userSettings(claudePath) {
  return {
    'familiar.claudePath': claudePath,
    'familiar.pollSeconds': FAKE_POLL_SECONDS,
    // The chat panel stand-in receives the open URIs; without this VS Code asks first whether it may open them.
    'extensions.confirmedUriHandlerExtensionIds': ['anthropic.claude-code'],
    'workbench.startupEditor': 'none',
    'workbench.tips.enabled': false,
    'update.mode': 'none',
    'telemetry.telemetryLevel': 'off',
    'security.workspace.trust.enabled': false,
    'window.restoreWindows': 'none',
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
  for (const s of SAVED) writeTranscript(configDir, { ...s, cwd: cwdOf(s.folder) }, now);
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
    root, home, configDir, work, workspace, other, userData, extensions, stateFile, settingsFile, sessions, fakeClaude,
    logFile: path.join(root, 'fake-claude-calls.jsonl'),
    panelLog: path.join(root, 'chat-panel-uris.txt'),
  };
}

module.exports = { buildFixture, FAKE_CLAUDE, encode };
