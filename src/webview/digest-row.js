'use strict';
// The digest row: one question or decision of the decision digest as DOM (docs/chat-panel/design/decision-digest.md sections 5.1, 7, 8.2, 8.3,
// 9.3). The dialog draws it; the inline card can draw the same row. Every string reaches the page as text (textContent, a text node): a hidden
// or control character in it becomes a visible chip (`splitHidden`) and nothing is ever markup, a link or an attribute value except a label that
// belongs in one (`aria-label`, `title`). The row never builds the text a click sends: a button names the option by its index, and the line
// "Sends: ..." only shows the string the host built (`row.sends[i]`). A node is built once per key; when something the user can see changed,
// its inside is rebuilt and the focus is put back on the same control, so a state change in place never drops the keyboard user.
// Time: O(options drawn) per rebuild; space: O(rows drawn).
const { COPY: REPORT } = require('../core/report-copy');
const { h, markup } = require('./dom');
const { safeUrl } = require('../core/panel-links');
const { foldLoose } = require('../core/chat-fold');
const view = require('../core/digest-view');
const { fitText, toggleButton } = require('./inline-clamp');
const { svg } = require('../core/panel-icons');
const { needsReview } = require('../core/digest-text');

const COLLAPSED = new Set(['answered', 'elsewhere', 'undone', 'superseded']);
const WITH_OPTIONS = new Set(['open', 'sending']);
const ARROWS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
/** The message each row action posts. */
const POSTS = Object.freeze({ undo: 'digest.undo', seen: 'digest.seen', explain: 'digest.explain', retry: 'digest.retry' });
/** A second click on the same row inside this window is the same click (AC-17: two clicks 20 ms apart send one message). */
const DOUBLE_CLICK_MS = 400;

/** What the page remembers per key, shared by the dialog and the inline cards: the option last clicked, the keys opened, option page sizes, tab stops, click times. */
const newRowUi = () => ({ picks: new Map(), expanded: new Set(), limits: new Map(), rove: new Map(), clicked: new Map(), advance: undefined, words: [] });

/**
 * `env`: `{ t(key, vars), locale, ui, renderMarkdown?, onFit? }`, `renderMarkdown(source)` is the panel's own renderer (a closed list of safe tags; the text of an item is drawn through it, hidden characters spelled out first), `ui` from `newRowUi()`: `picks` (key to the option index last clicked), `expanded` (a Set of keys, and
 * `<key>:text` for a text opened past its clamp), `limits` (key to the option page size), `rove` (key to the option index that holds the tab
 * stop), `clicked` (key to time), `advance` (the key a keyboard answer came from), `words` (the folded words being searched: rows show what
 * matches). Returns `{ make, patch, fit, showSends, bind }`.
 */
