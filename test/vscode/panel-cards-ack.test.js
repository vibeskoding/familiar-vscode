'use strict';
// Review F-10: the window acknowledges a request only when it shows a card for the request's session (it has a tab for it); a request with no tab
// is not acknowledged, so the terminal plugin's hook falls open. The acknowledgement is signed for the request id and bytes.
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

const request = (paths, id, session) => fs.writeFileSync(paths.req(id), JSON.stringify({ session_id: session, cwd: path.resolve('work-docs'), tool_name: 'Bash', tool_input: { command: 'ls' } }), { mode: 0o600 });
const cardId = () => `${Date.now() - 1000}${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}-${process.pid}`;
const acks = (paths) => fs.readdirSync(paths.ackDir);

hookTest('a request of a session with a tab is acknowledged with a signature of its id and bytes; one with no tab is not, and is acknowledged when its tab opens', async () => {
  const t = setup();
  try {
    await t.panels.cards.ready;
    const { spoolDir } = await t.panels.cards.sessionSettings(sid(1));
    const paths = hook.spoolPaths(spoolDir);
    const panel = await t.open(1);
    await waitFor(() => panel.got('card.init').length, 'the card init');

    const mine = cardId();
    request(paths, mine, sid(1));
    const orphan = `${Number(mine.split('-')[0]) + 1}-${process.pid}`;
    request(paths, orphan, sid(2));
    await t.panels.cards.spool.scan();
    await waitFor(() => acks(paths).includes(mine), 'the acknowledgement of the request with a tab');
    assert.equal(acks(paths).includes(orphan), false, 'no tab, no acknowledgement');
    const signature = fs.readFileSync(paths.ack(mine), 'utf8').trim();
    assert.ok(spoolAuth.verifyAck(KEYS.publicKey, mine, spoolAuth.digestOf(fs.readFileSync(paths.req(mine))), signature), 'signed for this request and these bytes');
    assert.equal(spoolAuth.verifyAck(KEYS.publicKey, orphan, spoolAuth.digestOf(fs.readFileSync(paths.req(orphan))), signature), false, 'and for no other');

    await t.open(2);
    await waitFor(() => acks(paths).includes(orphan), 'the acknowledgement once its tab opened');
  } finally {
    t.cleanup();
  }
});

hookTest('a twin request (the same tool and input already waiting in the tab) and an invalid request file are not acknowledged', async () => {
  const t = setup();
  try {
    await t.panels.cards.ready;
    const { spoolDir } = await t.panels.cards.sessionSettings(sid(1));
    const paths = hook.spoolPaths(spoolDir);
    const panel = await t.open(1);
    await waitFor(() => panel.got('card.init').length, 'the card init');
    const first = cardId();
    request(paths, first, sid(1));
    await t.panels.cards.spool.scan();
    await waitFor(() => acks(paths).includes(first), 'the first acknowledgement');
    const twin = `${Number(first.split('-')[0]) + 1}-${process.pid}`;
    request(paths, twin, sid(1));
    const junk = `${Number(first.split('-')[0]) + 2}-${process.pid}`;
    fs.writeFileSync(paths.req(junk), 'not json', { mode: 0o600 });
    await t.panels.cards.spool.scan();
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.deepEqual(acks(paths).sort(), [first]);
  } finally {
    t.cleanup();
  }
});
