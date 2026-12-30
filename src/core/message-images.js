'use strict';
// The pictures of a user message (no `vscode` import). Two things name a picture in a transcript record: an `[Image #N]` token in the text
// (the CLI's own form, which the composer writes too) and a trailing `@path` line that names an image file (how Familiar passes a file to
// the CLI). The pictures of a message are numbered from 1: the image blocks of the record first, then the `@path` lines in order; token N
// stands for picture N. The CLI may join several waiting messages into one record: each ends in its own `@path` lines and numbers its tokens
// from 1, so those lines are read anywhere when they name a file Familiar wrote, and each message's tokens are counted on from the pictures before
// it. Pure functions of text, O(length).

/** One token: `[Image #3]`. */
const TOKEN = /\[Image #(\d+)\]/g;
const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp)$/i;
/** A mention line as `composer-logic` writes it: `@path`, or `@"path"` when the path holds a space or an @. */
const MENTION_LINE = /^@(?:"([^"\n]+)"|(\S+))$/;
/** A file Familiar wrote for a pasted or dropped picture (`panel-composer`), by the shape of its path. */
const OWN_FILE = /[\\/]attachments[\\/](?:paste-[0-9a-f]{16}\.[a-z]+|drop-[0-9a-f]{16}[\\/][^\\/]+)$/;

/** A line that only opens or closes the CLI's wrapper around a long paste, as `<pasted_content id="ac2e">` and `</pasted_content id="ac2e">`: it says nothing to the reader. */
const WRAPPER_LINE = /^<\/?pasted_content\b[^>]*>$/;

/**
 * The two lines the CLI's paste wrapper adds around a long paste, anywhere in a message: not shown. In a paste that holds such lines itself the CLI
 * writes a `\` behind their `<` (2.1.357, 2026-12-31).
 */
const PASTE_TAG = /^[ \t]*<\\?\/?pasted_content id="[0-9A-Za-z]{1,16}">[ \t]*$/;
const PASTE_TAG_LINE = /^[ \t]*<(\\?)\/?pasted_content id="([0-9A-Za-z]{1,16})">[ \t]*$/gm;
const LEADING_BLANKS = /^(?:[ \t]*\r?\n)+/;

/**
 * `text` without the line breaks and blank lines at its end; blanks on the last line with words stay. A walk from the end: a pattern anchored
 * at the end only would restart at every line break of the text (quadratic). O(length of the blank end).
 */
function dropTrailingBlanks(text) {
  let end = text.length;
  for (let at = end; at > 0;) {
    const char = text[at - 1];
    if (char === ' ' || char === '\t') at -= 1;
    else if (char === '\n') {
      at -= text[at - 2] === '\r' ? 2 : 1;
      end = at;
    } else break;
  }
  return text.slice(0, end);
}

/** `text` as it was typed: no paste wrapper lines, no blank lines at its ends. O(length). */
const typedText = (text) => dropTrailingBlanks(text.replace(PASTE_TAG_LINE, (line, marked) => (marked ? line : '')).replace(LEADING_BLANKS, ''));

/**
 * `text` as shown and given back: as typed, and without the wrapper lines of an earlier sending that were typed with it. Those are the marked ones with the
 * id of a wrapper of this very message (the CLI has one id a session); any other marked line is words the user pasted. `whole` is the message `text` is from. O(length).
 */
function viewText(text, whole = text) {
  const ids = new Set(Array.from(whole.matchAll(PASTE_TAG_LINE), ([, marked, id]) => (marked ? '' : id)));
  return typedText(text.replace(PASTE_TAG_LINE, (line, marked, id) => (marked && ids.has(id) ? '' : line)));
}

/** True when `name` has the shape of a file Familiar wrote. */
const isOwnFile = (name) => OWN_FILE.test(name);
/** An absolute path, as a picked or dropped file is named. */
const ABSOLUTE = /^(?:\/|~[\\/]|[A-Za-z]:[\\/]|\\\\)/;
/** A selection mention (`path#L3-5`) names lines of an open file, not an attached one. */
const LINE_SUFFIX = /#L?\d+(?:-\d+)?$/;
/** Something that reads as a path: it has a folder or an extension. */
const PATH_LIKE = /[\\/]|\.[A-Za-z0-9]+$/;

