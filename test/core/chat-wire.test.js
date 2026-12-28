'use strict';
// What the host leaves out because the page has it, and the page putting it together again (src/core/chat-wire.js, src/core/item-patch.js,
// src/core/copy-privacy.js). The rule under test: after any message the page holds exactly what the host meant, or knows that it does not.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ChatWire, chatKey, EST_MARGIN, KNOWN_MAX, TAIL_GROUPS } = require('../../src/core/chat-wire');
const { HeldItems, HELD_MAX } = require('../../src/core/item-patch');
const { isPrivate } = require('../../src/core/copy-privacy');
const { CLASSES } = require('../../src/core/redact');

const reply = (i, md = `reply ${i}`) => ({ i, k: 'assistant', id: `u${i}`, md });
const row = (n, out = `output ${n} ${'x'.repeat(200)}`) => ({ ri: n, id: `t${n}`, kind: 'run', state: 'ok', out });
const group = (i, rows, more = {}) => ({ i, k: 'tools', id: `g${i}`, rows, recs: rows.length * 2, ...more });
const init = (items, more = {}) => ({ v: 1, type: 'transcript.init', epoch: 1, status: 'ready', n: items.length, est: items.map(() => 20), from: 0, items, ...more });
const append = (from, items, more = {}) => ({ v: 1, type: 'transcript.append', epoch: 1, seq: 1, from, n: from + items.length, est: items.map(() => 20), items, ...more });
const size = (message) => JSON.stringify(message).length;
/** An item as the page shows it, without the hash. */
const plain = ({ h, ...item }) => item;

/** A page: what it holds, fed with what the wire sends. */
function page(have) {
  const held = new HeldItems(have);
  return { held, read: (message) => held.readAll(message.items).map((item) => item && plain(item)) };
}

test('a page without a copy gets every item whole, with a hash to keep it by', () => {
  const wire = new ChatWire();
  const items = [reply(0), group(1, [row(0)])];
  const sent = wire.out(init(items));
  assert.equal(wire.hasCopy, false);
  assert.deepEqual(sent.items.map(plain), items);
  assert.ok(sent.items.every((item) => /^[\w-]{16}$/.test(item.h)));
});

test('a chat opened again sends no item the page holds, and only what is new or differs', () => {
  const items = Array.from({ length: 40 }, (_, i) => reply(i, `reply ${i} ${'word '.repeat(200)}`));
  const first = new ChatWire().out(init(items));
  const have = first.items.map((item) => item.h);

  const same = new ChatWire({ have }).out(init(items));
  assert.ok(same.items.every((item) => item.same === true && !('md' in item)));
  assert.ok(size(same) < size(first) / 15, `${size(same)} of ${size(first)} characters`);
  assert.deepEqual(page(first.items).read(same), items);

  const changed = [...items.slice(0, 39), reply(39, 'another ending'), reply(40, 'new')];
  const news = new ChatWire({ have }).out(init(changed));
  assert.deepEqual(news.items.filter((item) => !item.same).map((item) => item.i), [39, 40]);
  assert.deepEqual(page(first.items).read(news), changed);
});

test('a transcript that was rewritten, or lost its beginning, never leaves an old item standing', () => {
  const old = new ChatWire().out(init([reply(0, 'a'), reply(1, 'b'), reply(2, 'c')]));
  const have = old.items.map((item) => item.h);
  // Same number, same length, other words.
  const rewritten = [reply(0, 'a'), reply(1, 'B'), reply(2, 'c')];
  assert.deepEqual(page(old.items).read(new ChatWire({ have }).out(init(rewritten))), rewritten);
  // The item that was third is first now: it is the page's own, under its new number.
  const moved = [{ ...reply(2, 'c'), i: 0 }];
  const sent = new ChatWire({ have }).out(init(moved));
  assert.equal(sent.items[0].same, true);
  assert.deepEqual(page(old.items).read(sent), moved);
});

