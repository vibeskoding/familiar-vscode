'use strict';
// The chat width on the host: Wide Chat and Full Width of the session menu belong to the session (global state), `familiar.chatWidth` is the
// default of sessions without a choice, a page is built in the width from the start, and every open panel of the session follows. Fake editor,
// fake files under .cache.
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./harness');
const { setup, sid, DOCS } = require('./panel-fixture');
const { cleanup } = require('../core/helpers');
const { MANIFEST } = require('./fake-vscode');

test.after(cleanup);

const KEY = 'familiar.chatWidth';
const stored = (t, id) => t.context.globalState.get(`${KEY}.${id}`);
const drawn = (panel) => (/<html lang="en"(?: data-width="(\w+)")?>/.exec(panel.webview.html) || [])[1] || 'normal';
const told = (panel) => panel.got('panel.width').map((m) => m.width);
const choose = (panel, width) => panel.send({ v: 1, type: 'panel.setWidth', width });
const setting = (t, width) => {
  t.fake.state.userSettings[KEY] = width;
  t.fake.state.configChanged.fire({ affectsConfiguration: (key) => key === KEY });
};
const run = async (body) => {
  const t = setup();
  try {
    await body(t);
  } finally {
    t.cleanup();
  }
};

test('the setting is one of three widths, normal by default, in the user settings only', () => {
  const { type, enum: widths, default: normal, scope } = MANIFEST.contributes.configuration.properties[KEY];
  assert.deepEqual({ type, widths, normal, scope }, { type: 'string', widths: ['normal', 'wide', 'full'], normal: 'normal', scope: 'application' });
});

test('two sessions keep different widths, also after their tabs close; the menu never writes the setting', () => run(async (t) => {
  const first = await t.open(1);
  const second = await t.open(2);
  choose(first, 'wide');
  choose(second, 'full');
  assert.deepEqual([stored(t, sid(1)), stored(t, sid(2))], ['wide', 'full']);
  assert.deepEqual([told(first), told(second)], [['wide'], ['full']]);
  assert.equal(KEY in t.fake.state.userSettings, false);
  first.dispose();
  second.dispose();
  assert.equal(drawn(await t.open(1)), 'wide', 'wide from its first paint');
  assert.equal(drawn(await t.open(2)), 'full');
  assert.equal(drawn(await t.open(3)), 'normal');
}));

test('a setting change reaches the sessions without a choice at once, never the ones with one', () => run(async (t) => {
  const own = await t.open(1);
  const follower = await t.open(2);
  choose(own, 'wide');
  setting(t, 'full');
  await waitFor(() => told(follower).length === 1, 'the message');
  assert.deepEqual([told(follower), told(own)], [['full'], ['wide']]);
  choose(own, 'normal');
  assert.equal(stored(t, sid(1)), 'normal', 'normal is a choice too while the setting says another width');
  const third = await t.open(3);
  assert.deepEqual([drawn(third), told(third)], ['full', []]);
  setting(t, 'nonsense');
  await waitFor(() => told(third).length === 1, 'back to normal');
  assert.deepEqual(told(third), ['normal']);
}));

test('choosing the width of the setting is no choice of its own: the session follows the setting again', () => run(async (t) => {
  const panel = await t.open(1);
  choose(panel, 'wide');
  choose(panel, 'normal');
  assert.equal(stored(t, sid(1)), undefined);
  setting(t, 'full');
  await waitFor(() => told(panel).length === 3, 'the setting arrives');
  assert.deepEqual(told(panel), ['wide', 'normal', 'full']);
}));

test('a hidden tab is drawn in the width another window chose once this window gets the focus', () => run(async (t) => {
  const hidden = await t.open(1);
  hidden.hide();
  await t.context.globalState.update(`${KEY}.${sid(1)}`, 'full');
  t.fake.state.windowState.fire({ focused: false });
  assert.equal(drawn(hidden), 'normal');
  t.fake.state.windowState.fire({ focused: true });
  assert.equal(drawn(hidden), 'full');
}));

test('a message that names no width writes nothing', () => run(async (t) => {
  const panel = await t.open(1);
  for (const width of ['huge', 1, true, null, undefined]) choose(panel, width);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stored(t, sid(1)), undefined);
}));

test('a hidden tab gets a page in the new width; one that missed the message is told at ready', () => run(async (t) => {
  const hidden = await t.open(1);
  const late = await t.open(2);
  hidden.hide();
  late.send({ v: 1, type: 'panel.reload' });
  setting(t, 'wide');
  assert.equal(drawn(hidden), 'wide');
  assert.deepEqual(told(hidden), []);
  late.send({ v: 1, type: 'ready' });
  await waitFor(() => told(late).length === 1, 'told at ready');
  assert.deepEqual(told(late), ['wide']);
}));

test('another window\'s choice arrives when the tab is shown or the window gets the focus', () => run(async (t) => {
  const panel = await t.open(1);
  await t.context.globalState.update(`${KEY}.${sid(1)}`, 'wide');
  panel.show();
  assert.deepEqual(told(panel), ['wide']);
  await t.context.globalState.update(`${KEY}.${sid(1)}`, 'full');
  t.fake.state.windowState.fire({ focused: true });
  assert.deepEqual(told(panel), ['wide', 'full']);
}));

test('a tab with no session id yet keeps its choice and hands it to the id, and to the next one (/clear, resume)', () => run(async (t) => {
  const entry = t.panels.openDraft(DOCS);
  const panel = t.all.at(-1);
  panel.send({ v: 1, type: 'ready' });
  const draft = entry.key;
  choose(panel, 'full');
  assert.equal(stored(t, draft), 'full');
  assert.equal(t.panels.rekey(entry, sid(7)), true);
  assert.deepEqual([stored(t, sid(7)), stored(t, draft)], ['full', undefined]);
  t.panels.rekey(entry, sid(8));
  assert.deepEqual([stored(t, sid(8)), stored(t, sid(7))], ['full', 'full'], 'the earlier session keeps its own');
  assert.deepEqual(told(panel), ['full'], 'the tab never changed its width');
}));

test('a panel without a choice takes the width of the id it moves to', () => run(async (t) => {
  await t.context.globalState.update(`${KEY}.${sid(9)}`, 'wide');
  const panel = await t.open(1);
  t.panels.rekey(t.panels.entries.get(sid(1)), sid(9));
  assert.deepEqual(told(panel), ['wide']);
}));

test('a closed draft tab leaves no key behind', () => run(async (t) => {
  const entry = t.panels.openDraft(DOCS);
  const panel = t.all.at(-1);
  choose(panel, 'wide');
  const draft = entry.key;
  panel.dispose();
  assert.equal(stored(t, draft), undefined);
}));

test('deleting the session for good removes its key; dismissing it does not', () => run(async (t) => {
  const first = await t.open(1);
  const second = await t.open(2);
  choose(first, 'wide');
  choose(second, 'wide');
  t.panels.sessionEvents.gone(sid(1), 'deleted', { purge: true });
  t.panels.sessionEvents.gone(sid(2), 'dismissed', { purge: true });
  await waitFor(() => stored(t, sid(1)) === undefined, 'forgotten');
  assert.equal(stored(t, sid(2)), 'wide');
}));