function createRowKit(env) {
  const { t, ui } = env;
  // Built on the first age drawn: the first `Intl` object of a page costs tens of milliseconds, and a page that never opens the dialog must not pay it.
  let relative;
  const formatter = () => relative || (relative = new Intl.RelativeTimeFormat(env.locale, { numeric: 'auto', style: 'short' }));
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
      default: return t('digest.state.superseded');
    }
  }

  /** Write the age of `row` at `now` into `age` (text and name) only when it changed. */
  function setAge(age, row, now) {
    const text = view.formatAge(row.at, now, formatter());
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
    const longLabel = shown.some((o) => view.isLong(o.label));
    const clampLabels = longLabel && !ui.expanded.has(`${row.key}:labels`);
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
        button.append(fill(h('span', { class: `dgs-label${clampLabels ? ' dgs-clamp' : ''}` }), option.label));
        if (option.rec) button.append(h('span', { class: 'dgs-tag' }, t('digest.rec')));
      }
      return button;
    });
    const group = h('div', { class: 'dgs-options', role: 'group', 'aria-label': t('digest.options.aria', { id: idOf(row) }) }, nodes);
    if (longLabel) group.append(h('button', { type: 'button', class: 'mini-button dgs-link', 'data-act': 'labels-toggle', 'data-fid': 'labels-toggle', 'aria-expanded': String(!clampLabels), text: clampLabels ? t('digest.text.more') : t('digest.text.less') }));
    if (more > 0) group.append(h('button', { type: 'button', class: 'mini-button dgs-link', 'data-act': 'more-options', 'data-fid': 'more', text: t('digest.more', { n: Math.min(view.OPTION_PAGE, more) }) }));
    // "Something else..." (or "Reply..." when the question has no options) is the way out when no option fits.
    group.append(h('button', {
      type: 'button', class: 'dgs-btn dgs-outline', 'data-act': 'other', 'data-fid': 'other', tabindex: rove === shown.length ? '0' : '-1',
      text: row.options && row.options.length ? t('digest.other') : t('digest.reply'),
    }));
    // The "Sends: ..." line follows the buttons on the same line (it wraps under them only when there is no room), so it reserves no row height.
    group.append(h('span', { class: 'dgs-sends', id: entry.sendsId }));
    return group;
  }

  /** The reason line and the way to the composer, when the buttons are off. */
  function reasonBlock(row, entry) {
    const key = row.why === 'ended' ? 'digest.disabled.ended' : 'digest.disabled.waiting';
    const kids = [h('p', { class: 'dgs-why', id: entry.whyId, text: t(key) })];
    if (view.draftOption(row) !== undefined) kids.push(h('button', { type: 'button', class: 'mini-button dgs-link', 'data-act': 'draft', 'data-fid': 'draft', text: t('digest.draft') }));
    return kids;
  }

  /** The text of an item as inline Markdown (bold, code chips, links) through the panel's renderer; plain text nodes when the page has none. */
  function drawText(node, text) {
    if (!env.renderMarkdown) return fill(node, text);
    return markup(node, env.renderMarkdown(view.spellHidden(text)));
  }

  /** The clamped texts drawn: what each needs to be fitted again. */
  const clamps = new WeakMap();
  const widths = new WeakMap();
  // A new row has no layout until it is placed, and the panel can change width: both show as a width change of the text's box.
  const resized = new ResizeObserver((observed) => {
    for (const { target, contentRect } of observed) {
      if (widths.get(target) === contentRect.width) continue;
      widths.set(target, contentRect.width);
      // Outside the observer's own callback: the fit changes the height it watches.
      requestAnimationFrame(() => fitClamp(target));
    }
  });

  /** True when a searched word is only in the part of `all` past its first `count` characters. O(words x length). */
  function cutOff(all, count) {
    const folded = foldLoose(all);
    return ui.words.some((word) => folded.indexOf(word) >= 0 && folded.slice(0, count).indexOf(word) < 0);
  }

  function fitClamp(wrap) {
    const clamp = clamps.get(wrap);
    if (clamp) fitText(wrap.firstElementChild, { full: clamp.full, button: clamp.button, open: ui.expanded.has(clamp.key), hidden: ui.words.length ? cutOff : undefined });
    // A fit draws the text anew: whatever pointed into the old nodes (the search marks) has to be made again.
    if (clamp && env.onFit) env.onFit();
  }

  /** `node` in a box that fits it to 3 lines, with `act` as its Show more or Show less button after the last word. */
  function clamped(node, key, act) {
    const wrap = h('div', { class: 'dgs-bodytext' }, node);
    const button = toggleButton({ act, more: t('digest.text.more'), less: t('digest.text.less') });
    clamps.set(wrap, { full: node.cloneNode(true), button, key });
    if (!ui.expanded.has(key)) node.classList.add('dgs-clamp');
    resized.observe(wrap);
    return wrap;
  }

  /** The item text; a long one is clamped to 3 lines. */
  function textBlock(row) {
    const node = drawText(h('div', { class: 'dgs-text dgs-md' }), row.text);
    return view.isLongText(row.text) ? clamped(node, `${row.key}:text`, 'text-toggle') : h('div', { class: 'dgs-bodytext' }, node);
  }

  /** Fit every clamped text of `entry` to the layout and the search as they are now. */
  function fit(entry) {
    for (const wrap of entry.item.querySelectorAll('.dgs-bodytext')) fitClamp(wrap);
  }

  /** The meta line: id, age and a muted tag on the left; the row's actions as small icon buttons at the right. */
  function metaLine(row, now, entry) {
    entry.age = ageEl(row, now);
    const kids = [h('span', { class: 'dgs-id' }, fill(h('span'), idOf(row))), h('span', { class: 'dgs-sep', 'aria-hidden': 'true', text: '·' }), entry.age];
    if (row.tag === 'text') kids.push(h('span', { class: 'dgs-sep', 'aria-hidden': 'true', text: '·' }), h('span', { class: 'dgs-tagtext', title: t('digest.tag.text'), text: t('digest.tag.text') }));
    if (row.asked) kids.push(h('span', { class: 'dgs-sep', 'aria-hidden': 'true', text: '·' }), h('span', { class: 'dgs-asked', role: 'status', text: t('digest.explain.asked') }));
    // Every decision and every waiting question can be explained; a replaced version cannot.
    if (row.state !== 'superseded' && (row.kind === 'decision' || row.section === 'waiting')) kids.push(rowActions(row));
    return h('div', { class: 'dgs-meta', id: entry.headId }, kids);
  }

  /** What was chosen and its evidence as one muted line (`choice · evidence`); nothing when the item has neither. */
  function decidedBody(row) {
    if (!row.choice && !row.evidence) return [];
    const line = h('div', { class: 'dgs-line dgs-muted' });
    if (row.choice) line.append(drawText(h('span', { class: 'dgs-md dgs-inline' }), row.choice));
    if (row.choice && row.evidence) line.append(' · ');
    if (row.evidence) line.append(fill(h('span'), row.evidence));
    return [line];
  }

  const GLYPHS = Object.freeze({ undo: 'discard', seen: 'check', explain: 'help' });
  const iconButton = (act, name, tip) => markup(h('button', { type: 'button', class: 'dgs-act', 'data-act': act, 'data-fid': act, 'aria-label': name, title: tip }), svg(GLYPHS[act]));

  /** Explain asks the agent for a plain explanation; while one is awaited the button is off. */
  function explainButton(row) {
    const button = iconButton('explain', `${t('digest.explain')} ${idOf(row)}`, t('digest.explain'));
    if (row.asked) button.setAttribute('aria-disabled', 'true');
    return button;
  }

  /**
   * Undo puts `undo #n` in the composer (two steps: the second is the user's Send, owner decision Q-D2); Explain sends a request to have the
   * item explained; Seen is local, sends nothing and is final: its check turns green and stays.
   */
  function rowActions(row) {
    const standing = row.kind === 'decision' && !COLLAPSED.has(row.state) && row.state !== 'sending';
    const kids = [];
    if (standing && row.undoable) kids.push(iconButton('undo', `${t('digest.undo')} ${idOf(row)}`, row.undoText ? t('digest.sends', { text: row.undoText }) : t('digest.undo')));
    kids.push(explainButton(row));
    if (standing) {
      const done = row.state === 'seen';
      const label = done ? t('digest.state.seen') : t('digest.seen.mark');
      const seen = iconButton('seen', `${label} ${idOf(row)}`, label);
      if (done) {
        seen.setAttribute('aria-disabled', 'true');
        seen.dataset.done = '';
      }
      kids.push(seen);
    }
    return h('div', { class: 'dgs-acts' }, kids);
  }

  function statusLine(row) {
    if (row.state === 'queued') return h('p', { class: 'dgs-state', text: t('digest.state.queued') });
    if (row.state !== 'failed') return undefined;
    return h('p', { class: 'dgs-state dgs-failed' }, t('digest.state.failed'), ' ',
      h('button', { type: 'button', class: 'mini-button dgs-link', 'data-act': 'retry', 'data-fid': 'retry', text: t('digest.retry') }),
      h('button', { type: 'button', class: 'mini-button report-link', 'data-report': 'decisions', 'aria-label': REPORT.reportLabel }));
  }

  /** The whole answer of an answered row (the summary line is one line; nothing is cut, a long answer is clamped with Show more). */
  function answerBlock(row) {
    if (!row.answer) return [];
    const node = textEl('p', 'dgs-line dgs-answer', row.answer);
    return [view.isLong(row.answer) ? clamped(node, `${row.key}:answer`, 'answer-toggle') : node];
  }

  function full(row, entry, now) {
    const kids = [metaLine(row, now, entry), textBlock(row)];
    const active = WITH_OPTIONS.has(row.state) || row.state === 'failed' || row.state === 'queued';
    if (row.kind === 'decision') {
      kids.push(...decidedBody(row));
      if (row.state === 'sending') kids.push(h('p', { class: 'dgs-state', text: t('digest.state.sending') }));
      const status = statusLine(row);
      if (status) kids.push(status);
    } else if (active) {
      const disabled = !row.canSend;
      if (WITH_OPTIONS.has(row.state)) {
        kids.push(optionButtons(row, entry, disabled));
        if (disabled && row.state === 'open') kids.push(...reasonBlock(row, entry));
        if (row.stale && row.state === 'open') kids.push(h('p', { class: 'dgs-state dgs-stale', text: t('digest.stale') }));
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
    row.state, row.canSend, row.why, row.answer, row.text, row.choice, row.evidence, row.tag, row.undoable, row.undoText, row.n, row.id, row.at,
    row.options, row.stale, row.asked, row.section, ui.expanded.has(`${row.key}:labels`), ui.expanded.has(`${row.key}:answer`), ui.picks.get(row.key), ui.limits.get(row.key), ui.rove.get(row.key), collapsed, expanded, ui.expanded.has(`${row.key}:text`),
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
    // A search shows what it matched, so a one-line row opens while one runs.
    const expanded = collapsed && (ui.expanded.has(row.key) || ui.words.length > 0);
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
      if (expanded) entry.item.append(h('div', { class: 'dgs-expanded' }, ...full(row, entry, now), ...answerBlock(row)));
      entry.item.setAttribute('aria-label', t(row.kind === 'decision' ? 'digest.row.aria.decision' : 'digest.row.aria', { id: row.kind === 'decision' ? row.n : row.id, text: view.nameOf(summaryText(row)) }));
    } else {
      entry.item.append(...full(row, entry, now));
      entry.item.setAttribute('aria-label', t(row.kind === 'decision' ? 'digest.row.aria.decision' : 'digest.row.aria', { id: row.kind === 'decision' ? row.n : row.id, text: view.nameOf(row.text) }));
    }
    // A row already on screen is fitted at once, so its button exists for the focus to return to; a new one when it gets its layout.
    if (entry.item.isConnected) fit(entry);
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

  // ---------- events (the dialog and the inline cards use the same ones) ----------

  /**
   * Delegated events of the rows inside `root`. `ctx`: `{ post(type, payload), resolve(node) -> { row, entry } | {}, rerender(row), onOther() }`;
   * `resolve` finds the row of the `.dgs-item` that holds `node`, `rerender` redraws it after a local change (a section expanded, an option page),
   * `onOther` runs after "Something else..." (the dialog closes). Posts only the key and the revision of the row as drawn (`row.rev`: the host acts only when it is still the latest) and an option index, never a text. Returns a function that
   * removes the listeners.
   */
  function bind(root, ctx) {
    const { post, resolve, rerender } = ctx;

    function sendAnswer(row, index, event) {
      const at = Date.now();
      if (at - (ui.clicked.get(row.key) || 0) < DOUBLE_CLICK_MS) return;
      ui.clicked.set(row.key, at);
      ui.picks.set(row.key, index);
      ui.rove.set(row.key, index);
      // A label that is long, holds a mention token or a command goes to the composer for the user to read; the host enforces the same rule.
      const draft = event.shiftKey || needsReview(row.options && row.options[index] ? row.options[index].label : '');
      if (event.detail === 0 && !draft) ui.advance = row.key;
      post('digest.answer', { key: row.key, rev: row.rev, option: index, ...(draft ? { mode: 'draft' } : {}) });
    }

    const toggle = (set, id) => (set.has(id) ? set.delete(id) : set.add(id));

    function onClick(event) {
      // A link in an item's text is inert (`data-url`, checked); the host opens it, as for a link in the transcript.
      const link = event.target.closest('a[data-url]');
      if (link && root.contains(link)) {
        event.preventDefault();
        const url = safeUrl(link.dataset.url);
        if (url) post('transcript.link', { url });
        return;
      }
      const target = event.target.closest('[data-act]');
      if (!target || !root.contains(target)) return;
      const act = target.dataset.act;
      const { row } = resolve(target);
      if (!row) return;
      if (act === 'expand') toggle(ui.expanded, row.key);
      else if (['text-toggle', 'labels-toggle', 'answer-toggle'].includes(act)) toggle(ui.expanded, `${row.key}:${act.split('-')[0]}`);
      else if (act === 'more-options') ui.limits.set(row.key, (ui.limits.get(row.key) || view.OPTION_PAGE) + view.OPTION_PAGE);
      else if (row.frozen) return;
      else if (act === 'opt') {
        // A disabled option still takes Shift+Click: putting the text in the composer never sends.
        if (row.state === 'sending' || (!row.canSend && !event.shiftKey)) return;
        sendAnswer(row, Number(target.dataset.i), event);
        return;
      } else if (act === 'draft') {
        const option = view.draftOption(row);
        if (option !== undefined) post('digest.answer', { key: row.key, rev: row.rev, option, mode: 'draft' });
        return;
      } else if (act === 'other') {
        post('digest.other', { key: row.key, rev: row.rev });
        if (ctx.onOther) ctx.onOther();
        return;
      } else if ((act === 'seen' && row.state === 'seen') || (act === 'explain' && row.asked)) return;
      else if (Object.hasOwn(POSTS, act)) {
        post(POSTS[act], { key: row.key, rev: row.rev });
        return;
      } else return;
      rerender(row);
    }

    function onKey(event) {
      // A key held down repeats its press: a repeated Enter or Space never activates a button (a focus that moved under a held key must not click).
      if (event.repeat && (event.key === 'Enter' || event.key === ' ') && event.target.closest && event.target.closest('[data-act]')) {
        event.preventDefault();
        return;
      }
      const group = event.target.closest && event.target.closest('.dgs-options');
      if (!group || !ARROWS.has(event.key)) return;
      const { row, entry } = resolve(event.target);
      if (!row) return;
      const buttons = [...group.querySelectorAll('[data-act="opt"], [data-act="other"]')];
      const at = buttons.indexOf(event.target);
      if (at === -1) return;
      const last = buttons.length - 1;
      const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? last : Math.max(0, Math.min(last, at + (forward ? 1 : -1)));
      event.preventDefault();
      for (const button of buttons) button.tabIndex = button === buttons[next] ? 0 : -1;
      const isOther = buttons[next].dataset.act === 'other';
      ui.rove.set(row.key, isOther ? view.optionsPage(row, ui.limits.get(row.key) || view.OPTION_PAGE).shown.length : Number(buttons[next].dataset.i));
      buttons[next].focus();
      showSends(entry, row, isOther ? undefined : Number(buttons[next].dataset.i));
    }

    function onFocusIn(event) {
      const { row, entry } = resolve(event.target);
      if (!row) return;
      const target = event.target.closest('[data-act="opt"]');
      showSends(entry, row, target ? Number(target.dataset.i) : undefined);
    }

    function onPointerOver(event) {
      const target = event.target.closest && event.target.closest('[data-act="opt"]');
      if (!target) return;
      const { row, entry } = resolve(target);
      if (row) showSends(entry, row, Number(target.dataset.i));
    }

    root.addEventListener('click', onClick);
    root.addEventListener('keydown', onKey);
    root.addEventListener('focusin', onFocusIn);
    root.addEventListener('pointerover', onPointerOver);
    return () => {
      root.removeEventListener('click', onClick);
      root.removeEventListener('keydown', onKey);
      root.removeEventListener('focusin', onFocusIn);
      root.removeEventListener('pointerover', onPointerOver);
    };
  }

  return { make, patch, fit, showSends, bind };
}

module.exports = { createRowKit, newRowUi, COLLAPSED, DOUBLE_CLICK_MS };
