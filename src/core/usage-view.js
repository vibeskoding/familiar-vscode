'use strict';
// The words and rows of the Usage and Status views and of the Usage row of the command menu (no `vscode` import), from an answer of plan-usage.js and an
// account of account-status.js. A row with a time carries it as `when` and `{when}` in its words: the page writes it in the user's own time zone
// (when-text.js), which over Remote-SSH is not the zone of the machine the extension runs on. Every function is O(rows).
const { copy } = require('./panel-copy');

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PERCENT = 100;
/** What the page replaces with the time. */
const WHEN = '{when}';

/** `monthly_all` as `Monthly all`: a kind this version does not know, readable. */
const readable = (kind) => {
  const words = kind.replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : kind;
};

function limitName({ kind, scope }) {
  if (kind === 'session') return copy('usage.kind.session');
  const name = kind === 'weekly_all' || kind === 'weekly_scoped' ? copy('usage.kind.week') : readable(kind);
  return scope ? `${name} · ${scope}` : name;
}

/** "Resets {when}", or that the time has passed, with the time; `{}` without one. */
function resetFacts(resetsAt, now = Date.now()) {
  if (!Number.isFinite(resetsAt)) return {};
  return { hint: copy(resetsAt > now ? 'usage.resets' : 'usage.resetDue', { when: WHEN }), when: resetsAt };
}

/** How old an answer is. */
function ageText(takenAt, now = Date.now()) {
  const age = Math.max(0, now - takenAt);
  if (age < MINUTE) return copy('usage.age.now');
  if (age < HOUR) return copy('usage.age.minutes', { n: Math.floor(age / MINUTE) });
  if (age < DAY) return copy('usage.age.hours', { n: Math.floor(age / HOUR) });
  return copy('usage.age.days', { n: Math.floor(age / DAY) });
}

/** The server's reading of a row for its meter; a share of 80 % or more is a warning also when the server says nothing (command-view.js). */
const levelOf = (severity) => (severity === 'critical' ? 'error' : severity === 'warning' ? 'warn' : undefined);

function limitRow(limit, now) {
  const level = levelOf(limit.severity);
  return {
    label: limitName(limit), value: `${Math.round(limit.percent)}%`, ...resetFacts(limit.resetsAt, now),
    meter: { used: limit.percent, limit: PERCENT, ...(level ? { level } : {}) },
  };
}

/** An amount in the minor units of its currency (cents for USD), as money. */
function money(minor, currency) {
  try {
    const format = new Intl.NumberFormat('en-US', { style: 'currency', currency });
    return format.format(minor / 10 ** format.resolvedOptions().maximumFractionDigits);
  } catch {
    return `${minor} ${currency}`;
  }
}

/** The usage credits of the billing period, when there are any: off and unused is nothing to show. */
function extraRow(extra) {
  if (!extra || (!extra.enabled && !extra.used)) return undefined;
  const used = extra.used === null ? undefined : money(extra.used, extra.currency);
  const value = used && extra.limit !== null ? copy('usage.extra.of', { used, limit: money(extra.limit, extra.currency) }) : used || copy('cmd.on');
  const meter = extra.used !== null && extra.limit > 0 ? { meter: { used: extra.used, limit: extra.limit } } : {};
  return { label: copy('usage.extra'), value, ...(extra.enabled ? {} : { hint: copy('usage.extra.off') }), ...meter };
}

/** The rows of the plan limits section. */
function limitRows(answer, now = Date.now()) {
  if (!answer) return [];
  const extra = extraRow(answer.extra);
  return [...answer.limits.map((limit) => limitRow(limit, now)), ...(extra ? [extra] : [])];
}

/** The sentence for why there are no limits (`noLimitsReason`, or a failed question). */
function whyText(why, account) {
  if (!why) return '';
  return copy(`usage.none.${why}`, why === 'cloud' ? { cloud: (account && account.cloud) || copy('account.how.cloud') } : undefined);
}

/** The figure of the Usage row in the command menu, from the meter the server marks active: "17% of the week", or ''. */
function figureText(limit) {
  if (!limit) return '';
  const percent = Math.round(limit.percent);
  if (limit.kind === 'session') return copy('usage.figure.session', { percent });
  if (limit.kind === 'weekly_all') return copy('usage.figure.week', { percent });
  if (limit.kind === 'weekly_scoped' && limit.scope) return copy('usage.figure.scoped', { percent, scope: limit.scope });
  return copy('usage.figure.other', { percent });
}

function howText(account) {
  const words = {
    claude: () => copy('account.how.claude'),
    longToken: () => copy('account.how.longToken'),
    token: () => copy(account.host ? 'account.how.gateway' : 'account.how.token'),
    apiKey: () => copy('account.how.apiKey'),
    helper: () => copy('account.how.helper'),
    cloud: () => account.cloud || copy('account.how.cloud'),
    none: () => copy('account.how.none'),
  };
  const how = (words[account.how] || (() => copy('account.how.other')))();
  return account.host ? `${how} · ${account.host}` : how;
}

/** The day the login ends, or that it has passed. */
function endRow(ends, now) {
  if (ends === null) return undefined;
  const value = ends > now ? WHEN : copy('account.ended', { day: WHEN });
  return { label: copy('account.ends'), value, when: ends, whenDay: true };
}

const planText = (plan) => (plan ? copy('account.plan.name', { plan: readable(plan) }) : '');

/** The rows of the account section of /status; a fact the CLI did not give has no row. */
function accountRows(account, now = Date.now()) {
  const rows = [
    ['account.email', account.email],
    ['account.organization', account.organization],
    ['account.plan', planText(account.plan)],
    ['account.how', howText(account)],
  ].filter(([, value]) => value).map(([key, value]) => ({ label: copy(key), value }));
  const ends = endRow(account.loginEndsAt, now);
  return ends ? [...rows, ends] : rows;
}

module.exports = { limitName, resetFacts, ageText, limitRows, extraRow, whyText, figureText, howText, accountRows };
