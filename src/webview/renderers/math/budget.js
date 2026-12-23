'use strict';
// A budget on the characters Temml's macro expander produces, checked before each expansion is built. Temml bounds how many expansions run
// (maxExpand), not what they produce: a parameter used twice doubles its argument at each step, `\edef` stores an expansion as a new body,
// and `\tag` defines `\df@tag`, which can then be repeated, so a formula of one kilobyte made over 600,000 characters of output. Every one
// of these is an expansion, and every expansion goes through the expander's `_getExpansion` and then `consumeArgs` (expandOnce), so the size
// of its output in characters (its body plus each pasted argument; one token can be a long `\\verb` or a letter with many combining
// marks) is known there, before Temml copies anything. Text tests on the formula kept having
// holes (`\\#1`, `\verb`, `\tag`); this one place sees them all.
//
// Temml exports no expander, so the hooks are set on its prototype, reached through a macro of our own that Temml calls with the expander.
// When that prototype or its two methods are missing (another Temml), `install` throws: the formula is not drawn, and the unit test fails.

const PROBE = '\\familiarBudgetProbe';
const patched = new WeakSet();
/** The expansion `_getExpansion` returned last, per expander, until `consumeArgs` takes its arguments. */
const pending = new WeakMap();
/** `{ left }` while a budgeted call runs; undefined otherwise (nothing is counted). */
let active;

class BudgetError extends Error {}

/** Characters a token stands for: one token can be long (`\\verb|…|`, a letter with thousands of combining marks). */
const size = (token) => Math.max(1, token.text.length);
const sizeOf = (tokens) => tokens.reduce((n, token) => n + size(token), 0);

/**
 * What one expansion costs, never less than the work it causes or the output it makes: the whole body as written (every `#` and digit
 * included, so placeholders filled with empty arguments still cost their scan), plus each pasted argument's characters (`#1` written
 * n times adds argument 1 n times), and at least 1 for an empty body. A simple over-estimate on purpose: mirroring Temml's branches
 * undercharged twice. O(body + arguments).
 */
function produced(expansion, args) {
  const { tokens } = expansion;
  const argChars = args.map((arg) => (Array.isArray(arg) ? sizeOf(arg) : 0));
  let total = sizeOf(tokens);
  for (let i = tokens.length - 1; i > 0; i--) {
    if (tokens[i].text === '#' && /^[1-9]$/.test(tokens[i - 1].text)) total += argChars[+tokens[i - 1].text - 1] || 0;
  }
  return Math.max(1, total);
}

function charge(count) {
  active.left -= count;
  if (active.left < 0) throw new BudgetError(`the formula's macros make more than ${active.limit} characters, too many to draw`);
}

/** Set the hooks on the expander of `lib` (the Temml object) once. Throws when Temml has no expander of the expected shape. */
function install(lib) {
  if (patched.has(lib)) return;
  let proto;
  lib.__parse(PROBE, { macros: { [PROBE]: (context) => { proto = Object.getPrototypeOf(context); return ''; } } });
  if (!proto || typeof proto._getExpansion !== 'function' || typeof proto.consumeArgs !== 'function') {
    throw new Error('this Temml has no macro expander to budget: formulas are not drawn');
  }
  const getExpansion = proto._getExpansion;
  const consumeArgs = proto.consumeArgs;
  proto._getExpansion = function budgetedExpansion(name) {
    pending.delete(this);
    const expansion = getExpansion.call(this, name);
    if (active && expansion && Array.isArray(expansion.tokens)) pending.set(this, expansion);
    return expansion;
  };
  proto.consumeArgs = function budgetedArgs(...rest) {
    const args = consumeArgs.apply(this, rest);
    const expansion = pending.get(this);
    if (active && expansion) {
      pending.delete(this);
      charge(produced(expansion, args));
    }
    return args;
  };
  patched.add(lib);
}

/** Run `fn` with a budget of `limit` produced characters (calls do not nest across formulas: one formula at a time). */
function withBudget(limit, fn) {
  const before = active;
  active = { left: limit, limit };
  try {
    return fn();
  } finally {
    active = before;
  }
}

module.exports = { install, withBudget, produced, BudgetError };
