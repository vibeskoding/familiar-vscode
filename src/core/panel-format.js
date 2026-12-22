'use strict';
// How the transcript writes figures (no `vscode` import, no Node module: the page bundles this file too). Every function takes
// `t(key, vars)`, the copy lookup of the caller (the host's `copy` or the page's table), so the words come from the catalogue.
// Figures follow FC-HDR-03 and FC-TRN-23: exact below 1,000; thousands with one decimal (6.7k), from 9,950 whole thousands (10k),
// from 999,500 millions with one decimal and no trailing zero (1M, 1.2M); each figure abbreviates on its own, rounded half up.

const THOUSAND = 1000;
const WHOLE_THOUSANDS_FROM = 9950;
const MILLIONS_FROM = 999500;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const KIB = 1024;
const MIB = 1024 * 1024;

/** A count of tokens or lines as the header pill writes it. `n` is a non-negative integer. O(1). */
function figure(n, t) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('a figure is a non-negative integer');
  if (n < THOUSAND) return String(n);
  if (n >= MILLIONS_FROM) {
    const tenths = Math.floor((n + 50000) / 100000);
    return t('fmt.m', { n: tenths % 10 ? `${Math.floor(tenths / 10)}.${tenths % 10}` : tenths / 10 });
  }
  if (n >= WHOLE_THOUSANDS_FROM) return t('fmt.k', { n: Math.floor((n + THOUSAND / 2) / THOUSAND) });
  const tenths = Math.floor((n + 50) / 100);
  return t('fmt.k', { n: `${Math.floor(tenths / 10)}.${tenths % 10}` });
}

/** Tokens in an agent tally (FC-TRN-07): exact below 1,000, else thousands with one decimal (`221.7k`), rounded half up. */
function tokens(n, t) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('a token count is a non-negative integer');
  return n < THOUSAND ? String(n) : t('fmt.k', { n: (Math.floor((n + 50) / 100) / 10).toFixed(1) });
}

/** Elapsed time: `42s`, `3m 5s`, `2h 7m` (the catalogue's fmt.time keys). `ms` is a non-negative number; fractions of a second are dropped. */
function duration(ms, t) {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  if (total < SECONDS_PER_MINUTE) return t('fmt.time.s', { s: total });
  if (total < SECONDS_PER_HOUR) return t('fmt.time.ms', { m: Math.floor(total / SECONDS_PER_MINUTE), s: total % SECONDS_PER_MINUTE });
  return t('fmt.time.hm', { h: Math.floor(total / SECONDS_PER_HOUR), m: Math.floor((total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE) });
}

/** A byte size as KiB or MiB with one decimal (`1.5 MiB`); below 1 KiB as KiB with one decimal too (never "0"). */
function size(bytes, t) {
  const value = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  const [unit, key] = value >= MIB ? [MIB, 'fmt.size.mib'] : [KIB, 'fmt.size.kib'];
  return t(key, { n: (Math.round((value / unit) * 10) / 10).toFixed(1) });
}

module.exports = { figure, tokens, duration, size, WHOLE_THOUSANDS_FROM, MILLIONS_FROM };
