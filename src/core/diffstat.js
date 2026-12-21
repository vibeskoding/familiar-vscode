'use strict';
// The header pill of the chat panel: parse `git diff --raw --numstat -z`, count and format the figures, and word the tooltip
// (contract FC-HDR-03 to 07). No `vscode` import and no process: pure functions over text.
const path = require('path');
const { copy } = require('./panel-copy');

const MINUS = '\u2212';
const THOUSAND = 1000;
/** From here a figure shows whole thousands (10k): one decimal would round 9,950 to "10.0k" (FC-HDR-03, our rule for the rest). */
const WHOLE_THOUSANDS_FROM = 9950;
/** From here a figure shows millions: 999,500 would round to "1000k" (FC-TRN-23, the same rule for the compaction divider). */
const MILLIONS_FROM = 999500;
const MILLION_ROUNDING = 50000;
const TENTH_OF_MILLION = 100000;
const TENTHS_ROUNDING = 50;
const TENTH_OF_THOUSAND = 100;
const NUMSTAT = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/;

/**
 * The changed files of `git diff --raw --numstat -z -M`: the raw records (`:<modes> <ids> <status>`, then the path, or two
 * paths for a rename or copy) come first, then one numstat record per file in the same order (`<added>\t<removed>\t<path>`, or
 * `<added>\t<removed>\t` and then the old and the new path for a rename). Returns `[{ status, path, oldPath?, added, removed, binary }]`
 * where `status` is the first letter of git's (A, M, D, R, C, T, U), and `binary` marks a file whose counts git prints as `-`
 * (it counts no lines). A record that cannot be read is skipped. O(length) time, O(files) space.
 */
function parseDiff(stdout) {
  const tokens = String(stdout || '').split('\0');
  if (tokens[tokens.length - 1] === '') tokens.pop();
  const raw = [];
  const counts = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.startsWith(':')) {
      const letter = token.slice(token.lastIndexOf(' ') + 1)[0];
      const twoPaths = letter === 'R' || letter === 'C';
      const entry = twoPaths ? { status: letter, oldPath: tokens[i + 1], path: tokens[i + 2] } : { status: letter, path: tokens[i + 1] };
      i += twoPaths ? 2 : 1;
      if (entry.path !== undefined) raw.push(entry);
      continue;
    }
    const m = NUMSTAT.exec(token);
    if (!m) continue;
    if (m[3] === '') i += 2;
    counts.push({ added: m[1] === '-' ? 0 : Number(m[1]), removed: m[2] === '-' ? 0 : Number(m[2]), binary: m[1] === '-' });
  }
  return raw.map((entry, i) => ({ ...entry, ...(counts[i] || { added: 0, removed: 0, binary: false }) }));
}

/** `{ files, added, removed }` over `entries` (each `{ added, removed }`). O(files). */
function summarize(entries) {
  let added = 0;
  let removed = 0;
  for (const e of entries) {
    added += e.added;
    removed += e.removed;
  }
  return { files: entries.length, added, removed };
}

/**
 * A line count as the pill shows it: exact below 1,000; a k and one decimal in the thousands (6.7k), rounded half up; from 9,950
 * whole thousands (10k); from 999,500 millions with one decimal and no trailing zero (1M, 1.2M). Each figure abbreviates on its own. `n` is a non-negative integer. O(1).
 */
function formatCount(n) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('a count is a non-negative integer');
  if (n < THOUSAND) return String(n);
  if (n >= MILLIONS_FROM) {
    // One decimal, rounded half up, and no trailing zero: 1M, 1.2M (FC-TRN-23).
    const tenths = Math.floor((n + MILLION_ROUNDING) / TENTH_OF_MILLION);
    return copy('hdr.diff.m', { n: tenths % 10 ? `${Math.floor(tenths / 10)}.${tenths % 10}` : tenths / 10 });
  }
  if (n >= WHOLE_THOUSANDS_FROM) return copy('hdr.diff.k', { n: Math.floor((n + THOUSAND / 2) / THOUSAND) });
  const tenths = Math.floor((n + TENTHS_ROUNDING) / TENTH_OF_THOUSAND);
  return copy('hdr.diff.k', { n: `${Math.floor(tenths / 10)}.${tenths % 10}` });
}

/**
 * What the header shows for a diff `summary` of the folder `cwd`: `{ added: '+357', removed: '\u221277' | null, aria, tip }`, or
 * null when nothing changed (no pill). Nothing removed: only the added figure. Nothing added but something removed: both. A
 * file that only changed in a way that counts no lines (binary, empty) still shows the pill, as "+0". O(1).
 */
function pillView(summary, cwd) {
  if (!summary || summary.files < 1) return null;
  const folder = path.basename(cwd) || cwd;
  const figures = { added: summary.added, removed: summary.removed };
  return {
    added: `+${formatCount(summary.added)}`,
    removed: summary.removed > 0 ? `${MINUS}${formatCount(summary.removed)}` : null,
    aria: copy('hdr.diff.aria', figures),
    tip: copy(summary.files === 1 ? 'hdr.diff.tip.one' : 'hdr.diff.tip', { ...figures, files: summary.files, folder }),
  };
}

/** The dash shown in place of the figures while the folder is not read. */
const NOT_COUNTED = '\u2013';
const NOT_COUNTED_COPY = { untrusted: 'hdr.diff.untrusted', outside: 'hdr.diff.outside' };

/**
 * What the header shows where the figures would be when the folder is not read (`reason` from panel-trust: `untrusted` or
 * `outside`): a muted dash with a tooltip that says why. `off: true` tells the webview to draw it muted. O(1).
 */
function offView(reason) {
  const tip = copy(NOT_COUNTED_COPY[reason]);
  return { added: NOT_COUNTED, removed: null, aria: tip, tip, off: true };
}

module.exports = { parseDiff, summarize, formatCount, pillView, offView, MINUS, NOT_COUNTED };
