'use strict';
// The strings of the decision digest: the inline card, the footer chip and the dialog (no `vscode` import). Keys follow section 10 of
// docs/chat-panel/design/decision-digest.md and are shared with the mobile app. Every key starts with `digest.`, so the transcript page
// receives all of them (panel-copy.js: TRANSCRIPT_PREFIXES). Plural forms are separate `.one` keys, chosen by the caller with
// `Intl.PluralRules` (the locale decides which form a count takes); `digest.undo.text` is the text the panel sends and is never localised.
// Ages come from `Intl.RelativeTimeFormat`, so there is no age key. Keys marked "ours" are not in the spec's table.

const COPY = Object.freeze({
  'digest.title': 'Decisions',
  'digest.close': 'Close Decisions', // ours
  'digest.card.aria': 'Decisions, {n} waiting', // ours: the inline card
  'digest.card.aria.one': 'Decisions, 1 waiting', // ours: plural form
  'digest.card.summary': '{waiting} waiting · {decided} decided', // ours
  'digest.card.summary.none': 'Nothing waiting · {decided} decided', // ours
  'digest.openAll': 'Open all', // ours
  'digest.header': 'Decisions: {waiting} waiting · {decided} decided', // ours: the header button's name and tooltip
  'digest.header.none': 'Decisions: nothing waiting · {decided} decided', // ours
  'digest.chip.waiting': '{n} waiting',
  'digest.chip.decided': '{n} decided',
  'digest.chip.aria': '{n} decisions waiting. Open the list',
  'digest.chip.aria.one': '1 decision waiting. Open the list', // ours: plural form
  'digest.chip.aria.decided': '{n} decisions to review. Open the list', // ours: nothing waiting, decided items unseen
  'digest.chip.aria.decided.one': '1 decision to review. Open the list', // ours
  'digest.summary': '{waiting} decisions waiting · {decided} decided',
  'digest.summary.one': '1 decision waiting · {decided} decided', // ours: plural form
  'digest.summary.none': 'Nothing waiting · {decided} decided',
  'digest.sec.waiting': 'Waiting for you',
  'digest.sec.decided': 'Decided for you',
  'digest.sec.earlier': 'Earlier',
  'digest.rec': 'Recommended',
  'digest.other': 'Something else…',
  'digest.reply': 'Reply…',
  'digest.sends': 'Sends: {text}',
  'digest.undo': 'Undo',
  'digest.undo.text': 'undo #{n}',
  'digest.seen.mark': 'Mark as seen', // ours
  'digest.explain': 'Explain', // ours
  'digest.explain.asked': 'Asked', // ours
  'digest.search': 'Search decisions', // ours
  'digest.search.found': '{n} of {total}', // ours
  'digest.search.none': 'No decisions match', // ours
  'digest.draft': 'Put in the composer',
  'digest.age.aria': 'Asked {age}', // ours
  'digest.new': '{n} new. Show',
  'digest.more': 'Show {n} more options',
  'digest.more.items': 'Show {n} more',
  'digest.text.more': 'Show more',
  'digest.text.less': 'Show less',
  'digest.state.sending': 'Sending…', // ours: card.state.sending is not on the transcript page
  'digest.state.queued': 'Queued until the agent is free',
  'digest.state.answered': 'Answered: {text}',
  'digest.state.elsewhere': 'Answered in the session: {text}',
  'digest.state.undone': 'Undo requested',
  'digest.state.superseded': 'Replaced by a newer version',
  'digest.state.seen': 'Seen',
  'digest.state.failed': 'Not sent',
  'digest.retry': 'Retry',
  'digest.disabled.waiting': 'The session is waiting for an answer. Answer the request above first',
  'digest.disabled.ended': 'This session is not running. You can put the answer in the composer',
  'digest.stale': 'This changed. Review it again.', // ours: a click on a row the host has replaced since it was drawn
  'digest.invalid': '{n} items could not be read',
  'digest.invalid.one': '1 item could not be read', // ours: plural form
  'digest.version': 'This list uses a newer format. Update Familiar to use it',
  'digest.unsafe': 'This option has hidden characters. Use "Something else…"',
  'digest.escape': 'U+{hex}', // ours: a hidden character shown as a chip
  'digest.tag.text': 'Read from text',
  'digest.empty.title': 'No decisions yet',
  'digest.empty.body': 'When the agent asks you something or decides for you, it appears here.',
  'digest.loading': 'Reading the session',
  'digest.live': '{n} decisions waiting',
  'digest.live.one': '1 decision waiting', // ours: plural form
  'digest.live.failed': 'Not sent', // ours: the one assertive announcement
  'digest.menu': 'Decisions',
  'digest.list.aria': 'Decisions', // ours
  'digest.options.aria': 'Options for {id}', // ours
  'digest.option.aria': '{label}, recommended', // ours
  'digest.row.aria': '{id}, {text}', // ours
  'digest.row.aria.decision': '#{n}, {text}', // ours
  'digest.age.tip': 'Asked {time}', // ours: tooltip with the absolute time and offset
  'setting.answerMode': 'Answer buttons send at once',
});

/** The plural form of `key` for `count`: `<key>.one` when the locale's rule says "one" and that key exists, else `key`. O(1). */
function pluralKey(key, count, locale) {
  const one = new Intl.PluralRules(locale).select(count) === 'one' && Object.prototype.hasOwnProperty.call(COPY, `${key}.one`);
  return one ? `${key}.one` : key;
}

module.exports = { COPY, pluralKey };
