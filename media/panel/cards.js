'use strict';
// Familiar chat panel, webview side: the card region (permission, question, plan and needs-terminal cards, the collapsed lines they leave,
// and the "Needs you" bar) and the approvals button of the header with its popover. It shares the page's one `acquireVsCodeApi` through `window.familiarPanel` and its pure rules through
// `window.familiarCardLogic`. It never builds markup from a message: every string reaches the page as text (textContent, text nodes,
// aria-label), and a message of the wrong shape is ignored. The page sends choices only; the host builds every decision from the
// request it keeps (see src/core/card-protocol.js).
(function cards() {
  const shared = window.familiarPanel;
  const logic = window.familiarCardLogic;
  if (!shared || !logic) return;
  const { post } = shared;
  const byId = (id) => document.getElementById(id);
  const el = { region: byId('crd'), notice: byId('crd-notice'), list: byId('crd-list'), bar: byId('crd-bar'), barText: byId('crd-bar-text'), review: byId('crd-review'), live: byId('crd-live') };
  /** The composer's button and popup that hold what needs no answer: the mode note and the answered requests. */
  const log = { button: byId('cmp-log'), count: byId('cmp-log-count'), pop: byId('crd-log'), history: byId('crd-history'), empty: byId('crd-log-empty') };
  const COPY = JSON.parse((byId('familiar-card-copy') || { textContent: '{}' }).textContent);
  const t = (key, vars) => String(Object.prototype.hasOwnProperty.call(COPY, key) ? COPY[key] : key).replace(/\{(\w+)\}/g, (w, n) => (vars && n in vars ? vars[n] : w));
  const KINDS = ['permission', 'question', 'plan', 'notice'];
  const STATES = ['pending', 'sending', 'answered', 'elsewhere', 'expired', 'notSent', 'checking', 'unconfirmed', 'stale', 'gone'];
  const OPEN_STATES = ['pending', 'sending', 'notSent', 'checking', 'unconfirmed'];
  /** The label of each choice of a card read from the session (route K); the host sends the choices it offers in `keys`. */
  const KEY_LABELS = { once: 'card.opt.once', no: 'card.opt.deny.stop', revise: 'card.plan.revise', skip: 'card.q.skip' };
  const MAX_CARDS = 100;
  /** Unsent choices and notes kept across a page rebuild (a hidden tab drops its page); the oldest goes first. */
  const MAX_DRAFTS = 20;
  const FOCUSABLE = 'button, input, textarea, [tabindex]';
  const NOTICES = { bypass: 'card.notice.bypass', nokey: 'card.notice.nokey' };
  /** The notes short enough for the popup's title line: these words show, the full sentence is the tooltip and what a screen reader reads. */
  const NOTICE_SHORT = { bypass: 'card.notice.bypass.short' };
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const entries = new Map();
  /** Ids of the cards the user folded to their header; kept here so a redraw (Sending…, Not sent) does not unfold them. */
  const folded = new Set();
  /** Ids of the plan cards the user opened to their full height, kept across redraws the same way. */
  const expanded = new Set();
  let notice = 'none';
  let barShown = false;

  /** An element with `cls`, `text`, attributes and children; text goes in as text only. */
  function h(tag, { cls, text, attrs } = {}, children = []) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    for (const [name, value] of Object.entries(attrs || {})) node.setAttribute(name, value);
    for (const child of children) node.append(child);
    return node;
  }

  /** `text` into `parent`: ordinary text as text nodes, and each hidden or control character as a chip with its code (FC-CRD-10). */
  function fill(parent, text) {
    for (const part of logic.segments(text)) {
      if (part.chip) parent.append(h('span', { cls: 'crd-chip', text: t('card.escape', { hex: part.chip }), attrs: { 'aria-label': t('card.escape.aria', { hex: part.chip }) } }));
      else parent.append(document.createTextNode(part.text));
    }
    return parent;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
  const READ_TOOLS = ['Read', 'Glob', 'Grep'];
  const NET_TOOLS = ['WebFetch', 'WebSearch'];

  /** A decorative glyph from the page's icon sprite (`ci-<name>`); it never carries a name of its own. */
  function glyph(name, cls) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', cls ? `crd-glyph ${cls}` : 'crd-glyph');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(SVG_NS, 'use');
    if (shared.ensureIcon) shared.ensureIcon(name);
    use.setAttribute('href', `#ci-${name}`);
    svg.append(use);
    return svg;
  }

  /** The tool glyph of a card header: the kind decides for a question and a plan, the tool for a permission request. */
  function toolGlyph(card) {
    if (card.kind === 'question') return 'question';
    if (card.kind === 'plan') return 'checklist';
    const tool = text(card.toolName);
    if (tool === 'Bash') return 'terminal-cmd';
    if (EDIT_TOOLS.includes(tool) || card.canOpen === true) return 'edit';
    if (READ_TOOLS.includes(tool)) return 'search';
    if (NET_TOOLS.includes(tool)) return 'globe';
    return 'tools';
  }

  const STATE_GLYPHS = { answered: 'check', elsewhere: 'info', expired: 'history', stale: 'history', gone: 'info' };

  const list = (value) => (Array.isArray(value) ? value : []);
  const text = (value) => (typeof value === 'string' ? value : '');
  const button = (label, cls, onClick, attrs) => {
    const node = h('button', { cls, text: label, attrs: { type: 'button', ...attrs } });
    // The second click of a double click can land on the card that moved into the place of the first: it presses nothing.
    node.addEventListener('click', (event) => { if (!(event.detail > 1)) onClick(); });
    return node;
  };

  function clock(ms) {
    return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }

  // ---------- the parts of an open card ----------

  /** Which sub-agent asked; the name is the agent's own text, so it goes in as text only. */
  const askerLine = (card) => (text(card.asker) ? [h('p', { cls: 'crd-meta crd-asker', text: card.asker })] : []);

  function inputBlock(card) {
    if (typeof card.input !== 'string') return [];
    const label = h('div', { cls: 'crd-label', text: t('card.input.label') });
    const block = h('pre', { cls: 'crd-input', attrs: { tabindex: '0', 'aria-label': t('card.input.label') } });
    return [label, fill(block, card.input)];
  }

  /** Every other field of the request, verbatim, each under its own name (the name is the agent's text too, so it is drawn through `fill`). */
  function fieldBlocks(card) {
    const out = [];
    for (const field of list(card.fields)) {
      if (!isObject(field)) continue;
      const label = h('div', { cls: 'crd-label' });
      fill(label, text(field.name));
      label.prepend(document.createTextNode(`${t('card.field.label')} `));
      out.push(label, fill(h('pre', { cls: 'crd-input', attrs: { tabindex: '0' } }), text(field.value)));
    }
    return out;
  }

  /**
   * What a card adds under its preview: the note that the preview is cut (when it is) and the editor button. A large request says how much is
   * not shown and offers the whole text (AR-6); its grants stay off until the host reports that the text was opened.
   */
  function editActions(card) {
    if (card.canOpen !== true) return [];
    const large = isObject(card.large) ? card.large : undefined;
    const open = button(large ? t('card.large.open') : t('card.edit.open'), 'crd-btn', () => post1('card.open', card));
    const notes = [];
    if (large) notes.push(h('p', { cls: 'crd-hint crd-large', text: `${text(large.text)}. ${t('card.large.title')}` }));
    else if (card.partial === true) notes.push(h('p', { cls: 'crd-hint crd-partial', text: t('card.partial') }));
    return [...notes, h('div', { cls: 'crd-actions' }, large ? [open, terminalAction(card)] : [open])];
  }

  /** An optional way out of a request too long to read here; the answer itself is always given in the card (AR-1). */
  function terminalAction(card) {
    return button(t('act.openTerminal'), 'crd-btn', () => post1('card.terminal', card));
  }

  /** True while a large card's grants (Allow, Approve) must stay off: its full text was not opened yet. */
  const locked = (card, key) => isObject(card.large) && card.large.locked === true && ['once', 'session', 'always', 'approve', 'auto'].includes(key);

  function rowsBlock(rows, more, cls) {
    const block = h('div', { cls, attrs: { tabindex: '0' } });
    for (const row of list(rows)) {
      const line = h('div', { cls: 'crd-row', attrs: { 'data-k': isObject(row) ? text(row.k) : '' } });
      line.append(h('span', { cls: 'crd-mark', text: isObject(row) ? text(row.k) : '' }));
      fill(line, isObject(row) ? text(row.text) : typeof row === 'string' ? row : '');
      block.append(line);
    }
    if (more > 0) block.append(h('div', { cls: 'crd-more', text: `+${more}` }));
    return block;
  }

  function riskLine(card) {
    const risks = list(card.risks).filter((r) => typeof r === 'string');
    if (!risks.length) return [];
    const mark = h('span', { cls: 'crd-warn', attrs: { 'aria-hidden': 'true' } });
    return [h('p', { cls: 'crd-risk' }, [mark, h('span', { text: risks.join(' · ') })])];
  }

  /** One header line: the tool glyph and the title, and at the right the "Sending…" mark while a choice is on its way (LC-176). */
  function head(card) {
    const title = h('h3', { cls: 'crd-title', attrs: { title: card.title } });
    titleParts(title, card);
    const row = h('div', { cls: 'crd-head' }, [glyph(toolGlyph(card), 'crd-tool'), title]);
    if (card.state === 'sending') row.append(h('span', { cls: 'crd-sending' }, [glyph('watch'), h('span', { text: t('card.state.sending') })]));
    else if (card.state === 'checking') row.append(h('span', { cls: 'crd-sending' }, [glyph('watch'), h('span', { text: t('card.state.checking') })]));
    return row;
  }

  /** The title as text, with the file name of an edit in monospace (LC-065); the name is found in the title, never added to it. */
  function titleParts(title, card) {
    const file = isObject(card.meta) ? text(card.meta.file) : '';
    const at = file ? card.title.indexOf(file) : -1;
    if (at < 0) {
      title.textContent = card.title;
      return;
    }
    title.append(document.createTextNode(card.title.slice(0, at)), h('code', { cls: 'crd-file', text: file }), document.createTextNode(card.title.slice(at + file.length)));
  }

  /** The chevron at the right of an open card's header: folds the card to its header and back (LC-065). */
  function foldButton(card, node) {
    const open = !folded.has(card.id);
    const toggle = button('', 'crd-fold', () => {
      const now = node.hasAttribute('data-folded');
      if (now) {
        node.removeAttribute('data-folded');
        folded.delete(card.id);
      } else {
        node.setAttribute('data-folded', '');
        folded.add(card.id);
      }
      toggle.setAttribute('aria-expanded', String(now));
      measurePlan(node);
    }, { 'aria-label': t('card.details'), 'aria-expanded': String(open) });
    toggle.append(glyph('chevron-down', 'crd-fold-glyph'));
    if (!open) node.setAttribute('data-folded', '');
    return toggle;
  }

  function metaLine(card) {
    const meta = card.meta;
    if (!isObject(meta)) return [];
    const folder = text(meta.folder);
    // Cut from the middle, as the header does: the last name always shows, its parents give way.
    const at = Math.max(folder.lastIndexOf('/'), folder.lastIndexOf('\\')) + 1;
    const shown = h('span', { cls: 'crd-folder' }, [h('span', { cls: 'dir-parent', text: folder.slice(0, at) }), h('span', { cls: 'dir-name', text: folder.slice(at) })]);
    return [h('p', { cls: 'crd-meta', attrs: { title: folder } }, [shown, h('span', { cls: 'crd-added', text: text(meta.added) })])];
  }

  function post1(type, card, extra) {
    post(type, { id: card.id, ...extra });
  }

  /** Send the choice once: the card shows "Sending…" when the host's next upsert arrives; meanwhile its buttons are off. */
  const idle = (node, busy) => !busy && node.getAttribute('data-sent') !== '1';

  function choose(card, node, choice, extra) {
    for (const control of node.querySelectorAll('button, input, textarea')) control.disabled = true;
    node.setAttribute('data-sent', '1');
    post1('card.answer', card, { choice, ...extra });
  }

  function noteField(card, node, choice, placeholder) {
    const field = h('textarea', { cls: 'crd-note', attrs: { rows: '2', maxlength: '2000', placeholder, 'aria-label': placeholder } });
    const send = button(t('card.note.send'), 'crd-btn crd-primary', () => choose(card, node, choice, { note: field.value }));
    const row = h('div', { cls: 'crd-note-row', attrs: { hidden: '' } }, [field, send]);
    row.hidden = true;
    return { row, field };
  }

  // ---------- one kind of card each ----------

  function permissionBody(card, node, busy) {
    const out = [];
    const options = list(card.options).filter((o) => isObject(o) && typeof o.key === 'string' && typeof o.label === 'string');
    const note = noteField(card, node, 'tell', t('card.note.placeholder'));
    const items = options.map((option, index) => {
      const item = button('', 'crd-option', () => {
        if (option.key === 'tell') {
          note.row.hidden = false;
          note.field.focus();
        } else choose(card, node, option.key);
      }, { 'data-key': option.key });
      // The words of "always" hold the CLI's rule text: drawn like the request, with hidden characters shown.
      const label = h('span', { cls: 'crd-option-label' });
      if (option.key === 'always') fill(label, option.label);
      else label.textContent = option.label;
      item.append(h('span', { cls: 'crd-num', text: String(index + 1) }), label);
      if (option.key === 'no') {
        item.append(h('kbd', { cls: 'crd-esc', text: t('card.esc'), attrs: { 'aria-hidden': 'true' } }));
        item.setAttribute('aria-keyshortcuts', 'Escape');
      }
      item.disabled = busy || locked(card, option.key);
      return item;
    });
    out.push(h('div', { cls: 'crd-options', attrs: { role: 'group' } }, items), note.row, h('p', { cls: 'crd-hint', text: t('card.keys', { range: options.length > 1 ? `1-${options.length}` : '1' }) }));
    node.addEventListener('keydown', (event) => {
      if (event.target === note.field) {
        if (event.key === 'Escape') {
          note.row.hidden = true;
          event.stopPropagation();
          const tell = items.find((i) => i.getAttribute('data-key') === 'tell');
          if (tell) tell.focus();
        }
        return;
      }
      const at = logic.optionForKey(event.key, options.length);
      if (at >= 0 && idle(node, busy) && !items[at].disabled) items[at].click();
      else if (event.key === 'Escape' && idle(node, busy)) choose(card, node, 'no');
    });
    return out;
  }

  function questionBody(card, node, busy) {
    const out = [];
    const questions = list(card.questions).filter(isObject);
    const checks = [];
    const others = [];
    questions.forEach((q, qi) => {
      const group = h('fieldset', { cls: 'crd-question' }, [fill(h('legend', { cls: 'crd-legend' }), text(q.question))]);
      if (text(q.header)) group.prepend(fill(h('div', { cls: 'crd-header-chip' }), text(q.header)));
      const boxes = [];
      list(q.options).forEach((o, oi) => {
        const input = h('input', { attrs: { type: q.multi === true ? 'checkbox' : 'radio', name: `q${qi}` } });
        input.disabled = busy;
        boxes.push(input);
        const label = h('label', { cls: 'crd-choice' }, [h('span', { cls: 'crd-num', text: String(oi + 1) }), input, h('span', { cls: 'crd-choice-text' }, [fill(h('span'), isObject(o) ? text(o.label) : ''), fill(h('span', { cls: 'crd-choice-desc' }), isObject(o) ? text(o.description) : '')])]);
        group.append(label);
      });
      const other = h('input', { cls: 'crd-other', attrs: { type: 'text', maxlength: '2000', placeholder: t('card.q.other'), 'aria-label': t('card.q.other') } });
      other.disabled = busy;
      group.append(other);
      checks.push(boxes);
      others.push(other);
      out.push(group);
    });
    const send = button(t('card.q.submit'), 'crd-btn crd-primary', () => {
      const picks = checks.map((boxes) => logic.maskOf(boxes.map((b) => b.checked))).join(',');
      choose(card, node, 'answer', { picks, others: JSON.stringify(others.map((o) => o.value)) });
    });
    const skip = button(t('card.q.skip'), 'crd-btn', () => choose(card, node, 'skip'));
    send.disabled = busy;
    skip.disabled = busy;
    out.push(h('div', { cls: 'crd-actions' }, [send, skip]), h('p', { cls: 'crd-hint', text: t('card.esc') }));
    node.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && idle(node, busy)) choose(card, node, 'skip');
    });
    return out;
  }

  /** The message "Send feedback" carries, from the parts the host gave and the note as typed. Mirrors plan-review.js `feedbackMessage`. */
  function feedbackPreview(review, note) {
    const extra = note.trim();
    if (!extra) return text(review.base);
    return `${text(review.base) || text(review.header)}\n\n${text(review.noteHeader)}${extra}`;
  }

  /** The plan drawn as the transcript draws it, hidden characters shown; as plain verbatim text where that renderer is not there. */
  function planDoc(card) {
    const plan = isObject(card.plan) ? card.plan : {};
    const doc = h('div', { cls: 'crd-plan-doc md', attrs: { tabindex: '0', role: 'region', 'aria-label': t('card.plan.doc'), 'data-focus': 'plan-doc' } });
    const draw = window.familiarTranscript && window.familiarTranscript.drawPlan;
    if (draw) draw(doc, text(plan.text), `card:${card.id}:${text(plan.rev)}`);
    else fill(doc, text(plan.text));
    return doc;
  }

  /** What happened to the plan's text since it was asked about (edited, here or elsewhere), and why an approval was not sent. */
  function planStates(plan) {
    const edited = text(plan.source) ? [h('p', { cls: 'crd-plan-edited', text: t(`card.plan.state.${plan.source}`) })] : [];
    if (!text(plan.note)) return edited;
    const mark = h('span', { cls: 'crd-warn', attrs: { 'aria-hidden': 'true' } });
    return [...edited, h('p', { cls: 'crd-risk crd-plan-why' }, [mark, h('span', { text: t(`card.plan.state.${plan.note}`) })])];
  }

  /** "Show more" shows while the plan is clipped, and "Show less" while it is open. */
  function measurePlan(node) {
    if (!node.plan) return;
    const { doc, more } = node.plan;
    more.hidden = !expanded.has(node.getAttribute('data-id')) && !(doc.scrollHeight > doc.clientHeight + 1);
  }

  function showExpanded(node, open) {
    if (open) node.setAttribute('data-expanded', '');
    else node.removeAttribute('data-expanded');
    node.plan.more.textContent = t(open ? 'card.plan.less' : 'card.plan.more');
    node.plan.more.setAttribute('aria-expanded', String(open));
  }

  /**
   * A plan, answered in the card: read it (Show more, a tab for a long one and for comments, its file to edit), approve it with the CLI's own
   * choices, or say what should change and keep planning. Comments made in the tab go along, and the whole message is shown before it is sent.
   * Enter sends what was typed, Shift+Enter is a new line, as in the message box.
   */
  function planBody(card, node, busy) {
    const plan = isObject(card.plan) ? card.plan : {};
    const review = isObject(card.review) ? card.review : {};
    const count = Number.isInteger(review.count) ? review.count : 0;
    const note = h('textarea', { cls: 'crd-note', attrs: { rows: '1', placeholder: t('card.plan.note'), 'aria-label': t('card.plan.note'), 'data-focus': 'plan-note' } });
    note.value = text(review.note);
    note.disabled = busy;
    const message = h('pre', { cls: 'crd-message', attrs: { tabindex: '0' } });
    const summary = h('summary', {}, [h('span', { text: t('card.plan.preview') }), h('span', { cls: 'crd-comment-count', text: t('card.plan.comments', { n: count }) })]);
    const preview = h('details', { cls: 'crd-preview-message' }, [summary, message]);
    const more = button(t('card.plan.more'), 'crd-btn', () => {
      const open = !expanded.has(card.id);
      if (open) expanded.add(card.id);
      else expanded.delete(card.id);
      showExpanded(node, open);
      fitList();
    }, { 'data-focus': 'plan-more', 'aria-expanded': 'false' });
    const tools = [more, button(t('card.plan.open'), 'crd-btn', () => post1('card.open', card), { 'data-focus': 'plan-open' })];
    if (plan.edit === true) {
      const edit = button(t('card.plan.edit'), 'crd-btn', () => post1('card.plan.edit', card), { 'data-focus': 'plan-edit' });
      edit.disabled = busy;
      tools.push(edit);
    }
    // A plan file that cannot be checked is not approved here: the terminal's own dialog is the other way.
    if (plan.note === 'unsafe' || plan.note === 'stuck') tools.push(terminalAction(card));
    // An approval names the text it was given for; the host refuses it when the plan changed meanwhile.
    const decide = (choice, extra) => {
      node.heldFocus = focusIn(node);
      choose(card, node, choice, extra);
    };
    const shown = text(plan.rev) ? { rev: plan.rev } : {};
    const approve = button(t('card.plan.approve'), 'crd-btn crd-primary', () => decide('approve', shown), { 'data-focus': 'approve' });
    const autoLabel = { acceptEdits: 'card.plan.autoEdits', bypassPermissions: 'card.plan.autoBypass' }[card.autoMode] || 'card.plan.auto';
    const auto = button(t(autoLabel), 'crd-btn', () => decide('auto', shown), { 'data-focus': 'auto' });
    approve.disabled = busy || locked(card, 'approve');
    auto.disabled = busy || locked(card, 'auto');
    const hasFeedback = () => count > 0 || note.value.trim() !== '';
    const keep = () => post('plan.note', { id: card.id, note: note.value });
    const keepPlanning = () => decide('revise', { note: '' });
    // The message is composed by the host from what it holds, so the note goes first.
    const submit = () => {
      if (!hasFeedback()) return keepPlanning();
      keep();
      return decide('feedback');
    };
    const send = button('', 'crd-btn', submit, { 'data-focus': 'plan-send' });
    const tooLong = h('p', { cls: 'crd-hint crd-large', text: t('card.plan.toolong') });
    const sync = () => {
      const feedback = hasFeedback();
      send.textContent = t(feedback ? 'card.plan.feedback' : 'card.plan.revise');
      // Esc keeps planning while there is nothing to lose.
      if (feedback) send.removeAttribute('aria-keyshortcuts');
      else {
        send.append(h('kbd', { cls: 'crd-esc', text: t('card.esc'), attrs: { 'aria-hidden': 'true' } }));
        send.setAttribute('aria-keyshortcuts', 'Escape');
      }
      send.disabled = busy || review.tooLong === true;
      message.textContent = feedbackPreview(review, note.value);
      tooLong.hidden = review.tooLong !== true;
    };
    note.addEventListener('input', sync);
    note.addEventListener('change', keep);
    node.addEventListener('keydown', (event) => {
      if (event.target === note) {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        if (hasFeedback() && !send.disabled && idle(node, busy)) submit();
      } else if (event.key === 'Escape' && !hasFeedback() && idle(node, busy)) keepPlanning();
    });
    const doc = planDoc(card);
    node.plan = { doc, more, sync, rev: text(plan.rev) };
    sync();
    if (expanded.has(card.id)) showExpanded(node, true);
    const largeNote = isObject(card.large) ? [h('p', { cls: 'crd-hint crd-large', text: `${text(card.large.text)}. ${t('card.large.title')}` })] : [];
    return [
      ...largeNote, ...planStates(plan), doc, ...(count ? [preview] : []), tooLong,
      h('div', { cls: 'crd-actions crd-plan-tools' }, tools),
      h('div', { cls: 'crd-actions crd-approve' }, [approve, auto]),
      h('div', { cls: 'crd-change' }, [note, send]),
    ];
  }

  /** A question to read, with its options as a list; the words are the agent's, so hidden characters show as chips. */
  const questionLines = (q) => [fill(h('p', { cls: 'crd-meta' }), text(q.question)), h('ul', { cls: 'crd-options-read' }, list(q.options).map((o) => fill(h('li'), isObject(o) ? text(o.label) : '')))];

  /**
   * The body of a card read from the session: its request is drawn by the parts above, then one button per choice the host offers in `keys`
   * (a question's options and a plan's approval are not offered until their layout can be verified). The buttons stay off while the host checks
   * that the same prompt is still open (`checking`) and while an answer is on its way; Esc is the first denying choice.
   */
  function waitingBody(card, node, busy) {
    const out = [];
    if (isObject(card.plan)) out.push(planDoc(card), button(t('card.plan.open'), 'crd-btn', () => post1('card.open', card)));
    for (const q of list(card.questions)) {
      if (!isObject(q)) continue;
      out.push(...questionLines(q));
    }
    // "always" has no label of its own: it is the dialog's row, as the host sends it.
    const keys = list(card.keys).filter((key) => (key === 'always' ? text(card.always) !== '' : Object.prototype.hasOwnProperty.call(KEY_LABELS, key)));
    // Esc is the key that grants nothing: never Allow once, never "always".
    const deny = keys.find((key) => key !== 'once' && key !== 'always');
    const buttons = keys.map((key) => {
      const item = button(key === 'always' ? '' : t(KEY_LABELS[key]), key === 'once' ? 'crd-btn crd-primary' : 'crd-btn', () => choose(card, node, key), { 'data-key': key });
      // One span: the parts of a text with hidden characters must flow as text, not as columns of the button.
      if (key === 'always') item.append(fill(h('span', { cls: 'crd-option-label' }), card.always));
      item.disabled = busy || locked(card, key);
      if (key === deny) item.setAttribute('aria-keyshortcuts', 'Escape');
      return item;
    });
    // With no Allow here, the terminal is the other way to answer.
    if (card.screen === true) buttons.push(button(t('card.screen.close'), 'crd-btn crd-primary', () => post('composer.closeScreen', {})));
    if (!keys.includes('once')) buttons.push(terminalAction(card));
    out.push(h('p', { cls: 'crd-hint', text: text(card.srcLine) || t('card.src.waiting') }), h('div', { cls: 'crd-actions' }, buttons));
    // "Open in a tab" sits with the plan above; a card with no key says in its own line why.
    if (card.kind === 'plan' && keys.length) out.push(h('p', { cls: 'crd-hint crd-nofeedback', text: t('card.plan.nofeedback') }));
    node.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && deny && idle(node, busy)) choose(card, node, deny);
    });
    return out;
  }

  /** R4: a request that waits in a session this panel cannot answer. The request is drawn by the parts above; there is nothing to press. */
  function terminalBody(card) {
    const out = [h('p', { cls: 'crd-hint crd-terminal', text: t('card.terminal.waiting') })];
    for (const q of list(card.questions)) {
      if (!isObject(q)) continue;
      out.push(...questionLines(q));
    }
    if (isObject(card.plan)) out.push(planDoc(card));
    return out;
  }

  /** The words of "always" (of a hook card's option, or of the row of a card read from the session). */
  const alwaysWords = (card) => text(card.always) || text((list(card.options).find((o) => isObject(o) && o.key === 'always') || {}).label);
  /** A long rule: the card then grows and the list scrolls it whole, so no part of the rule is covered or cut. */
  const LONG_CHARS = 400;
  const LONG_LINES = 6;
  const isLong = (card) => alwaysWords(card).length > LONG_CHARS || alwaysWords(card).split('\n').length > LONG_LINES;

  /** The card as the user answers it (pending, sending, or not sent). */
  function openCard(card) {
    const busy = card.state !== 'pending';
    const node = h('article', { cls: card.source === 'terminal' ? 'crd-card crd-terminal-card' : 'crd-card', attrs: { 'data-id': card.id, 'data-kind': card.kind, 'data-state': card.state, role: 'group', 'aria-label': card.title, tabindex: '-1' } });
    const header = head(card);
    header.append(foldButton(card, node));
    const body = card.source === 'terminal' ? terminalBody : card.source === 'waiting' ? waitingBody : card.kind === 'question' ? questionBody : card.kind === 'plan' ? planBody : permissionBody;
    const preview = isObject(card.preview) ? [rowsBlock(card.preview.rows, card.preview.more, 'crd-preview')] : [];
    const parts = [...askerLine(card), ...inputBlock(card), ...fieldBlocks(card), ...metaLine(card), ...preview, ...editActions(card), ...riskLine(card), ...body(card, node, busy)];
    // What is read scrolls by itself; what is pressed (from the first row of buttons or the note on) stays below it, so neither covers the other.
    const press = parts.findIndex((part) => /\bcrd-(options|actions|note)\b/.test(part.className));
    const at = press < 0 ? parts.length : press;
    node.append(header, h('div', { cls: 'crd-scroll' }, parts.slice(0, at)), ...parts.slice(at));
    if (isLong(card)) node.classList.add('crd-long');
    if (card.state === 'notSent' || card.state === 'unconfirmed') {
      node.append(h('p', { cls: 'crd-error', attrs: { role: 'alert' } }, [h('span', { text: t(card.state === 'notSent' ? 'card.state.failed' : 'card.state.unconfirmed') }), button(t('card.error.retry'), 'crd-btn', () => post1('card.retry', card)), h('button', { cls: 'mini-button report-link', attrs: { type: 'button', 'data-report': 'approvals', 'data-report-code': 'card.failed', 'aria-label': 'Report this problem' } })]));
    }
    return node;
  }

  /** When a card was settled (its request's start while it has no such time). */
  const settledAt = (card) => clock(Number.isFinite(card.resolvedAt) ? card.resolvedAt : card.t);

  /**
   * The header of a settled request: the tool glyph, the outcome and the time, and, for an expired one, the line that says why. Never the
   * request's own title: that is a question ("Run this command?") and this one is answered.
   */
  function resultHead(card) {
    const outcome = text(card.outcome);
    const row = h('div', { cls: 'crd-head' }, [glyph(toolGlyph(card), 'crd-tool'), h('h3', { cls: 'crd-title', text: outcome, attrs: { title: outcome } }), h('span', { cls: 'crd-time', text: settledAt(card) })]);
    const why = card.state === 'expired' ? text(card.expiry) : '';
    return why ? [row, h('p', { cls: 'crd-meta crd-expiry', text: why })] : [row];
  }

  /** The original card, read-only: what became of it and when, then what it asked, and nothing to press. */
  function readOnlyCard(card) {
    const node = h('article', { cls: 'crd-card crd-readonly', attrs: { 'data-id': card.id, 'data-state': card.state, role: 'group', 'aria-label': text(card.outcome) || card.title } });
    node.append(...resultHead(card), ...askerLine(card), ...inputBlock(card), ...fieldBlocks(card), ...metaLine(card));
    if (isObject(card.preview)) node.append(rowsBlock(card.preview.rows, card.preview.more, 'crd-preview'));
    if (isObject(card.plan)) node.append(planDoc(card));
    for (const q of list(card.questions)) if (isObject(q)) node.append(h('p', { cls: 'crd-meta', text: text(q.question) }));
    node.append(...riskLine(card));
    return node;
  }

  /** FC-CRD-09: one line, an icon, the outcome, the subject in muted text and, at the row end, the time; a click on the line shows the original card, read-only. */
  function collapsed(entry) {
    const { card } = entry;
    const wrap = h('div', { cls: 'crd-done', attrs: { 'data-id': card.id, 'data-state': card.state } });
    const line = h('button', { cls: 'crd-line ui-hit', attrs: { type: 'button', 'aria-expanded': String(entry.open), title: t('card.state.show') } }, [
      glyph(STATE_GLYPHS[card.state] || 'info', 'crd-state'),
      h('span', { cls: 'crd-outcome', text: text(card.outcome) }),
      h('span', { cls: 'crd-subject', text: text(card.subject) }),
    ]);
    line.addEventListener('click', () => {
      entry.open = !entry.open;
      draw(entry);
    });
    wrap.append(h('div', { cls: 'crd-done-row' }, [line, h('span', { cls: 'crd-time', text: settledAt(card) })]));
    if (entry.open) wrap.append(readOnlyCard(card));
    return wrap;
  }

  // ---------- the drafts: what the user chose or typed and did not send ----------

  const stored = shared.api?.getState()?.cardDrafts;
  /** By card id: `{ values, noteOpen }`, `values` in the document order of the card's inputs. */
  const drafts = new Map(list(stored).filter((d) => Array.isArray(d) && typeof d[0] === 'string' && isObject(d[1])));

  const isCheck = (control) => control.type === 'radio' || control.type === 'checkbox';
  const fields = (node) => [...node.querySelectorAll('input, textarea')];

  function keepDrafts() {
    for (const id of drafts.keys()) {
      if (drafts.size <= MAX_DRAFTS) break;
      drafts.delete(id);
    }
    shared.remember?.({ cardDrafts: [...drafts] });
  }

  function saveDraft(node) {
    const id = node.getAttribute('data-id');
    const values = fields(node).map((control) => (isCheck(control) ? control.checked : control.value));
    const note = node.querySelector('.crd-note-row');
    drafts.delete(id);
    if (values.some(Boolean)) drafts.set(id, { values, noteOpen: Boolean(note && !note.hidden) });
    keepDrafts();
  }

  function restoreDraft(node, id) {
    const draft = drafts.get(id);
    if (!draft) return;
    fields(node).forEach((control, i) => {
      const value = list(draft.values)[i];
      if (isCheck(control)) control.checked = value === true;
      else control.value = text(value);
    });
    const note = node.querySelector('.crd-note-row');
    if (note && draft.noteOpen === true) note.hidden = false;
  }

  function dropDraft(id) {
    if (drafts.delete(id)) keepDrafts();
  }

  // ---------- the list, the bar and the announcements ----------

  /** Where the focus is inside `node` (undefined when it is elsewhere): its place among the focusable parts and the caret. */
  function focusIn(node) {
    const active = document.activeElement;
    if (!node || !active || !node.contains(active)) return undefined;
    return { index: [...node.querySelectorAll(FOCUSABLE)].indexOf(active), name: active.getAttribute('data-focus'), start: active.selectionStart, end: active.selectionEnd };
  }

  /** The focus a card had when its choice was sent: the buttons go off then, and the browser drops the focus to the page. */
  const heldBeforeSend = (node) => (node && node.heldFocus && (!document.activeElement || document.activeElement === document.body) ? node.heldFocus : undefined);

  function focusBack(node, held) {
    const all = [...node.querySelectorAll(FOCUSABLE)];
    // A plan card's controls are found by what they do: the rows of one drawn again can differ (Edit plan appears, the plan changed).
    const target = (held.name && all.find((control) => control.getAttribute('data-focus') === held.name)) || all[held.index];
    if (!target || target.disabled) {
      node.tabIndex = -1;
      node.focus({ preventScroll: true });
      return;
    }
    target.focus({ preventScroll: true });
    if (typeof held.start === 'number') target.setSelectionRange(held.start, held.end);
  }

  /** A card to answer is drawn above the composer; an answered one is one line in the popup, the newest on top. */
  function draw(entry) {
    const open = OPEN_STATES.includes(entry.card.state);
    const held = focusIn(entry.node) || heldBeforeSend(entry.node);
    const was = entry.node && entry.node.plan;
    const scrolled = was ? was.doc.scrollTop : 0;
    const node = open ? openCard(entry.card) : collapsed(entry);
    if (open) restoreDraft(node, entry.card.id);
    else dropDraft(entry.card.id);
    if (node.plan) node.plan.sync();
    const moved = Boolean(entry.node) && entry.drawnOpen !== open;
    if (entry.node && !moved) entry.node.replaceWith(node);
    else {
      if (entry.node) entry.node.remove();
      if (open) el.list.append(node);
      else log.history.prepend(node);
    }
    entry.node = node;
    entry.drawnOpen = open;
    // The same text keeps its place; a changed one starts at its top and takes the focus, so it is read before it is answered.
    const changed = Boolean(was && node.plan) && was.rev !== node.plan.rev;
    if (was && node.plan && !changed) node.plan.doc.scrollTop = scrolled;
    fitList();
    refresh();
    if (!held) return;
    if (!moved && changed) node.plan.doc.focus({ preventScroll: true });
    else if (!moved) focusBack(node, held);
    // The focused card left for the popup. Never to another card: a second press there would answer a request nobody read.
    else byId('cmp-text')?.focus();
  }

  /** The keys that answer a card. A key still held when its card goes answers nothing on the next one; typing in a note repeats as usual. O(1). */
  function dropHeldKey(event) {
    if (!event.repeat || !/^(?:Enter|Escape| |[1-9])$/.test(event.key)) return;
    const { tagName, type } = event.target;
    const typing = tagName === 'TEXTAREA' || (tagName === 'INPUT' && type === 'text');
    if (typing && event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
  }

  /** True when `node` shows in the list's visible part; a list with no height (hidden, not laid out) says yes, so no bar rises on a guess. */
  const visible = (node) => !el.list.clientHeight || node.offsetTop < el.list.scrollTop + el.list.clientHeight && node.offsetTop + node.offsetHeight > el.list.scrollTop;

  /**
   * One scroller at a time (cards.css `data-flow`): while the cards fit the list, each card's request scrolls; when they do not, only the list does.
   * Measured without the mark, which never changes the list's own height: with it the list is already as high as it can be. O(cards) layout.
   */
  function fitList() {
    const at = el.list.scrollTop;
    el.list.removeAttribute('data-flow');
    if (el.list.scrollHeight > el.list.clientHeight + 1) {
      el.list.setAttribute('data-flow', 'true');
      for (const node of el.list.children) markTall(node);
      el.list.scrollTop = at;
    }
    for (const node of el.list.children) measurePlan(node);
  }

  /** What the pinned choices must leave of the list: the letters of one line of the request, so it can be read by scrolling under them. Four plain
   *  choices on a 320 px panel leave exactly this and stay pinned (dock-height.test.js D2). */
  const READ_PX = 14;

  /** Choices that would cover the request (a wrapped rule in a short or narrow panel) are not pinned: the card is laid out as one with a long rule. A card can
   *  have two such rows (a file edit: its editor button, then the choices), both held at the bottom: the tallest one counts. O(rows of the card). */
  function markTall(node) {
    // A plan card pins nothing (cards.css): its plan is the part that gives way.
    if (node.plan) return;
    const covered = Math.max(0, ...[...node.children].filter((part) => /\bcrd-(options|actions)\b/.test(part.className)).map((part) => part.offsetHeight));
    if (covered && el.list.clientHeight - covered < READ_PX) node.setAttribute('data-tall', 'true');
    else node.removeAttribute('data-tall');
  }

  let noticeWords = '';

  /**
   * The mode note of kind `kind` (or none): an info glyph and the text, built only while there is one, so the page holds none of it at rest. A note
   * with short words sits on the title line (`data-short`) and keeps its full sentence as the tooltip and, for a screen reader, in place of the
   * short words; any other note, a warning, is a full line of its own below the title.
   */
  function showNotice(kind) {
    const words = NOTICES[kind] ? t(NOTICES[kind]) : '';
    const short = words && NOTICE_SHORT[kind] ? t(NOTICE_SHORT[kind]) : '';
    if (noticeWords === words) return;
    noticeWords = words;
    el.notice.textContent = '';
    el.notice.title = short ? words : '';
    if (short) el.notice.setAttribute('data-short', 'true');
    else el.notice.removeAttribute('data-short');
    if (!words) return;
    const span = document.createElement('span');
    span.className = 'crd-notice-text';
    span.textContent = short || words;
    el.notice.append(glyph('info', 'crd-notice-glyph'), span);
    if (!short) return;
    span.setAttribute('aria-hidden', 'true');
    const full = document.createElement('span');
    full.className = 'cmp-sr';
    full.textContent = words;
    el.notice.append(full);
  }

  function refresh() {
    const all = [...entries.values()];
    const done = all.filter((e) => !OPEN_STATES.includes(e.card.state)).map((e) => e.card.id);
    el.region.hidden = done.length === all.length;
    el.notice.hidden = !NOTICES[notice];
    showNotice(notice);
    log.empty.hidden = done.length > 0;
    refreshLog(done);
    const bar = logic.needsBar(all.map((e) => ({ pending: OPEN_STATES.includes(e.card.state), inView: !e.node || visible(e.node) })));
    el.bar.hidden = !bar.show;
    el.barText.textContent = bar.waiting >= 2 ? t('need.bar.n', { n: bar.waiting }) : t('need.bar');
    if (bar.show && !barShown) el.live.textContent = el.barText.textContent;
    barShown = bar.show;
  }

  function review() {
    const open = [...entries.values()].filter((e) => OPEN_STATES.includes(e.card.state));
    const first = open[0];
    if (!first || !first.node) return;
    el.list.scrollTop = first.node.offsetTop;
    const control = first.node.querySelector('button:not(.crd-fold), input, textarea');
    if (control) control.focus();
    refresh();
  }

  function announce(card) {
    const line = [text(card.outcome), text(card.subject)].filter(Boolean).join(' ');
    if (line) el.live.textContent = line;
  }

  function upsert(card) {
    if (!isObject(card) || typeof card.id !== 'string' || !STATES.includes(card.state) || !KINDS.includes(card.kind) || typeof card.title !== 'string') return;
    const before = entries.get(card.id);
    const drawn = before && planSays(before.card);
    const entry = before || { card, node: undefined, open: false };
    entry.card = card;
    entries.set(card.id, entry);
    for (const [id, old] of entries) {
      if (entries.size <= MAX_CARDS) break;
      if (!OPEN_STATES.includes(old.card.state) && id !== card.id) {
        if (old.node) old.node.remove();
        entries.delete(id);
      }
    }
    draw(entry);
    if (!before) return;
    if (!OPEN_STATES.includes(card.state)) announce(card);
    else if (planSays(card) !== drawn) announcePlan(card.plan);
  }

  /** The text of a plan card and what is said about it, to tell when either changed. */
  const planSays = (card) => (isObject(card.plan) ? [card.plan.rev, card.plan.source, card.plan.note].join('|') : '');

  function announcePlan(plan) {
    const key = text(plan.note) || text(plan.source);
    if (key) el.live.textContent = t(`card.plan.state.${key}`);
  }

  function remove(id) {
    const entry = entries.get(id);
    if (!entry) return;
    if (entry.node) entry.node.remove();
    entries.delete(id);
    dropDraft(id);
    fitList();
    refresh();
  }

  function reset(next) {
    for (const entry of entries.values()) if (entry.node) entry.node.remove();
    entries.clear();
    notice = next;
    refresh();
  }

  // ---------- the composer's approvals button and its popup ----------

  const seenBefore = shared.api?.getState()?.logSeen;
  /** What the popup showed the last time it was open: the answered requests and the note; kept across a page rebuild. */
  let seen = new Set(list(seenBefore?.ids));
  let seenNotice = text(seenBefore?.notice);
  let logOpen = false;

  /** The button shows while there is a note or an answered request; the count is what the popup has not shown yet, the dot a new warning. O(done). */
  function refreshLog(done) {
    if (!log.button) return;
    if (logOpen && (done.some((id) => !seen.has(id)) || seen.size !== done.length || seenNotice !== notice)) {
      seen = new Set(done);
      seenNotice = notice;
      shared.remember?.({ logSeen: { ids: done, notice } });
    }
    const fresh = done.filter((id) => !seen.has(id)).length;
    const warning = notice === 'nokey' && seenNotice !== notice;
    const name = fresh ? t('card.log.new', { n: fresh }) : t('card.log.name');
    log.button.setAttribute('aria-label', name);
    log.button.title = name;
    log.count.hidden = !fresh && !warning;
    log.count.textContent = fresh ? String(fresh) : '';
    const hidden = !logOpen && !done.length && notice === 'none';
    if (log.button.hidden === hidden) return;
    log.button.hidden = hidden;
    window.dispatchEvent(new Event('familiar:footer'));
  }

  const logPopup = { isOpen: () => logOpen, close: () => closeLog(false), contains: (node) => log.pop.contains(node) || log.button.contains(node) };

  function openLog() {
    shared.opened(logPopup);
    logOpen = true;
    log.pop.hidden = false;
    log.button.setAttribute('aria-expanded', 'true');
    refresh();
    (log.history.querySelector('button') || log.pop).focus();
  }

  function closeLog(restoreFocus) {
    if (!logOpen) return;
    logOpen = false;
    log.pop.hidden = true;
    log.button.setAttribute('aria-expanded', 'false');
    refresh();
    if (restoreFocus) log.button.focus();
  }

  if (log.button) {
    log.button.addEventListener('click', () => (logOpen ? closeLog(true) : openLog()));
    log.pop.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeLog(true);
    });
  }

  // ---------- the approvals button of the header ----------

  const apprBtn = byId('approvals');
  const apprHeader = byId('header');
  let approvals = null;
  let pop = null;
  let popText = null;
  let popActions = null;
  let isOpen = false;
  let refilling = false;
  let still = null;

  /** The button says the state in words (name and tooltip) and in the glyph and the dot; the popover, if open, follows. */
  function showApprovals(next) {
    approvals = next;
    if (!apprBtn) return;
    const view = logic.approvalsView(next);
    apprBtn.dataset.state = next.state;
    apprBtn.dataset.watched = String(view.watched);
    apprBtn.setAttribute('aria-label', t(view.name));
    apprBtn.title = t(view.name);
    // Any line that changes moves the buttons below it; without a button there is nothing to press.
    if (isOpen && !still.holds(() => !popActions.hidden)) fillPop();
  }

  /** The popover's paragraphs and its buttons (this session's next step, then "watch all sessions"); text only. */
  function fillPop() {
    const view = logic.approvalsView(approvals);
    const hadFocus = pop.contains(document.activeElement);
    refilling = true;
    popText.replaceChildren(...view.lines.map((key) => h('p', { cls: 'appr-line', text: t(key) })));
    const buttons = [...view.actions, ...(view.watch || [])];
    popActions.replaceChildren(...buttons.flatMap((action) => {
      const control = h('button', { cls: 'crd-btn', text: t(action.label), attrs: { type: 'button' } });
      control.addEventListener('click', () => {
        closePop(true);
        post(action.type);
      });
      if (!action.hint) return [control];
      control.setAttribute('aria-describedby', 'approvals-hint');
      return [h('p', { cls: 'appr-line appr-hint', text: t(action.hint), attrs: { id: 'approvals-hint' } }), control];
    }));
    popActions.hidden = buttons.length === 0;
    refilling = false;
    if (hadFocus && !pop.contains(document.activeElement)) focusPop();
  }

  function focusPop() {
    const first = popActions.querySelector('button');
    if (first) first.focus();
    else pop.focus();
  }

  /** Built on the first press, so a page that never opens it holds none of it. */
  function buildPop() {
    popText = h('div', { cls: 'appr-text', attrs: { id: 'approvals-text' } });
    popActions = h('div', { cls: 'appr-actions' });
    pop = h('div', { cls: 'appr-pop', attrs: { id: 'approvals-pop', role: 'dialog', 'aria-label': t('card.appr.aria'), 'aria-describedby': 'approvals-text', tabindex: '-1' } }, [popText, popActions]);
    pop.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closePop(true);
    });
    pop.addEventListener('focusout', (event) => {
      if (refilling) return;
      if (!(event.relatedTarget instanceof Node) || (!pop.contains(event.relatedTarget) && event.relatedTarget !== apprBtn)) closePop(false);
    });
    apprHeader.append(pop);
    still = window.familiarPanel.steady(pop, () => isOpen && fillPop());
    apprBtn.setAttribute('aria-controls', 'approvals-pop');
  }

  const popup = { isOpen: () => isOpen, close: () => closePop(false), contains: (node) => pop.contains(node) || apprBtn.contains(node) };

  function openPop() {
    if (!approvals) return;
    if (!pop) buildPop();
    window.familiarPanel.opened(popup);
    isOpen = true;
    fillPop();
    pop.hidden = false;
    window.familiarPanel.placePopover(pop, apprBtn);
    apprBtn.setAttribute('aria-expanded', 'true');
    focusPop();
  }

  function closePop(restoreFocus) {
    if (!isOpen) return;
    isOpen = false;
    still.closed();
    pop.hidden = true;
    apprBtn.setAttribute('aria-expanded', 'false');
    if (restoreFocus) apprBtn.focus();
  }

  if (apprBtn) {
    apprBtn.addEventListener('click', () => (isOpen ? closePop(true) : openPop()));
    document.addEventListener('pointerdown', (event) => {
      if (isOpen && event.target instanceof Node && !pop.contains(event.target) && !apprBtn.contains(event.target)) closePop(false);
    });
  }

  const handlers = {
    'card.init': (msg) => reset(Object.prototype.hasOwnProperty.call(NOTICES, msg.notice) ? msg.notice : 'none'),
    'card.upsert': (msg) => upsert(msg.card),
    'card.remove': (msg) => remove(msg.id),
    'card.approvals'(msg) {
      const next = logic.approvalsOf(msg);
      if (next) showApprovals(next);
    },
    'card.notice'(msg) {
      notice = Object.prototype.hasOwnProperty.call(NOTICES, msg.notice) ? msg.notice : 'none';
      refresh();
    },
  };

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!isObject(msg) || msg.v !== shared.protocol || typeof msg.type !== 'string' || !Object.prototype.hasOwnProperty.call(handlers, msg.type)) return;
    handlers[msg.type](msg);
  });
  el.review.addEventListener('click', review);
  const onDraft = (event) => {
    const node = event.target.closest('.crd-card');
    if (node) saveDraft(node);
  };
  el.list.addEventListener('keydown', dropHeldKey, true);
  el.list.addEventListener('input', onDraft);
  el.list.addEventListener('change', onDraft);
  el.list.addEventListener('scroll', refresh);
  window.addEventListener('resize', refresh);
  // Wide chat changes the cards' width and not the window's.
  window.addEventListener('familiar:widened', refresh);
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      fitList();
      refresh();
    }).observe(el.list);
  }
}());