test('a group that grows sends only the rows that changed, whatever its length', () => {
  const wire = new ChatWire();
  const view = page([]);
  const rows = [];
  let whole = 0;
  let sent = 0;
  view.read(wire.out(init([reply(0)])));
  for (let n = 0; n < 50; n += 1) {
    rows.push(row(n, undefined));
    for (const state of ['pending', 'ok']) {
      rows[n] = { ...row(n), state };
      const message = append(1, [group(1, rows.map((r) => ({ ...r })), state === 'pending' ? { open: true } : {})]);
      const out = wire.out(message);
      whole += size(message);
      sent += size(out);
      assert.deepEqual(view.read(out), message.items);
    }
  }
  assert.ok(sent < whole / 10, `${sent} of ${whole} characters`);
});

test('a group that grows has only its new rows looked at for credentials, and one in a new row is still found', () => {
  const looks = { rows: 0 };
  const file = require.resolve('../../src/core/copy-privacy');
  const wireFile = require.resolve('../../src/core/chat-wire');
  const real = require(file);
  const saved = { privacy: require.cache[file].exports, wire: require.cache[wireFile] };
  require.cache[file].exports = { isPrivate: (value, ran) => { looks.rows += Array.isArray(value.rows) ? value.rows.length : 0; return real.isPrivate(value, ran); } };
  delete require.cache[wireFile];
  let Wire;
  try {
    ({ ChatWire: Wire } = require(wireFile));
  } finally {
    require.cache[file].exports = saved.privacy;
    require.cache[wireFile] = saved.wire;
  }
  const secret = { ...row(900), out: `token ghp_${'a1B2'.repeat(9)}` };
  const wire = new Wire();
  const rows = [];
  const send = (more) => wire.out(append(1, [group(1, rows.map((r) => ({ ...r })), more)])).items[0];
  for (let n = 0; n < 100; n += 1) {
    rows.push(row(n));
    assert.ok(send().h);
  }
  assert.equal(looks.rows, 100, 'each row once, not 5,050 times');
  rows[7] = { ...rows[7], out: secret.out };
  assert.equal(send().h, undefined, 'an old row that changed is looked at');
  looks.rows = 0;
  for (let n = 100; n < 150; n += 1) {
    rows.push(row(n));
    assert.equal(send().h, undefined, 'the credential is still in the group');
  }
  assert.equal(looks.rows, 0, 'known already');
  rows[7] = row(7);
  assert.ok(send().h, 'gone again');
  assert.equal(send({ title: secret.out }).h, undefined, 'a field is always looked at');
});

test('a group that lost rows or fields is the shorter one on the page too', () => {
  const wire = new ChatWire();
  const view = page([]);
  view.read(wire.out(init([group(0, [row(0), row(1), row(2)], { open: true })])));
  const shorter = group(0, [row(0)]);
  const out = wire.out(append(0, [shorter]));
  assert.deepEqual(out.items[0].gone, ['open']);
  assert.deepEqual(view.read(out), [shorter]);
  const empty = group(0, []);
  assert.deepEqual(view.read(wire.out(append(0, [empty]))), [empty]);
});

test('what the page let go of comes back as nothing, never as a guess, and whole once it says so', () => {
  const wire = new ChatWire();
  const items = [reply(0), group(1, [row(0)])];
  wire.out(init(items));
  const lost = new HeldItems();
  assert.deepEqual(lost.readAll(wire.out(append(0, items)).items), [null, null]);
  assert.deepEqual(lost.readAll(wire.out(append(1, [group(1, [row(0), row(1)])])).items), [null]);
  wire.forget();
  assert.deepEqual(lost.readAll(wire.out(append(0, items)).items).map(plain), items);
});

