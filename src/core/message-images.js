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

/** True when `name` has the shape of a file Familiar wrote. */
const isOwnFile = (name) => OWN_FILE.test(name);

/** `text` without the mention lines of files Familiar wrote that are no pictures (a dropped document), and their paths. O(length). */
function splitOwnFiles(text) {
  const names = [];
  const lines = String(text).split('\n').filter((line) => {
    const m = MENTION_LINE.exec(line.trim());
    const name = m ? m[1] || m[2] : '';
    if (!isOwnFile(name)) return true;
    names.push(name);
    return false;
  });
  return { text: names.length ? lines.join('\n').trimEnd() : text, names };
}

/** The image file a mention line names, else ''. O(length). */
function mentionedImage(line) {
  const m = MENTION_LINE.exec(line.trim());
  const name = m ? m[1] || m[2] : '';
  return IMAGE_FILE.test(name) ? name : '';
}

/**
 * The lines of a joined record without the mention lines of the messages before the last one, their names added to `names`; a token of a later
 * message is raised by the pictures of the earlier ones. A message ends at its run of mention lines. O(length).
 */
function ungroup(lines, names) {
  const out = [];
  let before = 0;
  let inRun = false;
  for (const line of lines) {
    const name = mentionedImage(line);
    if (name && OWN_FILE.test(name)) {
      names.push(name);
      inRun = true;
      continue;
    }
    if (inRun) {
      before = names.length;
      inRun = false;
    }
    out.push(before ? line.replace(TOKEN, (_, n) => `[Image #${before + Number(n)}]`) : line);
  }
  return out;
}

/** A line that only opens or closes the CLI's wrapper around a long paste, as `<pasted_content id="ac2e">` and `</pasted_content id="ac2e">`: it says nothing to the reader. */
const WRAPPER_LINE = /^<\/?pasted_content\b[^>]*>$/;

/**
 * The text of a message as the bubble shows it, and the paths of the images it names, in order: blank lines at both ends are dropped, so are the
 * wrapper lines of a long paste at both ends and the image `@path` lines (the trailing ones, and anywhere those of Familiar's own files; the
 * pictures are drawn instead). Any other mention in the middle of the text stays. The transcript itself is never changed: Copy still takes the
 * whole record. O(length).
 */
function splitImageMentions(text) {
  const lines = String(text).split('\n');
  const trailing = [];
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
  while (end > start) {
    const name = mentionedImage(lines[end - 1]);
    if (!name) break;
    trailing.push(name);
    end -= 1;
  }
  trailing.reverse();
  trim();
  const names = [];
  const rest = ungroup(lines.slice(start, end), names);
  names.push(...trailing);
  return { text: rest.join('\n').trimEnd(), names };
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

module.exports = { TOKEN, splitImageMentions, splitOwnFiles, isOwnFile, segments };
