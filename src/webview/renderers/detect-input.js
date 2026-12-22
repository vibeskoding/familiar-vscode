'use strict';
// The one input of format detection and the shape of one format's answer. Pure (no DOM, no Node, no `vscode`): the mobile app ports
// this and the folders' detect.js to Kotlin and checks both against test/fixtures/render/renderDetect.json.

/** How strong each clue is; the strongest match of any format wins (fence language, then MIME type, then magic bytes, then extension). */
const CONFIDENCE = Object.freeze({ lang: 4, mime: 3, magic: 2, name: 1 });
const LANG = /^[A-Za-z0-9_+#.-]{1,24}$/;
/** Characters of `head` that are looked at. */
const HEAD_CHARS = 512;

/** The fence's language: the first word of its info string when it is a plain word, else ''. */
const langOf = (info) => {
  const word = String(info || '').trim().split(/\s+/)[0] || '';
  return LANG.test(word) ? word.toLowerCase() : '';
};

/**
 * `{ lang, mime, ext, head }` of `{ lang, mime, name, head }` (all optional strings): `lang` as `langOf`, `mime` in lower case without
 * parameters, `ext` the last extension of the file name in lower case without the dot, `head` the first HEAD_CHARS characters (bytes of
 * a file are read as ISO-8859-1, one character each). O(length of `lang`, `mime` and `name`).
 */
function normalise(input = {}) {
  const text = (value) => (typeof value === 'string' ? value : '');
  const file = text(input.name).split(/[\\/]/).pop();
  const dot = file.lastIndexOf('.');
  return {
    lang: langOf(text(input.lang)),
    mime: text(input.mime).split(';')[0].trim().toLowerCase(),
    ext: dot > 0 ? file.slice(dot + 1).toLowerCase() : '',
    head: text(input.head).slice(0, HEAD_CHARS),
  };
}

/**
 * The detector of a format from its table: `kinds` is a list of `{ kind, langs, mimes, exts, magic(head) }` (every field but `kind`
 * optional). A named fence language decides alone: the other clues are not read, so an explicit ```text block is never re-guessed.
 * `inside: { langs, mimes }` names container types (xml, json) whose content `magic` may still name, as strongly as the container.
 * Returns `(normalised input) => { kind, confidence } | undefined`. O(kinds x table length).
 */
function detector(kinds) {
  const contained = (k, lang, mime, head) => {
    const { langs = [], mimes = [] } = k.inside || {};
    return (langs.includes(lang) || mimes.includes(mime)) && k.magic(head);
  };
  return ({ lang, mime, ext, head }) => {
    const inner = kinds.find((k) => k.inside && contained(k, lang, mime, head));
    if (inner) return { kind: inner.kind, confidence: lang ? CONFIDENCE.lang : CONFIDENCE.mime };
    const clues = lang
      ? [['lang', (k) => (k.langs || []).includes(lang)]]
      : [['mime', (k) => (k.mimes || []).includes(mime)], ['magic', (k) => Boolean(k.magic && head && k.magic(head))], ['name', (k) => (k.exts || []).includes(ext)]];
    for (const [clue, matches] of clues) {
      const found = kinds.find(matches);
      if (found) return { kind: found.kind, confidence: CONFIDENCE[clue] };
    }
    return undefined;
  };
}

module.exports = { normalise, detector, langOf, CONFIDENCE, HEAD_CHARS };