test('another list never builds on a group of the list before it', () => {
  const wire = new ChatWire();
  const view = page([]);
  view.read(wire.out(init([group(0, [row(0)])])));
  const other = [group(0, [row(7), row(8)])];
  const out = wire.out(init(other, { epoch: 2 }));
  assert.equal(out.items[0].base, undefined);
  assert.deepEqual(view.read(out), other);
});

test('the memory of both sides is bounded', () => {
  const wire = new ChatWire();
  for (let i = 0; i < KNOWN_MAX + 50; i += 1) wire.out(append(i, [reply(i)]));
  assert.equal(wire.known.size, KNOWN_MAX);
  for (let i = 0; i < TAIL_GROUPS * 3; i += 1) wire.out(append(i, [group(i, [row(i)])]));
  assert.equal(wire.groups.size, TAIL_GROUPS);
  const held = new HeldItems();
  for (let i = 0; i < HELD_MAX + 50; i += 1) held.keep({ ...reply(i), h: `h${i}` });
  assert.equal(held.byHash.size, HELD_MAX);
});

test('height estimates: the page keeps the part it holds, and a change below the mark sends them all', () => {
  const est = Array.from({ length: 1000 }, (_, i) => 20 + (i % 7));
  const list = (values) => init([reply(0)], { n: values.length, est: values });
  const first = new ChatWire().out(list(est));
  assert.equal(first.estMark.n, 1000 - EST_MARGIN);
  assert.equal(first.estFrom, undefined);

  const longer = [...est, 44, 45];
  const again = new ChatWire({ have: ['x'], est: first.estMark }).out(list(longer));
  assert.equal(again.estFrom, 1000 - EST_MARGIN);
  assert.deepEqual([...est.slice(0, again.estFrom), ...again.est], longer);

  const other = [...est];
  other[3] = 99;
  assert.deepEqual(new ChatWire({ est: first.estMark }).out(list(other)).est, other);
  assert.deepEqual(new ChatWire({ est: first.estMark }).out(list(est.slice(0, 100))).est, est.slice(0, 100), 'a list that got shorter than the mark');
  assert.equal(new ChatWire().out(list(est.slice(0, EST_MARGIN))).estMark, undefined, 'a short list has no mark');

  const wire = new ChatWire();
  wire.out(list(est));
  wire.out({ ...append(10, [reply(10)]), n: 11 });
  assert.equal(wire.out(list(est)).estFrom, undefined, 'an append below the mark ends it');
});

test('the reply being written sends what was added, and nothing when nothing changed', () => {
  const wire = new ChatWire();
  let shown = '';
  const show = (message) => {
    if (message) shown = message.at ? shown.slice(0, message.at) + message.text : message.text;
  };
  const preview = (text, held) => wire.out({ v: 1, type: 'transcript.preview', text, ...(held ? { held } : {}) });
  wire.out(init([]));
  for (const text of ['Hel', 'Hello wor', 'Hello world', 'Hello there', '', 'New', 'é\u{1f600}x', 'é\u{1f600}y']) {
    show(preview(text));
    assert.equal(shown, text);
  }
  assert.equal(preview('é\u{1f600}y'), undefined);
  const held = preview('é\u{1f600}y', true);
  assert.deepEqual([held.text, held.held], ['', true], 'only the mark of a table being written changed');

  const inAppend = wire.out(append(0, [reply(0)], { preview: 'é\u{1f600}y', previewHeld: true }));
  assert.equal('preview' in inAppend, false);
  const gone = wire.out(append(0, [reply(0)], { preview: '' }));
  assert.equal(gone.preview, '');
  assert.equal(gone.previewAt, undefined);
  wire.out(init([], { preview: 'whole' }));
  assert.equal(preview('whole and more').at, 5, 'an init says what the page shows from then on');
});

