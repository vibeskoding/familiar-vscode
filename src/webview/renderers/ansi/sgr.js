'use strict';
// Colour and style sequences (SGR: ESC [ numbers m) as a list of styled text runs. Pure. The escape may be the character itself or the
// `<U+001B>` token the host writes for it (core/visible-text.js). Every other sequence stays in the text, so it is seen. Conceal (8)
// is ignored: output never hides text. O(length).

const SEQUENCE = /(?:\x1b|<U\+001B>)\[([0-9;:]*)m/g;
/** True when `text` holds at least one sequence this format draws. */
const hasSgr = (text) => new RegExp(SEQUENCE.source).test(text);

const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
const CUBE = [0, 95, 135, 175, 215, 255];
const FLAGS = { 1: 'bold', 2: 'dim', 3: 'italic', 4: 'underline', 7: 'inverse', 9: 'strike', 21: 'underline' };
const OFF = { 22: ['bold', 'dim'], 23: ['italic'], 24: ['underline'], 27: ['inverse'], 29: ['strike'] };

const byte = (n) => Number.isInteger(n) && n >= 0 && n <= 255;
const named = (index) => (index < 8 ? NAMES[index] : `bright-${NAMES[index - 8]}`);

/** A colour of the 256 palette: a name for the first 16, else `[r, g, b]`. */
function indexed(n) {
  if (!byte(n)) return undefined;
  if (n < 16) return named(n);
  if (n >= 232) return Array(3).fill(8 + (n - 232) * 10);
  const c = n - 16;
  return [CUBE[Math.floor(c / 36)], CUBE[Math.floor(c / 6) % 6], CUBE[c % 6]];
}

/** The colour after a 38 or 48 whose arguments start at `args[at]`, and how many arguments it took. */
function extended(args, at) {
  if (args[at] === 5) return { colour: indexed(args[at + 1]), used: 2 };
  if (args[at] === 2) {
    const rgb = args.slice(at + 1, at + 4);
    return { colour: rgb.length === 3 && rgb.every(byte) ? rgb : undefined, used: 4 };
  }
  return { colour: undefined, used: args.length - at };
}

/** `params` as numbers; a colon group (`38:2::r:g:b`) is read as its semicolon form, without the empty colour space. */
function codesOf(params) {
  return params.split(';').flatMap((part) => {
    const sub = part.split(':');
    if (sub.length === 1) return [Number(part)];
    const [head, mode, ...rest] = sub.map(Number);
    if (head !== 38 && head !== 48) return [head];
    return mode === 2 ? [head, mode, ...rest.slice(-3)] : [head, mode, ...rest];
  });
}

/** `style` changed by one sequence. */
function apply(style, params) {
  let next = { ...style };
  const codes = codesOf(params);
  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i];
    if (code === 0) next = {};
    else if (FLAGS[code]) next[FLAGS[code]] = true;
    else if (OFF[code]) for (const flag of OFF[code]) delete next[flag];
    else if (code >= 30 && code <= 37) next.fg = named(code - 30);
    else if (code >= 40 && code <= 47) next.bg = named(code - 40);
    else if (code >= 90 && code <= 97) next.fg = named(code - 90 + 8);
    else if (code >= 100 && code <= 107) next.bg = named(code - 100 + 8);
    else if (code === 39) delete next.fg;
    else if (code === 49) delete next.bg;
    else if (code === 38 || code === 48) {
      const { colour, used } = extended(codes, i + 1);
      if (colour !== undefined) next[code === 38 ? 'fg' : 'bg'] = colour;
      i += used;
    }
  }
  return next;
}

/** `text` as `{ text, style }` runs; `style` holds `fg`, `bg` (a name or `[r, g, b]`) and the flags. */
function runs(text) {
  const out = [];
  let style = {};
  let at = 0;
  const push = (to) => {
    if (to > at) out.push({ text: text.slice(at, to), style });
  };
  for (const found of text.matchAll(SEQUENCE)) {
    push(found.index);
    style = apply(style, found[1]);
    at = found.index + found[0].length;
  }
  push(text.length);
  return out;
}

module.exports = { runs, hasSgr };
