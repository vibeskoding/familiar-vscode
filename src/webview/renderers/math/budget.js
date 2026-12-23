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
 * Characters Temml's expandOnce pushes for `expansion` (`{ tokens, numArgs }`, tokens reversed) with `args`, branch by branch, never less:
 *   - no arguments (`numArgs` 0, as an `\edef` body or a plain `\def`): the tokens as they are, every `#` and digit included;
 *   - with arguments, read from the end of the reversed list (the start of the body), as Temml does: `##` becomes one `#`; `#n` becomes
 *     argument n (each argument measured once), or stays its two literal tokens when there is no argument n (Temml then throws);
 *     any other token, a `#` that Temml rejects included, its own length.
 * `\noexpand` and an unexpandable name never get here: Temml pushes back the token it popped, nothing new. O(body + arguments).
 */
function produced(expansion, args) {
  const { tokens, numArgs } = expansion;
  if (!numArgs) return sizeOf(tokens);
  const argChars = args.map((arg) => (Array.isArray(arg) ? sizeOf(arg) : undefined));
  let total = 0;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const next = i > 0 ? tokens[i - 1].text : undefined;
    if (tokens[i].text === '#' && next === '#') {
      total += 1;
      i--;
    } else if (tokens[i].text === '#' && /^[1-9]$/.test(next || '')) {
      const chars = argChars[+next - 1];
      total += chars === undefined ? 1 + size(tokens[i - 1]) : chars;
      i--;
    } else {
      total += size(tokens[i]);
    }
  }
  return total;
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
