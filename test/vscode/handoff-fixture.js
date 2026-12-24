'use strict';
// A Handoff with a fake editor and scratch folders, for the tests of hand-offs. Nothing touches the real ~/.claude or the system temp folder.
const fs = require('fs');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFake, installFake, REPO } = require('./fake-vscode');
const { ensureJobStates } = require('./harness');
const { removeTreeBestEffort } = require('../support/remove-tree');
const { Lifecycle } = require('../../src/vscode/lifecycle');

const SESSION_ID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';

/** A scratch Claude config folder with the session's transcript, a fake editor, and a factory of Handoff objects that share one lock folder. */
function handoffs({ manifestDefaults = false } = {}) {
  fs.mkdirSync(path.join(REPO, '.cache'), { recursive: true });
  const scratch = fs.mkdtempSync(path.join(REPO, '.cache', 'test-vscode-'));
  const previous = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = path.join(scratch, 'claude-config');
  const fake = createFake({ manifestDefaults });
  const hook = installFake(fake);
  const core = require(path.join(REPO, 'src', 'core'));
  const { Handoff } = require(path.join(REPO, 'src', 'vscode', 'handoff.js'));
  const cwd = path.join(scratch, 'project');
  fs.mkdirSync(cwd, { recursive: true });
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', core.model.encodeProjectDir(cwd));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${SESSION_ID}.jsonl`), '{"type":"user","message":{"role":"user","content":"hello"}}\n');
  const lockDir = path.join(scratch, 'locks');
  const started = [];
  const rows = [];
  const make = ({ runClaude, deps = {} } = {}) => new Handoff({
    life: Object.assign(new Lifecycle(), { sleep: () => delay(20) }),
    agents: { list: async () => { ensureJobStates(rows); return rows; } },
    data: { sessions: [] },
    globalState: { get: () => ({}), update: async () => undefined },
    terminals: {},
    runClaude: runClaude || (async (args) => { started.push(args); return ''; }),
    runJob: async () => '',
    inFolderWindow: async () => undefined,
    openInFamiliarPanel: async () => undefined,
    acquireLock: (id) => core.lock.acquire(id, { dir: lockDir }),
    tick() {},
    ...deps,
  });
  return {
    make, core, fake, started, rows, lockDir, session: { sessionId: SESSION_ID, cwd, name: 'Chat', pid: 1234 },
    locks: () => (fs.existsSync(lockDir) ? fs.readdirSync(lockDir) : []),
    cleanup() {
      hook.uninstall();
      if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previous;
      removeTreeBestEffort(scratch);
    },
  };
}

module.exports = { handoffs, SESSION_ID };
