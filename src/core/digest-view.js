'use strict';
// The view model of the decision digest dialog and chip (no `vscode` import): what the page draws from the host's `digest.counts` and
// `digest.items`, with no DOM. Kept pure so the rules that protect the user (rows never move under the pointer, a frozen row never offers a
// button for a newer version, the live announcement fires only when the waiting count rises) are unit tests, and so the mobile app can
// port them. Rows are the host's ROW objects (docs/chat-panel/design/decision-digest.md, plan section 4); the page never builds sent text.

const { UNSAFE_RE } = require('./digest-schema');
const { fold, hasAll } = require('./chat-fold');

const SECTIONS = Object.freeze(['waiting', 'decided', 'earlier']);
/** Rows drawn per section until "Show more" adds a page: render cost only, nothing is dropped (spec 5.3). */
const SECTION_PAGE = 50;
/** Options drawn per question until "Show more options" adds a page (spec 5.1). */
const OPTION_PAGE = 12;
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** An age under this reads "now". */
const NOW_BELOW_MS = 45 * SECOND_MS;

/** The footer chip for the host's counts: hidden at 0 and 0, "waiting" when anything waits, else the quiet "decided" form. O(1). */
function chipState(counts) {
  const waiting = counts && Number.isInteger(counts.waiting) ? Math.max(0, counts.waiting) : 0;
  const decided = counts && Number.isInteger(counts.decided) ? Math.max(0, counts.decided) : 0;
  if (waiting > 0) return { hidden: false, kind: 'waiting', n: waiting, waiting, decided };
  if (decided > 0) return { hidden: false, kind: 'decided', n: decided, waiting, decided };
  return { hidden: true, kind: 'none', n: 0, waiting, decided };
}

/** True when a live announcement is due: the waiting count rose (never on the first value, never when it fell or stayed). O(1). */
const shouldAnnounce = (previous, next) => previous !== undefined && next > previous;

/** `{ value, unit }` of the age of `at` at `now` for `Intl.RelativeTimeFormat` (`value` is negative: it is in the past). O(1). */
function ageParts(at, now) {
  const ms = Math.max(0, now - at);
  if (ms < NOW_BELOW_MS) return { value: 0, unit: 'second' };
  if (ms < HOUR_MS) return { value: -Math.max(1, Math.round(ms / MINUTE_MS)), unit: 'minute' };
  if (ms < DAY_MS) return { value: -Math.round(ms / HOUR_MS), unit: 'hour' };
  return { value: -Math.round(ms / DAY_MS), unit: 'day' };
}

/** The age as the locale writes it ("3 hr. ago", "now"). `Intl` is built per call by the caller's formatter cache; O(1). */
function formatAge(at, now, formatter) {
  const { value, unit } = ageParts(at, now);
  return formatter.format(value, unit);
}

/** The absolute local time with its UTC offset, for the tooltip. O(1). */
function absoluteTime(at, locale) {
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'longOffset' }).format(at);
}

// The class of characters the host marks unsafe (`UNSAFE_RE` of digest-schema.js: controls, DEL, soft hyphen, bidi and zero-width characters, line and
// paragraph separators, tag characters, lone surrogates), so an option the host refuses always shows with a chip. Body text may hold a line feed and a tab,
// which stay text: they are taken out of the class.
const HIDDEN = new RegExp(UNSAFE_RE.source.replace('\\u0000-\\u001f', '\\u0000-\\u0008\\u000b-\\u001f'), 'gu');

/**
 * `text` as parts for `textContent` and chips: `{ text }` for plain runs and `{ hex }` (for example `202E`) for each hidden character, so the
 * page can show a chip where the character is and never render it. O(length).
 */
