'use strict';
// The decision digest, schema v1 (no `vscode` import; spec docs/chat-panel/design/decision-digest.md section 6.2 and 9). The assistant ends a
// reply with a fenced block `familiar-digest` holding JSON `{ "v": 1, "items": [...] }`. `validateBlock(source)` turns the text of one block
// into a model the panel may draw and answer from. The text is untrusted: nothing here runs, fetches or interprets it, and every decision fails
// closed (an unclear item is dropped and counted, an unsafe label is shown but never clickable, a guessed button never exists).
//
// Complexity: JSON.parse is O(n) in the block size; each item is checked once, O(its size); each character class is a single linear
// pass (no nested quantifiers, no backreferences), so nothing is quadratic on any input. Space: O(items) beyond the parsed JSON. There is no
// cap on the size of a block, an id, a label, a text, the number of items or the number of options (owner rule 2026-12-22); paging is the view's job.
// The one structural safeguard is the nesting depth below.

/** The info string of the fence (exact, after trimming). A later major version is a new tag, so an old client draws plain code. */
const FENCE_TAG = 'familiar-digest';
const VERSION = 1;
const MAX_N = Number.MAX_SAFE_INTEGER;
/**
 * The deepest nesting of arrays and objects a block may have (the top-level object is level 1). A technical safeguard, not a product limit: a parser
 * recurses once per level, so a deeper block can overflow the stack of some client (the mobile one included); it is simply not a digest. A real block
 * is 3 or 4 levels deep. Nothing else is limited: ids, labels, texts, options and items have no upper bound (owner rule 2026-12-22).
 */
const MAX_JSON_DEPTH = 256;

/** An identifier format, not a size cap. `$` without the `m` flag matches only at the very end, so a trailing line feed does not pass. */
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
/**
 * What may not appear in an id, a label or the sent text: C0 and C1 controls and DEL (line feeds and tabs included: a label is one line), the line and
 * paragraph separators, a lone surrogate (with the `u` flag a pair is one code point), the Braille blank, and every code point with the Unicode property
 * `Default_Ignorable_Code_Point` (soft hyphen, the Hangul and halfwidth fillers, combining grapheme joiner, Mongolian free variation selectors, the
 * zero-width and bidi controls, word joiner and the invisible operators, all variation selectors U+FE00 to U+FE0F and U+E0100 to U+E01EF, the Unicode
 * tag characters, musical formatting characters, and the unassigned ones in those ranges), and the interlinear annotation marks. The one exception:
 * the emoji and text presentation selectors U+FE0E and U+FE0F directly after a pictographic character (a heart, a check mark, a thumbs up), because a
 * label that is a heart or a check mark is ordinary; a selector after anything else, or a second one, is unsafe, so the 4-bit channel of the 16 selectors is closed for text. These draw nothing and a model
 * reads them: a label that holds one is not clickable and is never recommended (owner decision 2026-12-22, the security review M1). One regular
 * expression, built once; a character class with no repetition, so it is linear.
 */
const UNSAFE_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u2800\ufff9-\ufffb\ud800-\udfff]|(?![\ufe0e\ufe0f])\p{Default_Ignorable_Code_Point}|(?<!\p{Extended_Pictographic})[\ufe0e\ufe0f]/u;

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** True when `text` holds a character of UNSAFE_RE. O(length). */
const hasUnsafe = (text) => UNSAFE_RE.test(text);

const key = {
  question: (id) => `q:${id}`,
  decision: (n) => `d:${n}`,
};

/** One reason an item was dropped: `{ index, field, reason }` (index is the position in `items`, field a short path). */
const bad = (index, field, reason) => ({ index, field, reason });

/** An optional display string: undefined when absent, `null` when it is present but not a string. */
function optionalText(item, name) {
  if (!has(item, name) || item[name] === undefined || item[name] === null) return undefined;
  return typeof item[name] === 'string' ? item[name] : null;
}

/** `{ options } | { failure }` for the `options` of a question. An option the panel cannot read fails the whole item (no partial button set). */
function readOptions(item, index) {
  if (!has(item, 'options') || item.options === undefined || item.options === null) return { options: [] };
  if (!Array.isArray(item.options)) return { failure: bad(index, 'options', 'type') };
  const options = [];
  let marked = false;
  for (let j = 0; j < item.options.length; j += 1) {
    const o = item.options[j];
    if (!isObject(o) || typeof o.label !== 'string' || !o.label.trim()) return { failure: bad(index, `options[${j}].label`, 'label') };
    const safe = !hasUnsafe(o.label);
    // Only the first option that says true is the recommended one (the same on both products); an unsafe option is never recommended.
    const recommended = o.recommended === true && !marked && safe;
    if (o.recommended === true && !marked) marked = true;
    options.push({ label: o.label, recommended, safe });
  }
  return { options };
}

/** The question item, or `{ failure }`. */
function readQuestion(item, index) {
  if (typeof item.id !== 'string' || !ID_RE.test(item.id)) return { failure: bad(index, 'id', 'id') };
  if (typeof item.text !== 'string' || !item.text.trim()) return { failure: bad(index, 'text', 'text') };
  if (item.multi === true) return { failure: bad(index, 'multi', 'multi') };
  const { options, failure } = readOptions(item, index);
  if (failure) return { failure };
  return { item: { kind: 'question', key: key.question(item.id), id: item.id, text: item.text, options } };
}

