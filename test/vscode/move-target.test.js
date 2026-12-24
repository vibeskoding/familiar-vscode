'use strict';
// The folder a move goes to ends up inside a prompt (`/cd <folder>`), so every move entry point checks it first: an existing
// real directory, no control or bidi characters; the resolved real path is what /cd gets. Nothing is stopped for a refused target.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { window, dataTransfer, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');

const errors = (t) => t.messages('error');

/** A drop of the Background row `row` onto the folder path `target`. */
async function drop(t, row, target) {
  const controller = t.controller('background');
  const transfer = dataTransfer();
  controller.handleDrag([{ session: row }], transfer);
  await controller.handleDrop({ folder: { path: target } }, transfer);
}

/** One running session in proj-a and the window that lists it. */
async function withRunning(options = {}) {
  const t = window({ answers: ['Stop and Move', 'Move'], ...options });
  const a = t.dir('proj-a');
  t.write(a, sid(1));
  const row = job(1, { cwd: a, pid: DEAD_PID, state: 'blocked' });
  t.rows.push(row);
  await waitFor(async () => (await t.view('background').options.treeDataProvider.getChildren()).some((n) => n.children && n.children().length > 0), 'the listed rows');
  return { t, a, row };
}

const refused = (t, why) => {
  assert.match(errors(t).at(-1).message, new RegExp(`^Cannot move to that folder: ${why}\\.$`));
  assert.deepEqual(t.stub.cdCalls(), [], 'no /cd');
  assert.deepEqual(t.stub.jobCalls(), [], 'nothing stopped');
};

test('a drop on a folder whose path has a line break, CR, NUL, bidi override or separator is refused', async () => {
  const { t, a, row } = await withRunning();
  try {
    for (const bad of [`${a}/x\n/cd /etc`, `${a}/x\r`, `${a}/x\u0000`, `${a}/x\u202e`, `${a}/x\u2066`, `${a}/x\u2028`, `${a}/x\u0085`]) {
      await drop(t, row, bad);
      refused(t, 'its path has control, bidirectional or line-separator characters');
    }
  } finally {
    t.cleanup();
  }
});

test('a drop on a relative, a missing or a file path is refused', async () => {
  const { t, a, row } = await withRunning();
  try {
    await drop(t, row, 'relative/dir');
    refused(t, 'its path is not absolute');
    await drop(t, row, path.join(a, 'does-not-exist'));
    refused(t, 'the folder does not exist or cannot be read');
    const file = path.join(t.run.scratch, 'a-file.txt');
    fs.writeFileSync(file, 'x');
    await drop(t, row, file);
    refused(t, 'it is not a folder');
  } finally {
    t.cleanup();
  }
});

test('a symlink to a folder is accepted and /cd gets its real path, not the link', async () => {
  const { t, row } = await withRunning({ answers: ['Stop and Move'] });
  try {
    const real = t.dir('real-target');
    const link = path.join(t.run.scratch, 'link-to-target');
    fs.symlinkSync(real, link, 'dir');
    await drop(t, row, link);
    const cd = t.stub.cdCalls();
    assert.equal(cd.length, 1);
    assert.equal(cd[0].args.at(-1), `/cd ${fs.realpathSync(real)}`);
    assert.equal(errors(t).length, 0);
  } finally {
    t.cleanup();
  }
});

test('Change Directory… > Browse… goes through the same check', async () => {
  const t = window({ quickPick: (list) => list.find((i) => i.browse), openDialog: () => t.picked });
  try {
    const a = t.dir('proj-a');
    t.write(a, sid(1));
    t.rows.push(job(1, { cwd: a }));
    await waitFor(async () => (await t.view('background').options.treeDataProvider.getChildren()).some((n) => n.children && n.children().length > 0), 'the listed rows');
    t.picked = [{ fsPath: `${a}/x\n/cd /etc` }];
    await t.command('familiar.moveToFolder', { session: { ...t.rows[0] } });
    refused(t, 'its path has control, bidirectional or line-separator characters');
    t.picked = [{ fsPath: path.join(a, 'missing') }];
    await t.command('familiar.moveToFolder', { session: { ...t.rows[0] } });
    refused(t, 'the folder does not exist or cannot be read');
  } finally {
    t.cleanup();
  }
});

test('Move All and Move to This Window\'s Folder check the window folder too', async () => {
  const bad = `${FOLDER}/x\n/cd /etc`;
  const t = window({ folders: [bad], answers: ['Stop and Move', 'Move Here', 'Move'] });
  try {
    const a = t.dir('proj-a');
    t.write(a, sid(1));
    const row = job(1, { cwd: a, pid: DEAD_PID, state: 'blocked' });
    t.rows.push(row);
    const node = await waitFor(async () => (await t.view('background').options.treeDataProvider.getChildren()).find((n) => n.label === 'proj-a'), 'the proj-a group');
    await t.command('familiar.group.moveHere', node);
    refused(t, 'its path has control, bidirectional or line-separator characters');
    await t.command('familiar.moveHere', { session: row });
    refused(t, 'its path has control, bidirectional or line-separator characters');
  } finally {
    t.cleanup();
  }
});
