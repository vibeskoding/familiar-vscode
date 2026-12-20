'use strict';
// A small in-process runner for the `*.e2e.js` files, used when Node's own runner cannot do it. The suite must run inside the
// extension host (a child process has no `vscode` module), which needs `run({ isolation: 'none' })`; that option exists from
// Node 22, and VS Code 1.94 runs its extension host on Node 20.16 (docs/testing-e2e.md, "The floor").
// It implements the part of `node:test` the files use: nested `describe`, `it`, `before`, `after`, `beforeEach`, `afterEach`
// (the hooks of a suite apply to every test below it; an `afterEach` hook gets `{ name, passed }`). Tests run one at a time,
// each bounded, and the stream emits `test:pass` / `test:fail` events `{ name, nesting, details: { duration_ms, error } }`
// like Node's runner does, one per test and one per suite (a suite fails when a hook or a test in it failed).
// Complexity: O(tests + hooks) time, O(suites) space.
const { EventEmitter } = require('events');
const Module = require('module');
const { bounded } = require('./wait');

const ROOT_NESTING = -1;
const NO_ERROR = undefined;

class Suite {
  constructor(name, parent) {
    this.name = name;
    this.parent = parent;
    this.nesting = parent ? parent.nesting + 1 : ROOT_NESTING;
    this.hooks = { before: [], after: [], beforeEach: [], afterEach: [] };
    this.children = [];
  }
}

let current;

/** `describe(name, fn)`: registers a suite and runs `fn` now, which registers what is inside it. */
function describe(name, fn) {
  const suite = new Suite(name, current);
  current.children.push(suite);
  const outer = current;
  current = suite;
  try {
    const result = fn(suite);
    if (result && typeof result.then === 'function') throw new Error('describe callbacks must be synchronous');
  } finally {
    current = outer;
  }
}

/** `it(name, [options,] fn)`: registers one test in the current suite. */
function it(name, ...rest) {
  current.children.push({ name, fn: rest[rest.length - 1], nesting: current.nesting + 1, parent: current });
}

const hook = (kind) => (fn) => current.hooks[kind].push(fn);

/** The suites from the outermost to the one that holds `test`. */
function chainOf(test) {
  const chain = [];
  for (let s = test.parent; s && s.nesting > ROOT_NESTING; s = s.parent) chain.unshift(s);
  return chain;
}

/** Runs one hook or test body, bounded by `limitMs`. */
const call = (what, fn, context, limitMs) => bounded(what, Promise.resolve().then(() => fn(context)), limitMs);

async function runTest(test, emit, limitMs) {
  const started = Date.now();
  const context = { name: test.name, passed: false };
  const chain = chainOf(test);
  let error = NO_ERROR;
  try {
    for (const s of chain) for (const fn of s.hooks.beforeEach) await call(`beforeEach of ${s.name}`, fn, context, limitMs);
    await call(test.name, test.fn, context, limitMs);
    context.passed = true;
  } catch (e) {
    error = e;
  }
  for (const s of [...chain].reverse()) {
    for (const fn of s.hooks.afterEach) {
      try {
        await call(`afterEach of ${s.name}`, fn, context, limitMs);
      } catch (e) {
        error = error || e;
      }
    }
  }
  emit(test, started, error);
  return !error;
}

async function runSuite(suite, emit, limitMs) {
  const started = Date.now();
  let error = NO_ERROR;
  let ok = true;
  try {
    for (const fn of suite.hooks.before) await call(`before of ${suite.name}`, fn, undefined, limitMs);
  } catch (e) {
    error = e;
    ok = false;
  }
  const skipChildren = !ok;
  for (const child of skipChildren ? [] : suite.children) {
    const passed = child instanceof Suite ? await runSuite(child, emit, limitMs) : await runTest(child, emit, limitMs);
    ok = ok && passed;
  }
  for (const fn of suite.hooks.after) {
    try {
      await call(`after of ${suite.name}`, fn, undefined, limitMs);
    } catch (e) {
      error = error || e;
      ok = false;
    }
  }
  emit(suite, started, ok ? NO_ERROR : error || new Error('a test in this suite failed'));
  return ok;
}

/** Makes `require('node:test')` in the test files return this runner's functions. */
function installShim() {
  const load = Module._load;
  Module._load = function patched(request, ...rest) {
    if (request === 'node:test' || request === 'test') return { describe, it, before: hook('before'), after: hook('after'), beforeEach: hook('beforeEach'), afterEach: hook('afterEach') };
    return load.call(this, request, ...rest);
  };
  return () => { Module._load = load; };
}

/**
 * Loads `files` (each registers its suites) and runs them in order. Returns a stream like `node:test`'s `run()`: `test:pass`
 * and `test:fail` events; a file that cannot be loaded fails as a top-level entry named after the file.
 */
function run({ files, timeout }) {
  const stream = new EventEmitter();
  stream.resume = () => undefined;
  const root = new Suite('root', undefined);
  const report = (node, started, error) => {
    const data = { name: node.name, nesting: node.nesting, details: { duration_ms: Date.now() - started, error } };
    stream.emit(error ? 'test:fail' : 'test:pass', data);
  };
  setImmediate(async () => {
    const restore = installShim();
    try {
      for (const file of files) {
        current = root;
        const before = root.children.length;
        try {
          require(file);
        } catch (e) {
          root.children.length = before;
          report({ name: file, nesting: 0 }, Date.now(), e);
        }
      }
    } finally {
      restore();
    }
    for (const child of root.children) await runSuite(child, report, timeout);
  });
  return stream;
}

module.exports = { run };
