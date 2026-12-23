'use strict';
// A budget on the tokens Temml's macro expander produces, checked before each expansion is built. Temml bounds how many expansions run
// (maxExpand), not what they produce: a parameter used twice doubles its argument at each step, `\edef` stores an expansion as a new body,
// and `\tag` defines `\df@tag`, which can then be repeated, so a formula of one kilobyte made over 600,000 characters of output. Every one
// of these is an expansion, and every expansion goes through the expander's `_getExpansion` and then `consumeArgs` (expandOnce), so the size
// of its output (its body plus each pasted argument) is known there, before Temml copies anything. Text tests on the formula kept having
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

/** Tokens the expansion `expansion` (`{ tokens, numArgs }`, tokens reversed) makes with `args`: its body, each `#n` replaced. O(body). */
function produced(expansion, args) {
  const { tokens } = expansion;
  let total = tokens.length;
  for (let i = tokens.length - 1; i > 0; i--) {
    if (tokens[i].text !== '#') continue;
    const next = tokens[i - 1].text;
    if (next === '#') total -= 1;
    else if (/^[1-9]$/.test(next) && args[+next - 1]) total += args[+next - 1].length - 2;
    i--;
  }
  return total;
}

function charge(count) {
  active.left -= count;
  if (active.left < 0) throw new BudgetError(`the formula's macros make more than ${active.limit} tokens, too many to draw`);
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

/** Run `fn` with a budget of `limit` produced tokens (calls do not nest across formulas: one formula at a time). */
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