/** What a mention line names, else ''. O(length). */
function mentioned(line) {
  const m = MENTION_LINE.exec(line.trim());
  return m ? m[1] || m[2] : '';
}

/** `image` or `file` when a trailing mention line of `name` is an attached file, else ''. */
function attachedKind(name) {
  if (IMAGE_FILE.test(name)) return 'image';
  return isOwnFile(name) || (ABSOLUTE.test(name) && !LINE_SUFFIX.test(name)) ? 'file' : '';
}

/** The token of picture `number`; `token` as written when the number is too large to be exact. */
const raised = (token, number) => (Number.isSafeInteger(number) ? `[Image #${number}]` : token);

/**
 * The lines of a joined record without the mention lines of Familiar's files, their names added to `found`; a token of a later message is raised
 * by the pictures of the earlier ones. A message ends at its run of mention lines. O(length).
 */
function ungroup(lines, found) {
  const out = [];
  let before = 0;
  let inRun = false;
  for (const line of lines) {
    const name = mentioned(line);
    if (isOwnFile(name)) {
      found[attachedKind(name)].push(name);
      inRun = true;
      continue;
    }
    if (inRun) {
      before = found.image.length;
      inRun = false;
    }
    out.push(before ? line.replace(TOKEN, (token, n) => raised(token, before + Number(n))) : line);
  }
  return out;
}

/**
 * The lines from `start` to `end` without the attached files of the trailing run of mention lines, and those files by kind. A relative mention
 * in the run (the editor's file) stays where it is. O(length).
 */
function takeTrailing(lines, start, end) {
  const found = { image: [], file: [] };
  const kept = [];
  let at = end;
  for (; at > start; at -= 1) {
    const name = mentioned(lines[at - 1]);
    const kind = name && attachedKind(name);
    if (kind) found[kind].push(name);
    else if (PATH_LIKE.test(name)) kept.push(lines[at - 1]);
    else break;
  }
  return { lines: [...lines.slice(start, at), ...kept.reverse()], image: found.image.reverse(), file: found.file.reverse() };
}

/**
 * The text of a message as the bubble shows it, the paths of the images it names (`names`) and of the other files attached to it (`files`), in
 * order: blank lines at both ends are dropped, so are the wrapper lines of a long paste and the `@path` lines of attached files
 * (the trailing ones, and anywhere those of Familiar's own; chips are drawn instead). Any other mention stays. The transcript itself is never
 * changed: Copy still takes the whole record. O(length).
 */
function splitImageMentions(text) {
  const lines = String(text).split('\n');
  let start = 0;
  let end = lines.length;
  const blank = (i) => lines[i].trim() === '';
  const trim = () => {
    while (start < end && blank(start)) start += 1;
    while (end > start && blank(end - 1)) end -= 1;
  };
  trim();
  if (start < end && WRAPPER_LINE.test(lines[start].trim())) start += 1;
  if (end > start && WRAPPER_LINE.test(lines[end - 1].trim())) end -= 1;
  trim();
  const trailing = takeTrailing(lines, start, end);
  const found = { image: [], file: [] };
  const rest = ungroup(trailing.lines, found);
  const shown = viewText(rest.join('\n'), String(text));
  return { text: shown.trim() && shown.trimEnd(), names: [...found.image, ...trailing.image], files: [...found.file, ...trailing.file] };
}

/** `text` as a list of `{ text }` and `{ image: n }` parts, in order, the tokens of pictures 1..`count` cut out (a token beyond `count` stays text). O(length). */
function segments(text, count) {
  const out = [];
  let at = 0;
  for (const m of String(text).matchAll(TOKEN)) {
    const n = Number(m[1]);
    if (n < 1 || n > count) continue;
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ image: n });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

module.exports = { TOKEN, PASTE_TAG, WRAPPER_LINE, splitImageMentions, isOwnFile, segments, typedText, viewText };
