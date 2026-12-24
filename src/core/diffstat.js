'use strict';
// The header pill of the chat panel: format the figures of the session's edits (diffrebuild.summary) and word the tooltip
// (contract FC-HDR-03 to 07). No `vscode` import and no process: pure functions.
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
 * What the header shows for the `summary` (`{ files, added, removed }`, diffrebuild.summary) of the session in folder `cwd`: `{ added: '+357', removed: '\u221277' | null, aria, tip }`, or
 * null when the session edited no file (no pill). Nothing removed: only the added figure. Nothing added but something removed: both. A
 * file whose edits count no lines (an empty write) still shows the pill, as "+0". O(1).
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

module.exports = { formatCount, pillView, MINUS };
