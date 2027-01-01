'use strict';
// The account and the plan limits: `claude auth status` and `/usage` read from a fake runner and a fake process (no CLI, no real ~/.claude).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough, Writable } = require('stream');
const account = require('../../src/core/account-status');
const usage = require('../../src/core/plan-usage');
const view = require('../../src/core/usage-view');
const { whenText } = require('../../src/core/when-text');
const source = require('../../src/core/login-source');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'account');
const shapes = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'status-shapes.json'), 'utf8'));
const REPORT = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'usage-report.json'), 'utf8')).usage_report;
const CLAUDE = path.resolve('fake-bin', 'claude');
const parsed = (name) => account.parseStatus(shapes[name].json, shapes[name].text);

// ---------- who is signed in ----------

test('every recorded auth status shape says how it signs in; a gateway address keeps only its host', () => {
  const how = Object.fromEntries(Object.keys(shapes).filter((k) => k !== 'note').map((k) => [k, parsed(k).how]));
  assert.deepEqual(how, { claude: 'claude', gateway: 'token', token: 'token', longToken: 'longToken', apiKey: 'apiKey', helper: 'helper', bedrock: 'cloud', signedOut: 'none' });
  const gateway = parsed('gateway');
  assert.equal(gateway.host, 'gw.example.test:8443');
  assert.ok(!JSON.stringify(gateway).includes('not-a-real-secret'), 'no user, path or query of the address');
  const claude = parsed('claude');
  assert.deepEqual([claude.email, claude.organization, claude.plan, claude.loginEndsAt], ['person@example.test', 'Example Org', 'team', Date.parse('2027-01-29T09:48:55.400Z')]);
  assert.equal(parsed('bedrock').cloud, 'Amazon Bedrock');
});

test('unknown and missing fields are read defensively, and an answer that names no sign-in is refused', () => {
  assert.equal(account.parseStatus({ loggedIn: true, authMethod: 'something_new', extra: { deep: 1 } }, '').how, 'other');
  const bare = account.parseStatus({ loggedIn: true, authMethod: 'claude.ai' });
  assert.deepEqual([bare.email, bare.organization, bare.plan, bare.host, bare.loginEndsAt], ['', '', '', '', null]);
  assert.equal(account.parseStatus({ loggedIn: true, authMethod: 'oauth_token' }, 'Anthropic base URL: not a url\n').host, '');
  for (const junk of [undefined, null, 'x', {}, [1]]) assert.equal(account.parseStatus(junk), undefined);
});

test('a login name is equal for the same login and differs with the account, the source and the gateway', () => {
  const a = parsed('claude');
  assert.equal(account.loginKey(a), account.loginKey({ ...a, loginEndsAt: 1, plan: 'max' }));
  for (const other of [{ ...a, email: 'second@example.test' }, { ...a, how: 'apiKey' }, parsed('gateway'), parsed('token')]) assert.notEqual(account.loginKey(a), account.loginKey(other));
  assert.ok(!account.loginKey(a).includes('person'));
});

test('readAccount asks both forms with user settings only, accepts the exit of a signed-out CLI, and rejects when there is no answer', async () => {
  const calls = [];
  const run = async (file, args, options) => {
    calls.push([file, args.join(' '), options.cwd, options.env.MARK]);
    const text = args.includes('--text');
    throw Object.assign(new Error('exit 1'), { code: 1, stdout: text ? shapes.signedOut.text : JSON.stringify(shapes.signedOut.json) });
  };
  const found = await account.readAccount({ claudePath: CLAUDE, cwd: '/private', env: { MARK: 'now' }, run });
  assert.equal(found.how, 'none');
  assert.deepEqual(calls.map((c) => c[1]), ['--setting-sources user auth status', '--setting-sources user auth status --text']);
  assert.ok(calls.every((c) => c[0] === CLAUDE && c[2] === '/private' && c[3] === 'now'));
  await assert.rejects(account.readAccount({ claudePath: CLAUDE, cwd: '/p', env: {}, run: async () => 'not json' }), { code: 'ENOACCOUNT' });
  await assert.rejects(account.readAccount({ claudePath: CLAUDE, cwd: '/p', env: {}, run: async () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); } }), { code: 'ENOENT' });
});

