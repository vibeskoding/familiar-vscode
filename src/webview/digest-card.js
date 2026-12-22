'use strict';
// The inline decision card (brief D3; spec 5.1, 7, 8, 9). A fenced block `familiar-digest` in an assistant reply is drawn as a card where it was
// written: the page validates the block itself with the shared `digest-schema.js` (nothing is run, nothing becomes markup: the rows are built by
// the row kit from text nodes), and the host says what became of each item (`digest.state`, keyed by item key and carrying the id of the reply that
// holds the revision), so the card needs no block ordinal. A block that cannot be used (a newer version, unreadable JSON, a key the host does not
// know) stays an ordinary code block, with a note for a newer version; a block without items draws nothing.
// A click posts a key and an option index, never text (the host builds `{id}: {label}` or `undo #{n}`, digest-protocol.js). Cards are built only
// for replies the list has drawn (the list is virtual), each page of rows is ITEM_PAGE items, and the parsed blocks of replies scrolled away are
// kept in a small cache, so the DOM and the memory do not grow with the transcript. Time: O(items drawn) per update; the parse is O(block size).
const { h } = require('./dom');
const { validateBlock } = require('../core/digest-schema');
const view = require('../core/digest-view');
const { createRowKit, newRowUi } = require('./digest-row');
const { pluralKey } = require('../core/digest-copy');

/** Items one card draws before "Show more" (render cost only; nothing is dropped). */
const ITEM_PAGE = 20;
/** Parsed blocks kept for a reply scrolled out and back (a memory bound: a block can be megabytes). */
const CACHE_BLOCKS = 16;
const WAITING_STATES = new Set(['open', 'sending', 'queued', 'failed']);

/**
 * `{ hydrate(figure, item), onState(rows), onCounts(msg), isEnabled() }`. `post` sends a message to the host, `t(key, vars)` is the copy lookup,
 * `locale` the page's, `openDialog()` opens the digest dialog. `hydrate` replaces a `figure.code[data-digest]` of the reply `item` (`item.id` is
 * the reply's id, `item.ts` its time) by the card, when the block is usable.
 */