function splitHidden(text) {
  const parts = [];
  let last = 0;
  const source = String(text === undefined || text === null ? '' : text).replace(/\r\n/g, '\n');
  for (const match of source.matchAll(HIDDEN)) {
    if (match.index > last) parts.push({ text: source.slice(last, match.index) });
    parts.push({ hex: match[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0') });
    last = match.index + match[0].length;
  }
  if (last < source.length) parts.push({ text: source.slice(last) });
  return parts;
}

/** The longest text of an accessible name (a screen reader reads the whole name); the visible text is never cut. */
const NAME_CHARS = 160;

/** `text` as one line for an accessible name: hidden characters as `U+XXXX`, white space collapsed, cut at NAME_CHARS with an ellipsis. O(length). */
function nameOf(text) {
  const line = splitHidden(text).map((p) => (p.hex ? `U+${p.hex}` : p.text)).join('').replace(/\s+/g, ' ').trim();
  return line.length > NAME_CHARS ? `${line.slice(0, NAME_CHARS - 1)}…` : line;
}

/** `text` with every hidden character spelled out as `⟨U+XXXX⟩` (text for Markdown, where a chip element cannot go). O(length). */
function spellHidden(text) {
  return splitHidden(text).map((p) => (p.hex ? `⟨U+${p.hex}⟩` : p.text)).join('');
}

/** The item text is clamped to this many lines; `isLongText` is the loose test for a toggle (a measured pass hides it when nothing is cut). */
const TEXT_LINES = 3;
const TEXT_CHARS = 100;

/** True when `text` may fill more than TEXT_LINES lines: it has more line breaks than that, or is longer than TEXT_CHARS. No layout is read. O(length). */
function isLongText(text) {
  const source = String(text === undefined || text === null ? '' : text);
  if (source.length > TEXT_CHARS) return true;
  let lines = 1;
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) lines += 1;
  return lines > TEXT_LINES;
}

/** Lines a text may take before "Show more" (spec 5.1), and the length that is long even on one wrapped line at the narrowest width. */
const CLAMP_LINES = 6;
const CLAMP_CHARS = 300;

/** True when `text` may need "Show more": more than 6 lines, or long enough to wrap past 6 at 320 px. No layout is read. O(length). */
function isLong(text) {
  const source = String(text === undefined || text === null ? '' : text);
  if (source.length > CLAMP_CHARS) return true;
  let lines = 1;
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) lines += 1;
  return lines > CLAMP_LINES;
}

/** The option to put in the composer when the buttons are off: the recommended safe one, else the first safe one, else undefined. O(options). */
function draftOption(row) {
  const options = row.options || [];
  const rec = options.findIndex((o) => o.rec && o.safe);
  return rec !== -1 ? rec : options.findIndex((o) => o.safe) === -1 ? undefined : options.findIndex((o) => o.safe);
}

/**
 * True when `row` holds every word of `words` (folded, `chat-fold.words`) in its number or id, its text, its choice, its reason or its
 * answer; case and accents are ignored. No word matches every row. O(words x length).
 */
function matchesRow(row, words) {
  if (!words.length) return true;
  const id = row.kind === 'decision' ? `#${row.n}` : row.id;
  return hasAll(fold([id, row.text, row.choice, row.evidence, row.answer].filter(Boolean).join('\n')), words);
}

/** `rows` split by section, each in the host's order (newest first); a row of an unknown section is left out. O(n). */
function bySection(rows) {
  const out = { waiting: [], decided: [], earlier: [] };
  for (const row of rows) if (Object.prototype.hasOwnProperty.call(out, row.section)) out[row.section].push(row);
  return out;
}

/** The part of `rows` to draw at `limit`, and how many more there are. O(limit). */
function page(rows, limit) {
  return { shown: rows.slice(0, limit), more: Math.max(0, rows.length - limit) };
}

/** The next page size after "Show more": `limit` plus `step`, never past the list. */
const nextLimit = (limit, step, total) => Math.min(total, limit + step);

/** A row's options with the part drawn at `limit` and the remainder; a row without options has none. */
function optionsPage(row, limit) {
  const all = row.options || [];
  return { shown: all.slice(0, limit), more: Math.max(0, all.length - limit) };
}

/**
 * What the dialog shows while it is open. Rows already shown keep their place: a new answer or a state change patches the row in place, and
 * a row that arrives (a new key, or a newer revision of a shown key) is only counted until the user presses "N new". A shown row whose
 * revision was replaced is frozen as superseded: its content stays (what the user was reading) but it offers no button, because the host
 * refuses a click on it. O(n) per update, O(n) memory.
 */
class DialogModel {
  constructor() {
    this.shown = [];
    this.index = new Map();
    this.pending = 0;
    this.latest = [];
  }

  /** Start from the host's full list (on open, and on "N new"): the order is the host's. */
  reset(rows) {
    this.latest = rows;
    this.shown = rows.map((row) => ({ ...row }));
    this.index = new Map(this.shown.map((row) => [row.key, row]));
    this.pending = 0;
    return this.shown;
  }

  /** Take a newer list from the host while the dialog stays as it is. Returns the shown rows that changed (for in-place patches). */
  update(rows) {
    this.latest = rows;
    const changed = [];
    let fresh = 0;
    const seen = new Set();
    for (const row of rows) {
      const mine = this.index.get(row.key);
      if (!mine) {
        fresh += 1;
        continue;
      }
      seen.add(row.key);
      if (mine.rev !== row.rev) {
        fresh += 1;
        if (mine.state !== 'superseded' || mine.frozen !== true) {
          mine.state = 'superseded';
          mine.section = 'earlier';
          mine.frozen = true;
          changed.push(mine);
        }
        continue;
      }
      if (mine.frozen) continue;
      if (differs(mine, row)) {
        Object.assign(mine, row, { section: mine.section, asked: row.asked === true });
        changed.push(mine);
      }
    }
    for (const mine of this.shown) {
      if (!seen.has(mine.key) && !mine.frozen) {
        mine.state = 'superseded';
        mine.frozen = true;
        changed.push(mine);
      }
    }
    this.pending = fresh;
    return changed;
  }

  /** The shown rows' counts for the summary line: from the host's latest list, not the frozen one. */
  summary() {
    let waiting = 0;
    let decided = 0;
    for (const row of this.latest) {
      if (row.section === 'waiting') waiting += 1;
      else if (row.section === 'decided') decided += 1;
    }
    return { waiting, decided };
  }
}

const COMPARED = ['state', 'answer', 'canSend', 'why', 'sends', 'undoText', 'asked'];
const same = (a, b) => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => v === b[i]) : a === b);
/** True when a field the user can see or act on changed. O(fields). */
const differs = (mine, row) => COMPARED.some((field) => !same(mine[field], row[field]));

module.exports = {
  SECTIONS, SECTION_PAGE, OPTION_PAGE, SECOND_MS, MINUTE_MS, HOUR_MS, DAY_MS, NOW_BELOW_MS,
  matchesRow, chipState, shouldAnnounce, splitHidden, spellHidden, isLongText, nameOf, isLong, draftOption, CLAMP_LINES, ageParts, formatAge, absoluteTime, bySection, page, nextLimit, optionsPage, DialogModel,
};
