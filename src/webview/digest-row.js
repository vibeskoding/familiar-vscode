'use strict';
// The digest row: one question or decision of the decision digest as DOM (docs/chat-panel/design/decision-digest.md sections 5.1, 7, 8.2, 8.3,
// 9.3). The dialog draws it; the inline card can draw the same row. Every string reaches the page as text (textContent, a text node): a hidden
// or control character in it becomes a visible chip (`splitHidden`) and nothing is ever markup, a link or an attribute value except a label that
// belongs in one (`aria-label`, `title`). The row never builds the text a click sends: a button names the option by its index, and the line
// "Sends: ..." only shows the string the host built (`row.sends[i]`). A node is built once per key; when something the user can see changed,
// its inside is rebuilt and the focus is put back on the same control, so a state change in place never drops the keyboard user.
// Time: O(options drawn) per rebuild; space: O(rows drawn).
const { h } = require('./dom');
const view = require('../core/digest-view');

const COLLAPSED = new Set(['answered', 'elsewhere', 'undone', 'seen', 'superseded']);
const WITH_OPTIONS = new Set(['open', 'sending']);
/** A second click on the same row inside this window is the same click (AC-17: two clicks 20 ms apart send one message). */
const DOUBLE_CLICK_MS = 400;

/**
 * `env`: `{ t(key, vars), locale, ui }`. `ui` holds what the page remembers per key: `picks` (key to the option index last clicked), `expanded`
 * (a Set of keys), `limits` (key to the option page size), `rove` (key to the option index that holds the tab stop), `clicked` (key to time).
 */
