'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const risk = require('../../src/core/card-risk');

const CWD = path.resolve('/work/docs-sweep');
const HOME = path.resolve('/home/user');
const bash = (command, extra = {}) => risk.risks({ toolName: 'Bash', toolInput: { command }, cwd: CWD, home: HOME, ...extra });

test('contract examples CRD-B to CRD-E', () => {
  assert.deepEqual(bash('ls ../other-project'), ['outside']);
  assert.deepEqual(bash('rm -rf build'), ['delete']);
  assert.deepEqual(bash('curl https://example.test/data'), ['net']);
  assert.deepEqual(bash('rm -rf ../x && curl example.test'), ['delete', 'net', 'outside']);
  assert.deepEqual(bash('ls'), []);
});

test('deletes: rm and its relatives, behind sudo, env assignments, pipes and subshells', () => {
  for (const command of ['rm x', 'rm -rf .', 'sudo rm x', 'FOO=1 rm x', 'echo a && rmdir d', 'ls | xargs rm', 'x; unlink y', 'find . -name a -delete', 'git clean -fdx', 'git rm a', ': > file', 'truncate -s 0 f', 'find . -exec rm {} \\;', '(cd x && rm y)', 'echo $(rm z)', 'Remove-Item -Recurse x']) {
    assert.ok(bash(command).includes('delete'), command);
  }
});

test('deletes: false positives that must stay quiet', () => {
  for (const command of ['ls', 'echo rm', 'cat rm.txt', 'git status', 'grep -r remove .', 'echo hi > out.txt', 'echo hi >> out.txt', 'npm run format', 'mkdir arm', 'ls -la | grep rm']) {
    assert.ok(!bash(command).includes('delete'), command);
  }
});

test('network: the tools and the sub commands that reach out', () => {
  for (const command of ['curl x', 'wget -q http://a', 'ssh host ls', 'scp a b:c', 'git push', 'git clone u', 'npm install left-pad', 'pip install x', 'node -e "fetch(\'https://a.b\')"', 'echo x | nc host 80', 'rsync -a a b:c', 'x && gh pr list', 'Invoke-WebRequest u', 'cargo fetch', 'ftp://a/b']) {
    assert.ok(bash(command).includes('net'), command);
  }
});

test('network: local work stays quiet', () => {
  for (const command of ['ls', 'git status', 'git diff', 'git commit -m x', 'npm test', 'npm run build', 'node a.js', 'echo curl', 'cat curl.txt', 'make']) {
    assert.ok(!bash(command).includes('net'), command);
  }
});

test('outside: paths are placed from the session folder; inside, dot and a sub folder are fine', () => {
  for (const command of ['ls .', 'cat ./a.md', 'cat sub/b.md', 'cat ../docs-sweep/a.md', `cat ${path.join(CWD, 'x')}`, 'cat /dev/null', 'ls 2>/dev/null', 'echo hi > ./out']) {
    assert.ok(!bash(command).includes('outside'), command);
  }
  for (const command of ['cat ../secret', 'cat /etc/passwd', 'cat ~/.ssh/id_rsa', 'ls ~', 'cat $HOME/x', 'cat ${HOME}/x', 'ls ..', 'cp a /tmp/b', 'cat --file=/etc/hosts', 'echo "x" > "../out"', "cat '../q'", 'cat ../..']) {
    assert.ok(bash(command).includes('outside'), command);
  }
});

test('outside: a home path that lies inside an added folder is inside', () => {
  assert.ok(!bash('cat ~/notes/a', { folders: [path.join(HOME, 'notes')] }).includes('outside'));
  assert.ok(bash('cat ~/other/a', { folders: [path.join(HOME, 'notes')] }).includes('outside'));
  assert.ok(!bash('ls ../other-project', { folders: [path.resolve('/work/other-project')] }).includes('outside'), 'folders added later count');
});

