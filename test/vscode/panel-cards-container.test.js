'use strict';
// The cards inside the chat panel container: the page carries the card region and scripts, the router has every card handler, a request
// reaches the page of the right tab, an answer from the page reaches the spool, and closing a tab leaves the terminal dialog standing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup, NO_APPROVAL_HOOK } = require('../core/helpers');
const hook = require('../../src/core/hook-protocol');
const spoolAuth = require('../../src/core/spool-auth');
const { setup, sid, KEYS } = require('./panel-fixture');

/** A test of the approval hook's cards: skipped on Windows, where Familiar builds no hook. */
const hookTest = (name, fn) => test(name, { skip: NO_APPROVAL_HOOK }, fn);

test.after(cleanup);

const request = (paths, id, toolName, toolInput, session = sid(1)) => fs.writeFileSync(paths.req(id), JSON.stringify({ session_id: session, cwd: path.resolve('work-docs'), tool_name: toolName, tool_input: toolInput }), { mode: 0o600 });
const cardId = () => `${Date.now() - 1000}${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}-${process.pid}`;

test('the page has the card region and loads the card scripts after the panel script, and the router handles every card message', async () => {
  const t = setup();
  try {
    await t.panels.open({ sessionId: sid(1), name: 'Docs', cwd: path.resolve('work-docs') });
    const html = t.all[0].webview.html;
    assert.match(html, /id="crd"/);
    const scripts = [...html.matchAll(/<script\b[^>]*src="[^"]*\/([^/"]+)"/g)].map((m) => m[1]);
    assert.equal(scripts[0], 'panel.js', 'the panel script is first: it owns the one VS Code api');
    assert.ok(scripts.indexOf('card-logic.js') > 0 && scripts.indexOf('cards.js') === scripts.indexOf('card-logic.js') + 1, 'the cards\' rules load right before the cards\' script');
    assert.ok(html.indexOf('id="crd"') < html.indexOf('id="composer-region"'), 'the card region is above the composer');
    assert.match(html, /cards\.css/);
    assert.deepEqual(t.panels.router.unhandled(), [], 'no message type without a handler');
  } finally {
    t.cleanup();
  }
});

hookTest('a session started with the settings gets cards in its own tab only; an answer from the page is written and signed; closing the tab cancels nothing', async () => {
  const t = setup();
  try {
    await t.panels.cards.ready;
    const { spoolDir } = await t.panels.cards.sessionSettings(sid(1));
    const panel = await t.open(1);
    await waitFor(() => panel.got('card.init').length, 'the card init');
    assert.equal(panel.got('card.init')[0].notice, 'none');
    const other = await t.open(2);
    await waitFor(() => other.got('card.init').length, 'the card init of the other tab');
    assert.equal(other.got('card.approvals')[0].state, 'off', 'a session started elsewhere is not watched, and the button says so');
    assert.equal(panel.got('card.approvals')[0].state, 'watching');

    const paths = hook.spoolPaths(spoolDir);
    const id = cardId();
    request(paths, id, 'Bash', { command: 'rm -rf build' });
    await t.panels.cards.spool.scan();
    await waitFor(() => panel.got('card.upsert').length, 'the card');
    assert.equal(panel.got('card.upsert')[0].card.input, 'rm -rf build');
    assert.equal(other.got('card.upsert').length, 0, 'the other tab never sees it');

    panel.send({ v: 1, type: 'card.answer', id, choice: 'once' });
    await waitFor(() => fs.existsSync(paths.dec(id)), 'the decision file');
    const signed = spoolAuth.decodeDecisionFile(fs.readFileSync(paths.dec(id), 'utf8'));
    assert.ok(spoolAuth.verify(KEYS.publicKey, id, spoolAuth.digestOf(fs.readFileSync(paths.req(id))), signed.text, signed.signature), 'the decision is signed by the host for the request bytes');
    assert.deepEqual(JSON.parse(signed.text).hookSpecificOutput.decision, { behavior: 'allow' });
    await waitFor(() => panel.got('card.upsert').some((m) => m.card.state === 'sending'), 'the Sending state');

    const second = cardId();
    request(paths, second, 'Bash', { command: 'ls' });
    await t.panels.cards.spool.scan();
    panel.dispose();
    assert.equal(fs.existsSync(paths.cancel(second)), false, 'closing the tab cancels nothing: the hook keeps waiting for a tab of the session');
    assert.ok(t.panels.cards.unclaimed.has(second), 'and the request is kept for the tab that opens next');
    assert.ok(Number(fs.readFileSync(path.join(spoolDir, 'lease', `w${process.pid}`), 'utf8')) > Date.now() / 1000, 'the window still listens');
  } finally {
    t.cleanup();
  }
});

hookTest('a hidden tab keeps its cards on the host and the page gets them again when it comes back', async () => {
  const t = setup();
  try {
    await t.panels.cards.ready;
    const { spoolDir } = await t.panels.cards.sessionSettings(sid(1));
    const panel = await t.open(1);
    const paths = hook.spoolPaths(spoolDir);
    const id = cardId();
    request(paths, id, 'Bash', { command: 'ls' });
    await t.panels.cards.spool.scan();
    await waitFor(() => panel.got('card.upsert').length, 'the card');
    panel.hide();
    panel.webview.posted.length = 0;
    panel.show();
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('card.upsert').length, 'the card again');
    assert.deepEqual(panel.got().map((m) => m.type).filter((x) => x.startsWith('card.')), ['card.init', 'card.approvals', 'card.upsert']);
    assert.equal(panel.got('card.approvals')[0].state, 'pending', 'a tab that comes back learns that a request waits, from the same source as its cards');
    assert.equal(panel.got('card.upsert')[0].card.id, id);
  } finally {
    t.cleanup();
  }
});

hookTest('disposing the container stops the spools and removes the leases', async () => {
  const t = setup();
  await t.panels.cards.ready;
    const { spoolDir } = await t.panels.cards.sessionSettings(sid(1));
  await t.open(1);
  const lease = path.join(spoolDir, 'lease', `w${process.pid}`);
  assert.ok(Number(fs.readFileSync(lease, 'utf8')) > Date.now() / 1000);
  await t.panels.cards.dispose();
  t.cleanup();
  assert.ok(Number(fs.readFileSync(lease, 'utf8')) <= Date.now() / 1000, 'the lease ends when the container is disposed');
});
