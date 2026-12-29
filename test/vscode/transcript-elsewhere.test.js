'use strict';
// A background session whose transcript is not under the folder it is listed with (its job worked in a worktree): it stays in Background and in search,
// opens, keeps running when its tab closes, and is never offered for removal as an empty chat. Fake CLI, scratch config folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { window, job, sid, FOLDER } = require('./folders-fixture');
const { handoffs, SESSION_ID } = require('./handoff-fixture');

const ID = 'ab12cd01';

/** The sessions Background shows, whatever the grouping. */
async function background(t) {
  const out = [];
  const walk = async (items) => {
    for (const item of items) {
      if (item.session) out.push(item);
      else if (typeof item.children === 'function') await walk(await item.children());
    }
  };
  await walk(await t.view('background').options.treeDataProvider.getChildren());
  return out;
}

test('a stopped job whose transcript is in its worktree\'s project folder is listed, and opens instead of being called empty', async () => {
  const t = window();
  try {
    t.write(t.dir('tree'), sid(1));
    t.rows.push(job(1, { cwd: FOLDER }));
    await t.command('familiar.refresh');
    const row = await waitFor(async () => (await background(t))[0], 'the Background row');
    await t.command('familiar.open', row);
    await waitFor(() => t.run.fake.state.panels.length === 1, 'the chat tab');
    assert.deepEqual(t.messages('info'), []);
  } finally {
    t.cleanup();
  }
});

test('Remove on an empty chat keeps a job that may have a worktree of its own', async () => {
  for (const state of [{ bgIsolation: 'worktree' }, {}]) {
    const t = window({ answers: ['Remove'] });
    try {
      const dir = path.join(t.run.configDir, 'jobs', ID);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ sessionId: sid(1), cwd: FOLDER, ...state }));
      await t.command('familiar.open', { session: job(1, { cwd: FOLDER, empty: true }) });
      await waitFor(() => t.messages('info').some((m) => /was not removed: .*worktree of its own/.test(m.message)), 'the reason');
      assert.deepEqual(t.stub.jobCalls(), []);
    } finally {
      t.cleanup();
    }
  }
});

test('Remove clicked after the chat got its first message removes nothing', async () => {
  const t = window();
  try {
    const dir = path.join(t.run.configDir, 'jobs', ID);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ sessionId: sid(1), cwd: FOLDER, bgIsolation: 'none' }));
    const show = t.run.fake.vscode.window.showInformationMessage;
    t.run.fake.vscode.window.showInformationMessage = async (message, ...rest) => {
      const shown = await show(message, ...rest);
      if (!/is an empty chat/.test(message)) return shown;
      t.write(FOLDER, sid(1));
      return 'Remove';
    };
    await t.command('familiar.open', { session: job(1, { cwd: FOLDER, empty: true }) });
    await waitFor(() => t.messages('info').some((m) => /was not removed: it may hold a conversation by now/.test(m.message)), 'the reason');
    assert.deepEqual(t.stub.jobCalls(), []);
  } finally {
    t.cleanup();
  }
});

test('the diffs of a chat are read from the transcript where it is', async () => {
  const t = window();
  try {
    const { PanelDiffs } = require('../../src/vscode/panel-diffs');
    const dir = t.dir('tree');
    t.write(dir, sid(1));
    const diffs = new PanelDiffs({ trustOf: () => undefined, configDir: () => t.run.configDir });
    const entry = (n) => ({ state: { sessionId: sid(n), cwd: FOLDER } });
    assert.equal(await diffs.transcriptFile(entry(1)), t.transcriptIn(dir, sid(1)));
    assert.ok(await diffs.planOf(entry(1)));
    assert.equal(await diffs.planOf(entry(2)), undefined);
  } finally {
    t.cleanup();
  }
});

test('search reads the transcript where it is', () => {
  const t = window();
  try {
    const { Searching } = require('../../src/vscode/searching');
    const elsewhere = t.transcriptIn(t.dir('tree'), sid(1));
    const data = { projects: [{ sessionId: sid(3), cwd: FOLDER, file: elsewhere }], sessions: [job(1, { cwd: FOLDER, file: elsewhere }), job(2, { cwd: FOLDER }), job(3, { cwd: FOLDER })] };
    const files = Object.fromEntries(new Searching({ data }).searchable().map((x) => [x.session.sessionId, x.file]));
    assert.deepEqual(files, { [sid(1)]: elsewhere, [sid(2)]: t.transcriptIn(FOLDER, sid(2)), [sid(3)]: elsewhere });
  } finally {
    t.cleanup();
  }
});

test('a closed chat whose transcript is in another folder is kept in the background, resumed in the folder that holds it', async () => {
  const t = handoffs();
  try {
    const folders = [];
    const handoff = t.make({ runClaude: async (args, cwd) => { folders.push(cwd); return ''; } });
    const listed = path.join(path.dirname(t.session.cwd), 'listed');
    const file = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', t.core.model.encodeProjectDir(t.session.cwd), `${SESSION_ID}.jsonl`);
    fs.writeFileSync(file, `${JSON.stringify({ type: 'user', cwd: t.session.cwd, message: { role: 'user', content: 'hello' } })}\n`);
    await handoff.toBackground({ ...t.session, cwd: listed }, 'Chat', false);
    assert.deepEqual(folders, [t.session.cwd]);
  } finally {
    t.cleanup();
  }
});