test('outside: a prefix of a folder name is not the folder', () => {
  assert.ok(bash('ls ../docs-sweep-2').includes('outside'));
  assert.ok(bash('ls ../docs').includes('outside'));
});

test('outside: URLs and flags are not paths; a variable other than HOME is unknown, not flagged', () => {
  assert.ok(!bash('curl https://a.b/c/d').includes('outside'));
  assert.ok(!bash('ls -la --color=auto').includes('outside'));
  assert.ok(!bash('cat $SOMEWHERE/x').includes('outside'));
});

test('file tools: the target decides; Read counts as a file tool too', () => {
  const edit = (file) => risk.risks({ toolName: 'Write', toolInput: { file_path: file }, cwd: CWD, home: HOME });
  assert.deepEqual(edit(path.join(CWD, 'notes.md')), []);
  assert.deepEqual(edit(path.resolve('/work/other/notes.md')), ['outside']);
  assert.deepEqual(edit('notes.md'), [], 'a relative target is placed from the session folder');
  assert.deepEqual(edit('../notes.md'), ['outside']);
  assert.deepEqual(risk.risks({ toolName: 'Edit', toolInput: { file_path: path.join(CWD, 'a') }, cwd: CWD }), []);
  assert.deepEqual(risk.risks({ toolName: 'WebFetch', toolInput: { url: 'https://a.b' }, cwd: CWD }), [], 'only Bash-like tools are read for network hints');
});

test('no session folder known: delete and network hints still work, outside cannot be judged', () => {
  assert.deepEqual(risk.risks({ toolName: 'Bash', toolInput: { command: 'rm -rf /x && curl a' } }), ['delete', 'net']);
});

test('edge cases: empty and odd input never throw', () => {
  for (const command of ['', ' ', ';;;', '&&', '"', "'", '\u0000', 'rm', 'ls ' + '../'.repeat(2000)]) {
    assert.doesNotThrow(() => bash(command), JSON.stringify(command).slice(0, 20));
  }
  assert.deepEqual(risk.risks({ toolName: 'Bash', toolInput: {}, cwd: CWD }), []);
  assert.deepEqual(risk.risks({ toolName: 'Bash', toolInput: { command: 5 }, cwd: CWD }), []);
});

test('Unicode: a command with controls and bidi text is read as written', () => {
  assert.deepEqual(bash('ls \u202E../x'), ['outside'], 'a bidi mark in front of a path does not hide it');
  assert.ok(bash('r\u200Bm x').includes('delete'), 'a zero-width character inside a command word does not hide it');
  assert.ok(bash('cu\u200Drl a').includes('net'));
  assert.ok(bash('rm \u0301é').includes('delete'));
});

test('time: a very long command is linear', () => {
  const started = process.hrtime.bigint();
  bash(`echo ${'a '.repeat(100000)}`);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 1500);
});

// R-2: these commands took seconds to minutes before; the bound is far above the linear cost and far below the old one.
test('security: blank lines, repeated find and repeated -exec are read in linear time', () => {
  for (const command of [`true${'\n'.repeat(100000)}echo`, 'find '.repeat(20000), `find . ${'-exec '.repeat(20000)}`]) {
    const started = performance.now();
    risk.deletes(command);
    assert.ok(performance.now() - started < 250, `${command.slice(0, 20).trim()}: ${Math.round(performance.now() - started)} ms`);
  }
});

test('security: the linear patterns keep their verdicts', () => {
  for (const command of ['x; > f', ' : > f', 'a\n\n> f', 'find . -delete', 'find . -name x -delete', 'find .\n-delete', 'ls && find . -delete', 'git  clean -fd', 'find . -exec rm {} +']) assert.equal(risk.deletes(command), true, command);
  for (const command of ['a >> f', 'find . -name x', 'find .; echo -delete', 'find . | grep -- -delete', 'echo -delete find']) assert.equal(risk.deletes(command), false, command);
});
