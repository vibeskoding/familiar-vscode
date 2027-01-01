'use strict';
// Wide chat on the host (setting familiar.chatWide): the button's message writes the user setting, a page is built in the width from the start, and a
// change reaches every open panel, a hidden one by a page drawn anew. Fake editor, fake files under .cache.
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./harness');
const { setup } = require('./panel-fixture');
const { cleanup } = require('../core/helpers');
const { MANIFEST } = require('./fake-vscode');

test.after(cleanup);

const KEY = 'familiar.chatWide';
const htmlWide = (panel) => /<html lang="en" data-wide>/.test(panel.webview.html);
const changed = (t) => t.fake.state.configChanged.fire({ affectsConfiguration: (key) => key === KEY });
const told = (panel) => panel.got('panel.wide').map((m) => m.wide);

test('the setting is a boolean, off by default, that only the user settings hold (the button writes there)', () => {
  const { type, default: off, scope } = MANIFEST.contributes.configuration.properties[KEY];
  assert.deepEqual({ type, off, scope }, { type: 'boolean', off: false, scope: 'application' });
});

test('a page is drawn in the setting\'s width; the button writes the setting and a change is told to every panel', async () => {
  const t = setup();
  try {
    const first = await t.open(1);
    const second = await t.open(2);
    assert.equal(htmlWide(first), false);
    first.send({ v: 1, type: 'panel.setWide', wide: true });
    await waitFor(() => t.fake.state.userSettings[KEY] === true, 'the user setting');
    changed(t);
    for (const panel of [first, second]) await waitFor(() => told(panel).length === 1, 'the message');
    assert.deepEqual([told(first), told(second)], [[true], [true]]);
    const third = await t.open(3);
    assert.equal(htmlWide(third), true, 'wide from its first paint');
    assert.deepEqual(told(third), [], 'nothing to correct');
    first.send({ v: 1, type: 'panel.setWide', wide: false });
    await waitFor(() => t.fake.state.userSettings[KEY] === false, 'off again');
    changed(t);
    await waitFor(() => told(third).length === 1, 'the message');
    assert.deepEqual(told(third), [false]);
  } finally {
    t.cleanup();
  }
});

test('a message that is not a boolean writes nothing', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    for (const wide of ['true', 1, null, undefined, {}]) panel.send({ v: 1, type: 'panel.setWide', wide });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(KEY in t.fake.state.userSettings, false);
  } finally {
    t.cleanup();
  }
});

test('a hidden tab gets a page in the new width; one that missed the message is told at ready', async () => {
  const t = setup();
  try {
    const hidden = await t.open(1);
    const late = await t.open(2);
    hidden.hide();
    // Built before the change and not ready for a message.
    late.send({ v: 1, type: 'panel.reload' });
    t.fake.state.userSettings[KEY] = true;
    changed(t);
    assert.equal(htmlWide(hidden), true, 'its next first paint is wide');
    assert.deepEqual(told(hidden), []);
    late.send({ v: 1, type: 'ready' });
    await waitFor(() => told(late).length === 1, 'told at ready');
    assert.deepEqual(told(late), [true]);
  } finally {
    t.cleanup();
  }
});
