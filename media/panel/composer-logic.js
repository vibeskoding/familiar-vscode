'use strict';
// Pure rules of the Familiar chat panel composer, shared by the page (loaded as a plain script before composer.js: it sets
// `window.familiarComposerLogic`) and by the extension host and the tests (`require`, through src/core/composer-logic.js). No DOM, no
// `vscode`, no dependency. Contract rows are named in the comments (FC-SND, FC-CMP, FC-MNU, LC-).
(function define(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.familiarComposerLogic = api;
}(typeof globalThis === 'object' ? globalThis : this, function factory() {
  /** FC-CMP-14: from these shares the tooltip and the popover say that the context is filling up. The colour never changes. */
  const WARN_PERCENT = 80;
  const DANGER_PERCENT = 95;
  /** FC-CMP-07: the ring shows once usage reaches this share (the setting's default: at every level). */
  const RING_DEFAULT_THRESHOLD = 0;
  /** The context pie in its 17 px box: the centre, the radius of the arc (its stroke is 2) and of the wedge, which ends under the arc. */
  const PIE_CENTRE = 8.5;
  const PIE_ARC_RADIUS = 7.5;
  const PIE_WEDGE_RADIUS = 7;
  /**
   * The busy ring (a compaction runs): the running mark of the session list (tools/status-icons/generate.js), a bright arc over three quarters of the
   * circle and a dim track for the last quarter (owner, 2026-12-24: 75:25). Both numbers are the status icon's own; a test holds them equal.
   */
  const BUSY_ARC_PERCENT = 75;
  const BUSY_TRACK_OPACITY = 0.3;
  /** The auto-compact window sizes (compact-window.js): the CLI's minimum, the bound of the message schema, and the command's "bare number means thousands" range. */
  const WINDOW_MIN = 100000;
  const WINDOW_MAX = 1e9;
  const WINDOW_THOUSANDS = Object.freeze([100, 1000]);
  const WINDOW_SUFFIX = Object.freeze({ k: 1e3, m: 1e6 });

  // C0 controls except TAB (09) and LF (0A), DEL, and the C1 controls (80 to 9F). A lone CR is a control; CR LF is first made LF.
  const CONTROLS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;
  const NEWLINES = /\r\n?/g;
  // Unicode tag characters (U+E0000 to U+E007F) draw nothing and are read by models: text smuggled in them is removed.
  const TAGS = /[\u{E0000}-\u{E007F}]/gu;
  // Characters that change how text reads or hide it: bidi controls and zero-width characters. They are kept and shown to the user.
  const HIDDEN = /[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu;

  /** The text as it will be sent: line breaks as LF, every control character except LF and TAB removed (ESC too, so a paste cannot close itself). O(length). */
  function sanitize(text) {
    return String(text === undefined || text === null ? '' : text).replace(NEWLINES, '\n').replace(CONTROLS, '').replace(TAGS, '');
  }

  /**
   * How a path is named in a message: `@path`; a path with a space, an @ or a double quote is `@"path"`, which the CLI reads as one mention (checked on
   * the real CLI 2.1.348: `@"my docs/a b.txt"` attached the file, `@my docs/a b.txt` did not); a path that holds a double quote itself has no quoting,
   * so it is sent as the plain path and the model still gets it. A path that `carriesMention` never gets here.
   */
  function mentionToken(path) {
    if (!/[@\s"]/.test(path)) return `@${path}`;
    return path.includes('"') ? path : `@"${path}"`;
  }

  /**
   * Whether `path` would read as a second mention once it is in a message: whitespace followed by `@`, a path that starts with `@` and holds a
   * double quote (such a path is sent unquoted, see `mentionToken`), or a path that `sanitize` would change on the way out (an invisible character
   * between a space and `@` disappears there). The CLI would attach another file of the user's, so it is never mentioned. O(length).
   */
  const carriesMention = (path) => sanitize(path) !== path || /\s@/.test(path) || (path.startsWith('@') && path.includes('"'));

  /** The token that stands for picture `n` of a message in its text: the CLI's own form. */
  const imageToken = (n) => `[Image #${n}]`;

  /** The numbers of the picture tokens in `text`, in the order they appear (a number may repeat). O(length). */
  function tokenNumbers(text) {
    return [...String(text).matchAll(/\[Image #(\d+)\]/g)].map((m) => Number(m[1]));
  }

  /**
   * `text` with the token of picture `n` put at the selection `start`..`end` (replacing it), a space before it when a word character touches it and
   * ALWAYS a space after it, so typing goes on at once; a plain space that already follows the selection is taken as that space (no double space).
   * Resolves `{ text, caret, replaceEnd }`: the caret just after the space, and where the replaced part of `text` ends. O(length).
   */
  function insertToken(text, start, end, n) {
    const before = text.slice(0, start);
    const replaceEnd = text[end] === ' ' ? end + 1 : end;
    const after = text.slice(replaceEnd);
    const lead = before && !/\s$/.test(before) ? ' ' : '';
    const token = `${lead}${imageToken(n)} `;
    return { text: before + token + after, caret: before.length + token.length, replaceEnd };
  }

  /** The tokens of `text` as `{ start, end, n }` spans, in order. O(length). */
  function tokenSpans(text) {
    return [...String(text).matchAll(/\[Image #(\d+)\]/g)].map((m) => ({ start: m.index, end: m.index + m[0].length, n: Number(m[1]) }));
  }

  /** `[start, end)` grown to take in every token it touches (part of a token counts). Resolves `{ start, end, touched }`. O(tokens). */
  function growOverTokens(text, start, end) {
    let a = start;
    let b = end;
    let touched = false;
    for (const span of tokenSpans(text)) {
      if (a < span.end && b > span.start) {
        a = Math.min(a, span.start);
        b = Math.max(b, span.end);
        touched = true;
      }
    }
    return { start: a, end: b, touched };
  }

  /**
   * The range a Backspace or Delete key removes when a picture token is involved, else null (the browser does its own). `key` is 'Backspace' or
   * 'Delete'; `word` is true for Ctrl or Alt (the word before or after the caret). A selection is taken as it is; any token a range touches goes whole, and
   * so does one space beside it when spaces would meet. O(length).
   */
  function atomicRange(text, selStart, selEnd, key, word) {
    let start = selStart;
    let end = selEnd;
    if (selStart === selEnd) {
      if (key === 'Backspace') {
        if (word) {
          while (start > 0 && /\s/.test(text[start - 1])) start -= 1;
          while (start > 0 && !/\s/.test(text[start - 1])) start -= 1;
        } else {
          start = Math.max(0, start - 1);
        }
      } else if (word) {
        while (end < text.length && /\s/.test(text[end])) end += 1;
        while (end < text.length && !/\s/.test(text[end])) end += 1;
      } else {
        end = Math.min(text.length, end + 1);
      }
    }
    const grown = growOverTokens(text, start, end);
    if (!grown.touched) return null;
    const from = grown.start;
    let to = grown.end;
    if (selStart === selEnd && from > 0 && text[from - 1] === ' ' && text[to] === ' ') to += 1;
    return { start: from, end: to };
  }

  /** The distinct hidden-text characters in `text` as `U+202E` labels, at most five, so the box can say the text holds them. O(length). */
  function hiddenChars(text) {
    const found = new Set();
    for (const ch of String(text).match(HIDDEN) || []) {
      found.add(`U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
      if (found.size === 5) break;
    }
    return [...found];
  }

  /**
   * FC-SND-02, 03, 07, 08: what the right end of the footer shows. `hasText` is true when the box holds anything to send (text or an
   * attachment); `working` is the agent's state; `sendable` is false without a live session or for a read-only one; `held` is true while the
   * session waits for an answer (FC-SND-09: Send and Queue are held back, Stop is not).
   * Returns `{ send, stop, queue }`, each `'off'` (not drawn), `'disabled'` or `'enabled'`.
   */
  function buttons({ hasText, working, sendable, held = false }) {
    const ok = sendable && !held;
    if (!working) return { send: hasText && ok ? 'enabled' : 'disabled', stop: 'off', queue: 'off' };
    // Working: an empty box shows only Stop; text shows Stop and Queue (Send is replaced).
    return { send: 'off', stop: sendable ? 'enabled' : 'disabled', queue: hasText ? (ok ? 'enabled' : 'disabled') : 'off' };
  }

  /** The box's edge state (owner, 2026-12-24, in place of the mode colour of FC-CMP-10): Familiar's orange, a step stronger while the box has focus.
   *  The permission mode shows through its label and shield, never through the edge. */
  function borderOf(focused) {
    return focused ? 'focus' : 'rest';
  }

  /** FC-CMP-14: the copy key of the warning for `percent` (0 to 100), or '' under the first threshold. */
  function contextNote(percent) {
    if (percent >= DANGER_PERCENT) return 'cmp.ctx.almostFull';
    return percent >= WARN_PERCENT ? 'cmp.ctx.filling' : '';
  }

  /** FC-CMP-07: `percent` of context used (a whole number, 0 to 100) or undefined when the figures are not known. */
  function percentUsed(used, limit) {
    if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0 || used < 0) return undefined;
    return Math.min(100, Math.floor((used * 100) / limit));
  }

  /** FC-CMP-07: the ring shows once usage reaches `threshold` percent. */
  const ringVisible = (percent, threshold = RING_DEFAULT_THRESHOLD) => percent !== undefined && percent >= threshold;

  /** The point of the circle of `radius` at `percent` of a turn, clockwise from 12 o'clock. */
  function piePoint(radius, percent) {
    const angle = (percent / 100) * 2 * Math.PI;
    const at = (value) => Number(value.toFixed(3));
    return `${at(PIE_CENTRE + radius * Math.sin(angle))} ${at(PIE_CENTRE - radius * Math.cos(angle))}`;
  }

  /** The curve from 12 o'clock over `percent` (above 0) of a circle; a full turn is two halves, since one arc cannot end where it starts. */
  function pieCurve(radius, percent) {
    const to = (end, large) => `A${radius} ${radius} 0 ${large} 1 ${piePoint(radius, end)}`;
    const top = `M${piePoint(radius, 0)}`;
    return percent >= 100 ? `${top}${to(50, 0)}${to(100, 0)}` : `${top}${to(percent, percent > 50 ? 1 : 0)}`;
  }

  /** The path data of the pie at `percent` (0 to 100): the outer arc and the wedge, both ending at the same angle; empty at 0. O(1). */
  function piePaths(percent) {
    if (percent <= 0) return { arc: '', wedge: '' };
    const centre = `M${PIE_CENTRE} ${PIE_CENTRE}`;
    const edge = pieCurve(PIE_WEDGE_RADIUS, percent);
    return { arc: pieCurve(PIE_ARC_RADIUS, percent), wedge: percent >= 100 ? `${edge}Z` : `${centre}L${edge.slice(1)}Z` };
  }

  /** The path of the busy ring's bright arc: three quarters of the pie's outer circle, from 12 o'clock. O(1). */
  const busyArc = () => pieCurve(PIE_ARC_RADIUS, BUSY_ARC_PERCENT);

  /**
   * An auto-compact window as the user types it, read as the CLI's `/autocompact` reads a size: `auto`; a token count (`250000`, `250,000`); a `k` or `M`
   * suffix (`500k`, `1.5M`); a bare 100 to 1000 meaning thousands (`400` is 400,000). `{ ok: true, value }` (tokens or `auto`) or `{ ok: false, reason }`:
   * `empty`, `number` (not a size), `min` (below 100k), `max`. The page checks with it before it posts; the host checks again before it saves. O(length).
   */
  function parseWindowSize(input) {
    const text = String(input === undefined || input === null ? '' : input).trim().toLowerCase();
    if (!text) return { ok: false, reason: 'empty' };
    if (text === 'auto') return { ok: true, value: 'auto' };
    const found = /^(\d{1,3}(?:[,_ ]\d{3})+|\d+)(?:\.(\d+))?\s*([km])?$/.exec(text);
    if (!found) return { ok: false, reason: 'number' };
    const whole = found[1].replace(/[,_ ]/g, '');
    const number = Number(found[2] ? `${whole}.${found[2]}` : whole);
    let tokens = found[3] ? number * WINDOW_SUFFIX[found[3]] : number;
    if (!found[3] && !found[2] && number >= WINDOW_THOUSANDS[0] && number <= WINDOW_THOUSANDS[1]) tokens = number * 1e3;
    // `1.1M` is 1100000.0000000002 in floating point: a size is whole once rounded to a thousandth of a token.
    tokens = Math.round(tokens * 1e3) / 1e3;
    if (!Number.isFinite(tokens) || !Number.isInteger(tokens)) return { ok: false, reason: 'number' };
    if (tokens < WINDOW_MIN) return { ok: false, reason: 'min' };
    if (tokens > WINDOW_MAX) return { ok: false, reason: 'max' };
    return { ok: true, value: tokens };
  }

  /** A window as the CLI's command writes it: `auto`, `500k`, `1m`, or the token count when it is not a whole number of thousands. O(1). */
  const windowArg = (value) => (value === 'auto' ? 'auto' : value % 1e6 === 0 ? `${value / 1e6}m` : value % 1e3 === 0 ? `${value / 1e3}k` : String(value));

  /**
   * FC-CMP-14: why Compact now is disabled: `'off'` for an ended or read-only session, else undefined. While the agent works it is NOT blocked: the command waits in the queue and runs when the turn ends (owner rule, 2026-12-22).
   * The same reasons disable the Compact conversation row of the menu (FC-MNU-08).
   */
  function compactBlocked({ live, readOnly }) {
    return !live || readOnly ? 'off' : undefined;
  }

  /**
   * FC-CMP-11: which footer items overflow into the More options menu. `widths` are the natural widths in px of each item, `available`
   * the width of the footer row, `gap` the space between items. Order of overflow, first to last: clock text, model and effort text,
   * context ring, commands button. Items that never overflow (add, mode, send or stop, agents chip) always count. Returns the overflowed
   * names in that order; the menu button itself counts once anything overflowed. O(items).
   */
  const OVERFLOW_ORDER = Object.freeze(['clock', 'model', 'ring', 'commands']);
  function overflow({ available, widths, gap = 8, menuWidth = 26 }) {
    const present = Object.keys(widths).filter((name) => widths[name] > 0);
    const widthOf = (names) => names.reduce((sum, name) => sum + widths[name], 0) + Math.max(0, names.length - 1) * gap;
    let shown = present;
    const moved = [];
    for (const name of OVERFLOW_ORDER) {
      const needed = widthOf(shown) + (moved.length ? gap + menuWidth : 0);
      if (needed <= available) break;
      if (!shown.includes(name)) continue;
      shown = shown.filter((n) => n !== name);
      moved.push(name);
    }
    return moved;
  }

  /** Lower-case letters and digits of `value`, for matching words anywhere in a name and ignoring separators (FC-MNU-06). */
  const squash = (value) => String(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

  /**
   * FC-MNU-06: true when every word of `query` is found, ignoring separators and case, somewhere in `haystack` (labels, hints and
   * command names joined). An empty query matches everything. O(query words * haystack).
   */
  function matches(query, haystack) {
    const words = String(query).toLowerCase().split(/\s+/).map(squash).filter(Boolean);
    if (!words.length) return true;
    const hay = squash(haystack);
    return words.every((word) => hay.includes(word));
  }

  /**
   * The `@` mention being typed at `caret`: `{ start, query }` when the text before the caret ends with `@` followed by non-space
   * characters and the `@` starts the text or follows whitespace, else undefined. `@terminal:` and `@browser` are left to the caller.
   */
  function mentionAt(text, caret) {
    const head = String(text).slice(0, caret);
    const found = /(^|\s)@([^\s@]*)$/.exec(head);
    return found ? { start: head.length - found[2].length - 1, query: found[2] } : undefined;
  }

  /** True when the text starts with a slash and has no space yet, so the commands menu opens (FC-CMP-03). */
  const isSlashStart = (text) => /^\/[^\s/]*$/.test(String(text));

  /** The command token of `text` that starts with a slash: `{ name, rest }`, or undefined for any other text. */
  function slashParts(text) {
    const found = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(String(text));
    return found ? { name: found[1], rest: found[2] || '' } : undefined;
  }

  /** Whether a sent text begins a model turn the panel may promise (the working line before the CLI answers): not a slash command (it mostly runs locally) and not a shell line (`!`). */
  const startsTurn = (text) => !/^\s*[/!]/.test(String(text));

  /** Two Esc presses this close together (ms) are the CLI's double Esc: clear the draft, or open rewind on an empty prompt. */
  const DOUBLE_ESC_MS = 800;

  /**
   * What one Esc press does, one layer per press, as the CLI does it (interactive-mode docs, "Esc" and "Esc + Esc"): `'close'` when a popover of
   * the box is open; while the turn runs `'stop'`, or `'cannotStop'` when this panel cannot stop it (it says so); when idle, a press within
   * DOUBLE_ESC_MS of an armed one (`sinceArmed`, ms, undefined when none is armed) is `'clear'` with a draft in the box and `'rewind'` with an
   * empty one, any other press `'arm'`. Nothing happens (`''`) for a held key (`repeat`), while an input method is composing, when another
   * overlay (a card, the Bookmarks pane, a dialog) holds the key, or when the key was already handled. O(1).
   */
  function escapeAction({ popOpen, working, canStop, repeat, composing, overlay, handled, hasText = false, sinceArmed }) {
    if (repeat || composing || overlay || handled) return '';
    if (popOpen) return 'close';
    if (working) return canStop ? 'stop' : 'cannotStop';
    const second = Number.isFinite(sinceArmed) && sinceArmed >= 0 && sinceArmed <= DOUBLE_ESC_MS;
    if (!second) return 'arm';
    return hasText ? 'clear' : 'rewind';
  }

  /** The Command menu chord: Ctrl+K, or Cmd+K on a Mac, with no other modifier (so Ctrl+Shift+K and Alt+K stay with the editor). */
  const isCommandChord = (event) => (event.key === 'k' || event.key === 'K') && (event.ctrlKey !== event.metaKey) && !event.shiftKey && !event.altKey;

  const SNAPSHOT_DATE = /-\d{8}$/;
  const VERSION_PART = /^\d+(\.\d+)*$/;

  /**
   * LC-079: the friendly name of a model id: `opus-5-5` and `claude-opus-5-5` give "Opus 5.5", `fable-5-2` gives "Fable 5.2"; a trailing
   * snapshot date is dropped, consecutive numbers join with a dot, any other word is title-cased. An empty id gives ''. O(length).
   */
  function modelLabel(id) {
    const raw = String(id === undefined || id === null ? '' : id).trim();
    const out = [];
    for (const part of raw.replace(/^claude-/i, '').replace(SNAPSHOT_DATE, '').split(/[-_\s]+/).filter(Boolean)) {
      const last = out.length - 1;
      if (/^\d+$/.test(part) && last >= 0 && VERSION_PART.test(out[last])) out[last] += `.${part}`;
      else out.push(/^\d/.test(part) ? part : part[0].toUpperCase() + part.slice(1).toLowerCase());
    }
    return out.length ? out.join(' ') : raw;
  }

  const THOUSAND = 1000;
  const ROUND_UP_TO_TEN_THOUSAND = 9950;
  const ROUND_UP_TO_MILLION = 999500;

  /**
   * A token figure as in FC-HDR-03 and FC-TRN-23: below 1,000 exact; thousands with one decimal (6.7k), without a trailing zero; from 9,950 whole
   * thousands (10k), rounded half up; from 999,500 millions with one decimal and no trailing zero (1M, 1.2M). A figure that is not a number gives '0'.
   */
  function formatCount(value) {
    const n = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    if (n < THOUSAND) return String(n);
    if (n < ROUND_UP_TO_TEN_THOUSAND) return `${Math.round(n / 100) / 10}k`;
    if (n < ROUND_UP_TO_MILLION) return `${Math.round(n / THOUSAND)}k`;
    return `${Math.round(n / 100000) / 10}M`;
  }

  return Object.freeze({
    WARN_PERCENT, DANGER_PERCENT, RING_DEFAULT_THRESHOLD, OVERFLOW_ORDER,
    sanitize, hiddenChars, mentionToken, carriesMention, imageToken, tokenNumbers, insertToken, tokenSpans, growOverTokens, atomicRange, formatCount, buttons, borderOf, contextNote, percentUsed, ringVisible, piePaths, busyArc, BUSY_ARC_PERCENT, BUSY_TRACK_OPACITY, WINDOW_MIN, WINDOW_MAX, parseWindowSize, windowArg, compactBlocked, overflow, matches, escapeAction, DOUBLE_ESC_MS, isCommandChord, mentionAt, isSlashStart, slashParts, startsTurn, modelLabel,
  });
}));