// ---------- the report ----------

test('the recorded report keeps the server\'s rows in order; a kind this version does not know is named readably; a percent over 100 stays', () => {
  const found = usage.normalizeReport(REPORT);
  assert.deepEqual(found.limits.map((l) => [view.limitName(l), l.percent, l.active]), [['5-hour limit', 0, false], ['Weekly limit', 17, true], ['Weekly limit · Fable', 0, false]]);
  const odd = usage.normalizeReport({ rate_limits: { limits: [
    { kind: 'monthly_all_models', percent: 133.6, resets_at: null, severity: 'critical' },
    { kind: 'weekly_scoped', percent: 5, scope: { surface: { display_name: 'Web' } } },
    { kind: 'weekly_scoped', percent: 6, scope: {} },
    { kind: 'x', percent: 'NaN' }, { percent: 4 }, null, 'row', { kind: 'session', percent: -1 },
  ] } });
  assert.deepEqual(odd.limits.map((l) => view.limitName(l)), ['Monthly all models', 'Weekly limit · Web', 'Weekly limit']);
  const rows = view.limitRows({ limits: odd.limits, extra: null }, 0);
  assert.deepEqual([rows[0].value, rows[0].meter, rows[0].hint], ['134%', { used: 133.6, limit: 100, level: 'error' }, undefined]);
});

test('no rows to read is no report; an empty list of meters is one', () => {
  for (const report of [undefined, null, {}, { rate_limits: null }, { rate_limits: { limits: null } }]) assert.equal(usage.normalizeReport(report), undefined);
  assert.deepEqual(usage.normalizeReport({ rate_limits: { limits: [] } }), { limits: [], extra: null });
});

test('extra usage is shown when there is any, in the currency\'s own units', () => {
  const extra = (o) => view.extraRow({ enabled: true, used: 320, limit: 2000, percent: 16, currency: 'USD', ...o });
  assert.deepEqual([extra({}).value, extra({}).meter], ['$3.20 of $20.00', { used: 320, limit: 2000 }]);
  assert.equal(extra({ limit: null }).value, '$3.20', 'no cap is not shown as unlimited');
  assert.equal(extra({ enabled: false }).hint, 'Not available for requests now');
  assert.equal(extra({ used: 500, currency: 'JPY', limit: 1000 }).value, '¥500 of ¥1,000');
  assert.equal(view.extraRow({ enabled: false, used: null, limit: null, currency: 'USD' }), undefined);
  assert.equal(view.extraRow(null), undefined);
});