test('a fact the page holds is not sent, a changed one is, and going back to the first one is a change too', () => {
  const menu = (version) => ({ v: 1, type: 'composer.menu', sections: [], version });
  const first = new ChatWire().out(menu('1'));
  const wire = new ChatWire({ have: [first.h] });
  assert.equal(wire.out(menu('1')), undefined);
  assert.equal(wire.out(menu('2')).version, '2');
  assert.equal(wire.out(menu('1')).version, '1');
  assert.equal(wire.out(menu('1')), undefined);
  const session = { v: 1, type: 'composer.session', live: true };
  assert.equal(wire.out(session), session, 'what is true for a moment only is never left out');
  assert.equal(wire.out(session), session);
});

test('the newest messages for the Up key are an answer the page waits for: it hears that nothing changed', () => {
  const recall = (below, text) => ({ v: 1, type: 'recall.page', below, items: [{ i: 1, text }], end: true });
  const first = new ChatWire().out(recall(null, 'hi'));
  const wire = new ChatWire({ have: [first.h] });
  const again = wire.out(recall(null, 'hi'));
  assert.deepEqual([again.same, again.items.length, again.h], [true, 0, first.h]);
  assert.deepEqual(wire.out(recall(5, 'hi')), recall(5, 'hi'), 'an older page goes as it is');
});

test('nothing with a credential gets a hash, so the page never stores it', () => {
  const wire = new ChatWire();
  // Put together here, so that no scanner takes the test for a leak.
  const key = ['sk', 'ant', 'api03', 'Ab1'.repeat(10)].join('-');
  const [secret, fine] = wire.out(init([reply(0, `the key is ${key}`), reply(1, 'no key')])).items;
  assert.equal(secret.h, undefined);
  assert.equal(secret.md, `the key is ${key}`, 'the page still shows it');
  assert.ok(fine.h);
  assert.equal(wire.out(append(0, [reply(0, `the key is ${key}`)])).items[0].md, `the key is ${key}`, 'and it is sent whole each time');
  const fact = wire.out({ v: 1, type: 'recall.page', below: null, items: [{ i: 0, text: key }], end: true });
  assert.equal(fact.h, undefined);
});

test('what must not lie on the client: token shapes and keys anywhere, sign-in files only where something was run or read', () => {
  const ran = (command) => group(0, [{ ...row(0), cmd: command }]);
  const said = (md) => reply(0, md);
  const pem = ['-----BEGIN RSA', 'PRIVATE KEY-----\nabc'].join(' ');
  for (const text of [said(['ghp', 'A1b2C3d4E5f6G7h8'].join('_')), said(pem), ran('cat ~/.claude/.credentials.json'), ran('CAT ~/.CLAUDE/.CREDENTIALS.JSON'), ran('cat .env'), ran('source ./.env.local'), ran('cat ~/.netrc'),
    ran('ssh -i ~/.ssh/id_ed25519 host'), ran('openssl x509 -in server.pem'), { k: 'shell', command: 'cat .env', out: 'A=1' }]) {
    assert.equal(isPrivate(text), true, JSON.stringify(text));
    assert.equal(isPrivate(text), true, 'and again: no pattern keeps its place');
  }
  for (const text of [said('Put it in `.env` and restart.'), said('process.env.HOME'), ran('node -e "process.env.PATH"'), ran('cp .env.example x'), ran('npm test'), ran('cat environment.md'), said(''), said('risk-assessment task-management')]) {
    assert.equal(isPrivate(text), false, JSON.stringify(text));
  }
});

