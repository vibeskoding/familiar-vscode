'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createFake, installFake, REPO } = require('./fake-vscode');

const SHIM = 'C:\\tools\\claude.cmd';
const SHIM_TEXT = '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\@vendor\\claude\\cli.js" %*\r\n';
const NODE = 'C:\\tools\\node.exe';
const EXE = 'C:\\tools\\claude.exe';

/** Terminals over a fresh fake whose spawn plan behaves as on Windows with the given files. */
function setup({ program = SHIM, files = { [SHIM]: SHIM_TEXT, [NODE]: '' }, platform = 'win32', trusted = true, before } = {}) {
  const fake = createFake({ trusted });
  const hook = installFake(fake);
  const { host } = require(path.join(REPO, 'src', 'core'));
  const { Terminals } = require(path.join(REPO, 'src', 'vscode', 'terminals.js'));
  const errors = [];
  const plan = (file, args) => host.spawnPlan(file, args, {
    platform, env: { PATH: 'C:\\tools' }, exists: (f) => f in files, readFile: async (f) => Buffer.from(files[f] || ''),
  });
  const terminals = new Terminals({ program: () => program, onError: (e) => errors.push(e), plan, before });
  return { fake, terminals, errors, done: hook.uninstall };
}

test('on Windows a .cmd shim runs as node plus its JS entry, never through cmd.exe', async () => {
  const t = setup();
  try {
    await t.terminals.open('attach:ab12cd34', 'claude · x', ['attach', 'ab12cd34'], undefined);
    assert.equal(t.fake.state.terminals.length, 1);
    const { shellPath, shellArgs } = t.fake.state.terminals[0].options;
    assert.equal(shellPath, NODE);
    assert.deepEqual(shellArgs, ['C:\\tools\\node_modules\\@vendor\\claude\\cli.js', 'attach', 'ab12cd34']);
    assert.equal(t.errors.length, 0);
  } finally {
    t.done();
  }
});

test('what runs before a terminal starts gets its arguments and folder, and has finished when it opens', async () => {
  const seen = [];
  let t;
  t = setup({ before: async (args, cwd) => { await null; seen.push([args, cwd, t.fake.state.terminals.length]); } });
  try {
    await t.terminals.open('attach:ab12cd34', 'claude · x', ['attach', 'ab12cd34'], 'C:\\work');
    assert.deepEqual(seen, [[['attach', 'ab12cd34'], 'C:\\work', 0]]);
    assert.equal(t.fake.state.terminals.length, 1);
  } finally {
    t.done();
  }
});

test('on Windows a .bat, or a .cmd without a node and a JS entry, is refused and no terminal opens', async () => {
  const cases = [
    ['C:\\tools\\claude.bat', { 'C:\\tools\\claude.bat': '' }],
    [SHIM, { [SHIM]: '@ECHO off\r\ncall other.exe %*\r\n', [NODE]: '' }],
    [SHIM, { [SHIM]: SHIM_TEXT }],
  ];
  for (const [program, files] of cases) {
    const t = setup({ program, files });
    try {
      await t.terminals.open('k', 't', ['attach', 'ab12cd34'], undefined);
      assert.equal(t.fake.state.terminals.length, 0, program);
      assert.equal(t.errors.length, 1);
      assert.equal(t.errors[0].code, 'ESHIM');
    } finally {
      t.done();
    }
  }
});

test('on Windows a native claude.exe runs directly with its arguments untouched', async () => {
  const t = setup({ program: EXE, files: { [EXE]: '' } });
  try {
    await t.terminals.open('k', 't', ['logs', 'ab12cd34'], undefined, { panel: true });
    const { shellPath, shellArgs, location } = t.fake.state.terminals[0].options;
    assert.deepEqual([shellPath, shellArgs], [EXE, ['logs', 'ab12cd34']]);
    assert.equal(location, t.fake.vscode.TerminalLocation.Panel);
  } finally {
    t.done();
  }
});

test('a bare program name that is nowhere on PATH is reported, not handed to the terminal', async () => {
  const t = setup({ program: 'claude', files: {} });
  try {
    await t.terminals.open('k', 't', [], undefined);
    assert.equal(t.fake.state.terminals.length, 0);
    assert.equal(t.errors[0].code, 'ENOENT');
  } finally {
    t.done();
  }
});

const ONCE_IT_RUNS = [
  ['shows it again, which gives a first terminal of the window the keyboard', { stays: true, afterMs: 0, shown: 2 }],
  ['leaves it be when the user has moved on', { stays: false, afterMs: 0, shown: 1 }],
  ['leaves it be when it took a second to start', { stays: true, afterMs: 1000, shown: 1 }],
];
for (const [what, { stays, afterMs, shown }] of ONCE_IT_RUNS) {
  test(`once a new terminal runs, it ${what}`, async (ctx) => {
    const t = setup({ program: EXE, files: { [EXE]: '' } });
    const create = t.fake.vscode.window.createTerminal;
    let started;
    let shows = 0;
    t.fake.vscode.window.createTerminal = (options) => Object.assign(create(options), {
      processId: new Promise((resolve) => { started = resolve; }), show: () => { shows += 1; },
    });
    try {
      const terminal = await t.terminals.open('k', 't', [], undefined);
      t.fake.vscode.window.activeTerminal = stays ? terminal : undefined;
      const now = Date.now();
      ctx.mock.method(Date, 'now', () => now + afterMs);
      started(1);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(shows, shown);
    } finally {
      t.done();
    }
  });
}

test('a terminal is reused per key, not started twice, and refused in Restricted Mode', async () => {
  const t = setup({ program: EXE, files: { [EXE]: '' } });
  try {
    await Promise.all([t.terminals.open('k', 't', [], undefined), t.terminals.open('k', 't', [], undefined)]);
    await t.terminals.open('k', 't', [], undefined);
    assert.equal(t.fake.state.terminals.length, 1);
  } finally {
    t.done();
  }
  const restricted = setup({ program: EXE, files: { [EXE]: '' }, trusted: false });
  try {
    await restricted.terminals.open('k', 't', [], undefined);
    assert.equal(restricted.fake.state.terminals.length, 0);
    assert.match(restricted.fake.state.messages[0].message, /Restricted Mode/);
  } finally {
    restricted.done();
  }
});
