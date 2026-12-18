'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createFake, installFake, REPO } = require('./fake-vscode');

/** Load src/vscode/cli.js against a fresh fake, so its `vscode` calls are recorded. */
function loadCli(options) {
  const fake = createFake(options);
  const hook = installFake(fake);
  const cli = require(path.join(REPO, 'src', 'vscode', 'cli.js'));
  return { fake, cli, done: hook.uninstall };
}

const enoent = () => Object.assign(new Error('spawn x ENOENT'), { code: 'ENOENT' });
const timeout = () => Object.assign(new Error('Command failed'), { code: 'ETIMEDOUT' });

test('cliName: one line, trimmed, at most 200 characters, no control characters', () => {
  const { cli, done } = loadCli();
  try {
    assert.equal(cli.cliName('  a\n\tb \r\n c  '), 'a b c');
    assert.equal(cli.cliName(undefined), '');
    assert.equal(cli.cliName(null), '');
    assert.equal(cli.cliName('x'.repeat(200)).length, 200);
    assert.equal(cli.cliName('x'.repeat(201)).length, 200);
    assert.equal(cli.cliName('a\u001b[31mred\u202etxt'), 'a[31mredtxt');
    assert.equal(cli.cliName('\u{1F408}'.repeat(201)).includes('\uFFFD'), false);
    assert.equal(cli.cliName('é中文 résumé'), 'é中文 résumé');
  } finally {
    done();
  }
});

test('cliName never yields a leading dash, so a name cannot be read as an option', () => {
  const { cli, done } = loadCli();
  try {
    assert.equal(cli.cliName('--dangerously-skip-permissions'), 'dangerously-skip-permissions');
    assert.equal(cli.cliName('-p'), 'p');
    assert.equal(cli.cliName('  - - x'), 'x');
    assert.equal(cli.cliName('a-b'), 'a-b');
    assert.equal(cli.cliName('---'), '');
  } finally {
    done();
  }
});

test('cliMessage and failureText are friendly for a missing or slow CLI and plain otherwise', () => {
  const { cli, done } = loadCli();
  try {
    assert.equal(cli.cliMessage(enoent()), 'Claude Code CLI not found. Install Claude Code or set familiar.claudePath.');
    assert.match(cli.cliMessage(timeout()), /^claude did not answer within \d+ s$/);
    assert.equal(cli.cliMessage(new Error('boom\nsecond line')), 'boom');
    assert.equal(cli.cliMessage(new Error('failed with api_key=abc123 inside')), 'failed with [redacted] inside');
    assert.equal(cli.failureText(enoent(), 'claude agents'), cli.MISSING_TEXT);
    assert.equal(cli.failureText(new Error('boom'), 'claude agents'), 'claude agents failed: boom');
  } finally {
    done();
  }
});

test('programFromSetting accepts only empty or an absolute existing file', () => {
  const { cli, done } = loadCli();
  try {
    assert.equal(cli.programFromSetting('', 'familiar.claudePath'), undefined);
    assert.equal(cli.programFromSetting('   ', 'familiar.claudePath'), undefined);
    assert.equal(cli.programFromSetting(undefined, 'familiar.claudePath'), undefined);
    assert.equal(cli.programFromSetting(process.execPath, 'familiar.claudePath'), process.execPath);
    for (const bad of ['claude', './claude', '../claude', path.join(REPO, 'no-such-program'), 42]) {
      assert.throws(() => cli.programFromSetting(bad, 'familiar.claudePath'), (e) => e.code === 'ENOENT' && /familiar\.claudePath/.test(e.message), String(bad));
    }
  } finally {
    done();
  }
});

test('requireTrust is true in a trusted workspace and explains Restricted Mode otherwise', () => {
  const trusted = loadCli({ trusted: true });
  try {
    assert.equal(trusted.cli.requireTrust('New Session'), true);
    assert.equal(trusted.fake.state.messages.length, 0);
  } finally {
    trusted.done();
  }
  const restricted = loadCli({ trusted: false });
  try {
    assert.equal(restricted.cli.requireTrust('New Session'), false);
    assert.equal(restricted.fake.state.messages.length, 1);
    assert.match(restricted.fake.state.messages[0].message, /^New Session .*Restricted Mode/);
    assert.deepEqual(restricted.fake.state.messages[0].items, ['Manage Trust']);
  } finally {
    restricted.done();
  }
});

test('CliHealth tells about a missing CLI once, with Open Settings and Install Guide', async () => {
  const { fake, cli, done } = loadCli({ answers: ['Install Guide'] });
  try {
    const health = new cli.CliHealth({ disposed: false });
    health.observe(enoent());
    health.observe(enoent());
    health.observe(timeout());
    await new Promise((resolve) => setImmediate(resolve));
    const errors = fake.state.messages.filter((m) => m.level === 'error');
    assert.equal(errors.length, 1, 'one notification per window session');
    assert.deepEqual(errors[0].items, ['Open Settings', 'Install Guide']);
    assert.deepEqual(fake.state.opened, ['https://code.claude.com/docs/en/setup']);
    assert.equal(health.missing, false, 'a later timeout is not "missing"');
  } finally {
    done();
  }
});

test('CliHealth stays quiet after dispose and on success', async () => {
  const { fake, cli, done } = loadCli({ answers: ['Open Settings'] });
  try {
    const life = { disposed: false };
    const health = new cli.CliHealth(life);
    health.observe();
    assert.equal(fake.state.messages.length, 0);
    health.observe(enoent());
    life.disposed = true;
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(fake.state.executed, [], 'the button press after dispose does nothing');
  } finally {
    done();
  }
});