test('a token is found whatever stands before it: a line break, a tab, a colour, an invisible character, an escape written out', () => {
  const token = ['ghp', 'A1b2C3d4E5f6G7h8'].join('_');
  const esc = '\u001b';
  for (const text of [`out:\n${token}`, `out:\t${token}`, `out:\r\n${token}\n`, `out:\u0001${token}`, `word\u200b${token}`, `${esc}[32m${token}${esc}[0m`, `word${esc}[1m${token}`, `${token.slice(0, 9)}${esc}[0m${token.slice(9)}`,
    `${token.slice(0, 2)}\u200b${token.slice(2)}`, `{"out":"a\\n${token}"}`, `a\\u000a${token}`, `a\\\\t${token}`]) {
    for (const value of [text, reply(0, text), group(0, [{ ...row(0), out: text }]), { v: 1, type: 'recall.page', items: [{ i: 0, text }] }, { [text]: 1 }]) assert.equal(isPrivate(value), true, JSON.stringify(value));
  }
  const wire = new ChatWire();
  const [secret] = wire.out(append(0, [reply(0, `here:\n${token}`)])).items;
  assert.equal(secret.h, undefined, 'and such an item goes without a hash');
  for (const value of ['a\nghp and\tnothing more', `${esc}[31mred${esc}[0m`, 'C:\\new\\table', null, 5, undefined, [], {}, { k: 'tools', rows: [] }]) assert.equal(isPrivate(value), false, JSON.stringify(value));
});

test('credentials without a token shape are found too: headers, a URL with a password, a webhook, a named secret, also as a field or a name and value row', () => {
  const fake = `Q${'x7'.repeat(9)}`;
  for (const text of [`Authorization: Bearer ${fake}`, `curl -H "x-api-key: ${fake}"`, `postgres://app:${fake}@db/x`, `DB_PASSWORD=${fake}`, `{"client_secret": "${fake}"}`, `https://hooks.slack.com/services/T0/B0/${fake}`,
    `aws_secret_access_key = ${fake}${fake}aB1/`, `run --password ${fake}`]) assert.equal(isPrivate(group(0, [{ ...row(0), out: text }])), true, text);
  assert.equal(isPrivate({ k: 'tools', rows: [{ body: { t: 'kv', rows: [{ k: 'password', v: fake }] } }] }), true);
  assert.equal(isPrivate({ input: { api_key: fake } }), true);
  for (const text of ['max_tokens: 4096', 'used tokens: 12000 of 200000', 'the password field is empty', 'basic idea', 'see hooks.slack.com for more']) assert.equal(isPrivate(reply(0, text)), false, text);
});

test('every class of the redactor is a credential or is named here as none, so a new one is decided on', () => {
  const none = ['plain-text', 'base64-run', 'remote', 'email', 'number', 'identifier', 'ipv4', 'ipv6', 'project-dir', 'own-home', 'own-host', 'own-user', 'any-home', 'abs-path', 'private-path', 'long-run'];
  assert.deepEqual(CLASSES.filter((each) => !each.credential).map((each) => each.id), none);
});

test('the forms in which commands, settings and people write a secret are found', () => {
  const fake = `Q${'x7'.repeat(5)}`;
  for (const text of [`define('AUTH_SALT', '${fake}');`, `<adminPassword>${fake}</adminPassword>`, `requirepass ${fake}`, `redis-cli -h db AUTH ${fake}`, `mosquitto_pub -h x -P ${fake}`, `vault login ${fake}`, `net use z: \\\\srv\\s /user:me ${fake}`,
    `root:${fake}@tcp(db:3306)/x`, `CREATE USER a IDENTIFIED BY '${fake}'`, `curl -u me:${fake} x`, `az login -u me -p ${fake}`, `gpg --passphrase ${fake}`, `echo ${fake} | sudo -S ls`,
    `machine h login me password ${fake}`, `redis-cli -a ${fake}`, `unzip -P ${fake} a.zip`, `mysql -p${fake}`, `https://x.test/cb?code=${fake}`, `secrets:\n  - ${fake}`,
    `the password is ${fake}`, `| password | ${fake} |`, `password:\n  ${fake}`, `sshpass -p ${fake} ssh h`, `sessionid=${fake}`,
    `ghp_\n${fake}`]) assert.equal(isPrivate(group(0, [{ ...row(0), out: text }])), true, text);
  for (const text of ['npm test -- -p 4', 'git push -u origin main', 'the token expires soon', 'mkdir -p src/core', 'unzip a.zip', 'net use', 'ghp_ is the prefix']) assert.equal(isPrivate(group(0, [{ ...row(0), out: text }])), false, text);
});

