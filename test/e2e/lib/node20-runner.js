'use strict';
// A small in-process runner for the `*.e2e.js` files, used when Node's own runner cannot do it. The suite must run inside the
// extension host (a child process has no `vscode` module), which needs `run({ isolation: 'none' })`; that option exists from
// Node 22, and VS Code 1.94 runs its extension host on Node 20.16 (docs/testing-e2e.md, "The floor").
// It implements the part of `node:test` the files use: nested `describe`, `it`, `before`, `after`, `beforeEach`, `afterEach`
// (the hooks of a suite apply to every test below it; an `afterEach` hook gets `{ name, passed }`). Tests run one at a time,
// each bounded, and the stream emits `test:pass` / `test:fail` events `{ name, nesting, details: { duration_ms, error } }`
// like Node's runner does, one per test and one per suite (a suite fails when a hook or a test in it failed).
// An exception nobody catches or a promise nobody awaits that fails while a test (or one of its hooks) runs fails that test at
// once, as `node:test` does. `it` accepts the option `timeout` (ms, bounds that test); any other option (`todo`, `only`,
// `concurrency`, ...) is refused when the test is registered, because ignoring it would run a test the author meant to skip.
// `describe(name, { skip: reason }, fn)` skips the whole suite as `node:test` does: nothing in it runs, no hook either, and the suite
// and every test below it are reported as passed with `skip: reason` on the event.
// Complexity: O(tests + hooks) time, O(suites) space.
const { EventEmitter } = require('events');
const Module = require('module');
const { bounded } = require('./wait');

const SUPPORTED_OPTIONS = new Set(['timeout']);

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

/** `describe(name, [{ skip }, ] fn)`: registers a suite and runs `fn` now, which registers what is inside it. */
function describe(name, ...rest) {
  const fn = rest[rest.length - 1];
  const options = rest.length === 2 ? rest[0] : {};
  if (typeof fn !== 'function' || rest.length > 2) throw new Error(`describe("${name}"): expected (name, fn) or (name, { skip }, fn)`);
  const unsupported = Object.keys(options || {}).filter((key) => key !== 'skip');
  if (unsupported.length > 0) throw new Error(`describe("${name}"): the Node 20 runner supports only the option "skip", not ${unsupported.map((k) => `"${k}"`).join(', ')}`);
  const suite = new Suite(name, current);
  if (options.skip) suite.skip = options.skip === true ? 'skipped' : String(options.skip);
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

/** Throws unless `options` holds only supported keys with valid values; returns the per-test bound in ms, or undefined. */
function checkOptions(name, options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new Error(`it("${name}"): the options must be an object`);
  const unsupported = Object.keys(options).filter((key) => !SUPPORTED_OPTIONS.has(key));
  if (unsupported.length > 0) {
    throw new Error(`it("${name}"): the Node 20 runner does not support the option ${unsupported.map((k) => `"${k}"`).join(', ')} (supported: ${[...SUPPORTED_OPTIONS].join(', ')}); it would be silently ignored`);
  }
  const { timeout } = options;
  if (timeout !== undefined && !(Number.isFinite(timeout) && timeout > 0)) throw new Error(`it("${name}"): timeout must be a positive number of ms, got ${String(timeout)}`);
  return timeout;
}

/** `it(name, [options,] fn)`: registers one test in the current suite. */
function it(name, ...rest) {
  if (rest.length === 0 || rest.length > 2) throw new Error(`it("${name}"): expected (name, fn) or (name, options, fn)`);
  const fn = rest[rest.length - 1];
  if (typeof fn !== 'function') throw new Error(`it("${name}"): the test needs a function`);
  const timeout = rest.length === 2 ? checkOptions(name, rest[0]) : undefined;
  current.children.push({ name, fn, timeout, nesting: current.nesting + 1, parent: current });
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

/**
 * Listens for errors that nobody handles while a test runs, and charges them to that test as `node:test` does: `fault` rejects
 * with the first one (so a test that waits on something else fails at once), `first()` returns it, `stop()` removes the listeners.
 */
function watchUnhandled(test) {
  let first;
  let fail;
  const fault = new Promise((_, reject) => { fail = reject; });
  fault.catch(() => undefined);
  const charge = (kind) => (reason) => {
    if (first) return;
    first = new Error(`${kind} while "${test.name}" ran: ${reason instanceof Error ? reason.message : String(reason)}`, { cause: reason });
    fail(first);
  };
  const [onException, onRejection] = [charge('uncaught exception'), charge('unhandled rejection')];
  process.on('uncaughtException', onException);
  process.on('unhandledRejection', onRejection);
  return {
    fault,
    first: () => first,
    // An unhandled rejection is reported once the microtask queue has drained: wait one turn so that one raised by the last
    // statement of the test is still charged to it.
    async stop() {
      await new Promise((resolve) => setImmediate(resolve));
      process.off('uncaughtException', onException);
      process.off('unhandledRejection', onRejection);
    },
  };
}

async function runTest(test, emit, limitMs) {
  const started = Date.now();
  const context = { name: test.name, passed: false };
  const chain = chainOf(test);
  const watch = watchUnhandled(test);
  const guarded = (what, fn, bound) => Promise.race([call(what, fn, context, bound), watch.fault]);
  let error = NO_ERROR;
  try {
    for (const s of chain) for (const fn of s.hooks.beforeEach) await guarded(`beforeEach of ${s.name}`, fn, limitMs);
    await guarded(test.name, test.fn, test.timeout || limitMs);
    context.passed = true;
  } catch (e) {
    error = e;
  }
  for (const s of [...chain].reverse()) {
    for (const fn of s.hooks.afterEach) {
      try {
        // Not `guarded`: after a stray error `fault` has rejected, and a hook that is abandoned would run on while the next test starts.
        await call(`afterEach of ${s.name}`, fn, context, limitMs);
      } catch (e) {
        error = error || e;
      }
    }
  }
  await watch.stop();
  error = error || watch.first();
  emit(test, started, error);
  return !error;
}

/** Reports `node` and everything below it as skipped for `reason` (the suite's own report comes last, as for a run suite). */
function skipAll(node, emit, reason) {
  for (const child of node.children || []) skipAll(child, emit, reason);
  emit(node, Date.now(), NO_ERROR, reason);
}

async function runSuite(suite, emit, limitMs) {
  if (suite.skip) {
    skipAll(suite, emit, suite.skip);
    return true;
  }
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
  const report = (node, started, error, skip) => {
    const data = { name: node.name, nesting: node.nesting, ...(skip ? { skip } : {}), details: { duration_ms: Date.now() - started, error } };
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
