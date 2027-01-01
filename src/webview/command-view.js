'use strict';
// The view of a slash command (panel-commands.js): a title row with the view's glyph, its name and the command, one line that explains it, then
// rows (a leading glyph or number, a label, a muted second line, chips, a value or a meter), choice groups and buttons, all sent by the host as text.
// A row or button with an action posts its number back and closes the view; the host owns what it does. One dialog, the panel's modal rules
// (modal.js). Keyboard: the rows are one Tab stop (Up, Down, Home, End, Page Up and Page Down move, Enter runs a row that has an action); a long
// list gets a filter field (Down enters the list, Enter runs the first row that matches, Esc clears it). A view that takes a moment shows its frame
// with placeholder rows first (`command.loading`); a frame the user closed is not reopened by its view. A view sent with `more` is drawn again
// when the value it waits for is read: closed meanwhile it stays closed, and open it keeps the focus on the same control. An action marked `next` keeps the
// dialog open on placeholder rows until the host draws the next step in it (a detail, a confirmation, the list again). A view with `input`
// shows one field in the filter's place: its text goes back with every action, and Enter runs the primary button.
const { h, markup } = require('./dom');
const { whenText } = require('../core/when-text');
const { createModal } = require('./modal');
const { closeButton } = require('./glyph');
const { svg, ICONS } = require('../core/panel-icons');

const isAction = (value) => Number.isInteger(value);
const isText = (value) => typeof value === 'string' || typeof value === 'number';
const has = (table, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);
/** A list with at least this many rows gets the filter field. */
const FILTER_FROM = 10;
/** Rows one Page Up or Page Down moves. */
const PAGE_ROWS = 8;
/** At this share of its limit a meter takes the warning colour. */
const METER_WARN = 0.8;
const PERCENT = 100;
const SKELETON_ROWS = 3;
/** The tile hue of each view glyph; a glyph not listed is muted. */
const HUES = Object.freeze({
  'cv-rewind': 'blue', 'cv-plug': 'purple', 'cv-hook': 'orange', 'cv-sliders': 'blue', 'shield-check': 'green', 'cv-gauge': 'blue', 'cv-pulse': 'green',
  'cv-list': 'purple', lightbulb: 'yellow', tools: 'purple', 'cv-lock': 'green', file: 'yellow', 'cv-compress': 'orange', 'cv-forward': 'yellow', copy: 'blue', terminal: 'purple', info: 'blue', error: 'red',
});
const TONES = new Set(['ok', 'warn', 'error', 'info', 'muted', 'scope']);

const glyph = (name, cls) => (has(ICONS, name) ? markup(h('span', { class: cls, 'aria-hidden': 'true' }), svg(name)) : null);
const tile = (name, tone) => {
  const node = glyph(has(ICONS, name) ? name : 'info', 'cv-tile');
  node.dataset.hue = tone === 'error' ? 'red' : HUES[name] || 'muted';
  return node;
};