function createDigestCards({ post, t, locale, openDialog, renderMarkdown, schedule = (fn) => setTimeout(fn, 0) }) {
  const ui = newRowUi();
  const kit = createRowKit({ t, locale, ui, renderMarkdown });
  const cards = new Set();
  /** The host's latest row (or `{ state: 'missing' }`) for each watched key. */
  const host = new Map();
  const parsed = new Map();
  let enabled = true;
  let watched = '';
  let pending = false;

  const parse = (source) => {
    if (parsed.has(source)) {
      const hit = parsed.get(source);
      parsed.delete(source);
      parsed.set(source, hit);
      return hit;
    }
    const result = validateBlock(source);
    parsed.set(source, result);
    if (parsed.size > CACHE_BLOCKS) parsed.delete(parsed.keys().next().value);
    return result;
  };

  // ---------- rows ----------

  /** The row of `item` in the card of reply `card.msg`: the host's row when this reply holds the latest revision, a frozen older one otherwise. */
  function rowOf(card, item) {
    const base = item.kind === 'question'
      ? { key: item.key, kind: 'question', id: item.id, text: item.text, options: item.options.map((o) => ({ label: o.label, rec: o.recommended, safe: o.safe })), sends: [] }
      : { key: item.key, kind: 'decision', n: item.n, text: item.text, choice: item.choice, evidence: item.evidence, undoable: item.undoable, ...(item.source ? { tag: item.source } : {}) };
    const row = host.get(item.key);
    if (row && row.state !== 'missing') {
      if (row.msg === card.msg) return { ...row };
      return { ...base, section: 'earlier', state: 'superseded', at: card.at, rev: '', canSend: false, frozen: true };
    }
    // A card is drawn only after the host confirmed one of its keys, so a row without an answer of its own is one the host does not know here: nothing to click.
    return { ...base, section: 'earlier', state: 'superseded', at: card.at, rev: '', canSend: false, frozen: true };
  }

  const keyedRow = (card, node) => {
    const item = node.closest('.dgs-item');
    const found = item && card.entries.get(item.dataset.key);
    return found ? { row: found.row, entry: found.entry } : {};
  };

  /** The rows a card draws: those of its entries that are on show (drawn this time). */
  function counts(card) {
    let waiting = 0;
    let decided = 0;
    for (const { row } of card.entries.values()) {
      if (row.kind === 'question' && WAITING_STATES.has(row.state)) waiting += 1;
      else if (row.kind === 'decision' && row.state === 'open') decided += 1;
    }
    return { waiting, decided };
  }

  function renderHead(card) {
    const { waiting, decided } = counts(card);
    const summary = waiting === 0 ? t('digest.card.summary.none', { decided }) : t('digest.card.summary', { waiting, decided });
    card.summary.textContent = summary;
    card.node.setAttribute('aria-label', t(pluralKey('digest.card.aria', waiting, locale), { n: waiting }));
  }

  /** Draw (or patch) the rows of `card`; a row whose inside did not change is left alone. */
  function render(card) {
    const now = Date.now();
    // The first `limit` items are the page; of those only the ones the host holds are drawn (one it has not answered about yet, or does not know, is not clickable).
    const page = card.items.slice(0, card.limit);
    const shown = page.filter((item) => (host.get(item.key) || { state: 'missing' }).state !== 'missing');
    const nodes = shown.map((item) => {
      let found = card.entries.get(item.key);
      if (!found) {
        const row = rowOf(card, item);
        found = { entry: kit.make(row), row };
        card.entries.set(item.key, found);
      }
      found.row = rowOf(card, item);
      kit.patch(found.entry, found.row, now);
      return found.entry.item;
    });
    card.list.replaceChildren(...nodes);
    const more = card.items.length - page.length;
    card.more.hidden = more <= 0;
    if (more > 0) card.more.textContent = t('digest.more.items', { n: Math.min(ITEM_PAGE, more) });
    renderHead(card);
  }

  // ---------- the card ----------

  function build(figure, result, item) {
    const card = {
      figure, msg: item.id, at: item.ts || 0, items: result.items, limit: ITEM_PAGE, entries: new Map(), confirmed: false,
      node: undefined, list: undefined, more: undefined, summary: undefined,
    };
    const title = h('h3', { class: 'dgs-card-title', text: t('digest.title') });
    card.summary = h('span', { class: 'dgs-card-sum' });
    const openAll = h('button', { type: 'button', class: 'link-button dgs-link', 'data-act': 'open-all', text: t('digest.openAll') });
    const head = h('div', { class: 'dgs-card-head' }, title, card.summary, openAll);
    card.list = h('div', { class: 'dgs-list', role: 'list', 'aria-label': t('digest.list.aria') });
    card.more = h('button', { type: 'button', class: 'link-button dgs-link', 'data-act': 'more-items', hidden: true });
    const kids = [head, card.list, card.more];
    if (result.invalid.length) kids.push(h('p', { class: 'dgs-card-note dgs-muted', text: t(pluralKey('digest.invalid', result.invalid.length, locale), { n: result.invalid.length }) }));
    card.node = h('section', { class: 'dgs-card', role: 'region' }, kids);
    card.node.addEventListener('click', (event) => {
      const target = event.target.closest('[data-act]');
      if (!target) return;
      if (target.dataset.act === 'open-all') openDialog();
      else if (target.dataset.act === 'more-items') {
        card.limit += ITEM_PAGE;
        render(card);
        scheduleWatch();
      }
    });
    kit.bind(card.node, {
      post, resolve: (node) => keyedRow(card, node), rerender: (row) => {
        const found = card.entries.get(row.key);
        if (found) kit.patch(found.entry, row, Date.now());
      },
      onOther: () => {},
    });
    return card;
  }

  /** Replace the code block `figure` of reply `item` by its card, or leave it (with a note for a newer version). Returns the card or undefined. */
  function hydrate(figure, item) {
    if (!enabled || !item || !item.id || figure.dataset.digest !== '1') return undefined;
    const code = figure.querySelector('code');
    const result = parse(code ? code.textContent : '');
    if (result.status === 'version') {
      figure.after(h('p', { class: 'dgs-card-note dgs-muted', text: t('digest.version') }));
      return undefined;
    }
    if (result.status !== 'ok') return undefined;
    if (!result.items.length && !result.invalid.length) {
      figure.hidden = true;
      return undefined;
    }
    // The card is built and shown only when the host confirms an item of it (the reply is complete and the host holds the revision): until then the block
    // stays out of sight and nothing in it can be clicked.
    const card = build(figure, result, item);
    cards.add(card);
    figure.hidden = true;
    scheduleWatch();
    return card;
  }

  // ---------- watching ----------

  /** The keys of the cards that are on the page now, in order; cards that left the page (the list recycles its rows) are forgotten. */
  function liveKeys() {
    const keys = new Set();
    for (const card of [...cards]) {
      if (!card.figure.isConnected) {
        // A block that was never attached yet is given one tick; one that was attached and is gone leaves.
        if (card.attached) cards.delete(card);
        continue;
      }
      card.attached = true;
      for (const item of card.items.slice(0, card.limit)) keys.add(item.key);
    }
    return keys;
  }

  function scheduleWatch() {
    if (pending) return;
    pending = true;
    schedule(() => {
      pending = false;
      const keys = [...liveKeys()];
      // The host may already hold rows for the keys of a card built just now (another card of the page watches the same ids, or a newer reply changed
      // them before this card existed): the watch set is then unchanged, no answer will come, and the card would stay hidden while the older card
      // turned into a frozen one (neither has buttons). Settle every unconfirmed card that is on the page from what the host already said.
      for (const card of cards) if (!card.confirmed && card.figure.isConnected && card.items.some((i) => host.has(i.key)) && settle(card)) render(card);
      const signature = JSON.stringify(keys);
      if (signature === watched) return;
      watched = signature;
      for (const key of [...host.keys()]) if (!keys.includes(key)) host.delete(key);
      post('digest.watch', { keys });
    });
  }

  // ---------- host messages ----------

  /** Nothing the host knows: the block goes back to being plain code. A card with some known keys draws them; the unknown ones are muted and frozen. */
  function settle(card) {
    const known = card.items.filter((i) => (host.get(i.key) || { state: 'missing' }).state !== 'missing');
    const answered = card.items.every((i) => host.has(i.key));
    if (!known.length && answered) {
      cards.delete(card);
      card.node.remove();
      card.figure.hidden = false;
      return false;
    }
    if (known.length && !card.confirmed) {
      card.confirmed = true;
      card.figure.after(card.node);
    }
    return card.confirmed;
  }

  /** After a keyboard answer the focus moves to the next open question of the page, so a list can be cleared without hunting; never into the composer. */
  function advanceFrom(key) {
    const items = [...document.querySelectorAll('.dgs-card .dgs-item')];
    const at = items.findIndex((n) => n.dataset.key === key);
    const next = items.slice(at + 1).find((n) => n.dataset.state === 'open' && n.dataset.kind === 'question');
    const target = next && (next.querySelector('[data-act="opt"][tabindex="0"], [data-act="other"][tabindex="0"]') || next.querySelector('.dgs-btn'));
    if (target) target.focus();
  }

  function onState(rows) {
    for (const row of rows) host.set(row.key, row);
    for (const card of [...cards]) {
      if (!card.items.some((i) => rows.some((r) => r.key === i.key))) continue;
      if (settle(card)) render(card);
    }
    const advancing = ui.advance && host.get(ui.advance);
    if (advancing && advancing.state !== 'open') {
      const key = ui.advance;
      ui.advance = undefined;
      advanceFrom(key);
    }
  }

  function onCounts(msg) {
    enabled = msg.enabled !== false;
  }

  return { hydrate, onState, onCounts, isEnabled: () => enabled, cards };
}

module.exports = { createDigestCards, ITEM_PAGE };
