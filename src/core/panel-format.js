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

const pad2 = (n) => String(n).padStart(2, '0');
const MINUTES_PER_HOUR = 60;
const MS_PER_MINUTE = 60000;

/** `YYYY-MM-DD HH:mm` of `ms` shifted by `offsetMinutes` (the zone's offset from UTC), read from the UTC fields of the shifted time. */
function dateTime(ms, offsetMinutes) {
  const d = new Date(ms + offsetMinutes * MS_PER_MINUTE);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/**
 * A moment for the compaction divider: `hm` is the local `HH:mm`, `full` is `YYYY-MM-DD HH:mm +07:00` and `utc` the same instant in UTC (`... Z`).
 * `offsetMinutes` is the zone offset east of UTC; by default the machine's own at that moment (so a daylight-saving change is honoured). `ms` must be
 * a positive finite number, else undefined. O(1).
 */
function localStamp(ms, offsetMinutes) {
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  const offset = Number.isInteger(offsetMinutes) ? offsetMinutes : -new Date(ms).getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  const local = dateTime(ms, offset);
  return { hm: local.slice(11), full: `${local} ${sign}${pad2(Math.floor(abs / MINUTES_PER_HOUR))}:${pad2(abs % MINUTES_PER_HOUR)}`, utc: `${dateTime(ms, 0)}Z` };
}

const NORMAL_WINDOW = 200000;
const LARGE_WINDOW = 1000000;

/**
 * The window a compaction of `before` tokens was a share of: the session's current window `current` (its context ring's limit), else 200k; a figure
 * above it can only have fitted the large one (1M). The CLI states no window in the boundary record and the capability snapshot has none per model, so
 * this follows the ring; the model of the moment is not in the record. O(1).
 */
function windowFor(before, current) {
  const base = Number.isFinite(current) && current > 0 ? current : NORMAL_WINDOW;
  return before > base ? Math.max(base, LARGE_WINDOW) : base;
}

module.exports = { windowFor, localStamp, figure, tokens, duration, size, WHOLE_THOUSANDS_FROM, MILLIONS_FROM };