/** `{ show(msg), loading(msg) }` for the host's `command.view` and `command.loading`. O(rows) per show; O(rows) per keystroke of the filter. */
function mountCommandView({ root, post, t }) {
  let dialog;
  let seq = 0;
  /** The seq of a frame the user closed before its view came. */
  let dismissed = -1;
  let shown = -1;

  function build() {
    const titleRow = h('h2', { class: 'ui-title cv-title', id: 'cv-title' });
    const sub = h('p', { class: 'cv-sub', id: 'cv-note' });
    const titles = h('div', { class: 'cv-titles' }, titleRow, sub);
    const icon = h('span', { class: 'cv-tile-slot' });
    const close = closeButton({ label: t('cv.close'), cls: 'icon-button agt-close cv-close' });
    const filter = h('div', { class: 'cv-filter', hidden: true });
    const body = h('div', { class: 'agt-scroll cv-body' });
    const foot = h('div', { class: 'ui-foot cv-foot', hidden: true });
    const status = h('p', { class: 'cv-status sr-only', role: 'status' });
    const box = h('div', { class: 'ui-dialog agt-dialog cv-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'cv-title', tabindex: '-1' },
      h('div', { class: 'cv-head' }, icon, titles, close), filter, body, foot, status);
    const layer = h('div', { class: 'agt-layer cv-layer', hidden: true }, box);
    root.append(layer);
    const modal = createModal({ root, layer, dialog: box, fallback: () => document.getElementById('cmp-text'), onHide: () => { if (shown !== seq) dismissed = seq; } });
    close.addEventListener('click', () => modal.hide());
    body.addEventListener('keydown', onListKey);
    body.addEventListener('scroll', () => edge(body), { passive: true });
    return { modal, titleRow, sub, icon, filter, body, foot, status, box };
  }

  /** Mark a list that goes on below its visible part. O(1). */
  const edge = (body) => body.toggleAttribute('data-more', body.scrollTop + body.clientHeight < body.scrollHeight - 1);

  /** The field of the view, when it has one. */
  let field = null;

  const run = (id, next) => () => {
    const text = field ? { text: field.value } : {};
    if (next === true) waiting();
    else dialog.modal.hide();
    post('command.act', { seq, id, ...text });
  };

  /** Placeholder rows in the open dialog while the host works on the next step; the frame and the focus stay. */
  function waiting() {
    field = null;
    dialog.filter.hidden = true;
    dialog.filter.replaceChildren();
    dialog.foot.hidden = true;
    dialog.foot.replaceChildren();
    dialog.body.setAttribute('aria-busy', 'true');
    dialog.body.replaceChildren(skeleton());
    dialog.status.textContent = t('cv.loading');
    shown = -1;
    dialog.box.focus();
  }

  // ---------- rows ----------

  function chipOf(chip) {
    if (!chip || !isText(chip.text)) return null;
    const tone = TONES.has(chip.tone) ? chip.tone : undefined;
    return h('span', { class: 'cv-chip', 'data-tone': tone }, glyph(chip.icon, 'cv-chip-icon'), h('span', { text: String(chip.text) }));
  }

  function meterOf(meter) {
    if (!meter || !Number.isFinite(meter.used) || !Number.isFinite(meter.limit) || meter.limit <= 0) return null;
    const share = Math.min(Math.max(meter.used / meter.limit, 0), 1);
    const fill = h('i', { class: 'cv-meter-fill' });
    fill.style.width = `${(share * PERCENT).toFixed(1)}%`;
    const level = meter.level === 'error' ? 'error' : meter.level === 'warn' || share >= METER_WARN ? 'warn' : undefined;
    return h('span', { class: 'cv-meter', 'aria-hidden': 'true', 'data-level': level }, fill);
  }

  function leadOf(row) {
    if (row.current === true) return h('span', { class: 'cv-lead cv-now', 'aria-hidden': 'true' }, h('i', { class: 'cv-now-dot' }));
    if (Number.isInteger(row.n)) return h('span', { class: 'cv-lead cv-number', 'aria-hidden': 'true', text: String(row.n) });
    const icon = glyph(row.icon, 'cv-lead cv-icon');
    if (icon && row.tone === 'error') icon.dataset.tone = 'error';
    return icon;
  }

  /** The text the filter matches a row against, lower case. */
  const searchText = (row) => [row.label, row.hint, row.value, row.time, ...(Array.isArray(row.chips) ? row.chips.map((c) => c && c.text) : [])].filter(isText).join(' ').toLowerCase();

  function rowOf(row) {
    if (!row || !isText(row.label)) return null;
    const label = h('span', { class: 'cv-label', text: String(row.label) });
    // A time is written here, in the zone of the user's own machine.
    const timed = (text) => (Number.isFinite(row.when) ? text.replace('{when}', whenText(row.when, { day: row.whenDay === true })) : text);
    if (Number.isInteger(row.n)) label.setAttribute('aria-label', `${t('cv.message', { n: row.n })}: ${row.label}`);
    const said = isText(row.hint) ? timed(String(row.hint)) : '';
    const hint = said ? h('span', { class: 'cv-hint', text: said, title: said }) : null;
    const chips = Array.isArray(row.chips) ? row.chips.map(chipOf).filter(Boolean) : [];
    const trail = [
      ...(chips.length ? [h('span', { class: 'cv-chips' }, chips)] : []),
      ...(isText(row.value) ? [h('span', { class: 'cv-value', text: timed(String(row.value)), title: timed(String(row.value)) })] : []),
      ...(isText(row.time) && row.time ? [h('span', { class: 'cv-time', text: String(row.time), title: isText(row.tip) ? String(row.tip) : undefined })] : []),
    ];
    const parts = [leadOf(row), h('span', { class: 'cv-main' }, label, hint), trail.length ? h('span', { class: 'cv-trail' }, trail) : null, meterOf(row.meter)];
    const attrs = { class: 'ui-row cv-row', tabindex: '-1', 'data-mono': row.mono === true ? '' : undefined, 'data-mono-value': row.monoValue === true ? '' : undefined, 'data-current': row.current === true ? '' : undefined, 'data-whole': row.whole === true ? '' : undefined, 'data-tone': row.tone === 'error' ? 'error' : undefined };
    if (!isAction(row.action)) {
      const item = h('li', attrs, ...parts);
      item.dataset.text = searchText(row);
      return item;
    }
    const button = h('button', { ...attrs, type: 'button', class: 'ui-row cv-row cv-pick' }, ...parts);
    button.addEventListener('click', run(row.action, row.next));
    const item = h('li', { class: 'cv-item' }, button);
    item.dataset.text = searchText(row);
    return item;
  }

  function sectionOf({ heading, tone, rows }) {
    const items = (Array.isArray(rows) ? rows : []).map(rowOf).filter(Boolean);
    if (!items.length) return null;
    const head = isText(heading) ? h('h3', { class: 'ui-section cv-heading', 'data-tone': TONES.has(tone) ? tone : undefined }, h('span', { text: String(heading) }), h('span', { class: 'cv-count', text: String(items.length) })) : null;
    return h('section', { class: 'cv-section' }, head, h('ul', { class: 'cv-rows' }, items));
  }

  // ---------- buttons and choices ----------

  const buttonOf = ({ label, primary, action, next }) => {
    const node = h('button', { type: 'button', class: `dgs-btn${primary ? ' dgs-rec' : ''}`, text: String(label) });
    if (isAction(action)) node.addEventListener('click', run(action, next));
    return node;
  };

  /** Buttons of one `group` as a segmented choice: the short word shows, the full label names it; the current one is pressed. */
  function choiceOf(group, buttons) {
    const id = `cv-choice-${group.index}`;
    const segs = buttons.map(({ label, short, current, action, next }) => {
      const node = h('button', { type: 'button', class: 'cv-seg', 'aria-label': String(label), title: String(label), 'aria-pressed': String(current === true), text: String(isText(short) ? short : label) });
      if (isAction(action)) node.addEventListener('click', run(action, next));
      return node;
    });
    return h('div', { class: 'cv-choice' }, h('h3', { class: 'ui-section cv-heading', id, text: group.name }), h('div', { class: 'cv-segs', role: 'group', 'aria-labelledby': id }, segs));
  }

  function choicesOf(buttons) {
    const groups = new Map();
    for (const b of buttons) if (isText(b.group) && isText(b.label)) {
      if (!groups.has(b.group)) groups.set(b.group, []);
      groups.get(b.group).push(b);
    }
    return [...groups].map(([name, list], index) => choiceOf({ name: String(name), index }, list));
  }

  // ---------- states ----------

  function emptyOf(msg, icon) {
    const text = h('p', { class: 'cv-empty-text', text: msg.note || '', role: msg.tone === 'error' ? 'alert' : undefined });
    return h('div', { class: 'cv-empty', 'data-tone': msg.tone === 'error' ? 'error' : undefined }, tile(msg.tone === 'error' ? 'error' : icon, msg.tone), text);
  }

  const skeleton = () => h('div', { class: 'cv-skeleton', 'aria-hidden': 'true' },
    Array.from({ length: SKELETON_ROWS }, (_, i) => h('div', { class: 'cv-skeleton-row' }, h('i', { class: 'cv-skeleton-icon' }), h('i', { class: `cv-skeleton-bar cv-skeleton-${'abc'[i]}` }))));

  function frame(msg) {
    dialog = dialog || build();
    seq = msg.seq;
    const icon = has(ICONS, msg.icon) ? msg.icon : msg.tone === 'error' ? 'error' : 'info';
    dialog.icon.replaceChildren(tile(icon, msg.tone));
    const heading = isText(msg.heading) && msg.heading ? h('span', { class: 'cv-name', text: String(msg.heading) }) : null;
    dialog.titleRow.replaceChildren(...[heading, h('span', { class: heading ? 'cv-command' : 'cv-name', text: String(msg.title) })].filter(Boolean));
    dialog.box.removeAttribute('aria-describedby');
    dialog.sub.hidden = true;
    dialog.filter.hidden = true;
    dialog.filter.replaceChildren();
    dialog.foot.hidden = true;
    dialog.foot.replaceChildren();
    dialog.status.textContent = '';
    field = null;
    return icon;
  }

  // ---------- keyboard and filter ----------

  const rowsShown = () => [...dialog.body.querySelectorAll('.cv-row')].filter((node) => !node.closest('[hidden]'));

  function focusRow(node) {
    if (!node) return;
    for (const other of dialog.body.querySelectorAll('.cv-row[tabindex="0"]')) other.tabIndex = -1;
    node.tabIndex = 0;
    node.focus();
    node.scrollIntoView({ block: 'nearest' });
  }

  function onListKey(event) {
    const rows = rowsShown();
    const at = rows.indexOf(event.target);
    if (at < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    const search = dialog.filter.querySelector('input');
    const moves = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1, PageDown: at + PAGE_ROWS, PageUp: at - PAGE_ROWS };
    if (event.key === 'ArrowUp' && at === 0 && search) {
      event.preventDefault();
      search.focus();
      return;
    }
    if (has(moves, event.key)) {
      event.preventDefault();
      focusRow(rows[Math.min(Math.max(moves[event.key], 0), rows.length - 1)]);
      return;
    }
    // Typing in the list goes on in the filter.
    if (search && event.key.length === 1 && event.key !== ' ') search.focus();
  }

  function applyFilter(input, total) {
    const query = input.value.trim().toLowerCase();
    let count = 0;
    for (const section of dialog.body.querySelectorAll('.cv-section')) {
      let any = false;
      for (const item of section.querySelectorAll('li[data-text]')) {
        const hit = !query || item.dataset.text.includes(query);
        item.hidden = !hit;
        if (hit) count += 1;
        any = any || hit;
      }
      section.hidden = !any;
    }
    const none = dialog.body.querySelector('.cv-none');
    none.hidden = count > 0;
    none.textContent = count ? '' : t('cv.none', { query: input.value.trim() });
    dialog.status.textContent = query ? (count ? t('cv.count', { shown: count, total }) : none.textContent) : '';
    const first = rowsShown()[0];
    for (const node of dialog.body.querySelectorAll('.cv-row[tabindex="0"]')) node.tabIndex = -1;
    if (first) first.tabIndex = 0;
    edge(dialog.body);
  }

  function filterField(total) {
    const input = h('input', { type: 'text', class: 'cv-filter-input', placeholder: t('cv.filter'), 'aria-label': t('cv.filter.aria'), 'aria-controls': 'cv-body', tabindex: '0', spellcheck: 'false', autocomplete: 'off' });
    input.addEventListener('input', () => applyFilter(input, total));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        focusRow(rowsShown()[0]);
      } else if (event.key === 'Enter') {
        const pick = rowsShown().find((node) => node.classList.contains('cv-pick'));
        if (pick) {
          event.preventDefault();
          pick.click();
        }
      } else if (event.key === 'Escape' && input.value) {
        event.preventDefault();
        event.stopPropagation();
        input.value = '';
        applyFilter(input, total);
      }
    });
    dialog.filter.replaceChildren(glyph('search', 'cv-filter-icon'), input);
    dialog.filter.hidden = false;
    return input;
  }

  /** The view's one field, in the filter's place and with its look: Enter runs the primary button with the text. */
  function inputField(spec) {
    const input = h('input', { type: 'text', class: 'cv-filter-input cv-field-input', 'aria-label': String(spec.label), placeholder: isText(spec.placeholder) ? String(spec.placeholder) : undefined, tabindex: '0', spellcheck: 'false', autocomplete: 'off' });
    input.value = isText(spec.value) ? String(spec.value) : '';
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      const primary = dialog.foot.querySelector('.dgs-rec');
      if (primary) {
        event.preventDefault();
        primary.click();
      }
    });
    dialog.filter.replaceChildren(glyph('edit', 'cv-filter-icon'), input);
    dialog.filter.hidden = false;
    return input;
  }

  return {
    loading(msg) {
      frame(msg);
      shown = -1;
      dialog.body.setAttribute('aria-busy', 'true');
      dialog.body.replaceChildren(skeleton());
      dialog.status.textContent = t('cv.loading');
      dialog.modal.show();
      dialog.box.focus();
    },
    show(msg) {
      if (msg.seq === dismissed) return;
      // The same view drawn again while it is open: the control that had the focus keeps it.
      const held = dialog && msg.seq === seq && dialog.modal.isOpen() && dialog.box.contains(document.activeElement) && document.activeElement !== dialog.box
        ? document.activeElement.textContent : null;
      const icon = frame(msg);
      shown = msg.more === true ? -1 : msg.seq;
      dialog.body.removeAttribute('aria-busy');
      dialog.body.id = 'cv-body';
      const sections = (Array.isArray(msg.sections) ? msg.sections : []).map(sectionOf).filter(Boolean);
      const buttons = (Array.isArray(msg.buttons) ? msg.buttons : []).filter((b) => b && isText(b.label));
      const choices = choicesOf(buttons);
      const plain = buttons.filter((b) => !isText(b.group));
      const total = sections.reduce((n, s) => n + s.querySelectorAll('li[data-text]').length, 0);
      const filled = sections.length > 0 || choices.length > 0;
      if (filled && msg.note) {
        dialog.sub.textContent = msg.note;
        dialog.sub.hidden = false;
        dialog.box.setAttribute('aria-describedby', 'cv-note');
      }
      const asks = msg.input && isText(msg.input.label);
      const none = !asks && total >= FILTER_FROM ? h('p', { class: 'cv-none', hidden: true }) : null;
      if (asks && !filled && msg.note) {
        dialog.sub.textContent = msg.note;
        dialog.sub.hidden = false;
        dialog.box.setAttribute('aria-describedby', 'cv-note');
      }
      dialog.body.replaceChildren(...(filled ? [...sections, none, ...choices] : asks ? [] : [emptyOf(msg, icon)]).filter(Boolean));
      if (plain.length) {
        // The primary button is the last one of every footer (docs/ui-standard.md section 3), in whatever order the host names them.
        const ordered = [...plain.filter((b) => !b.primary), ...plain.filter((b) => b.primary)];
        dialog.foot.replaceChildren(...ordered.map(buttonOf));
        dialog.foot.hidden = false;
      }
      field = asks ? inputField(msg.input) : null;
      const search = field || (none ? filterField(total) : null);
      const first = rowsShown()[0];
      if (first) first.tabIndex = 0;
      dialog.modal.show();
      edge(dialog.body);
      const again = held === null ? undefined : [...dialog.box.querySelectorAll('button')].find((node) => node.textContent === held);
      if (again) again.focus();
      else if (search) search.focus();
      else if (first) first.focus();
      else dialog.box.focus();
    },
  };
}

module.exports = { mountCommandView };
