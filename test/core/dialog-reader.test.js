'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { Terminal } = require('@xterm/headless');
const { dialogReader } = require('../../src/core/dialog-reader');
const { lookAtScreen } = require('../../src/core/screen-snapshot');

const CALL = { name: 'Bash', input: { command: 'ls' } };
const row = async () => ({ jobId: 'aa000001', cwd: '/w', row: { pid: 77 } });

function reader(over = {}) {
  const seen = [];
  const made = dialogReader({
    row, claudePath: () => '/bin/claude', cliVersion: () => '2.1.348', platform: 'linux',
    spawnPlan: async (file, args) => ({ file, args }),
    size: async () => ({ cols: 100, rows: 30 }),
    launchOf: (launch, size) => ({ ...launch, ...size }),
    look: async (options) => { seen.push(options.launch); return 'signature'; },
    ...over,
  });
  return { ...made, seen };
}

test('the attach reads at the size the session has now', async () => {
  const r = reader();
  assert.equal(await r.read('s', CALL), 'signature');
  assert.deepEqual(r.seen, [{ file: '/bin/claude', args: ['attach', 'aa000001'], cols: 100, rows: 30 }]);
});

test('an unknown CLI version, Windows, no call, no live job, no size or no launch: nothing is attached', async () => {
  const cases = [
    { cliVersion: () => '2.1.349' }, { cliVersion: () => undefined }, { platform: 'win32' },
    { row: async () => undefined }, { size: async () => undefined }, { launchOf: () => undefined },
  ];
  for (const over of cases) {
    const r = reader(over);
    assert.equal(await r.read('s', CALL), undefined, Object.keys(over).join());
    assert.deepEqual(r.seen, []);
  }
  assert.equal(await reader().read('s', undefined), undefined);
  assert.equal(reader({ cliVersion: () => '2.1.349' }).supported(), false);
  assert.equal(reader().supported(), true);
});

function fakeSpawn() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdin = Object.assign(new EventEmitter(), { ended: false, end() { this.ended = true; } });
  return { child, spawn: () => child };
}
const launch = { file: 'x', args: [], env: {}, cols: 40, rows: 5 };

test('lookAtScreen resolves the first match and closes the attach', async () => {
  const { child, spawn } = fakeSpawn();
  const found = lookAtScreen({ launch, Terminal, spawn, match: (rows) => (rows[0].text === 'ready' ? 'yes' : undefined) });
  child.stdout.emit('data', Buffer.from('ready'));
  assert.equal(await found, 'yes');
  assert.equal(child.stdin.ended, true);
});

test('lookAtScreen gives undefined after the wait, when the attach ends, and when the spawn throws', async () => {
  const silent = fakeSpawn();
  assert.equal(await lookAtScreen({ launch, Terminal, spawn: silent.spawn, match: () => 'yes', waitMs: 20 }), undefined);
  assert.equal(silent.child.stdin.ended, true);
  const gone = fakeSpawn();
  const found = lookAtScreen({ launch, Terminal, spawn: gone.spawn, match: () => 'yes' });
  gone.child.emit('exit', 1);
  assert.equal(await found, undefined);
  assert.equal(await lookAtScreen({ launch, Terminal, spawn: () => { throw new Error('no'); }, match: () => 'yes' }), undefined);
});
