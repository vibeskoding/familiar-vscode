'use strict';
// The /usage view and the account rows of /status (core/plan-usage.js holds the answers, core/usage-view.js the words). The usage view shows the last answer
// at once with its age and then draws the new one in the same view; the CLI is asked only here, for a view that is open.
const { copy } = require('../../core/panel-copy');
const view = require('../../core/usage-view');

/** The note over the rows: how old they are, and why there is nothing newer. */
function noteOf(answer, why, account, now) {
  const parts = answer ? [view.ageText(answer.takenAt, now)] : [];
  const reason = view.whyText(why || (answer && !answer.limits.length && !view.extraRow(answer.extra) ? 'empty' : ''), account);
  return [...parts, ...(reason ? [reason] : [])].join('. ');
}

/** The body of the view: the plan's rows when there are any, then the session's own figures (`session()` reads them anew). */
function bodyOf(parts, { note, answer, later, now }) {
  const { session, refresh, terminal } = parts;
  const limits = view.limitRows(answer, now);
  return {
    ...(note ? { note } : {}),
    sections: [
      ...(limits.length ? [{ heading: copy('usage.section.limits'), rows: limits }] : []),
      { heading: copy('usage.section.session'), rows: session() },
    ],
    buttons: [later ? undefined : refresh, terminal()],
    ...(later ? { more: true, later } : {}),
  };
}

/** Ask who is signed in, then for the limits: what to draw when both came back (or did not). */
async function answerOf(service) {
  let account;
  let found;
  try {
    account = await service.account();
    found = await service.refresh(account);
  } catch (err) {
    found = { why: err && err.code === 'EOLD' ? 'old' : 'failed' };
  }
  // A login without limits shows none, whatever was read for the login before; a question that failed keeps the last rows and says why.
  const answer = found.none ? undefined : service.cached();
  const now = service.clock();
  return { note: noteOf(answer, found.why, account, now), answer, now };
}

/**
 * The usage view of `entry`. `parts`: `{ session(), terminal() }`, the session's rows and the terminal button. Without the service (a host that cannot
 * ask the CLI) it shows the session's figures only.
 */
async function usageView(service, parts) {
  if (!service) return { sections: [{ heading: copy('usage.section.session'), rows: parts.session() }], buttons: [parts.terminal()] };
  await service.load().catch(() => undefined);
  const start = () => {
    const answer = service.cached();
    const now = service.clock();
    const note = answer ? copy('usage.updating', { age: view.ageText(answer.takenAt, now) }) : copy('usage.loading');
    const later = async () => bodyOf(all, await answerOf(service));
    return bodyOf(all, { note, answer, later, now });
  };
  const all = { ...parts, refresh: { label: copy('usage.refresh'), go: async () => start() } };
  return start();
}

/** The account section of /status: who the CLI is signed in as now, or that it could not be read. Undefined without the service. */
async function accountSection(service) {
  if (!service) return undefined;
  let rows;
  try {
    rows = view.accountRows(await service.account());
  } catch {
    rows = [{ label: copy('account.section'), value: copy('account.unread') }];
  }
  return { heading: copy('account.section'), rows };
}

module.exports = { usageView, accountSection };
