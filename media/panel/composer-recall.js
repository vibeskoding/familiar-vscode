'use strict';
// Up and Down in the message box walk through the messages this chat has sent, as in a shell (loaded as a plain script before composer.js; it
// sets `window.familiarComposerRecall`; the rules are pure and also load through `require` for the tests). The page holds the newest
// messages (the host sends the latest 100 at once and the changed tail live) and asks for older pages before the key reaches their end, so
// a key press never waits for the host: a press with nothing older held yet is owed and applied when the page arrives.
//
// Up on the first line of the text (or in an empty box) puts the previous message in the box, newest first, one step older each press, back to
// the first message of the chat; the unsent draft, with its chips, is kept on the first press. Down on the last line goes one step newer and past
// the newest gives the draft back. Elsewhere in a text of several lines the keys move the caret as usual. An edit of a recalled message is
// dropped when the user steps away (as in a shell), and sending one sends a new message. Nothing happens during an IME composition, with a
// modifier, with a selection, or while a popup (the slash menu, a mention list) is open: the popup owns the arrows.
// Complexity: a press is O(1) plus O(held messages) when the held list changed since the last press (the list of distinct neighbours is rebuilt then).
(function define(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.familiarComposerRecall = api;
}(typeof globalThis === 'object' ? globalThis : this, function factory() {
  /** Messages asked for first, per older page, and how many steps before the end of the held list the next page is asked for. */
  const FIRST_PAGE = 100;
  const OLDER_PAGE = 100;
  const PREFETCH_STEPS = 20;
  const MIRROR_STYLES = ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing', 'textIndent', 'tabSize', 'direction'];
  const FALLBACK_LINE_FACTOR = 1.2;
  const HALF = 0.5;
  const LINE_AND_A_HALF = 1.5;

  /**
   * `{ first, last }`: whether the caret of the text box `box` is on its first and on its last visual line (a wrapped line counts as several). It lays the
   * text out in a hidden copy of the box with a marker at the caret. O(length of the text).
   */
  function measureCaret(box) {
    const doc = box.ownerDocument;
    const style = doc.defaultView.getComputedStyle(box);
    const mirror = doc.createElement('div');
    for (const name of MIRROR_STYLES) mirror.style[name] = style[name];
    Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-99999px', height: 'auto', overflow: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
    const marker = doc.createElement('span');
    marker.textContent = '​';
    const caret = box.selectionStart;
    mirror.append(box.value.slice(0, caret), marker, box.value.slice(caret), '​');
    doc.body.append(mirror);
    try {
      const pad = parseFloat(style.paddingTop) || 0;
      const padBottom = parseFloat(style.paddingBottom) || 0;
      const line = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 0) * FALLBACK_LINE_FACTOR;
      const top = marker.offsetTop - pad;
      return { first: top < line * HALF, last: top + line * LINE_AND_A_HALF > mirror.scrollHeight - pad - padBottom };
    } finally {
      mirror.remove();
    }
  }

  /**
   * The recall of one box. `post(type, payload)` talks to the host; `get()` resolves `{ text, chips, start, end }` of the box and `set({ text, chips, caret })`
   * puts a state in it (`caret`: `start` or `end`); `lines()` is `{ first, last }` of the caret. Returns `{ key, reset, aside, onMessage, want }`.
   */
  function create({ post, get, set, lines, reuse = () => [] }) {
    let held = [];
    /** The newest page as the host last sent it: it says `same` instead of sending that page again. */
    let newest;
    let view;
    let end = false;
    let loading = false;
    let loaded = false;
    let cursor = -1;
    let at;
    let atText;
    let draft;
    let walked = false;
    let owed = 0;

    /** What makes two neighbours the same message: the words and the files. */
    const keyOf = (item) => (item.files ? JSON.stringify([item.text, item.files]) : item.text);

    /** The held messages without consecutive duplicates, newest first (the newest of a run stands for it). */
    function distinct() {
      if (view) return view;
      view = [];
      for (const item of held) if (!view.length || keyOf(view[view.length - 1]) !== keyOf(item)) view.push(item);
      return view;
    }

    const changed = () => {
      view = undefined;
    };

    function ask(below, count) {
      if (loading) return;
      loading = true;
      post('recall.want', { below, count });
    }

    /** Ask for an older page when `pos` is within PREFETCH_STEPS of the end of what is held. */
    function prefetch(pos) {
      if (end || loading || !loaded) return;
      if (pos + PREFETCH_STEPS >= distinct().length && held.length) ask(held[held.length - 1].i, OLDER_PAGE);
    }

    function show(pos, caret) {
      const list = distinct();
      cursor = pos;
      walked = true;
      at = list[pos].i;
      atText = list[pos].text;
      set({ text: list[pos].text, chips: reuse(list[pos]), caret });
      prefetch(pos);
    }

    function restore() {
      const back = draft;
      cursor = -1;
      at = undefined;
      draft = undefined;
      walked = false;
      set({ text: back ? back.text : '', chips: back ? back.chips : [], caret: 'end' });
    }

    /** Step `n` older (n > 0) from the cursor; steps past what is held are owed to the page that is on its way (they add up across presses). */
    function older(n) {
      const room = Math.max(0, distinct().length - 1 - cursor);
      const now = Math.min(n, room);
      if (now) show(cursor + now, 'start');
      if (n > now && !end) {
        owed += n - now;
        if (loaded && !loading && held.length) ask(held[held.length - 1].i, OLDER_PAGE);
      }
    }

    /**
     * After the held list changed: the cursor follows the message it was on. The entry numbers change when the host swaps the tail of a large transcript for
     * the whole of it, so the number counts only together with the text; else the newest message with that text is taken.
     */
    function follow() {
      if (cursor < 0) return;
      const list = distinct();
      let pos = list.findIndex((item) => item.i === at && item.text === atText);
      if (pos < 0) pos = list.findIndex((item) => item.text === atText);
      cursor = pos >= 0 ? pos : Math.min(cursor, list.length - 1);
      if (cursor >= 0 && list[cursor]) {
        at = list[cursor].i;
        atText = list[cursor].text;
      }
    }

    function page(raw) {
      const msg = raw.same === true && newest ? newest : raw;
      if (msg.below === null) newest = msg;
      loading = false;
      loaded = true;
      if (msg.below === null) {
        held = msg.items.slice();
      } else {
        const oldest = held.length ? held[held.length - 1].i : Infinity;
        held = held.concat(msg.items.filter((item) => item.i < oldest));
      }
      end = msg.end === true;
      changed();
      follow();
      if (owed > 0) {
        // Typed while the page was on its way: that is the draft now.
        const now = cursor < 0 ? get() : undefined;
        if (now && now.text !== '') draft = { text: now.text, chips: now.chips };
        const n = owed;
        owed = 0;
        older(n);
      }
    }

    function tail(msg) {
      let keep = 0;
      while (keep < held.length && held[keep].i >= msg.from) keep += 1;
      held = msg.items.slice().reverse().concat(held.slice(keep));
      changed();
      follow();
    }

    /** True when the key was this module's (the default action is stopped). */
    function key(event, { popup = false } = {}) {
      if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.isComposing || event.keyCode === 229) return false;
      if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || popup) return false;
      const state = get();
      if (state.start !== state.end) return false;
      const where = lines();
      if (event.key === 'ArrowUp') {
        if (state.text !== '' && !where.first) return false;
        // A box the user emptied starts the walk again from the newest; a recalled message with no text (files only) is empty by itself.
        // The unsent draft is never thrown away here.
        if (state.text === '' && cursor >= 0 && atText !== '') {
          cursor = -1;
          at = undefined;
        }
        // A file the user attached counts as a draft too; the chips of a recalled message do not.
        if (cursor < 0 && (draft === undefined || state.text !== '' || state.chips.some((c) => !c.recalled))) draft = { text: state.text, chips: state.chips };
        event.preventDefault();
        older(1);
        return true;
      }
      if (cursor < 0 || !where.last) return false;
      event.preventDefault();
      // No newer message held (the newest was passed, or the list is being loaded again): the draft comes back.
      if (cursor === 0 || !distinct()[cursor - 1]) restore();
      else show(cursor - 1, 'end');
      return true;
    }

    /**
     * The text of the box was used (sent, or run as a command): the walk starts again from the newest. Returns the unsent draft a walk had set
     * aside, `{ text, chips }`, for the box to take back; null when no message was recalled.
     */
    function reset() {
      const back = walked && draft && (draft.text !== '' || draft.chips.length) ? draft : null;
      walked = false;
      cursor = -1;
      at = undefined;
      draft = undefined;
      owed = 0;
      return back;
    }

    /** The unsent draft a walk has set aside, `{ text, chips }`, or undefined. It is the draft itself: a picture that is named or refused meanwhile is settled in it. */
    const aside = () => draft;

    function want() {
      loading = false;
      loaded = false;
      held = [];
      changed();
      ask(null, FIRST_PAGE);
    }

    /** Handle a host message of this module's types; true when it was one. */
    function onMessage(msg) {
      if (msg.type === 'recall.page') page(msg);
      else if (msg.type === 'recall.tail') tail(msg);
      else if (msg.type === 'transcript.init') want();
      else return false;
      return true;
    }

    return { key, reset, aside, onMessage, want, state: () => ({ held: held.length, cursor, end, loading, owed }) };
  }

  /** Wire a recall to the page: the host messages, and the text box through `box` and the composer's `chips` accessors. */
  function mount({ shared, box, chips, apply, reuse }) {
    const recall = create({
      post: shared.post,
      reuse,
      get: () => ({ text: box.value, chips: chips.get(), start: box.selectionStart, end: box.selectionEnd }),
      set: ({ text, chips: next, caret }) => {
        box.value = text;
        chips.set(next);
        const place = caret === 'start' ? 0 : text.length;
        box.setSelectionRange(place, place);
        apply();
      },
      lines: () => measureCaret(box),
    });
    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg && typeof msg === 'object' && msg.v === shared.protocol && typeof msg.type === 'string') recall.onMessage(msg);
    });
    recall.want();
    return recall;
  }

  return Object.freeze({ create, mount, measureCaret, FIRST_PAGE, OLDER_PAGE, PREFETCH_STEPS });
}));