test('a time is written in the zone of who runs it, with its day; a week away gets the date', () => {
  const zone = process.env.TZ;
  const now = Date.parse('2027-01-01T05:00:00Z');
  try {
    process.env.TZ = 'Asia/Jakarta';
    assert.equal(whenText(Date.parse('2027-01-04T06:00:00Z'), { now }), 'Mon 13:00');
    assert.equal(whenText(Date.parse('2027-01-01T04:00:00Z'), { now }), 'Fri 11:00');
    assert.equal(whenText(Date.parse('2027-01-20T06:00:00Z'), { now }), 'Wed 20 Jan 13:00');
    assert.equal(whenText(Date.parse('2027-01-29T09:48:55Z'), { now, day: true }), '29 Jan 2027');
    process.env.TZ = 'America/Los_Angeles';
    assert.equal(whenText(Date.parse('2027-01-04T06:00:00Z'), { now }), 'Sun 22:00');
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test('a row carries the moment, not its words: a reset ahead, one in the past, and none', () => {
  const now = Date.parse('2027-01-01T05:00:00Z');
  const later = Date.parse('2027-01-04T06:00:00Z');
  assert.deepEqual(view.resetFacts(later, now), { hint: 'Resets {when}', when: later });
  assert.deepEqual(view.resetFacts(now - 1, now), { hint: 'Was due to reset {when}', when: now - 1 });
  assert.deepEqual(view.resetFacts(null, now), {});
});

test('the menu figure names the window of the active row, and is empty without one', () => {
  const figure = (kind, scope = '') => view.figureText({ kind, percent: 16.8, scope });
  assert.deepEqual([figure('weekly_all'), figure('session'), figure('weekly_scoped', 'Fable'), figure('other_kind'), view.figureText(undefined)],
    ['17% of the week', '17% of 5 hours', '17% of the Fable week', '17% used', '']);
});

test('why a login has no plan limits', () => {
  const why = (name, version = '2.1.357') => usage.noLimitsReason(parsed(name), version);
  assert.deepEqual(['claude', 'gateway', 'token', 'longToken', 'apiKey', 'helper', 'bedrock', 'signedOut'].map((n) => why(n)),
    ['', 'gateway', 'token', 'longToken', 'apiKey', 'helper', 'cloud', 'signedOut']);
  assert.equal(why('claude', '2.1.272'), 'old');
  assert.equal(why('claude', undefined), '', 'an unknown version is asked: the command list still guards the question');
  assert.equal(view.whyText('gateway', parsed('gateway')), 'Plan limits come with a subscription login. This session uses a gateway token');
  assert.equal(view.whyText('cloud', parsed('bedrock')), 'Plan limits come with a subscription login. This session uses Amazon Bedrock');
});

test('the account rows leave out what the CLI did not say, and say how a gateway signs in', () => {
  const rows = (name, now) => view.accountRows(parsed(name), now).map((r) => [r.label, r.value]);
  assert.deepEqual(rows('claude', Date.parse('2027-01-01T00:00:00Z')), [['Signed in as', 'person@example.test'], ['Organization', 'Example Org'], ['Plan', 'Team'], ['Signs in with', 'Subscription login'], ['Login ends', '{when}']]);
  assert.equal(view.accountRows(parsed('claude')).at(-1).when, Date.parse('2027-01-29T09:48:55.400Z'));
  assert.deepEqual(rows('gateway'), [['Signs in with', 'Gateway token · gw.example.test:8443']]);
  assert.deepEqual(rows('signedOut'), [['Signs in with', 'Not signed in']]);
  assert.equal(rows('claude', Date.parse('2027-03-01T00:00:00Z'))[4][1], '{when} (ended)');
});

// ---------- the question to the CLI ----------

/** A fake headless CLI: answers each stdin line with `answer(line, send, child)`. */
function fakeCli(answer) {
  const seen = { lines: [], killed: [], spawns: [] };
  const spawner = (file, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    const send = (message) => child.stdout.write(`${JSON.stringify(message)}\n`);
    child.stdin = new Writable({ write(chunk, encoding, done) { for (const line of String(chunk).split('\n').filter(Boolean)) { const message = JSON.parse(line); seen.lines.push(message); setImmediate(() => answer(message, send, child)); } done(); } });
    child.kill = (signal) => { seen.killed.push(signal); };
    seen.child = child;
    seen.spawns.push({ file, args, env: options.env, cwd: options.cwd });
    return child;
  };
  return { spawner, seen };
}
const init = (commands) => ({ type: 'control_response', response: { request_id: 'init', subtype: 'success', response: { commands: commands.map((name) => ({ name })) } } });
const answers = (commands, report) => (message, send) => {
  if (message.type === 'control_request') send(init(commands));
  else {
    send({ type: 'assistant', message: { content: [] }, ...(report ? { usage_report: report } : {}) });
    send({ type: 'result', subtype: 'success' });
  }
};
const probe = (spawner, more = {}) => {
  const home = tempDir('test-usage-');
  return usage.probeUsage({ claudePath: CLAUDE, cwd: path.join(home, 'cli-account'), env: { MARK: '1' }, spawner, home, ...more });
};

test('the question is an inert process: initialize, then /usage only when the command is listed', async () => {
  const cli = fakeCli(answers(['help', 'usage'], REPORT));
  const found = await probe(cli.spawner);
  assert.equal(found.report.limits.length, 3);
  assert.deepEqual(cli.seen.lines.map((l) => (l.type === 'user' ? l.message.content : l.request.subtype)), ['initialize', '/usage']);
  const [spawned] = cli.seen.spawns;
  for (const flag of ['--safe-mode', '--no-session-persistence', '--strict-mcp-config']) assert.ok(spawned.args.includes(flag), flag);
  assert.equal(spawned.env.MARK, '1');
  assert.deepEqual(cli.seen.killed, ['SIGTERM']);
});

test('a CLI that does not list /usage is never sent the words: no model turn', async () => {
  const cli = fakeCli(answers(['help'], REPORT));
  assert.deepEqual(await probe(cli.spawner), { old: true });
  assert.equal(cli.seen.lines.length, 1);
});

test('an answer without a report, a call that hangs, one that ends early and a stop', async () => {
  assert.deepEqual(await probe(fakeCli(answers(['usage'])).spawner), { report: undefined });
  const hanging = fakeCli(() => undefined);
  await assert.rejects(probe(hanging.spawner, { timeoutMs: 30 }), { code: 'ETIMEOUT' });
  assert.deepEqual(hanging.seen.killed, ['SIGTERM'], 'a hung process is stopped');
  await assert.rejects(probe(fakeCli((message, send, child) => child.emit('close', 1)).spawner), { code: 'EEND' });
  const controller = new AbortController();
  const stopped = fakeCli(() => controller.abort());
  await assert.rejects(probe(stopped.spawner, { signal: controller.signal }), { code: 'EABORT' });
  await assert.rejects(usage.probeUsage({ claudePath: 'claude', cwd: '/x', env: {} }), { code: 'EPROGRAM' });
});

// ---------- the service ----------

function service({ probeWith, accounts = ['claude'], clock = { t: 1000000 }, stamp = async () => 'one', lock, cliVersion = () => '2.1.357' } = {}) {
  const dir = tempDir('test-usage-service-');
  const calls = { probe: 0, account: 0 };
  let n = 0;
  const made = new usage.PlanUsage({
    claudePath: () => CLAUDE, dir: path.join(dir, 'cli-account'), file: path.join(dir, 'plan-usage.json'), configDir: dir, cliVersion, clock: () => clock.t, stamp,
    account: async () => { calls.account += 1; return parsed(accounts[Math.min(n++, accounts.length - 1)]); },
    prepare: async (folder) => folder,
    probe: async () => { calls.probe += 1; return probeWith ? probeWith(calls.probe) : { report: usage.normalizeReport(REPORT) }; },
    ...(lock ? { lock } : {}),
  });
  return { made, calls, clock, dir };
}
const ask = async (made) => made.refresh(await made.account());

test('one question at a time, and at most one a minute', async () => {
  const { made, calls, clock } = service();
  const who = await made.account();
  await Promise.all([made.refresh(who), made.refresh(who), made.refresh(who)]);
  assert.equal(calls.probe, 1);
  clock.t += usage.MIN_INTERVAL_MS - 1;
  await made.refresh(who);
  assert.equal(calls.probe, 1);
  clock.t += 1;
  await made.refresh(who);
  assert.equal(calls.probe, 2);
  assert.equal(made.active().kind, 'weekly_all');
});

test('a login without plan limits asks nothing', async () => {
  for (const name of ['gateway', 'apiKey', 'bedrock', 'signedOut']) {
    const { made, calls } = service({ accounts: [name] });
    const found = await ask(made);
    assert.deepEqual([found.none, calls.probe], [true, 0], name);
  }
});

test('a failed question says why, keeps the last answer and is not repeated at once', async () => {
  const fail = (code) => () => { throw Object.assign(new Error('x'), { code }); };
  const { made, calls, clock } = service({ probeWith: (n) => (n === 1 ? { report: usage.normalizeReport(REPORT) } : fail('ETIMEOUT')()) });
  await ask(made);
  clock.t += usage.MIN_INTERVAL_MS;
  assert.deepEqual(await ask(made), { why: 'timeout' });
  assert.equal(made.cached().limits.length, 3);
  assert.deepEqual(await ask(made), { why: 'timeout' });
  assert.equal(calls.probe, 2);
  assert.deepEqual(await ask(service({ probeWith: () => ({ report: undefined }) }).made), { why: 'server' });
  assert.deepEqual(await ask(service({ probeWith: () => ({ old: true }) }).made), { why: 'old' });
  assert.deepEqual(await ask(service({ probeWith: fail('ENOENT') }).made), { why: 'failed' });
});

test('the stored answer carries no name, is read by another window, and is dropped when the login on disk differs', async () => {
  const first = service();
  await ask(first.made);
  const file = path.join(first.dir, 'plan-usage.json');
  const stored = fs.readFileSync(file, 'utf8');
  assert.ok(!/person|example|Org/i.test(stored), stored);
  assert.deepEqual(Object.keys(JSON.parse(stored)), ['v', 'stamp', 'owner', 'takenAt', 'limits', 'extra']);
  const other = new usage.PlanUsage({ file, configDir: first.dir, stamp: async () => 'one' });
  await other.load();
  assert.equal(other.active(), undefined, 'not shown before the login is named');
  await other.ownerOf(parsed('claude')).then((owner) => { other.owner = owner; });
  assert.equal(other.active().percent, 17);
  const changed = new usage.PlanUsage({ file, configDir: first.dir, stamp: async () => 'two' });
  await changed.load();
  assert.equal(changed.cached(), undefined);
  fs.writeFileSync(file, '{"v":1,');
  const broken = new usage.PlanUsage({ file, configDir: first.dir, stamp: async () => 'one' });
  await broken.load();
  assert.equal(broken.cached(), undefined);
});

test('another account drops the limits of the one before; a change while the CLI answers is not adopted', async () => {
  // Named twice while the first answer is asked (before and after the report), then another login.
  const { made, clock } = service({ accounts: ['claude', 'claude', 'gateway'] });
  await ask(made);
  assert.ok(made.cached());
  let told = 0;
  made.onChange(() => { told += 1; });
  await made.account();
  assert.deepEqual([made.cached(), told], [undefined, 1]);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const slow = service({ probeWith: async () => { await held; return { report: usage.normalizeReport(REPORT) }; } });
  const pending = ask(slow.made);
  await new Promise((resolve) => setImmediate(resolve));
  while (!slow.calls.probe) await new Promise((resolve) => setImmediate(resolve));
  await slow.made.reset();
  release();
  assert.deepEqual(await pending, { why: 'changed' });
  assert.equal(slow.made.cached(), undefined);
  assert.equal(clock.t, 1000000);
});

// ---------- another login's figures (review, 2027-01-01) ----------

/** A window on the stored files of `dir`: signed in as `who`, its `/usage` answering `answer()`. */
function windowOn(dir, who, { answer = () => ({ report: usage.normalizeReport(REPORT) }), clock = { t: 1000000 }, lock = async () => async () => undefined } = {}) {
  return new usage.PlanUsage({
    claudePath: () => CLAUDE, dir: path.join(dir, 'cli-account'), file: path.join(dir, 'plan-usage.json'), configDir: dir, cliVersion: () => '2.1.357', clock: () => clock.t,
    stamp: async () => '0|', lock, prepare: async (folder) => folder, account: async () => who, probe: async () => answer(),
  });
}
const timeout = () => { throw Object.assign(new Error('x'), { code: 'ETIMEOUT' }); };

test('with unchanged files, a gateway window never shows the subscription\'s figures, and drops them', async () => {
  const dir = tempDir('test-usage-logins-');
  await ask(windowOn(dir, parsed('claude')));
  const gateway = windowOn(dir, parsed('gateway'), { answer: () => { throw new Error('must not ask'); } });
  await gateway.load();
  assert.equal(gateway.active(), undefined);
  assert.equal((await ask(gateway)).none, true);
  await gateway.load();
  assert.deepEqual([gateway.cached(), gateway.active(), fs.existsSync(path.join(dir, 'plan-usage.json'))], [undefined, undefined, false]);
});

test('with unchanged files, another account never gets the figures of the first, also when its own question times out', async () => {
  const dir = tempDir('test-usage-logins-');
  const first = parsed('claude');
  await ask(windowOn(dir, first));
  const other = windowOn(dir, { ...first, email: 'second@example.test' }, { answer: timeout, clock: { t: 1000000 + 2 * usage.MIN_INTERVAL_MS } });
  await other.load();
  assert.deepEqual(await ask(other), { why: 'timeout' });
  assert.deepEqual([other.cached(), other.active()], [undefined, undefined]);
  const stored = fs.readdirSync(dir).filter((n) => n.startsWith('plan-usage')).map((n) => fs.readFileSync(path.join(dir, n), 'latin1')).join('');
  assert.ok(!/person|second|example/i.test(stored), 'no name on disk');
});

test('the same login in a new window shows its figures once the CLI named it, asked once for the menu', async () => {
  const dir = tempDir('test-usage-logins-');
  await ask(windowOn(dir, parsed('claude')));
  const again = windowOn(dir, parsed('claude'));
  let told = 0;
  again.onChange(() => { told += 1; });
  await again.load();
  assert.equal(again.figure(), undefined);
  assert.equal(again.figure(), undefined);
  await again.account();
  assert.equal(again.figure().percent, 17);
  assert.ok(told >= 2, 'the menu is told when the figure may show');
});

test('a failed question is not repeated at once by another window either; busy is said also with old figures', async () => {
  const dir = tempDir('test-usage-logins-');
  const clock = { t: 1000000 };
  await ask(windowOn(dir, parsed('claude'), { clock }));
  clock.t += usage.MIN_INTERVAL_MS;
  assert.deepEqual(await ask(windowOn(dir, parsed('claude'), { clock, answer: timeout })), { why: 'timeout' });
  assert.deepEqual(await ask(windowOn(dir, parsed('claude'), { clock, answer: () => { throw new Error('must not ask'); } })), { why: 'timeout' });
  clock.t += usage.MIN_INTERVAL_MS;
  const busy = windowOn(dir, parsed('claude'), { clock, lock: async () => undefined });
  assert.deepEqual(await ask(busy), { why: 'busy' });
  assert.equal(busy.cached().limits.length, 3);
});

test('auth status is asked only of a CLI known to have it; an older one would take the words as a prompt', async () => {
  // A version not known yet is not called old: the view says the question failed, never "update the CLI".
  for (const [version, code] of [[undefined, 'EVERSION'], ['2.1.40', 'EOLD']]) {
    const { made, calls } = service({ cliVersion: () => version });
    await assert.rejects(made.account(), { code });
    assert.equal(calls.account, 0, String(version));
  }
});

test('the scratch folder is emptied before a question, and a process that ignores SIGTERM is killed', async () => {
  const home = tempDir('test-usage-');
  const cwd = path.join(home, 'cli-account');
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true, mode: 0o700 });
  fs.chmodSync(cwd, 0o700);
  const cli = fakeCli(answers(['usage'], REPORT));
  await usage.probeUsage({ claudePath: CLAUDE, cwd, env: {}, spawner: cli.spawner, home });
  assert.deepEqual(fs.readdirSync(cwd), []);
  await new Promise((resolve) => setTimeout(resolve, 2200));
  assert.deepEqual(cli.seen.killed, ['SIGTERM', 'SIGKILL']);
});

test('a report is kept when the CLI still names the same login, and dropped when it names another, whatever the files say', async () => {
  // A token refresh rewrites the stored login: the files changed, the login did not.
  let time = 0;
  const refreshed = service({ stamp: async () => `${time}|`, probeWith: () => { time += 1; return { report: usage.normalizeReport(REPORT) }; } });
  assert.deepEqual(await ask(refreshed.made), { why: '' });
  assert.equal(refreshed.made.cached().limits.length, 3);
  await refreshed.made.load();
  assert.equal(refreshed.made.cached().limits.length, 3, 'stored with the stamp of now');
  // The Keychain of macOS has no file time: the files are the same, the login is not.
  const swapped = service({ accounts: ['claude', 'gateway'] });
  assert.deepEqual(await ask(swapped.made), { why: 'changed' });
  assert.deepEqual([swapped.made.cached(), swapped.calls.account], [undefined, 2]);
  assert.ok(!fs.existsSync(path.join(swapped.dir, 'plan-usage.json')));
  assert.ok(!fs.existsSync(path.join(swapped.dir, 'plan-usage.json.failed')), 'no failure of the question');
});

test('a question stopped by a closing window is not stored as a failure: another window asks at once', async () => {
  const dir = tempDir('test-usage-closing-');
  let stop;
  const asked = new Promise((resolve) => { stop = resolve; });
  const closing = windowOn(dir, parsed('claude'), { answer: () => { stop(); return new Promise((resolve, reject) => { closing.stopping.signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { code: 'EABORT' }))); }); } });
  const pending = ask(closing);
  await asked;
  closing.dispose();
  await pending;
  assert.ok(!fs.existsSync(path.join(dir, 'plan-usage.json.failed')));
  assert.deepEqual(await ask(windowOn(dir, parsed('claude'))), { why: '' });
});

