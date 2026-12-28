'use strict';
// `Searching.run` (src/vscode/searching.js): a search that is cancelled, or that fails, leaves no stale result and no stuck
// progress text, and never raises an unhandled rejection.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFake, installFake, REPO } = require('./fake-vscode');

const FOLDER = path.join(__dirname);
const SEARCH_MODULE = path.join(REPO, 'src', 'core', 'search.js');
const ENTRIES = 600;
const CHUNK = 250;
const STALE = 'results of an earlier search';
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The message of a transcript as the index holds it. */
const message = (text) => ({ role: 'you', text, lower: text.toLowerCase() });

/**
 * A `Searching` over `ENTRIES` saved sessions, with a stub index whose `gather` is `gatherOf(files, options)`; `provider` starts
 * with a marker result so a change is visible. `run` receives everything it needs; `done()` disposes what was made.
 */
function setup(gatherOf) {
  const fake = createFake();
  const hook = installFake(fake);
  const { Searching } = require(path.join(REPO, 'src', 'vscode', 'searching.js'));
  const { Lifecycle } = require(path.join(REPO, 'src', 'vscode', 'lifecycle.js'));
  const life = new Lifecycle();
  const provider = { results: [STALE], changes: 0, changed() { this.changes += 1; } };
  const view = { message: undefined, description: undefined };
  const projects = Array.from({ length: ENTRIES }, (_, i) => ({ sessionId: uuid(i + 1), cwd: FOLDER, title: `session ${i + 1}` }));
  const index = { gather: gatherOf };
  const searching = new Searching({
    life, data: { projects, sessions: [] }, provider, view, index, setContext: async () => undefined, ensureProjects: async () => undefined, anyVisible: () => true,
  });
  return { fake, searching, provider, view, done: () => { life.dispose(); hook.uninstall(); } };
}

const everyEntryMatches = async (files) => files.map(() => [message('alpha beta')]);

/** Replaces `search.searchEntriesChunked` with `wrapper(original)` while `fn` runs. */
async function withChunkedMatch(wrapper, fn) {
  const search = require(SEARCH_MODULE);
  const original = search.searchEntriesChunked;
  search.searchEntriesChunked = wrapper(original);
  try {
    return await fn();
  } finally {
    search.searchEntriesChunked = original;
  }
}

test('a search that finishes shows its results and its count', async () => {
  const t = setup(everyEntryMatches);
  try {
    await t.searching.run('alpha');
    assert.equal(t.provider.results.length, ENTRIES);
    assert.equal(t.view.description, `"alpha" · ${ENTRIES} sessions`);
    assert.equal(t.view.message, undefined);
    assert.equal(t.provider.changes, 1);
  } finally {
    t.done();
  }
});

test('a search with no match says so in the view, until a search that has one or an empty query', async () => {
  let messages = [];
  const t = setup(async (files) => files.map(() => messages));
  try {
    await t.searching.run('  zzzz\nnothing ');
    assert.deepEqual(t.provider.results, []);
    assert.equal(t.view.message, 'No session matches "zzzz nothing".');
    messages = [message('alpha beta')];
    await t.searching.run('alpha');
    assert.equal(t.view.message, undefined);
    messages = [];
    await t.searching.run('zzzz');
    assert.equal(t.view.message, 'No session matches "zzzz".');
    await t.searching.run('');
    assert.equal(t.view.message, undefined);
  } finally {
    t.done();
  }
});

test('one match is one session', async () => {
  const t = setup(async (files) => files.map((f, i) => (i ? [] : [message('alpha beta')])));
  try {
    await t.searching.run('alpha');
    assert.equal(t.view.description, '"alpha" · 1 session');
  } finally {
    t.done();
  }
});

test('a new keystroke between two chunks of the match drops the stale answer: no results, no description, no redraw', async () => {
  const t = setup(everyEntryMatches);
  try {
    let polls = 0;
    await withChunkedMatch((original) => (entries, query, options) => original(entries, query, {
      ...options,
      chunk: CHUNK,
      isCancelled: () => {
        polls += 1;
        if (polls === 2) t.searching.invalidate();
        return options.isCancelled();
      },
    }), () => t.searching.run('alpha'));
    assert.ok(polls >= 2, 'the match was cancelled at its second chunk');
    assert.deepEqual(t.provider.results, [STALE]);
    assert.equal(t.view.description, undefined);
    assert.equal(t.provider.changes, 0);
  } finally {
    t.done();
  }
});

test('a new keystroke that lands right after the last chunk still drops the answer (run checks again before it publishes)', async () => {
  const t = setup(everyEntryMatches);
  try {
    await withChunkedMatch((original) => async (entries, query, options) => {
      const found = await original(entries, query, options);
      t.searching.invalidate();
      return found;
    }, () => t.searching.run('alpha'));
    assert.deepEqual(t.provider.results, [STALE]);
    assert.equal(t.view.description, undefined);
    assert.equal(t.provider.changes, 0);
  } finally {
    t.done();
  }
});

test('a failing gather ends the search with the progress text cleared, results untouched, and the error reaches the caller of run', async () => {
  const t = setup(async (files, options) => {
    options.onProgress(3, files.length);
    throw new Error('boom');
  });
  try {
    await assert.rejects(() => t.searching.run('alpha'), /boom/);
    assert.equal(t.view.message, undefined, 'the "Indexing transcripts" text is cleared');
    assert.deepEqual(t.provider.results, [STALE]);
  } finally {
    t.done();
  }
});

test('a failing search started from the box (accept or typing) is not an unhandled rejection and clears the progress text', async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  const t = setup(async (files, options) => {
    options.onProgress(1, files.length);
    throw new Error('boom');
  });
  try {
    await t.searching.openBox();
    const box = t.fake.state.inputBoxes[0];
    box.value = 'alpha';
    box.emitters.accept.fire();
    await delay(100);
    assert.equal(t.view.message, undefined);
    assert.deepEqual(unhandled, [], 'no unhandled rejection');
    assert.deepEqual(t.provider.results, [STALE]);
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
    t.searching.closeBox();
    t.done();
  }
});

test('an empty query clears the results and a stuck progress text', async () => {
  const t = setup(everyEntryMatches);
  try {
    t.view.message = 'Indexing transcripts 3 / 600…';
    await t.searching.run('   ');
    assert.deepEqual(t.provider.results, []);
    assert.equal(t.view.message, undefined);
  } finally {
    t.done();
  }
});
