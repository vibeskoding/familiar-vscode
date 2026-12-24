'use strict';
// Pure rules of the Familiar chat panel cards, shared by the page (loaded as a plain script before cards.js: it sets
// `window.familiarCardLogic`) and by the tests (`require`, through src/core/card-logic.js). No DOM, no `vscode`, no dependency.
// Contract rows are named in the comments (FC-CRD).
(function define(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.familiarCardLogic = api;
}(typeof globalThis === 'object' ? globalThis : this, function factory() {
  // FC-CRD-10: these are drawn as a chip "U+" and their hexadecimal code, never as themselves: C0 controls except line feed (tab and a
  // lone carriage return included), DEL, C1 controls, and everything that draws nothing or reorders the text around it. A CR LF pair is a
  // real line break and matches first. `HIDDEN_SOURCE` is the same set without tab and line feed, for the text views (core/visible-text.js).
  // The set: every default-ignorable code point (soft hyphen, bidirectional and zero-width characters, invisible operators, fillers, tag
  // characters), the line and paragraph separators, the interlinear annotation marks and a lone surrogate. An emoji keeps its variation
  // selector (a keycap too). The braille blank is not in it: program output draws with it.
  const HIDDEN_SOURCE = '[\\u0000-\\u0008\\u000B-\\u001F\\u007F-\\u009F\\u2028\\u2029\\uFFF9-\\uFFFB\\uD800-\\uDFFF]'
    + '|(?![\\uFE0E\\uFE0F])\\p{Default_Ignorable_Code_Point}|(?<!\\p{Extended_Pictographic})[\\uFE0E\\uFE0F](?!\\u20E3)';
  // A card shows what is asked for, so the braille blank, which reads as a space and is none, is a chip too.
  const SPECIAL = new RegExp(`\\r\\n|\\u0009|\\u2800|${HIDDEN_SOURCE}`, 'gu');
  const MIN_HEX_DIGITS = 4;

  /** The hexadecimal code of a code point, upper case, at least four digits. */
  function hex(codePoint) {
    return codePoint.toString(16).toUpperCase().padStart(MIN_HEX_DIGITS, '0');
  }

  /**
   * `text` as a list of `{ text }` and `{ chip }` parts, in written order. A chip holds the hexadecimal code of one character that must not be
   * drawn as itself; every other character, a line feed and a CR LF pair (as one line feed) included, stays in a `text` part. The parts joined
   * (chips as their characters) are the input, but for CR LF. O(length).
   */
  function segments(text) {
    const source = String(text === undefined || text === null ? '' : text);
    const parts = [];
    let from = 0;
    for (const match of source.matchAll(SPECIAL)) {
      if (match.index > from) parts.push({ text: source.slice(from, match.index) });
      parts.push(match[0] === '\r\n' ? { text: '\n' } : { chip: hex(match[0].codePointAt(0)) });
      from = match.index + match[0].length;
    }
    if (from < source.length) parts.push({ text: source.slice(from) });
    return parts;
  }

  /** The option index that digit key `key` selects among `count` numbered options, or -1. Only "1" to "9"; no other key chooses. */
  function optionForKey(key, count) {
    if (typeof key !== 'string' || !/^[1-9]$/.test(key)) return -1;
    const index = Number(key) - 1;
    return index < count ? index : -1;
  }

  /**
   * FC-CRD-11, the Needs you bar. `cards` is `[{ pending, inView }]`, oldest first. The bar shows while a card is pending and at least one
   * pending card is outside the visible part of the list; `waiting` is the number of pending cards, and Review goes to the oldest pending one.
   */
  function needsBar(cards) {
    const pending = cards.filter((c) => c.pending);
    const show = pending.some((c) => !c.inView);
    return { show, waiting: pending.length, target: pending.length ? cards.indexOf(pending[0]) : -1 };
  }

  /** The bit mask of the options chosen in one question (`checked` is a list of booleans, one per option). */
  function maskOf(checked) {
    return checked.reduce((mask, on, bit) => (on ? mask | (2 ** bit) : mask), 0);
  }

  const APPROVAL_STATES = ['watching', 'off', 'pending'];

  const ALL_STATES = ['on', 'off', 'stale', 'unsafe', 'disabled', 'link', 'unreadable', 'unsupported'];
  const APPROVAL_ROUTES = ['hook', 'bypass', 'nokey', 'nospool', 'terminalsOff', 'terminalsUnsupported', 'elsewhere'];
  const WATCHED_ROUTES = ['hook', 'bypass'];

  /** `value` as the `{ state, route, keys }` of a `card.approvals` message, or null when it has another shape. */
  function approvalsOf(value) {
    if (value === null || typeof value !== 'object' || !APPROVAL_STATES.includes(value.state) || !APPROVAL_ROUTES.includes(value.route) || typeof value.keys !== 'boolean') return null;
    const watch = ALL_STATES.includes(value.all) ? { all: value.all, terminals: value.terminals === 'on' ? 'on' : 'off' } : {};
    return { state: value.state, route: value.route, keys: value.keys, attachable: value.attachable === true, ...watch };
  }

  /**
   * Which sessions are watched, and the buttons of "watch all sessions" (kept apart from the one next step of this session). `lines` are the copy keys
   * of the popover's sentences (the scope), `buttons` what the page can post; `hint` is what a button does, said right at it (the click on "watch all
   * sessions" installs at once). O(1).
   */
  function watchView(s) {
    const watch = { type: 'approvals.watchAll', label: 'card.appr.watchAll', hint: 'card.appr.all.what' };
    const renew = { type: 'approvals.watchAll', label: 'card.appr.renewAll' };
    const stop = { type: 'approvals.stopAll', label: 'card.appr.stopAll' };
    // A window that cannot answer anything says so in the reason above; a claim about scope would contradict it.
    const silent = s.route === 'nokey' || s.route === 'nospool';
    const view = (scope, buttons) => ({ lines: scope && !silent ? [`card.appr.all.${scope}`] : [], buttons });
    // A message without `all` offers nothing (the host always sends it).
    if (s.all === undefined || s.all === 'unsupported') return view(null, []);
    if (s.all === 'on') return view('on', [stop]);
    if (s.all === 'stale') return view('stale', [renew, stop]);
    if (s.all === 'disabled') return view('disabled', [stop]);
    // Said even when this window cannot answer: it is about the machine, not the scope.
    if (s.all === 'unsafe') return { lines: ['card.appr.all.unsafe'], buttons: [stop] };
    if (s.all === 'link' || s.all === 'unreadable') return view('blocked', []);
    return view(s.terminals === 'on' ? 'editor' : 'familiar', [watch]);
  }

  /**
   * What the approvals button and its popover say for state `s` (from `approvalsOf`): `name` is the copy key of the button's name and tooltip,
   * `watched` picks its glyph, `lines` the copy keys of the popover's sentences (one, or two with the key route off), `actions` the one button for
   * the next step, if there is one (the message the page posts and the copy key of its label): the terminal setting that is off, the key route
   * that is off, or, for a session that is not watched and has a live background job Familiar can attach to, its terminal. A session in bypass
   * mode (it rarely asks, but can) has no button. O(1).
   */
  function approvalsView(s) {
    const watched = WATCHED_ROUTES.includes(s.route);
    const all = watchView(s);
    const view = (lines, action) => ({ name: `card.appr.${s.state}`, watched, lines: [...lines, ...all.lines], actions: action ? [action] : [], ...(all.buttons.length ? { watch: all.buttons } : {}) });
    // A waiting request wins over the mode: in bypass a hook or the CLI can still ask, and the popover then says so.
    if (s.state === 'pending') return view(['card.appr.s.pending']);
    if (s.route === 'bypass') return view(['card.notice.bypass']);
    if (watched) {
      return s.keys ? view(['card.appr.s.watching']) : view(['card.appr.s.watching', 'card.appr.keys'], { type: 'approvals.settings', label: 'card.appr.settings' });
    }
    // With answering by keys on, a request of such a session may still show here as a card with few buttons.
    const reason = s.route === 'elsewhere' && !s.keys ? 'elsewhereNoKeys' : s.route;
    let action;
    if (s.route === 'terminalsOff') action = { type: 'approvals.turnOn', label: 'card.appr.turnOn' };
    else if (s.attachable) action = { type: 'approvals.openTerminal', label: 'act.openTerminal' };
    return view([`card.appr.r.${reason}`], action);
  }

  return { HIDDEN_SOURCE, segments, hex, optionForKey, needsBar, maskOf, approvalsOf, approvalsView };
}));
