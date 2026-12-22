'use strict';
// The cards inside the chat panel container: the page carries the card region and scripts, the router has every card handler, a request
// reaches the page of the right tab, an answer from the page reaches the spool, and closing a tab leaves the terminal dialog standing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const hook = require('../../src/core/hook-protocol');
const { setup, sid } = require('./panel-fixture');

test.after(cleanup);

const request = (paths, id, toolName, toolInput, session = sid(1)) => fs.writeFileSync(paths.req(id), JSON.stringify({ session_id: session, cwd: path.resolve('work-docs'), tool_name: toolName, tool_input: toolInput }));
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

test('a session started with the settings gets cards in its own tab only; an answer from the page is written; closing the tab cancels the wait', async () => {
  const t = setup();
  try {
    const { spoolDir } = await t.panels.cards.sessionSettings(sid(1));
    const panel = await t.open(1);
    await waitFor(() => panel.got('card.init').length, 'the card state');
    const [init] = panel.got('card.init');
    assert.equal(init.notice, 'none');
    const other = await t.open(2);
    await waitFor(() => other.got('card.init').length, 'the card state of the other tab');
    assert.equal(other.got('card.init')[0].notice, 'terminal', 'a session started elsewhere says so');

    const paths = hook.spoolPaths(spoolDir);
    const id = cardId();
    request(paths, id, 'Bash', { command: 'rm -rf build' });
    await t.panels.cards.recs.get(sid(1)).spool.scan();
    await waitFor(() => panel.got('card.upsert').length, 'the card');
    assert.equal(panel.got('card.upsert')[0].card.input, 'rm -rf build');
    assert.equal(other.got('card.upsert').length, 0, 'the other tab never sees it');

    panel.send({ v: 1, type: 'card.answer', id, choice: 'once' });
    await waitFor(() => fs.existsSync(paths.dec(id)), 'the decision file');
    assert.deepEqual(JSON.parse(fs.readFileSync(paths.dec(id), 'utf8')).hookSpecificOutput.decision, { behavior: 'allow' });
    await waitFor(() => panel.got('card.upsert').some((m) => m.card.state === 'sending'), 'the Sending state');

    const second = cardId();
    request(paths, second, 'Bash', { command: 'ls' });
    await t.panels.cards.recs.get(sid(1)).spool.scan();
    panel.dispose();
    await waitFor(() => fs.existsSync(paths.cancel(second)), 'closing the tab cancels what waits, so the terminal dialog stays');
    await waitFor(() => !fs.existsSync(paths.lease), 'and the lease goes');
  } finally {
    t.cleanup();
  }
});

test('a hidden tab keeps its cards on the host and the page gets them again when it comes back', async () => {
  const t = setup();
  try {
    const { spoolDir } = await t.panels.cards.sessionSettings(sid(1));
    const panel = await t.open(1);
    await waitFor(() => panel.got('card.init').length, 'the card state: the spool is running');
    const paths = hook.spoolPaths(spoolDir);
    const id = cardId();
    request(paths, id, 'Bash', { command: 'ls' });
    await t.panels.cards.recs.get(sid(1)).spool.scan();
    await waitFor(() => panel.got('card.upsert').length, 'the card');
    panel.hide();
    panel.webview.posted.length = 0;
    panel.show();
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('card.upsert').length, 'the card again');
    assert.deepEqual(panel.got().map((m) => m.type).filter((x) => x.startsWith('card.')), ['card.init', 'card.upsert']);
    assert.equal(panel.got('card.upsert')[0].card.id, id);
  } finally {
    t.cleanup();
  }
});

test('disposing the container stops the spools and removes the leases', async () => {
  const t = setup();
  const { spoolDir } = await t.panels.cards.sessionSettings(sid(1));
  await t.open(1);
  const lease = hook.spoolPaths(spoolDir).lease;
  await waitFor(() => fs.existsSync(lease), 'the lease of the running spool');
  t.cleanup();
  await waitFor(() => !fs.existsSync(lease), 'the lease is removed');
});
