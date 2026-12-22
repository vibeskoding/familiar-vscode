'use strict';
// Shared setup of the chat panel tests: ChatPanels on a fake editor, with a stub for the views' data and the injected seams.
const path = require('path');
const { createFake, installFake, createContext } = require('./fake-vscode');
const { waitFor } = require('./harness');
const { tempDir } = require('../core/helpers');

const DOCS = path.resolve('work-docs');
const OTHER = path.resolve('work-other');
const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.now();
const MIN = 60000;
const entry = (extra) => ({ status: 'M', path: 'a.txt', added: 1, removed: 0, binary: false, ...extra });

/** ChatPanels on a fake editor. `diff` is what readDiff resolves (or a function), `fake` are createFake options. */
function setup({ diff = { repo: true, root: DOCS, dirs: [DOCS, DOCS, DOCS], entries: [entry({ added: 12, removed: 3 })] }, fake: fakeOptions = {}, rows = {}, readBase, stubs = false, input: customInput, configDir: configDirOption, start, allSessions, index, cli, extension, diffOptions } = {}) {
  const fake = createFake({ folders: [DOCS], ...fakeOptions });
  const hook = installFake(fake);
  const { ChatPanels } = require('../../src/vscode/panel');
  const { Lifecycle } = require('../../src/vscode/lifecycle');
  const life = new Lifecycle();
  const data = { sessions: rows.sessions || [], projects: rows.projects || [], visible() { return this.sessions; } };
  const calls = { readDiff: [], addDir: [], start: [], startArgs: [] };
  const readDiff = async (cwd, options) => {
    calls.readDiff.push({ cwd, options });
    const value = typeof diff === 'function' ? diff(cwd, calls.readDiff.length) : diff;
    if (value instanceof Error) throw value;
    return value;
  };
  // Working backends, unless `stubs`: the panel's own stubs keep Add folder and New chat disabled.
  const input = customInput || (stubs ? undefined : { available: true, addDir: async (sessionId, folder) => { calls.addDir.push([sessionId, folder]); return { status: 'sent' }; } });
  // `start` is the result of a New session (a value, or a function of the folder), by default a fresh background job each time.
  const starter = stubs ? undefined : {
    available: true,
    start: async (cwd, isCancelled, args) => {
      calls.start.push(cwd);
      calls.startArgs.push(args);
      if (typeof start === 'function') return start(cwd, isCancelled);
      if (start) return start;
      const n = 500 + calls.start.length;
      const row = { id: `aa${String(n).padStart(6, '0')}`, kind: 'background', sessionId: sid(n), cwd };
      return { ok: true, jobId: row.id, sessionId: row.sessionId, row };
    },
  };
  const context = createContext(tempDir('test-panel-'));
  // The session files of the panels' transcripts: a fake tree under .cache, never the real ~/.claude.
  const configDir = configDirOption || path.join(tempDir('test-panel-config-'), 'claude');
  if (extension) context.extension = extension;
  const panels = new ChatPanels({ context, life, data, folders: () => fake.state.folders, readDiff, readBase, input, starter, cli, allSessions, index, configDir, diffOptions });
  const subscriptions = panels.register();
  const events = [];
  subscriptions.push(panels.onDidEmit((e) => events.push(e)));
  return {
    fake, panels, data, life, calls, events, context, configDir,
    /** The panels this run created, newest last. */
    get all() { return fake.state.panels; },
    /** Open session `n` and play the page's `ready`; resolves its panel. */
    async open(n = 1, extra = {}) {
      await panels.open({ sessionId: sid(n), name: `Session ${n}`, cwd: DOCS, ...extra });
      const panel = fake.state.panels[fake.state.panels.length - 1];
      panel.send({ v: 1, type: 'ready' });
      await waitFor(() => panel.got('init').length > 0, 'the init message');
      return panel;
    },
    cleanup() {
      panels.dispose();
      for (const d of subscriptions) d.dispose();
      life.dispose();
      hook.uninstall();
    },
  };
}


module.exports = { setup, sid, DOCS, OTHER, NOW, MIN, entry };