test('while another window holds the lock nothing is asked', async () => {
  const { made, calls } = service({ lock: async () => undefined });
  assert.deepEqual(await ask(made), { why: 'busy' });
  assert.equal(calls.probe, 0);
});

// ---------- what is on disk ----------

test('the login stamp holds the time of the stored login and the NAMES of the credential variables, never a value', async () => {
  const dir = tempDir('test-login-source-');
  assert.equal(await source.loginStamp(dir), '0|');
  fs.writeFileSync(path.join(dir, source.CREDENTIALS_FILE), 'never read');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://gw.example.test', ANTHROPIC_AUTH_TOKEN: 'fake-value', OTHER: '1' } }));
  const stamp = await source.loginStamp(dir);
  assert.match(stamp, /^\d+\|ANTHROPIC_AUTH_TOKEN,ANTHROPIC_BASE_URL$/);
  assert.ok(!stamp.includes('fake-value'));
  fs.writeFileSync(path.join(dir, 'settings.json'), '{ broken');
  assert.match(await source.loginStamp(dir), /^\d+\|$/);
});

test('a question asked from now does not join one under way, and every answer is told', async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const names = ['claude', 'gateway'];
  let n = 0;
  const made = new usage.PlanUsage({
    claudePath: () => CLAUDE, dir: 'd', file: path.join(tempDir('test-usage-fresh-'), 'plan-usage.json'), configDir: 'c', cliVersion: () => '2.1.357', prepare: async (folder) => folder,
    account: async () => { const name = names[n++]; if (name === 'claude') await held; return parsed(name); },
  });
  const heard = [];
  made.onAccount((who) => heard.push(who.how));
  const before = made.account();
  const fresh = made.freshAccount();
  release();
  assert.deepEqual([(await before).how, (await fresh).how, heard], ['claude', 'token', ['claude', 'token']]);
});
