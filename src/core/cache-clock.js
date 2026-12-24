'use strict';
// The prompt-cache clock of the composer (no `vscode` import; FC-CMP-08, parity row P2-080). The definition of the SPK-cache spike
// (spikes/cache/REPORT.md, 2026-12-22) with the reading rules of the shared conformance corpus (familiar-mobile `conformance/FORMAT.md`,
// section "Prompt-cache clock", corpusSha256 7170c02b...): the corpus is the authority, test/core/cache-clock.test.js runs all of its
// 76 `cacheClock` cases. Export shape for the mobile runner (`FAMILIAR_VSC_CACHE_CLOCK`): `cacheClock(records, now, context)`.
// Input: the parsed lines of the MAIN transcript in file order, `now` as an ISO 8601 UTC string on the caller's clock, and an optional
// `{ sessionState, hostOffsetMs }`. One backward scan, O(n) time and O(1) extra space; a caller reading only the tail of a file widens
// it while the result is `no_usage`.

const TTL_SECONDS = Object.freeze({ '5m': 300, '1h': 3600 });
/** Used only when nothing says otherwise (conservative). */
const DEFAULT_TTL = '5m';
/** Cooling is the last fifth of the lifetime: a presentation choice, not evidence. */
const COOLING_DIVISOR = 5;
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const SECONDS_PER_MINUTE = 60;
const MS_DIGITS = 3;
const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;
const DAYS_IN_MONTH = Object.freeze([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
const hidden = (reason) => ({ state: 'hidden', reason, ttl: null, minutes: null });
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y, m) => (m === 2 && isLeap(y) ? 29 : DAYS_IN_MONTH[m - 1]);

/** Days from 1970-01-01 to a civil date (proleptic Gregorian). */
function daysFromCivil(y, m, d) {
  const year = m <= 2 ? y - 1 : y;
  const era = Math.floor(year / 400);
  const yoe = year - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
}

/** Epoch milliseconds of `YYYY-MM-DDTHH:MM:SS[.f]Z` (the fraction cut to milliseconds), else undefined: an offset, a number or an impossible date is not a timestamp. */
function parseTimestamp(text) {
  const found = typeof text === 'string' ? TIMESTAMP.exec(text) : null;
  if (!found) return undefined;
  const [year, month, day, hour, minute, second] = found.slice(1, 7).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > daysIn(year, month) || hour > 23 || minute > 59 || second > 59) return undefined;
  const ms = Number((found[7] || '').padEnd(MS_DIGITS, '0').slice(0, MS_DIGITS));
  return ((daysFromCivil(year, month, day) * 24 + hour) * 60 + minute) * 60 * MS_PER_SECOND + second * MS_PER_SECOND + ms;
}

/** True for a main-thread reply that is not a failed turn (sidechain, API error and synthetic records are not). No timestamp is needed here. */
function isReply(record) {
  if (!isObject(record) || record.type !== 'assistant' || record.isSidechain === true || record.isApiErrorMessage === true) return false;
  return !(isObject(record.message) && record.message.model === '<synthetic>');
}

/** `{ read, write5m, write1h }` of a record. A `cache_creation` object with any key is the split and the aggregate is ignored; without one the aggregate counts as a 5m write. */
function usageOf(record) {
  const usage = isObject(record.message) && isObject(record.message.usage) ? record.message.usage : {};
  const split = isObject(usage.cache_creation) ? usage.cache_creation : {};
  const hasSplit = Object.keys(split).length > 0;
  return {
    read: count(usage.cache_read_input_tokens),
    write5m: hasSplit ? count(split.ephemeral_5m_input_tokens) : count(usage.cache_creation_input_tokens),
    write1h: hasSplit ? count(split.ephemeral_1h_input_tokens) : 0,
  };
}

/** The lifetime a record wrote: 5m when it wrote any 5m (also when both), 1h when it wrote only 1h, else undefined (a read-only record). */
function writeTtl(record) {
  const { write5m, write1h } = usageOf(record);
  if (write5m > 0) return '5m';
  return write1h > 0 ? '1h' : undefined;
}

/** A reply that can set the clock: it has a valid UTC timestamp. */
const qualifies = (record) => isReply(record) && parseTimestamp(record.timestamp) !== undefined;