/** The decision item, or `{ failure }`. */
function readDecision(item, index) {
  if (!Number.isSafeInteger(item.n) || item.n < 1 || item.n > MAX_N) return { failure: bad(index, 'n', 'n') };
  if (typeof item.text !== 'string' || !item.text.trim()) return { failure: bad(index, 'text', 'text') };
  const choice = optionalText(item, 'choice');
  const evidence = optionalText(item, 'evidence');
  const undoNote = optionalText(item, 'undoNote');
  if (choice === null) return { failure: bad(index, 'choice', 'type') };
  if (evidence === null) return { failure: bad(index, 'evidence', 'type') };
  if (undoNote === null) return { failure: bad(index, 'undoNote', 'type') };
  if (has(item, 'undoable') && item.undoable !== undefined && typeof item.undoable !== 'boolean') return { failure: bad(index, 'undoable', 'type') };
  const out = { kind: 'decision', key: key.decision(item.n), n: item.n, text: item.text, undoable: item.undoable !== false };
  if (choice !== undefined) out.choice = choice;
  if (evidence !== undefined) out.evidence = evidence;
  if (undoNote !== undefined) out.undoNote = undoNote;
  return { item: out };
}

/**
 * The items of an `items` array. A kind that is not `question` or `decision` is skipped and counted (a later minor version may add kinds);
 * an item that fails a rule is dropped and listed in `invalid`; a key that two items share is ambiguous (the user cannot tell which one a button
 * answers), so every item with it is dropped and listed as a duplicate (strict and safe: neither is clickable, the rest of the block stays).
 * Returns `{ items, invalid, skipped }`; the items keep their order. O(total size).
 */
function readItems(list) {
  const invalid = [];
  let skipped = 0;
  const read = [];
  const uses = new Map();
  for (let index = 0; index < list.length; index += 1) {
    const raw = list[index];
    if (!isObject(raw) || typeof raw.kind !== 'string') {
      invalid.push(bad(index, 'kind', 'kind'));
      continue;
    }
    if (raw.kind !== 'question' && raw.kind !== 'decision') {
      skipped += 1;
      continue;
    }
    const result = raw.kind === 'question' ? readQuestion(raw, index) : readDecision(raw, index);
    if (result.failure) {
      invalid.push(result.failure);
      continue;
    }
    read.push({ index, item: result.item });
    uses.set(result.item.key, (uses.get(result.item.key) || 0) + 1);
  }
  const items = [];
  for (const { index, item } of read) {
    if (uses.get(item.key) > 1) invalid.push(bad(index, 'key', 'duplicate'));
    else items.push(item);
  }
  return { items, invalid: invalid.sort((a, b) => a.index - b.index), skipped };
}

/**
 * True when an object of the JSON text `source` holds the same member name twice, nested or in a field nobody reads (names are compared after unescaping,
 * so `"id"` and `"\\u0069d"` are one name). JSON.parse keeps the last one, which would let a reply hide a member from a reviewer who reads the first (how an
 * assistant could show one option and send another), so such a block is not a digest (decided 2026-12-22, owner rules and the shared corpus). `source` is
 * already known to be valid JSON. One pass, O(length); a name is decoded once.
 */
function hasDuplicateMember(source) {
  const stack = [];
  const n = source.length;
  let i = 0;
  while (i < n) {
    const c = source.charCodeAt(i);
    if (c === 34) {
      let end = i + 1;
      while (end < n && source.charCodeAt(end) !== 34) end += source.charCodeAt(end) === 92 ? 2 : 1;
      const top = stack[stack.length - 1];
      if (top && top.names && top.expectName) {
        const name = JSON.parse(source.slice(i, end + 1));
        if (top.names.has(name)) return true;
        top.names.add(name);
        top.expectName = false;
      }
      i = end + 1;
    } else {
      if (c === 123) stack.push({ names: new Set(), expectName: true });
      else if (c === 91) stack.push({ names: undefined, expectName: false });
      else if (c === 125 || c === 93) stack.pop();
      else if (c === 44 && stack.length && stack[stack.length - 1].names) stack[stack.length - 1].expectName = true;
      i += 1;
    }
  }
  return false;
}

/** True when the JSON text nests arrays and objects deeper than MAX_JSON_DEPTH. One pass that follows strings and escapes; O(length), O(1) space. */
function tooDeep(source) {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < source.length; i += 1) {
    const c = source.charCodeAt(i);
    if (inString) {
      if (c === 92) i += 1;
      else if (c === 34) inString = false;
    } else if (c === 34) inString = true;
    else if (c === 123 || c === 91) {
      depth += 1;
      if (depth > MAX_JSON_DEPTH) return true;
    } else if (c === 125 || c === 93) depth -= 1;
  }
  return false;
}

/**
 * Validate the text of one `familiar-digest` block.
 * `{ status, version?, items, invalid, skipped }` with `status`:
 *  - `ok`: version 1, `items` array read (maybe empty);
 *  - `version`: `v` is an integer other than 1, the block stays an ordinary code block (`version` says which);
 *  - `invalid`: not JSON, not an object, `v` missing or not an integer, or `items` not an array: nothing is drawn.
 * Never throws.
 */
function validateBlock(source) {
  const none = { items: [], invalid: [], skipped: 0 };
  let doc;
  if (typeof source !== 'string' || tooDeep(source)) return { status: 'invalid', ...none };
  try {
    doc = JSON.parse(source);
  } catch {
    return { status: 'invalid', ...none };
  }
  if (!isObject(doc) || !Number.isInteger(doc.v) || hasDuplicateMember(source)) return { status: 'invalid', ...none };
  if (doc.v !== VERSION) return { status: 'version', version: doc.v === 0 ? 0 : doc.v, ...none };
  if (!Array.isArray(doc.items)) return { status: 'invalid', ...none };
  return { status: 'ok', ...readItems(doc.items) };
}

module.exports = { FENCE_TAG, VERSION, MAX_JSON_DEPTH, tooDeep, hasDuplicateMember, ID_RE, UNSAFE_RE, hasUnsafe, validateBlock, readItems, key };