function createRowKit(env) {
  const { t, ui } = env;
  const relative = new Intl.RelativeTimeFormat(env.locale, { numeric: 'auto', style: 'short' });
  let seq = 0;

  const chip = (hex) => h('span', { class: 'dgs-esc', title: t('digest.escape', { hex }) }, t('digest.escape', { hex }));
  /** Put `text` into `node` as text nodes and chips; nothing is parsed. */
  function fill(node, text) {
    for (const part of view.splitHidden(text)) node.append(part.hex ? chip(part.hex) : document.createTextNode(part.text));
    return node;
  }
  const textEl = (tag, cls, text) => fill(h(tag, { class: cls }), text);

  const idOf = (row) => (row.kind === 'decision' ? `#${row.n}` : row.id || '');

  function summaryText(row) {
    const answer = row.answer || '';
    switch (row.state) {
      case 'answered': return t('digest.state.answered', { text: answer });
      case 'elsewhere': return t('digest.state.elsewhere', { text: answer });
      case 'undone': return t('digest.state.undone');
      case 'seen': return t('digest.state.seen');
      default: return t('digest.state.superseded');
    }
  }

  /** Write the age of `row` at `now` into `age` (text and name) only when it changed. */
  function setAge(age, row, now) {
    const text = view.formatAge(row.at, now, relative);
    if (age.textContent === text) return;
    age.textContent = text;
    age.setAttribute('aria-label', t('digest.age.aria', { age: text }));
  }

  function ageEl(row, now) {
    const age = h('time', { class: 'dgs-age', title: t('digest.age.tip', { time: view.absoluteTime(row.at, env.locale) }) });
    setAge(age, row, now);
    return age;
  }

  // ---------- the pieces of an expanded row ----------

  function optionButtons(row, entry, disabled) {
    const limit = ui.limits.get(row.key) || view.OPTION_PAGE;
    const { shown, more } = view.optionsPage(row, limit);
    const picked = ui.picks.get(row.key);
    // One tab stop for the whole set (roving): the option last used, else the first clickable one, else "Something else...".
    const firstSafe = shown.findIndex((o) => o.safe);
    const rove = ui.rove.has(row.key) && ui.rove.get(row.key) <= shown.length ? ui.rove.get(row.key) : firstSafe === -1 ? shown.length : firstSafe;
    const nodes = shown.map((option, i) => {
      if (!option.safe) return h('span', { class: 'dgs-unsafe' }, fill(h('span', { class: 'dgs-unsafe-label' }), option.label));
      const sending = row.state === 'sending' && picked === i;
      const button = h('button', {
        type: 'button', class: `dgs-btn${option.rec ? ' dgs-rec' : ''}`, 'data-act': 'opt', 'data-i': i, 'data-fid': `opt${i}`,
        'aria-describedby': disabled ? `${entry.whyId} ${entry.sendsId}` : entry.sendsId, tabindex: i === rove ? '0' : '-1', 'aria-disabled': disabled || row.state === 'sending' ? 'true' : undefined,
      });
      if (option.rec && !sending) button.setAttribute('aria-label', t('digest.option.aria', { label: option.label }));
      if (sending) button.append(t('digest.state.sending'));
      else {
        button.append(fill(h('span', { class: 'dgs-label' }), option.label));
        if (option.rec) button.append(h('span', { class: 'dgs-tag' }, t('digest.rec')));
      }
      return button;
    });
    const group = h('div', { class: 'dgs-options', role: 'group', 'aria-label': t('digest.options.aria', { id: idOf(row) }) }, nodes);
    if (more > 0) group.append(h('button', { type: 'button', class: 'link-button dgs-link', 'data-act': 'more-options', 'data-fid': 'more', text: t('digest.more', { n: Math.min(view.OPTION_PAGE, more) }) }));
    // "Something else..." (or "Reply..." when the question has no options) is the way out when no option fits.
    group.append(h('button', {
      type: 'button', class: 'dgs-btn dgs-outline', 'data-act': 'other', 'data-fid': 'other', tabindex: rove === shown.length ? '0' : '-1',
      text: row.options && row.options.length ? t('digest.other') : t('digest.reply'),
    }));
    return group;
  }

  /** The reason line and the way to the composer, when the buttons are off. */
  function reasonBlock(row, entry) {
    const key = row.why === 'ended' ? 'digest.disabled.ended' : 'digest.disabled.waiting';
    const kids = [h('p', { class: 'dgs-why', id: entry.whyId, text: t(key) })];
    if (view.draftOption(row) !== undefined) kids.push(h('button', { type: 'button', class: 'link-button dgs-link', 'data-act': 'draft', 'data-fid': 'draft', text: t('digest.draft') }));
    return kids;
  }

  function decidedBody(row) {
    const kids = [];
    if (row.choice) kids.push(h('p', { class: 'dgs-line' }, fill(h('span'), row.choice)));
    if (row.evidence) kids.push(textEl('p', 'dgs-line dgs-muted', row.evidence));
    if (row.tag === 'text') kids.push(h('p', { class: 'dgs-tagline' }, h('span', { class: 'dgs-tag' }, t('digest.tag.text'))));
    return kids;
  }

  function decidedActions(row) {
    if (row.state === 'armed') {
      return h('div', { class: 'dgs-actions' },
        h('button', { type: 'button', class: 'dgs-btn dgs-rec', 'data-act': 'undo-send', 'data-fid': 'undo-send', text: t('digest.send') }),
        h('button', { type: 'button', class: 'dgs-btn', 'data-act': 'undo-cancel', 'data-fid': 'undo-cancel', text: t('digest.cancel') }),
        h('span', { class: 'dgs-sends-inline' }, t('digest.undo.confirm', { n: row.n })));
    }
    const kids = [];
    if (row.undoable) kids.push(h('button', { type: 'button', class: 'dgs-btn', 'data-act': 'undo', 'data-fid': 'undo', text: t('digest.undo') }));
    kids.push(h('button', { type: 'button', class: 'dgs-btn', 'data-act': 'seen', 'data-fid': 'seen', text: t('digest.seen') }));
    return h('div', { class: 'dgs-actions' }, kids);
  }

  function statusLine(row) {
    if (row.state === 'queued') return h('p', { class: 'dgs-state', text: t('digest.state.queued') });
    if (row.state !== 'failed') return undefined;
    return h('p', { class: 'dgs-state dgs-failed' }, t('digest.state.failed'), ' ',
      h('button', { type: 'button', class: 'link-button dgs-link', 'data-act': 'retry', 'data-fid': 'retry', text: t('digest.retry') }));
  }

  /** Question text, clamped past 6 lines with a Show more toggle (no layout is read: `isLong`). */
  function questionText(row) {
    const long = view.isLong(row.text);
    const open = ui.expanded.has(`${row.key}:text`);
    const text = textEl('div', `dgs-text${long && !open ? ' dgs-clamp' : ''}`, row.text);
    if (!long) return [text];
    const toggle = h('button', { type: 'button', class: 'link-button dgs-link', 'data-act': 'text-toggle', 'data-fid': 'text-toggle', 'aria-expanded': String(open), text: open ? t('digest.text.less') : t('digest.text.more') });
    return [text, toggle];
  }

  function full(row, entry) {
    const head = h('div', { class: 'dgs-head', id: entry.headId }, h('span', { class: 'dgs-id' }, fill(h('span'), idOf(row))), ...questionText(row));
    const kids = [head];
    const active = WITH_OPTIONS.has(row.state) || row.state === 'failed' || row.state === 'queued';
    if (row.kind === 'decision') {
      kids.push(...decidedBody(row));
      if (row.state === 'sending') kids.push(h('p', { class: 'dgs-state', text: t('digest.state.sending') }));
      else if (!COLLAPSED.has(row.state)) kids.push(decidedActions(row));
      const status = statusLine(row);
      if (status) kids.push(status);
    } else if (active) {
      const disabled = !row.canSend;
      if (WITH_OPTIONS.has(row.state)) {
        kids.push(optionButtons(row, entry, disabled));
        kids.push(h('p', { class: 'dgs-sends', id: entry.sendsId, 'aria-live': 'off' }));
        if (disabled && row.state === 'open') kids.push(...reasonBlock(row, entry));
      }
      const status = statusLine(row);
      if (status) kids.push(status);
    }
    return kids;
  }

  // ---------- the item ----------

  /** A new, empty entry for `row`; `patch` fills it. */
  function make(row) {
    seq += 1;
    const entry = { key: row.key, headId: `dgs-h-${seq}`, sendsId: `dgs-s-${seq}`, whyId: `dgs-w-${seq}`, sig: '', age: undefined };
    entry.item = h('div', { class: 'dgs-item', role: 'group', 'data-key': row.key, tabindex: '-1' });
    return entry;
  }

  const signature = (row, collapsed, expanded) => JSON.stringify([
    row.state, row.canSend, row.why, row.answer, row.text, row.choice, row.evidence, row.tag, row.undoable, row.n, row.id, row.at,
    row.options, ui.picks.get(row.key), ui.limits.get(row.key), ui.rove.get(row.key), collapsed, expanded, ui.expanded.has(`${row.key}:text`),
  ]);

  /** Where the focus is inside `item` (its `data-fid`), so a rebuild can put it back. */
  function focusId(item) {
    const at = document.activeElement;
    return at && item.contains(at) && at.dataset ? at.dataset.fid || (at.classList.contains('dgs-summary') ? 'summary' : undefined) : undefined;
  }

  function restoreFocus(entry, id) {
    if (!id) return;
    const target = entry.item.querySelector(`[data-fid="${id}"]`) || entry.item.querySelector('.dgs-summary') || entry.item.querySelector('[tabindex="0"]') || entry.item;
    if (target.focus) target.focus();
  }

  /** Make `entry` show `row` at `now`; unchanged rows cost nothing. Returns true when the inside was rebuilt. */
  function patch(entry, row, now) {
    const collapsed = COLLAPSED.has(row.state);
    const expanded = collapsed && ui.expanded.has(row.key);
    const sig = signature(row, collapsed, expanded);
    entry.item.dataset.state = row.state;
    entry.item.dataset.kind = row.kind;
    if (sig === entry.sig) {
      if (entry.age) setAge(entry.age, row, now);
      return false;
    }
    const focus = focusId(entry.item);
    entry.sig = sig;
    entry.item.replaceChildren();
    if (collapsed) {
      const line = h('button', { type: 'button', class: 'dgs-summary', 'data-fid': 'summary', 'aria-expanded': String(expanded), 'data-act': 'expand' },
        h('span', { class: 'dgs-mark', 'aria-hidden': 'true' }), h('span', { class: 'dgs-id' }, fill(h('span'), idOf(row))), textEl('span', 'dgs-summary-text', summaryText(row)));
      entry.age = ageEl(row, now);
      line.append(entry.age);
      entry.item.append(line);
      if (expanded) entry.item.append(h('div', { class: 'dgs-expanded' }, ...full(row, entry)));
      entry.item.setAttribute('aria-label', t(row.kind === 'decision' ? 'digest.row.aria.decision' : 'digest.row.aria', { id: row.kind === 'decision' ? row.n : row.id, text: view.nameOf(summaryText(row)) }));
    } else {
      const body = full(row, entry);
      entry.age = ageEl(row, now);
      body[0].append(entry.age);
      entry.item.append(...body);
      entry.item.setAttribute('aria-label', t(row.kind === 'decision' ? 'digest.row.aria.decision' : 'digest.row.aria', { id: row.kind === 'decision' ? row.n : row.id, text: view.nameOf(row.text) }));
    }
    restoreFocus(entry, focus);
    return true;
  }

  /** The text of the "Sends:" line for option `i` of `row` (the host's string, or nothing for an unknown option). */
  function sendsFor(row, i) {
    const text = row.sends && row.sends[i];
    return typeof text === 'string' ? t('digest.sends', { text }) : '';
  }

  /** Put the "Sends" line of the option under the focus or pointer into the row's one line (visible text; never markup). */
  function showSends(entry, row, i) {
    const line = entry.item.querySelector('.dgs-sends');
    if (!line) return;
    line.textContent = '';
    fill(line, i === undefined ? '' : sendsFor(row, i));
  }

  return { make, patch, showSends, DOUBLE_CLICK_MS };
}

module.exports = { createRowKit, COLLAPSED, DOUBLE_CLICK_MS };