/** The lifetime of the entry the record at `index` wrote or refreshed: its writes, else what it asked for, else the nearest earlier write, else the default. */
function ttlAt(records, index) {
  const record = records[index];
  const asked = record.promptCacheRequested;
  const own = writeTtl(record) || (asked === '5m' || asked === '1h' ? asked : undefined);
  if (own) return own;
  for (let j = index - 1; j >= 0; j -= 1) {
    const inherited = qualifies(records[j]) ? writeTtl(records[j]) : undefined;
    if (inherited) return inherited;
  }
  return DEFAULT_TTL;
}

/**
 * The clock: `{ state, reason, ttl, minutes }`. `hidden` (ttl and minutes null) with reason `busy` (`context.sessionState` is `working`: the
 * request in flight has already refreshed the cache but its record is not written), `compacted` (the last of the replies and the compaction
 * boundaries is a boundary), `no_usage` or `no_cache_tokens`; else `warm`, `cooling` (the last fifth) or `cold` (minutes 0). Minutes round up.
 * The host's now is `now + context.hostOffsetMs`; elapsed time is clamped at 0, and a later record wins a tie in time.
 */
function cacheClock(records, now, context) {
  const ctx = isObject(context) ? context : {};
  if (ctx.sessionState === 'working') return hidden('busy');
  const hostNow = parseTimestamp(now) + (Number.isInteger(ctx.hostOffsetMs) ? ctx.hostOffsetMs : 0);
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (isObject(record) && record.type === 'system' && record.subtype === 'compact_boundary') return hidden('compacted');
    if (qualifies(record)) return clockOf(records, i, hostNow);
  }
  return hidden('no_usage');
}

function clockOf(records, index, hostNow) {
  const { read, write5m, write1h } = usageOf(records[index]);
  if (read + write5m + write1h === 0) return hidden('no_cache_tokens');
  const ttl = ttlAt(records, index);
  const ttlMs = TTL_SECONDS[ttl] * MS_PER_SECOND;
  const remaining = ttlMs - Math.max(0, hostNow - parseTimestamp(records[index].timestamp));
  if (remaining <= 0) return { state: 'cold', reason: null, ttl, minutes: 0 };
  return { state: remaining * COOLING_DIVISOR <= ttlMs ? 'cooling' : 'warm', reason: null, ttl, minutes: Math.ceil(remaining / MS_PER_MINUTE) };
}

/** The lifetime of the real reply at `index` while a turn works: as `ttlAt`, but an earlier write counts without a timestamp too (a full lifetime has no age). */
function workingTtlAt(records, index) {
  const record = records[index];
  const asked = record.promptCacheRequested;
  const own = writeTtl(record) || (asked === '5m' || asked === '1h' ? asked : undefined);
  if (own) return own;
  for (let j = index - 1; j >= 0; j -= 1) {
    const inherited = isReply(records[j]) ? writeTtl(records[j]) : undefined;
    if (inherited) return inherited;
  }
  return DEFAULT_TTL;
}

/** While a turn works: hidden where there is nothing to show (`compacted`, `no_usage`, `no_cache_tokens`), else the full lifetime of the last real reply, warm. */
function fullLifetime(records) {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (isObject(record) && record.type === 'system' && record.subtype === 'compact_boundary') return hidden('compacted');
    if (!isReply(record)) continue;
    const { read, write5m, write1h } = usageOf(record);
    if (read + write5m + write1h === 0) return hidden('no_cache_tokens');
    const ttl = workingTtlAt(records, i);
    return { state: 'warm', reason: null, ttl, minutes: TTL_SECONDS[ttl] / SECONDS_PER_MINUTE };
  }
  return hidden('no_usage');
}

/**
 * The clock of the panel's footer, with the working state (decision D-clock; shared corpus area `workingClock`, familiar-mobile
 * `conformance/FORMAT.md`). `context.working` counts only as JSON `true`. Not working: exactly `cacheClock(records, now, { hostOffsetMs })`.
 * Working: the turn's own requests keep refreshing the cache and their records arrive only when each request ends (p99 about 55 s), so an age
 * would show a false cooling or cold; the clock shows the full lifetime of the last real reply, warm, never cooling or cold, and reads neither
 * `now` nor the host offset. A real reply needs no timestamp while working. Never returns the reason `busy`. The shared `cacheClock` is
 * unchanged. O(n) time (one backward scan), O(1) space.
 */
function workingClock(records, now, context) {
  const ctx = isObject(context) ? context : {};
  if (ctx.working === true) return fullLifetime(records);
  return cacheClock(records, now, { hostOffsetMs: ctx.hostOffsetMs });
}

module.exports = { TTL_SECONDS, DEFAULT_TTL, parseTimestamp, isReply, qualifies, usageOf, cacheClock, workingClock };