test('sign-in files by their folder or ending; a field named key in code is none', () => {
  const ran = (cmd) => isPrivate(group(0, [{ ...row(0), cmd }]));
  for (const cmd of ['cat ~/.aws/credentials', 'type C:\\Users\\me\\.aws\\credentials', 'cat ~/.kube/config', 'cat ~/.docker/config.json', 'cat server.key', 'openssl rsa -in ./tls/site.example.key -out x', 'cat .envrc', 'cat ~/.pypirc', 'cat ~/.config/gh/hosts.yml', 'cat creds.md']) assert.equal(ran(cmd), true, cmd);
  for (const cmd of ["if (event.key === 'Enter') {", 'const { a } = pick(item.key, 1)', 'rows.map((r) => r.key)', 'cat src/config.json', 'kubectl config view', 'vim key.js', 'a.key.b', 'map.key(3)']) assert.equal(ran(cmd), false, cmd);
});

test('no text makes the look slow: 200,000 characters of every kind that could', () => {
  const size = 200000;
  for (const unit of ['\\', '\\\\n', 'eyJaaaa', '-eyJaaaa', 'eyJaaaa.', '-----BEGIN KEY', 'SG.', 'sk-aaaa ', '\u001b]', '\u001b[0', ' ', 'ghp_ aaa1 ', '.env.example ', 'a://', 'token', 'token-', 'token: 1 ', 'secret\\', 'cookie', 'cookie:\n ', 'bearer ', 'a.', 'a-', 'x.key', 'a.key,', 'key ', '--token', '-u a', 'gh/', 'define(', '<password ', '<a', 'AUTH ', 'redis-cli ', 'mosquitto_pub ', 'vault login -a ', 'az login ', 'htpasswd -b ', 'ldapsearch ', '-U a', 'echo ', 'machine ', 'zip ', '-p1', 'password\\n', 'key=\\n ', 'key:\\n\\t', 'secrets:\\n-', 'a:1:', 'a:*:a:', 'docker login ', 'name="password" ', 'value="', 'gh', 'ghp_ ', 'ghp_ a1 ', 'sk-ant- ', 'eyJaaaa. ', 'a@', 'a/', ':', '|', 'pin', 'password is ', '-----BEGIN SSH2 ', 'A_', '_TOKEN ']) {
    for (const tail of ['', '9']) {
      const text = unit.repeat(size / unit.length) + tail;
      const started = performance.now();
      isPrivate({ k: 'tools', rows: [{ out: text }] });
      const ms = performance.now() - started;
      assert.ok(ms < 1500, `${JSON.stringify(unit)}: ${Math.round(ms)} ms`);
    }
  }
});

test('a sign-in file counts below an item of calls only, however deep it is named', () => {
  assert.equal(isPrivate({ k: 'tools', rows: [{ a: { b: ['\n.env\n'] } }] }), true);
  assert.equal(isPrivate({ k: 'assistant', md: 'as "k":"tools" with .env' }), false, 'the words of a reply make it no call');
});

test('the name of a copy shows neither machine nor session, tells hosts apart, and starts alike for one host', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const other = '22222222-2222-4222-8222-222222222222';
  const here = ['pc', 'me', '/home/me/.claude'];
  const there = ['laptop', 'me', '/home/me/.claude'];
  assert.match(chatKey(here, id), /^[\w-]{24}$/);
  assert.equal(chatKey(here, id), chatKey([...here], id));
  assert.notEqual(chatKey(here, id), chatKey(there, id));
  assert.notEqual(chatKey(here, id), chatKey(here, other));
  assert.equal(chatKey(here, id).slice(0, 8), chatKey(here, other).slice(0, 8));
  assert.notEqual(chatKey(here, id).slice(0, 8), chatKey(there, id).slice(0, 8));
});
