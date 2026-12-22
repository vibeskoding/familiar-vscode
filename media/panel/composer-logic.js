'use strict';
// Pure rules of the Familiar chat panel composer, shared by the page (loaded as a plain script before composer.js: it sets
// `window.familiarComposerLogic`) and by the extension host and the tests (`require`, through src/core/composer-logic.js). No DOM, no
// `vscode`, no dependency. Contract rows are named in the comments (FC-SND, FC-CMP, FC-MNU, LC-).
(function define(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.familiarComposerLogic = api;
}(typeof globalThis === 'object' ? globalThis : this, function factory() {
  /** FC-CMP-14: the ring and the bar turn warning at 80 % and danger at 95 %. */
  const WARN_PERCENT = 80;
  const DANGER_PERCENT = 95;
  const SECONDS_PER_MINUTE = 60;
  const SECONDS_PER_HOUR = 3600;

  /** Elapsed time: `42s`, `3m 5s`, `2h 7m` (the catalogue's fmt.time keys; one rule for the transcript page and the running agents' list). `ms` is a number; fractions of a second are dropped. */
  function duration(ms, t) {
    const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
    if (total < SECONDS_PER_MINUTE) return t('fmt.time.s', { s: total });
    if (total < SECONDS_PER_HOUR) return t('fmt.time.ms', { m: Math.floor(total / SECONDS_PER_MINUTE), s: total % SECONDS_PER_MINUTE });
    return t('fmt.time.hm', { h: Math.floor(total / SECONDS_PER_HOUR), m: Math.floor((total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE) });
  }

  /** FC-CMP-07: the ring shows once usage passes this share (the setting's default is half). */
  const RING_DEFAULT_THRESHOLD = 50;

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
   * so it is sent as the plain absolute path and the model still gets it. Never refused.
   */
  function mentionToken(path) {
    if (!/[@\s"]/.test(path)) return `@${path}`;
    return path.includes('"') ? path : `@"${path}"`;
  }

  /** The token that stands for picture `n` of a message in its text: the CLI's own form. */
  const imageToken = (n) => `[Image #${n}]`;

  /** The numbers of the picture tokens in `text`, in the order they appear (a number may repeat). O(length). */
  function tokenNumbers(text) {
    return [...String(text).matchAll(/\[Image #(\d+)\]/g)].map((m) => Number(m[1]));
  }

  /**
   * `text` with the token of picture `n` put at the selection `start`..`end` (replacing it), a space on a side where a word touches it. Resolves
   * `{ text, caret }`, the caret just after the token (and its trailing space). O(length).
   */
  function insertToken(text, start, end, n) {
    const before = text.slice(0, start);
    const after = text.slice(end);
    const lead = before && !/\s$/.test(before) ? ' ' : '';
    const trail = after && !/^\s/.test(after) ? ' ' : '';
    const token = `${lead}${imageToken(n)}${trail}`;
    return { text: before + token + after, caret: before.length + lead.length + imageToken(n).length + trail.length };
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

  /** FC-CMP-10 (0.3, LC-217): in bypass the border is danger-coloured while the box has focus, auto the same with the accent; neutral otherwise. */
  function borderOf(mode, focused) {
    if (!focused) return 'neutral';
    if (mode === 'bypassPermissions') return 'danger';
    return mode === 'auto' ? 'accent' : 'neutral';
  }

  /** FC-CMP-14: the colour role of the ring and of the popover bar for `percent` (0 to 100). */
  function ringTone(percent) {
    if (percent >= DANGER_PERCENT) return 'danger';
    return percent >= WARN_PERCENT ? 'warning' : 'neutral';
  }

  /** FC-CMP-07: `percent` of context used (a whole number, 0 to 100) or undefined when the figures are not known. */
  function percentUsed(used, limit) {
    if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0 || used < 0) return undefined;
    return Math.min(100, Math.floor((used * 100) / limit));
  }

  /** FC-CMP-07: the ring shows once usage passes `threshold` percent. */
  const ringVisible = (percent, threshold = RING_DEFAULT_THRESHOLD) => percent !== undefined && percent >= threshold;

  /**
   * FC-CMP-14: why Compact now is disabled: `'busy'` while the agent works, `'off'` for an ended or read-only session, else undefined.
   * The same reasons disable the Compact conversation row of the menu (FC-MNU-08).
   */
  function compactBlocked({ working, live, readOnly }) {
    if (!live || readOnly) return 'off';
    return working ? 'busy' : undefined;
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

  /**
   * What Escape does at the page level, so a second press is never harmful: `'close'` when a popover of the box is open (it goes first), `'stop'`
   * when the turn runs and can be stopped, else `''`. Nothing happens for a held key (`repeat`), while an input method is composing, when
   * another overlay (a card, the Bookmarks pane, a dialog) holds the key, or when the key was already handled. O(1).
   */
  function escapeAction({ popOpen, working, canStop, repeat, composing, overlay, handled }) {
    if (repeat || composing || overlay || handled) return '';
    if (popOpen) return 'close';
    return working && canStop ? 'stop' : '';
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
    sanitize, hiddenChars, mentionToken, imageToken, tokenNumbers, insertToken, formatCount, buttons, borderOf, ringTone, percentUsed, duration, ringVisible, compactBlocked, overflow, matches, escapeAction, isCommandChord, mentionAt, isSlashStart, slashParts, modelLabel,
  });
}));
