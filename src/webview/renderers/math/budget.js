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
/** `{ expansion, user }` of the expansion `_getExpansion` returned last, per expander, until `consumeArgs` takes its arguments. */
const pending = new WeakMap();
/** `{ left }` while a budgeted call runs; undefined otherwise (nothing is counted). */
let active;

class BudgetError extends Error {}

/** Characters a token stands for: one token can be long (`\\verb|…|`, a letter with thousands of combining marks). */
const size = (token) => Math.max(1, token.text.length);
const sizeOf = (tokens) => tokens.reduce((n, token) => n + size(token), 0);

/**
 * An upper bound on what one expansion costs: (the body as written + each pasted argument's characters per placeholder) x (1 + the `#`
 * tokens of the body), at least 1. The first factor bounds the output; the second the work, since Temml fills each placeholder in place
 * (a splice that moves the rest of the body), so n placeholders behind a long body cost n times its length even with empty arguments.
 * That is for macros the formula defines (`user`). Temml's own macros have short fixed bodies (at most maxExpand of them run) and are
 * charged only what they paste from the formula, so an argument a built-in copies is paid for each copy; charging their bodies made a
 * formula of a hundred `\iff` cost more than 20,000 characters.
 * A plain over-estimate on purpose: mirroring Temml's branches undercharged three times. O(body + arguments).
 */
function produced(expansion, args, user = true) {
  const { tokens } = expansion;
  const argChars = args.map((arg) => (Array.isArray(arg) ? sizeOf(arg) : 0));
  let pasted = 0;
  let hashes = 0;
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (tokens[i].text !== '#') continue;
    hashes += 1;
    if (i > 0 && /^[1-9]$/.test(tokens[i - 1].text)) pasted += argChars[+tokens[i - 1].text - 1] || 0;
  }
  return user ? Math.max(1, (sizeOf(tokens) + pasted) * (1 + hashes)) : pasted;
}

/** True when `name` is a macro of the formula (or of the options), not one of Temml's: its namespace's `current` layer holds it. */
function isUser(expander, name) {
  const current = expander.macros && expander.macros.current;
  return Boolean(current) && Object.prototype.hasOwnProperty.call(current, name);
}

function charge(count) {
  active.left -= count;
  if (active.left < 0) throw new BudgetError(`the formula's macros make more than ${active.limit} characters, too many to draw`);
}

/** Set the hooks on the expander of `lib` (the Temml object) once. Throws when Temml has no expander of the expected shape. */
function install(lib) {
  if (patched.has(lib)) return;
  let proto;
  let userMacros;
  lib.__parse(PROBE, {
    macros: {
      [PROBE]: (context) => {
        proto = Object.getPrototypeOf(context);
        userMacros = isUser(context, PROBE);
        return '';
      },
    },
  });
  if (!proto || typeof proto._getExpansion !== 'function' || typeof proto.consumeArgs !== 'function' || !userMacros) {
    throw new Error('this Temml has no macro expander to budget: formulas are not drawn');
  }
  const getExpansion = proto._getExpansion;
  const consumeArgs = proto.consumeArgs;
  proto._getExpansion = function budgetedExpansion(name) {
    pending.delete(this);
    const expansion = getExpansion.call(this, name);
    if (active && expansion && Array.isArray(expansion.tokens)) pending.set(this, { expansion, user: isUser(this, name) });
    return expansion;
  };
  proto.consumeArgs = function budgetedArgs(...rest) {
    const args = consumeArgs.apply(this, rest);
    const found = pending.get(this);
    if (active && found) {
      pending.delete(this);
      charge(produced(found.expansion, args, found.user));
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
