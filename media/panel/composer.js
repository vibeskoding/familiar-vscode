'use strict';
// Familiar chat panel, webview side: the composer (text box, chips, footer, popovers). It shares the page's one `acquireVsCodeApi`
// through `window.familiarPanel` and its pure rules through `window.familiarComposerLogic`. It never builds markup from a message: every
// string reaches the page as text (textContent, title, aria-label, placeholder), icons are `<use>` of the page's own sprite, and a
// message of the wrong shape is ignored. The host owns every path and session id; this script names attachments by the ids it was given.
(function composer() {
  const shared = window.familiarPanel;
  const logic = window.familiarComposerLogic;
  if (!shared || !logic) return;
  const { api, protocol, post, remember } = shared;
  const byId = (id) => document.getElementById(id);
  const el = Object.fromEntries(['box', 'chips', 'shell', 'shell-live', 'shell-note', 'text', 'size', 'footer', 'add', 'cmds', 'agents', 'agents-label', 'ring', 'ring-fill', 'model', 'model-name', 'model-effort',
    'clock', 'clock-text', 'alist', 'alist-head', 'alist-count', 'alist-rows', 'alist-more', 'status', 'branch', 'branch-text', 'pr', 'pr-text', 'tasks', 'tasks-text', 'ctxtext', 'mode', 'mode-name', 'mode-short', 'more', 'stop', 'queue', 'send', 'pop', 'notice'].map((k) => [k, byId(`cmp-${k}`)]));
  // The strings of the page: one JSON data block written by the host (never executed), so no string is built into a script.
  const COPY = JSON.parse((byId('familiar-copy') || { textContent: '{}' }).textContent);
  const t = (key, vars) => String(Object.prototype.hasOwnProperty.call(COPY, key) ? COPY[key] : key).replace(/\{(\w+)\}/g, (w, n) => (vars && n in vars ? vars[n] : w));
  const SVG = 'http://www.w3.org/2000/svg';
  const NOTICE_MS = 6000;
  const MAX_VISIBLE_COMMANDS = 60;
  const IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp|bmp|ico|svg|avif)$/i;
  /** The popovers that have a box of their own (the rest are wide lists or small cards). */
  const PICKER_KINDS = ['mode', 'model'];
  const MODEL_ALIASES = ['default', 'sonnet', 'opus', 'haiku'];
  const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
  /** Circumference of the ring (radius 7.5): the dash that draws it. */
  const RING_LENGTH = 47.12;
  const GLYPH = 16;
  /** Thumbnail size in pixels: twice the chip's 24 x 21, for sharp edges on a dense screen. */
  const THUMB_W = 48;
  const THUMB_H = 42;
  /** The largest file the page reads whole: the host's message limit for a file (base64 of three quarters of it). */
  const MAX_FILE_BYTES = 3 * 2 ** 26;
  const FOOTER_GAP = 8;
  const ACTION_SIZE = 26;
  /** The running agents the list shows before "N more"; the rest opens on a click, with no limit. */
  const AGENTS_SHOWN = 3;
  const AGENTS_TICK_MS = 1000;

  let session = { live: false, working: false, readOnly: false, mode: null, modes: [], modePending: false, modeNext: null, modeNeedsConfirm: false, model: null, effort: null, tokens: null, ringAt: undefined, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false, version: '', agentVersion: null, testedVersion: '' };
  let chips = [];
  /** The editor context the host last described: `{ file, selection, key }` or null; `dropped` holds the parts of it the user left out (cleared when the key changes). */
  let context = null;
  const dropped = new Set();
  /** Thumbnails of image chips by id, small data URLs made here from the picture the host sent; never saved. */
  const thumbs = new Map();
  /** Refs of pictures the user removed before the host had answered: when the answer comes the host is told to drop them. */
  const cancelled = new Set();
  /** True while a send waits for the host to name the pictures that are still on their way (the send goes out the moment the last one is named). */
  let sendWhenNamed = false;
  let commands = [];
  let menuSections = [];
  let menuVersion = '';
  let focused = false;
  let popKind = '';
  /** True after Esc in the box that had no other job: the next Shift+Tab moves focus back instead of stepping the mode (O-6), so the box is no trap. */
  let leaveNext = false;
  /** The control that had focus when the popover opened from a button (not the box), so closing it can give the focus back there. */
  let popOrigin;
  let active = -1;
  let noticeTimer;
  let mentionSeq = 0;
  let mentionState;
  let counter = 0;
  const pending = new Map();
  /** The ids of this panel's messages that are Queued (the agent has not started on them): the page's own copy of the host's queue. */
  const queued = new Set();
  const widths = {};

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

  /** An element with `cls`, `text`, attributes and children; text goes in as text only. */
  function h(tag, { cls, text, attrs } = {}, children = []) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    for (const [name, value] of Object.entries(attrs || {})) node.setAttribute(name, value);
    for (const child of children) node.append(child);
    return node;
  }

  /** A codicon of the page's sprite. */
  function icon(name) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG, 'use');
    use.setAttribute('href', `#ci-${name}`);
    svg.append(use);
    return svg;
  }

  const disabled = (button, off) => button.setAttribute('aria-disabled', String(off));
  const isOff = (button) => button.getAttribute('aria-disabled') === 'true';

  // ---------- the draft (D-1) ----------

  /** Messages that were not sent, kept in the saved draft so that they come back into the box (D-1): `{ clientId, text }`. */
  let unsent = [];

  function saveDraft() {
    remember({ composer: { text: el.text.value, caret: el.text.selectionStart, attachments: chips, unsent } });
  }

  function restoreDraft(stored) {
    if (!isObject(stored) || typeof stored.text !== 'string') return;
    el.text.value = stored.text;
    chips = Array.isArray(stored.attachments) ? stored.attachments.filter((c) => isObject(c) && typeof c.id === 'string') : [];
    if (Number.isInteger(stored.caret)) el.text.setSelectionRange(stored.caret, stored.caret);
    unsent = Array.isArray(stored.unsent) ? stored.unsent.filter((u) => isObject(u) && typeof u.clientId === 'string' && typeof u.text === 'string') : [];
  }

  // ---------- rendering the box and the footer ----------

  function autosize() {
    el.text.style.height = 'auto';
    const cap = window.innerHeight * 0.4;
    el.text.style.height = `${Math.min(el.text.scrollHeight, cap)}px`;
  }

  /** One chip: the leading `visual` node, a label, and a cross that calls `onRemove` (shown on hover or focus). */
  function chipItem(visual, label, removeLabel, onRemove) {
    const remove = h('button', { cls: 'cmp-btn', attrs: { type: 'button', 'aria-label': removeLabel, title: removeLabel } }, [icon('close')]);
    remove.addEventListener('click', () => {
      onRemove();
      renderAll();
      el.text.focus();
    });
    return h('span', { cls: 'cmp-chip-item' }, [visual, h('span', { cls: 'cmp-chip-name', text: label }), remove]);
  }

  // ---------- picture tokens ----------
  // A picture of the message is a chip AND a token `[Image #N]` in the text (the CLI's own form), linked by N. The chip shows while its token is
  // in the text; a token that leaves the text (deleted, cut, undone) only hides the chip, so a paste or a redo brings it back, and the host is told to
  // drop it when the message is sent. The chip's cross removes the chip and its token together.

  /** The key of a chip's thumbnail: the page's own ref while the picture is new (before the host named it), else the host's id. */
  const chipKey = (chip) => chip.ref || chip.id;
  const refSeed = Date.now().toString(36);
  let refCount = 0;
  const newRef = () => {
    refCount += 1;
    return `r${refSeed}${refCount}`;
  };

  /** The chips that count now: a chip with a token only while the token is in the text. */
  function visibleChips() {
    const present = new Set(logic.tokenNumbers(el.text.value));
    return chips.filter((c) => !c.token || present.has(c.token));
  }

  /** The number for the next picture: one more than any token the text or a chip holds, so a number is not used twice in one message. */
  const nextToken = () => 1 + Math.max(0, ...logic.tokenNumbers(el.text.value), ...chips.map((c) => c.token || 0));

  /** Put the token of picture `n` at the caret. `insertText` keeps the box's own undo history (Undo takes the token out, Redo puts it back). */
  function putToken(n) {
    const { value } = el.text;
    const start = Math.min(el.text.selectionStart, value.length);
    const end = Math.min(el.text.selectionEnd, value.length);
    const next = logic.insertToken(value, start, end, n);
    const piece = next.text.slice(start, next.text.length - (value.length - end));
    el.text.focus();
    if (document.execCommand && document.execCommand('insertText', false, piece)) return;
    // Without `execCommand` the box loses its own undo history, but nothing else.
    el.text.value = next.text;
    el.text.setSelectionRange(next.caret, next.caret);
    onInput();
  }

  /** The text without the token of picture `n` (and one space beside it, so no double space is left). */
  function withoutToken(text, n) {
    return text.replace(new RegExp(` ?\\[Image #${n}\\]( ?)`, 'g'), (whole, trail) => (whole.startsWith(' ') && trail ? ' ' : ''));
  }

  /** The cross of a chip: the chip and its token go together; the host drops the file once it has named it (at once when it has). */
  function removeChip(chip) {
    chips = chips.filter((c) => c !== chip);
    thumbs.delete(chipKey(chip));
    if (chip.token) {
      el.text.value = withoutToken(el.text.value, chip.token);
      saveDraft();
    }
    if (chip.id) post('composer.unattach', { id: chip.id });
    else if (chip.ref) cancelled.add(chip.ref);
  }

  /** The chips above the text: the editor context first (selection, then file), then what was attached. O(chips). */
  function renderChips() {
    const nodes = [];
    if (context && context.selection && !dropped.has('selection')) {
      const lines = context.selection.lines;
      nodes.push(chipItem(icon('list-unordered'), t(lines === 1 ? 'cmp.sel.chip.one' : 'cmp.sel.chip', { n: lines }), t('cmp.sel.drop'), () => dropped.add('selection')));
    }
    if (context && context.file && !dropped.has('file')) nodes.push(chipItem(icon('file'), context.file.name, t('cmp.file.drop'), () => dropped.add('file')));
    for (const chip of visibleChips()) {
      const thumb = chip.kind === 'image' ? thumbs.get(chipKey(chip)) : undefined;
      const visual = thumb ? h('img', { cls: 'cmp-thumb', attrs: { src: thumb, alt: '' } }) : icon(chip.kind === 'image' ? 'file-media' : 'file');
      nodes.push(chipItem(visual, chip.token ? t('cmp.image', { n: chip.token }) : chip.name, t('cmp.chip.remove'), () => removeChip(chip)));
    }
    el.chips.hidden = nodes.length === 0;
    el.chips.replaceChildren(...nodes);
  }

  /** `source` (a decoded Image or ImageBitmap) as a cover-fit thumbnail data URL, or undefined. */
  function drawThumb(source) {
    if (!source.width || !source.height) return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = THUMB_W;
    canvas.height = THUMB_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    // Cover: scale to fill the thumbnail and crop the middle.
    const scale = Math.max(THUMB_W / source.width, THUMB_H / source.height);
    const w = source.width * scale;
    const h2 = source.height * scale;
    ctx.drawImage(source, (THUMB_W - w) / 2, (THUMB_H - h2) / 2, w, h2);
    return canvas.toDataURL('image/png');
  }

  /** Keep `url` as the thumbnail of chip `key` and draw the chips again, when the chip is still there. */
  function setThumb(key, url) {
    if (!url || !chips.some((c) => chipKey(c) === key)) return;
    thumbs.set(key, url);
    renderChips();
  }

  /**
   * The thumbnail of a picture the page holds as a File, made at the moment it is pasted or dropped, without the host: the decode runs off the page
   * thread (`createImageBitmap`), only the small canvas is drawn here. A picture the browser cannot decode (HEIC) leaves the glyph.
   */
  async function thumbOfFile(key, file) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      return;
    }
    setThumb(key, drawThumb(bitmap));
    if (bitmap.close) bitmap.close();
  }

  /** A thumbnail for image chip `id` from the picture's bytes the host sent (a picked file, a rebuilt page); a picture that does not decode leaves the glyph. */
  function makeThumb(id, mime, data) {
    const chip = chips.find((c) => c.id === id);
    if (!chip || thumbs.has(chipKey(chip))) return;
    const image = new Image();
    image.addEventListener('load', () => setThumb(chipKey(chip), drawThumb(image)));
    image.src = `data:${mime};base64,${data}`;
  }

  /** Bidi controls and zero-width characters are kept in the message, so the box says that it holds them. There is no size counter: no limit but the context window. */
  function renderSize() {
    const hidden = logic.hiddenChars(el.text.value);
    el.size.hidden = hidden.length === 0;
    el.size.textContent = hidden.length ? t('cmp.hidden', { list: hidden.join(', ') }) : '';
  }

  function renderButtons() {
    const hasText = el.text.value.trim().length > 0 || visibleChips().length > 0;
    const state = logic.buttons({ hasText, working: session.working, sendable: session.live && !session.readOnly, held: session.waiting === true });
    el.send.hidden = state.send === 'off';
    el.stop.hidden = state.stop === 'off';
    el.queue.hidden = state.queue === 'off';
    disabled(el.send, state.send !== 'enabled');
    disabled(el.stop, state.stop !== 'enabled');
    disabled(el.queue, state.queue !== 'enabled');
    el.text.placeholder = session.working ? el.text.dataset.placeholderQueue : el.text.dataset.placeholder;
  }

  function renderRing() {
    const percent = session.tokens ? logic.percentUsed(session.tokens.used, session.tokens.limit) : undefined;
    el.ring.hidden = !logic.ringVisible(percent, session.ringAt);
    if (el.ring.hidden) return;
    const tone = logic.ringTone(percent);
    el.ring.dataset.tone = tone;
    const label = t('cmp.ctx.aria', { pct: percent });
    el.ring.setAttribute('aria-label', label);
    el.ring.title = label;
    el['ring-fill'].style.strokeDashoffset = String(RING_LENGTH * (1 - percent / 100));
  }

  function renderFooterFacts() {
    el.agents.hidden = session.agents <= 0;
    el['agents-label'].textContent = session.agents === 1 ? t('cmp.agents.one') : t('cmp.agents', { n: session.agents });
    el.agents.setAttribute('aria-label', t('cmp.agents.aria', { n: session.agents }));
    el['model-name'].textContent = logic.modelLabel(session.model);
    el['model-effort'].textContent = session.effort ? (COPY[`cmp.effort.${session.effort}`] || logic.modelLabel(session.effort)) : '';
    el.model.hidden = !session.model && !session.effort;
    const clock = session.clock;
    el.clock.hidden = !clock.visible;
    el.clock.dataset.state = clock.state;
    const cold = clock.state === 'cold';
    el['clock-text'].textContent = cold ? t('cmp.clock.cold') : t('cmp.clock.min', { n: clock.minutes === null ? '' : clock.minutes });
    el.clock.setAttribute('aria-label', cold ? t('cmp.clock.cold.aria') : t('cmp.clock.aria', { min: clock.minutes === null ? '' : clock.minutes }));
    el.clock.title = el.clock.getAttribute('aria-label');
    // After a Shift+Tab the mode is unknown until the next prompt shows it; the footer says so and never guesses.
    const modeName = session.mode ? t(`mode.${session.mode}`) : t('cmp.mode.unknown');
    const fullKey = `mode.${session.mode}.full`;
    el['mode-name'].textContent = session.mode && Object.prototype.hasOwnProperty.call(COPY, fullKey) ? t(fullKey) : modeName;
    el['mode-short'].textContent = modeName;
    el.mode.hidden = !session.mode && !session.modePending;
    el.mode.dataset.mode = session.mode || '';
    el.mode.setAttribute('aria-label', t('cmp.mode.aria', { mode: modeName }));
    el.box.dataset.mode = session.mode || '';
    el.cmds.dataset.dot = String(session.drift);
    el.more.dataset.dot = String(session.drift && (el.more.dataset.moved || '').split(' ').includes('commands'));
  }

  /** A text that starts with ! runs as a shell command (the CLI's shell mode): the box says so, in monospace, and says when it runs. */
  const isShell = () => el.text.value.trimStart().startsWith('!');

  function renderShell() {
    const shell = isShell();
    el.box.dataset.shell = String(shell);
    el.shell.hidden = !shell;
    // Polite, once, when the box enters Shell state (contract copy shell.announce); empty again when it leaves, so the next entry is new text.
    const said = shell ? t('shell.announce') : '';
    if (el['shell-live'].textContent !== said) el['shell-live'].textContent = said;
    el['shell-note'].textContent = session.working ? t('cmp.shell.queued') : t('cmp.shell.idle');
  }

  function renderBorder() {
    el.box.dataset.border = logic.borderOf(session.mode, focused);
    el.box.dataset.working = String(session.working);
  }

  /** FC-CMP-11: measure each item at its natural width, then move the ones that do not fit, in the contract's order, into the More options menu. */
  function layoutFooter() {
    const movable = { model: el.model, ring: el.ring, commands: el.cmds };
    for (const node of Object.values(movable)) node.style.display = '';
    el['clock-text'].hidden = false;
    el['agents-label'].hidden = false;
    el.mode.dataset.short = 'false';
    for (const [name, node] of [['add', el.add], ['agents', el.agents], ['mode', el.mode], ['send', el.send], ['stop', el.stop], ['queue', el.queue]]) widths[name] = node.hidden ? 0 : node.offsetWidth;
    widths.clockGlyph = el.clock.hidden ? 0 : GLYPH;
    widths.clock = el.clock.hidden ? 0 : el['clock-text'].offsetWidth;
    for (const [name, node] of Object.entries(movable)) widths[name] = node.hidden ? 0 : node.offsetWidth;
    const budget = { available: el.footer.clientWidth, gap: FOOTER_GAP, menuWidth: ACTION_SIZE };
    let moved = logic.overflow({ ...budget, widths });
    // The mode keeps its full name until the row overflows; then it takes its short name (the narrow footer, FC-CMP-11).
    if (moved.length && !el.mode.hidden) {
      el.mode.dataset.short = 'true';
      widths.mode = el.mode.offsetWidth;
      moved = logic.overflow({ ...budget, widths });
    }
    el['clock-text'].hidden = moved.includes('clock');
    for (const [name, node] of Object.entries(movable)) node.style.display = moved.includes(name) ? 'none' : '';
    el.more.hidden = moved.length === 0;
    el.more.dataset.moved = moved.join(' ');
    el.more.dataset.dot = String(session.drift && moved.includes('commands'));
    // Last resort at 320 px (reflow, WCAG 1.4.10): everything movable is gone and the row still runs over, so the agents chip keeps its dots; its name stays on the button.
    el['agents-label'].hidden = el.footer.scrollWidth > el.footer.clientWidth;
  }

  function renderAll() {
    renderStatus();
    renderChips();
    renderSize();
    renderButtons();
    renderRing();
    renderFooterFacts();
    renderBorder();
    renderShell();
    autosize();
    layoutFooter();
  }

  // ---------- status row and running agents ----------

  /** The host's last word on the branch and the pull request (`composer.git`), and on the running agents (`composer.agents`). */
  let git = { branch: null, pr: null };
  let agentRows = [];
  /** When `agentRows` was read: a running agent's elapsed time is the figure sent plus the time since. */
  let agentsReadAt = 0;
  let alistOpen = true;
  let alistAll = false;
  let agentMeta = [];
  let agentTimer;

  /** Branch, pull request, background tasks and context figures in one line under the box; what does not fit is dropped in this order: context, then the tasks' words. */
  function renderStatus() {
    const tasks = Number.isInteger(session.tasks) ? session.tasks : 0;
    const { branch, pr } = git;
    el.branch.hidden = !branch;
    if (branch) {
      el['branch-text'].textContent = branch.name;
      const label = t(branch.detached ? 'cmp.git.detached.aria' : 'cmp.git.aria', { name: branch.name });
      el.branch.setAttribute('aria-label', label);
      el.branch.title = label;
    }
    el.pr.hidden = !pr;
    if (pr) {
      el['pr-text'].textContent = t('cmp.pr', { n: pr.number });
      el.pr.dataset.state = pr.state;
      const label = t('cmp.pr.aria', { n: pr.number, state: t(`cmp.pr.${pr.state}`) });
      el.pr.setAttribute('aria-label', label);
      el.pr.title = label;
    }
    el.tasks.hidden = tasks <= 0;
    el['tasks-text'].textContent = tasks === 1 ? t('cmp.tasks.one') : t('cmp.tasks', { n: tasks });
    const tasksLabel = t('cmp.tasks.aria', { n: tasks });
    el.tasks.setAttribute('aria-label', tasksLabel);
    el.tasks.title = tasksLabel;
    el.ctxtext.hidden = !session.ctx;
    el.ctxtext.textContent = session.ctx || '';
    el.ctxtext.title = session.ctx ? t('cmp.ctx.text.aria', { text: session.ctx }) : '';
    el.status.hidden = [el.branch, el.pr, el.tasks, el.ctxtext].every((node) => node.hidden);
    layoutStatus();
  }

  /** Measure the row at its natural width; drop the context figures, then shorten the tasks ("11 tasks", then "11"), until it fits. The branch name is cut with an ellipsis by the style. */
  function layoutStatus() {
    el.ctxtext.style.display = '';
    el.status.dataset.fit = 'natural';
    const over = () => el.status.scrollWidth > el.status.clientWidth;
    const tasks = Number.isInteger(session.tasks) ? session.tasks : 0;
    if (over() && !el.ctxtext.hidden) el.ctxtext.style.display = 'none';
    if (over() && !el.tasks.hidden) el['tasks-text'].textContent = t('cmp.tasks.short', { n: tasks });
    if (over() && !el.tasks.hidden) el['tasks-text'].textContent = String(tasks);
    delete el.status.dataset.fit;
  }

  function stopAgentTimer() {
    clearInterval(agentTimer);
    agentTimer = undefined;
  }

  /** The elapsed time and tally of each listed agent; the time counts on from the host's reading, so the list moves every second with no message. */
  function tickAgents() {
    const since = Date.now() - agentsReadAt;
    agentMeta.forEach(({ node, row }) => {
      const parts = [];
      if (Number.isFinite(row.ms)) parts.push(logic.duration(row.ms + since, (key, vars) => t(key, vars)));
      if (row.tally) parts.push(t('cmp.alist.tally', { tally: row.tally }));
      node.textContent = parts.join(' · ');
    });
  }

  /** The running agents above the text, collapsible; "N more" opens the rest. Hidden when none run. */
  function renderAgentList() {
    const rows = agentRows;
    el.alist.hidden = rows.length === 0;
    agentMeta = [];
    if (!rows.length) {
      stopAgentTimer();
      el['alist-rows'].replaceChildren();
      return;
    }
    el['alist-count'].textContent = String(rows.length);
    el['alist-head'].setAttribute('aria-expanded', String(alistOpen));
    el['alist-head'].setAttribute('aria-label', `${t(alistOpen ? 'cmp.alist.collapse' : 'cmp.alist.expand')} (${rows.length})`);
    el['alist-rows'].hidden = !alistOpen;
    const shown = alistAll ? rows : rows.slice(0, AGENTS_SHOWN);
    el['alist-rows'].replaceChildren(...shown.map((row) => {
      const meta = h('span', { cls: 'cmp-agent-meta' });
      agentMeta.push({ node: meta, row });
      return h('li', { cls: 'cmp-agent-row', attrs: { title: `${row.name}${row.task ? `: ${row.task}` : ''}` } }, [h('span', { cls: 'cmp-agent-name', text: row.name }), h('span', { cls: 'cmp-agent-task', text: row.task }), meta]);
    }));
    const extra = rows.length - AGENTS_SHOWN;
    el['alist-more'].hidden = !alistOpen || extra <= 0;
    el['alist-more'].textContent = alistAll ? t('cmp.alist.less') : t('cmp.alist.more', { n: extra });
    el['alist-more'].setAttribute('aria-label', alistAll ? t('cmp.alist.less.aria') : t('cmp.alist.more.aria', { n: extra }));
    el['alist-more'].setAttribute('aria-expanded', String(alistAll));
    tickAgents();
    if (agentTimer === undefined) agentTimer = setInterval(tickAgents, AGENTS_TICK_MS);
  }

  // ---------- notices ----------

  /** The notice line. A waiting strip (FC-SND-10) is muted with an info glyph and the terminal step as a link (G-12); other tones are plain text. */
  function notice(text, tone, action) {
    clearTimeout(noticeTimer);
    // While the session waits, the reason stays under the box (FC-SND-09) whenever no other note is shown.
    if (!text && session.waiting === true) {
      text = t('cmp.note.waiting');
      tone = 'wait';
      action = 'terminal';
    }
    el.notice.hidden = !text;
    el.notice.dataset.tone = tone || 'info';
    if (tone === 'wait' && text) {
      const open = h('button', { cls: 'link-button', text: t('cmp.note.waiting.open'), attrs: { type: 'button' } });
      open.addEventListener('click', () => post('composer.terminal'));
      el.notice.replaceChildren(icon('info'), h('span', { cls: 'cmp-notice-text', text }), ...(action === 'terminal' ? [open] : []));
    } else el.notice.textContent = text;
    if (text && (tone !== 'wait' || !session.waiting)) noticeTimer = setTimeout(() => notice('', 'info'), NOTICE_MS);
  }

  // ---------- edit and resend (FC-TRN-20) ----------

  // What the box held before an Edit and resend put a message in it. Armed until the user types or the host refuses the rewind (an error notice):
  // the refusal gives the box back as it was ("the composer is left as it was"), a later keystroke makes the new text the user's own.
  let edit = null;

  function undoEdit() {
    if (!edit) return;
    el.text.value = edit.before;
    edit = null;
    renderAll();
    saveDraft();
  }

  // ---------- popovers ----------

  /** `refocus` gives the focus back: to the box after a choice, and with `toOrigin` (Escape, a cancel) to the button the popover opened from. */
  function closePop(refocus, toOrigin = false) {
    const origin = toOrigin ? popOrigin : undefined;
    el.pop.hidden = true;
    el.pop.replaceChildren();
    popKind = '';
    popOrigin = undefined;
    active = -1;
    mentionState = undefined;
    el.text.removeAttribute('aria-activedescendant');
    if (!refocus) return;
    (origin && origin.isConnected && !origin.hidden ? origin : el.text).focus();
  }

  function openPop(kind, small) {
    if (!popKind) popOrigin = document.activeElement && document.activeElement !== el.text && !el.pop.contains(document.activeElement) && document.activeElement !== document.body ? document.activeElement : undefined;
    popKind = kind;
    el.pop.dataset.kind = PICKER_KINDS.includes(kind) ? kind : small ? 'small' : 'wide';
    el.pop.hidden = false;
    el.pop.setAttribute('aria-label', t(kind === 'mode' ? 'cmp.mode.menu.aria' : kind === 'model' ? 'cmp.model.menu.aria' : 'cmp.menu.aria'));
  }

  const options = () => [...el.pop.querySelectorAll('[role="option"]')];

  /** The control that owns the highlighted row for a screen reader: the field or list inside the popover when focus is there, else the box. */
  const popOwner = () => (document.activeElement && el.pop.contains(document.activeElement) ? document.activeElement : el.text);

  /** A picker opened from a button takes the focus into its list, so the arrows, Enter and Escape reach it. */
  function focusList(list) {
    if (document.activeElement === el.text) return;
    list.tabIndex = -1;
    list.focus({ preventScroll: true });
  }

  function setActive(index) {
    const all = options();
    if (!all.length) return;
    active = (index + all.length) % all.length;
    all.forEach((node, i) => node.setAttribute('aria-selected', String(i === active)));
    all[active].scrollIntoView({ block: 'nearest' });
    for (const owner of [el.text, ...el.pop.querySelectorAll('.cmp-filter, .cmp-list')]) if (owner !== popOwner()) owner.removeAttribute('aria-activedescendant');
    popOwner().setAttribute('aria-activedescendant', all[active].id);
  }

  /** The effort track of the menu row (LC-097): five dots and a thumb on the current one; it only shows the level, the row opens the picker. */
  function slider(level) {
    const track = h('span', { cls: 'cmp-slider', attrs: { 'aria-hidden': 'true' } }, EFFORT_LEVELS.map(() => h('span', { cls: 'cmp-slider-dot' })));
    track.style.setProperty('--cmp-level', String(level));
    track.append(h('span', { cls: 'cmp-slider-thumb' }));
    return track;
  }

  /** A switch row's state: true or false only when the host read it, otherwise null (unknown, drawn neutral and exposed as mixed). */
  const switchState = (r) => (typeof r.on === 'boolean' ? r.on : null);

  /** A row of a popover: icon, label, hint and value; `run` is its action. */
  function row({ id, iconName, label, hint, value, off, tone, run, on, reason, current, level }) {
    const slot = h('span', { cls: 'cmp-row-value', text: value || '' });
    if (Number.isInteger(level) && level >= 0) slot.append(slider(level));
    const isSwitch = on === true || on === false || on === null;
    if (isSwitch) slot.append(h('span', { cls: 'cmp-switch', attrs: { 'data-on': on === null ? 'unknown' : String(on), 'aria-hidden': 'true' } }));
    const node = h('li', { cls: 'cmp-row', attrs: { role: 'option', id: `cmp-opt-${id}`, 'aria-selected': 'false', 'aria-disabled': String(Boolean(off)), tabindex: '-1' } }, [
      iconName ? icon(iconName) : h('span'), h('span', { cls: 'cmp-row-label', text: label }), h('span', { cls: 'cmp-row-hint', text: hint || '' }), slot,
    ]);
    if (isSwitch) node.setAttribute('aria-checked', on === null ? 'mixed' : String(on));
    if (hint) node.title = hint;
    if (reason) {
      node.title = reason;
      node.setAttribute('aria-describedby', `cmp-opt-${id}-why`);
      node.append(h('span', { cls: 'cmp-sr', text: reason, attrs: { id: `cmp-opt-${id}-why` } }));
    }
    if (tone) node.dataset.tone = tone;
    if (current) node.dataset.current = 'true';
    if (!hint) node.dataset.bare = 'true';
    if (!value && !isSwitch && !(Number.isInteger(level) && level >= 0)) node.dataset.plain = 'true';
    node.addEventListener('click', () => {
      if (!off) run();
    });
    node.run = off ? undefined : run;
    return node;
  }

  /** The command menu (FC-MNU-01 to 10): a filter, the sections of the host's menu, then the session's own slash commands that match. */
  function openMenu(initialFilter) {
    openPop('menu');
    const filter = h('input', { cls: 'cmp-filter', attrs: { type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-autocomplete': 'list', 'aria-label': t('menu.filter'), placeholder: t('menu.filter'), spellcheck: 'false', 'aria-controls': 'cmp-menu-list' } });
    const list = h('ul', { cls: 'cmp-list', attrs: { role: 'listbox', id: 'cmp-menu-list', 'aria-label': t('cmp.menu.aria') } });
    el.pop.replaceChildren(filter, list, h('div', { cls: 'cmp-version', text: menuVersion }));
    filter.value = initialFilter || '';
    const draw = () => {
      list.replaceChildren(...menuRows(filter.value));
      setActive(0);
    };
    filter.addEventListener('input', draw);
    if (initialFilter === undefined) filter.focus();
    draw();
  }

  function menuRows(filterText) {
    const out = [];
    const q = filterText.trim();
    const ask = /^btw\s+(.+)$/i.exec(q);
    if (ask) out.push(row({ id: 'ask', iconName: 'comment', label: t('menu.btw.ask', { text: ask[1] }), run: () => runRow({ id: 'btw', local: '' }, ask[1]) }));
    for (const section of menuSections) {
      const rows = section.rows.filter((r) => logic.matches(q, `${r.label} ${r.hint} ${r.id === 'btw' ? 'btw' : ''}`));
      if (!rows.length) continue;
      if (out.length) out.push(h('li', { cls: 'cmp-sep', attrs: { role: 'presentation' } }));
      out.push(h('li', { cls: 'cmp-section', text: section.label, attrs: { role: 'presentation' } }));
      for (const r of rows) {
        out.push(r.state === 'note' ? h('li', { cls: 'cmp-note-row', text: r.label, attrs: { role: 'presentation' } })
          : row({ id: r.id, iconName: r.icon, label: r.label, hint: r.hint, value: r.value, off: r.state === 'disabled', on: r.switch ? switchState(r) : undefined, level: r.id === 'effort' ? EFFORT_LEVELS.indexOf(session.effort) : undefined, run: () => runRow(r) }));
      }
    }
    if (q) {
      const found = commands.filter((name) => logic.matches(q.replace(/^\//, ''), name)).slice(0, MAX_VISIBLE_COMMANDS);
      if (found.length) out.push(h('li', { cls: 'cmp-sep', attrs: { role: 'presentation' } }), h('li', { cls: 'cmp-section', text: t('menu.slash'), attrs: { role: 'presentation' } }));
      for (const name of found) out.push(row({ id: `cmd-${name}`, iconName: 'terminal-cmd', label: `/${name}`, run: () => insertSlash(name) }));
    }
    if (!out.length) out.push(h('li', { cls: 'cmp-note-row', text: t('cmp.menu.empty'), attrs: { role: 'presentation' } }));
    return out;
  }

  function runRow(r, text) {
    if (r.local === 'attach') post('composer.attach');
    else if (r.local === 'mention') insertAtCaret('@');
    else if (r.local === 'shell') {
      // Only a click of the user puts the box in Shell state; nothing sends it.
      if (!isShell()) el.text.value = `!${el.text.value}`;
      closePop(true);
      onInput();
      return;
    }
    else if (r.local === 'slash') {
      el.text.value = '/';
      onInput();
      return;
    } else if (r.local === 'model' || r.local === 'effort') {
      openModelMenu();
      return;
    } else if (r.local === 'drift') {
      showDrift();
      return;
    } else post('composer.command', text ? { id: r.id, text } : { id: r.id });
    closePop(true);
  }

  function showDrift() {
    const body = h('p', { cls: 'cmp-note-row', attrs: { 'data-drift': '' }, text: t('menu.drift.text', { agentVersion: session.agentVersion || '', testedVersion: session.testedVersion }) });
    const open = h('button', { cls: 'cmp-pop-button', text: t('menu.drift.terminal'), attrs: { type: 'button' } });
    open.addEventListener('click', () => {
      post('composer.terminal');
      closePop(true);
    });
    el.pop.querySelector('.cmp-list').replaceChildren(body, open);
  }

  function insertSlash(name) {
    el.text.value = `/${name} `;
    closePop(true);
    onInput();
    el.text.setSelectionRange(el.text.value.length, el.text.value.length);
  }

  function insertAtCaret(piece) {
    const { selectionStart: s, selectionEnd: e, value } = el.text;
    el.text.value = value.slice(0, s) + piece + value.slice(e);
    el.text.setSelectionRange(s + piece.length, s + piece.length);
    el.text.focus();
    onInput();
  }

  /** Why a mode row is off: a step is pending, the mode is unknown, or it is not the one next step (modes change one step at a time). */
  function modeRowHint(mode) {
    if (mode === session.mode) return t(`mode.${mode}.hint`);
    if (session.modePending) return t('mode.locked');
    return !session.mode ? t('cmp.mode.unknown') : t('cmp.mode.step');
  }

  /** The mode picker: a centred list of the session's modes, each with its one-line effect; the reason a mode cannot be picked now is its tooltip (modes change one step at a time). */
  function openModeMenu() {
    openPop('mode', true);
    const list = h('ul', { cls: 'cmp-list', attrs: { role: 'listbox', 'aria-label': t('cmp.mode.menu.aria') } });
    for (const mode of session.modes) {
      const next = mode === session.modeNext && !session.modePending;
      list.append(row({
        id: `mode-${mode}`, iconName: mode === session.mode ? 'check' : '', label: t(`mode.${mode}`), hint: t(`mode.${mode}.hint`),
        tone: mode === 'bypassPermissions' ? 'danger' : '', off: !next, current: mode === session.mode, reason: next || mode === session.mode ? '' : modeRowHint(mode),
        run: () => stepMode(mode),
      }));
    }
    el.pop.replaceChildren(list);
    focusList(list);
    setActive(Math.max(0, session.modes.indexOf(session.mode)));
  }

  /** One step to the next mode. The extension asks the user to confirm every step; the page sends no confirmation. */
  function stepMode(mode) {
    // The host asks the user, every time; the page only names the step.
    post('composer.mode', { mode });
    closePop(true);
  }

  /** The model picker (FC-CMP-04): the model, the effort level where there is one, then the switches of the Model section (workflows, fast mode, fallback); a switch's hint is its tooltip, the box is too narrow for a hint column. */
  function openModelMenu() {
    openPop('model', true);
    const list = h('ul', { cls: 'cmp-list', attrs: { role: 'listbox', 'aria-label': t('cmp.model.menu.aria') } });
    const pick = (type, key, value) => () => {
      post(type, { [key]: value });
      closePop(true);
    };
    const current = String(session.model || '').toLowerCase();
    list.append(h('li', { cls: 'cmp-section', text: t('menu.sec.model'), attrs: { role: 'presentation' } }));
    for (const alias of MODEL_ALIASES) list.append(row({ id: `model-${alias}`, iconName: alias !== 'default' && current.includes(alias) ? 'check' : '', label: t(`cmp.model.${alias}`), run: pick('composer.model', 'model', alias) }));
    list.append(h('li', { cls: 'cmp-sep', attrs: { role: 'presentation' } }, []), h('li', { cls: 'cmp-section', text: t('cmp.effort'), attrs: { role: 'presentation' } }));
    for (const level of EFFORT_LEVELS) list.append(row({ id: `effort-${level}`, iconName: level === session.effort ? 'check' : '', label: t(`cmp.effort.${level}`), run: pick('composer.effort', 'effort', level) }));
    const switches = (menuSections.find((s) => s.id === 'model') || { rows: [] }).rows.filter((r) => r.switch);
    if (switches.length) list.append(h('li', { cls: 'cmp-sep', attrs: { role: 'presentation' } }));
    for (const r of switches) list.append(row({ id: r.id, iconName: r.icon, label: r.label, reason: r.hint, off: r.state === 'disabled', on: switchState(r), run: () => runRow(r) }));
    el.pop.replaceChildren(list);
    focusList(list);
    setActive(0);
  }

  function openCtxMenu() {
    if (!session.tokens) return;
    const percent = logic.percentUsed(session.tokens.used, session.tokens.limit);
    openPop('ctx', true);
    const block = logic.compactBlocked({ working: session.working, live: session.live, readOnly: session.readOnly });
    const fill = h('div', { cls: 'cmp-bar-fill' });
    fill.style.width = `${percent}%`;
    const button = h('button', { cls: 'cmp-pop-button', text: t('cmp.ctx.compactNow'), attrs: { type: 'button', 'aria-disabled': String(Boolean(block)) } });
    button.addEventListener('click', () => {
      if (block) return;
      post('composer.compact');
      closePop(true);
    });
    const parts = [h('div', { text: t('cmp.ctx.aria', { pct: percent }) }),
      h('div', { cls: 'cmp-row-hint', text: t('cmp.ctx.figures', { used: logic.formatCount(session.tokens.used), limit: logic.formatCount(session.tokens.limit) }) }),
      h('div', { cls: 'cmp-bar', attrs: { 'data-tone': logic.ringTone(percent) } }, [fill]), button];
    if (block) parts.push(h('p', { cls: 'cmp-pop-reason', text: t(block === 'busy' ? 'cmp.ctx.busy' : 'cmp.ctx.off') }));
    el.pop.replaceChildren(...parts);
    button.focus();
  }

  function openMoreMenu() {
    openPop('more', true);
    const list = h('ul', { cls: 'cmp-list', attrs: { role: 'listbox', 'aria-label': t('cmp.more') } });
    const moved = (el.more.dataset.moved || '').split(' ').filter(Boolean);
    const entries = {
      clock: () => row({ id: 'more-clock', iconName: 'clock', label: el.clock.title, run: () => closePop(true) }),
      model: () => row({ id: 'more-model', label: t('cmp.model'), value: [logic.modelLabel(session.model), el['model-effort'].textContent].filter(Boolean).join(' '), run: openModelMenu }),
      ring: () => row({ id: 'more-ring', label: t('cmp.ctx.compact'), value: el.ring.title, run: openCtxMenu }),
      commands: () => row({ id: 'more-cmds', iconName: 'slash-box', label: t('cmp.cmds'), run: () => openMenu() }),
    };
    for (const name of moved) list.append(entries[name]());
    el.pop.replaceChildren(list);
    focusList(list);
    setActive(0);
  }

  /** Keys inside a popover: arrows move, Enter (or Space off a text field) runs, Tab and Escape leave. */
  function popKey(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(active + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' || (event.key === ' ' && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement))) {
      const node = options()[active];
      if (node && node.run) {
        event.preventDefault();
        node.run();
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePop(true, true);
    }
  }

  // ---------- @ mentions ----------

  function openMention(query) {
    mentionSeq += 1;
    mentionState = { seq: mentionSeq, query };
    post('composer.mention', { seq: mentionSeq, query });
  }

  /** `a/b/c.js` to `{ name: 'c.js', parent: 'a/b' }`; a path without a slash has no parent; a folder's trailing slash is not part of its name. */
  function splitPath(raw) {
    const path = raw.replace(/\/+$/, '') || raw;
    const at = path.lastIndexOf('/');
    return at < 0 ? { name: path, parent: '' } : { name: path.slice(at + 1) || path, parent: path.slice(0, at) };
  }

  /** The file's glyph: the extension host exposes no file icon theme to a page, so the codicon of its kind (folder, picture, file). */
  function mentionIcon(item) {
    if (item.dir) return 'folder';
    return IMAGE_EXTENSION.test(item.path) ? 'file-media' : 'file';
  }

  function showMentions(items) {
    if (!mentionState) return;
    openPop('mention');
    const list = h('ul', { cls: 'cmp-list', attrs: { role: 'listbox', 'aria-label': t('cmp.mention.aria') } });
    for (const item of items) {
      if (!isObject(item) || typeof item.path !== 'string') continue;
      const { name, parent } = splitPath(item.path);
      list.append(row({ id: `m${list.children.length}`, iconName: mentionIcon(item), label: name, hint: parent, run: () => chooseMention(item) }));
    }
    if (!list.children.length) list.append(h('li', { cls: 'cmp-note-row', text: t('cmp.mention.none'), attrs: { role: 'presentation' } }));
    el.pop.replaceChildren(list);
    setActive(0);
  }

  function chooseMention(item) {
    const at = logic.mentionAt(el.text.value, el.text.selectionStart);
    if (!at) return;
    const tail = el.text.value.slice(el.text.selectionStart);
    const text = item.dir ? logic.mentionToken(`${item.path}/`) : `${logic.mentionToken(item.path)} `;
    el.text.value = el.text.value.slice(0, at.start) + text + tail;
    const caret = at.start + text.length;
    closePop(true);
    el.text.setSelectionRange(caret, caret);
    onInput();
  }

  // ---------- typing and sending ----------

  function onInput() {
    const text = el.text.value;
    renderAll();
    saveDraft();
    const at = logic.mentionAt(text, el.text.selectionStart);
    if (logic.isSlashStart(text) && popKind !== 'menu') openMenu(text.slice(1));
    else if (logic.isSlashStart(text) && popKind === 'menu') updateMenuFilter(text.slice(1));
    else if (at && !/^(terminal:|browser)/.test(at.query)) openMention(at.query);
    else if (popKind === 'mention' || (popKind === 'menu' && !logic.isSlashStart(text) && document.activeElement === el.text)) closePop(false);
  }

  function updateMenuFilter(value) {
    const filter = el.pop.querySelector('.cmp-filter');
    if (!filter) return;
    filter.value = value;
    filter.dispatchEvent(new Event('input'));
  }

  function newClientId() {
    counter += 1;
    return `c${Date.now().toString(36)}${counter}`;
  }

  /** The context chips still shown, for the send message: `{ context: { key, file, selection } }`, or nothing when there is no context. */
  function contextKept() {
    if (!context) return {};
    return { context: { key: context.key, file: Boolean(context.file) && !dropped.has('file'), selection: Boolean(context.selection) && !dropped.has('selection') } };
  }

  /** Send, or queue while the agent works: the same message either way (the host decides from the session's state). */
  function send() {
    const text = el.text.value;
    const shown = visibleChips();
    if ((!text.trim() && !shown.length) || !session.live || session.readOnly) return;
    if (shown.some((c) => !c.id)) {
      sendWhenNamed = true;
      return;
    }
    sendWhenNamed = false;
    edit = null;
    const clientId = newClientId();
    const side = logic.slashParts(text.trim());
    const bubble = !(side && side.name === 'btw');
    if (bubble) {
      pending.set(clientId, text);
      if (session.working) queued.add(clientId);
      if (window.familiarTranscript && window.familiarTranscript.setDelivery) window.familiarTranscript.setDelivery(clientId, session.working ? 'queued' : 'sending', text);
    }
    // The pictures go in the order of their tokens, then the other files; a chip whose token left the text is not sent and the host drops it.
    const order = logic.tokenNumbers(text);
    const pictures = [...new Set(order)].map((n) => shown.find((c) => c.token === n)).filter(Boolean);
    const sent = [...pictures, ...shown.filter((c) => !pictures.includes(c))];
    for (const chip of chips.filter((c) => !sent.includes(c))) {
      if (chip.id) post('composer.unattach', { id: chip.id });
      else if (chip.ref) cancelled.add(chip.ref);
    }
    post('composer.send', { text, clientId, attachments: sent.map((c) => c.id), ...contextKept() });
    el.text.value = '';
    chips = [];
    thumbs.clear();
    closePop(false);
    renderAll();
    saveDraft();
    el.text.focus();
    return true;
  }

  /** Overlays that own Escape themselves: a dialog (history, side question), an approval card, the Bookmarks pane. */
  const OVERLAY = '[role="dialog"], .crd-card, #pane';

  /** Ctrl or Cmd+K toggles the Command menu from anywhere on the page; Escape anywhere on the page closes the box's popover first, then stops the turn (FC-SND-05). */
  function onPageKey(event) {
    if (logic.isCommandChord(event)) {
      event.preventDefault();
      if (popKind === 'menu') closePop(true);
      else openMenu();
      return;
    }
    if (event.key !== 'Escape' || event.target === el.text) return;
    const action = logic.escapeAction({
      popOpen: Boolean(popKind), working: session.working, canStop: session.live && !session.readOnly, repeat: event.repeat,
      composing: event.isComposing, overlay: Boolean(event.target && event.target.closest && event.target.closest(OVERLAY)), handled: event.defaultPrevented,
    });
    if (!action) return;
    event.preventDefault();
    if (action === 'close') closePop(true, true);
    else post('composer.stop');
  }

  /** Send what is queued now; the host holds this until a send in flight reached the channel. */
  function flushQueue() {
    if (queued.size && session.working) post('composer.sendNow');
  }

  /**
   * Ctrl or Cmd+Enter: the typed text is queued first, then the queue goes out at once. Idle, or in Shell state, the key is a plain send (the CLI
   * only queues a command there).
   */
  function sendNowKey() {
    const shell = isShell();
    send();
    if (!shell) flushQueue();
  }

  /** Take the queued messages back into the box (Up from the first line, or the button of the queue). */
  function takeBack() {
    if (queued.size && session.working) post('composer.takeBack');
  }

  /** Text the panel puts into the box by itself never starts a shell command: one space goes before a leading exclamation mark (FC-SHL-06). */
  const plain = (text) => (text.trimStart().startsWith('!') ? ` ${text}` : text);

  const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'Meta'];

  function onKeydown(event) {
    const leave = leaveNext;
    if (!MODIFIER_KEYS.includes(event.key)) leaveNext = false;
    if (popKind && ['ArrowDown', 'ArrowUp', 'Escape'].includes(event.key)) {
      popKey(event);
      return;
    }
    if (popKind === 'mention' || (popKind === 'menu' && logic.isSlashStart(el.text.value))) {
      if (event.key === 'Enter' || event.key === 'Tab') {
        const node = options()[active];
        if (node && node.run) {
          event.preventDefault();
          node.run();
          return;
        }
      }
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      sendNowKey();
    } else if (event.key === 'ArrowUp' && !event.shiftKey && !event.isComposing && queued.size && el.text.selectionStart === 0 && el.text.selectionEnd === 0) {
      // Up from the first line, as in the CLI: a box with its caret on the first row has nowhere to go, so the key takes the queue back.
      event.preventDefault();
      takeBack();
    } else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      send();
    } else if (event.key === 'Escape' && !session.working && isShell()) {
      // Esc leaves Shell state, as in the CLI; the command text stays.
      event.preventDefault();
      el.text.value = el.text.value.replace(/^(\s*)!/, '$1');
      onInput();
    } else if (event.key === 'Escape' && session.working) {
      event.preventDefault();
      if (!event.repeat && !event.isComposing) post('composer.stop');
    } else if (event.key === 'Escape' && !event.isComposing) {
      leaveNext = true;
    } else if (event.key === 'Tab' && event.shiftKey && !leave && session.modeNext && !session.modePending) {
      // Only when one step is possible, and not right after Esc (which hands the key back to the browser): otherwise the key keeps its usual job of moving focus back.
      event.preventDefault();
      stepMode(session.modeNext);
    }
  }

  /** `file` as base64, or undefined when the page cannot hold it. */
  function readBase64(file) {
    return new Promise((resolve) => {
      if (file.size > MAX_FILE_BYTES) {
        resolve(undefined);
        return;
      }
      const reader = new FileReader();
      reader.addEventListener('load', () => resolve(String(reader.result).split(',')[1] || undefined));
      reader.addEventListener('error', () => resolve(undefined));
      reader.readAsDataURL(file);
    });
  }

  const HOST_IMAGES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

  /**
   * A picture of a paste or a drop is on the screen at once: its chip (the thumbnail comes from the File itself) and its token in the text. The
   * host is told afterwards and names the chip (`ref` comes back with its id); nothing here waits for it. O(1) before the first await.
   */
  function showPicture(file) {
    const token = nextToken();
    const chip = { ref: newRef(), kind: 'image', name: t('cmp.image', { n: token }), token };
    chips = [...chips, chip];
    putToken(token);
    thumbOfFile(chip.ref, file);
    return chip.ref;
  }

  /** Attach each file of a paste or a drop: a picture shows at once (chip, thumbnail, token), then its bytes go to the host; anything else is attached as the file itself. O(files). */
  async function attachFiles(files) {
    const refs = files.map((file) => (file.type.startsWith('image/') ? showPicture(file) : undefined));
    for (const [at, file] of files.entries()) {
      const ref = refs[at];
      const data = await readBase64(file);
      if (!data) {
        notice(t('cmp.note.attach.bad'), 'error');
        if (ref) dropUnnamed(ref);
      } else if (HOST_IMAGES.includes(file.type)) {
        post('composer.pasteImage', { mime: file.type, data, ref });
      } else {
        post('composer.dropFile', { name: file.name || 'file', data, ...(ref ? { ref } : {}) });
      }
    }
  }

  /** A picture the host did not take: its chip and token go. */
  function dropUnnamed(ref) {
    const chip = chips.find((c) => c.ref === ref && !c.id);
    if (!chip) return;
    chips = chips.filter((c) => c !== chip);
    thumbs.delete(ref);
    if (chip.token) el.text.value = withoutToken(el.text.value, chip.token);
    renderAll();
    saveDraft();
  }

  /** The files of a paste: `files`, or (when the browser lists none there) the file entries of `items`. */
  function pastedFiles(data) {
    if (!data) return [];
    const files = [...(data.files || [])];
    if (files.length) return files;
    return [...(data.items || [])].filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
  }

  /** Pasting pictures attaches them (FC-CMP-01); copied files attach too when the paste holds no text (a file manager also puts the file's name there). */
  function onPaste(event) {
    const pasted = (event.clipboardData && event.clipboardData.getData && event.clipboardData.getData('text')) || '';
    if (pasted.trimStart().startsWith('!') && pasted.includes('\n')) notice(t('cmp.shell.paste'), 'error');
    const files = pastedFiles(event.clipboardData);
    const pictures = files.filter((f) => f.type.startsWith('image/'));
    const take = pictures.length ? pictures : (pasted ? [] : files);
    if (!take.length) return;
    event.preventDefault();
    attachFiles(take);
  }

  // ---------- drag and drop ----------

  const carriesFiles = (event) => Boolean(event.dataTransfer) && [...(event.dataTransfer.types || [])].some((type) => type === 'Files' || type === 'text/uri-list');

  /** The `file:` URIs of a drop from the editor or the explorer, in order. */
  function droppedUris(transfer) {
    return String(transfer.getData('text/uri-list') || '').split(/\r?\n/).filter((line) => line.startsWith('file:'));
  }

  function setDropTarget(on) {
    el.box.dataset.drop = on ? 'true' : 'false';
  }

  function onDrop(event) {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    setDropTarget(false);
    const uris = droppedUris(event.dataTransfer);
    if (uris.length) post('composer.dropUris', { uris });
    else attachFiles([...event.dataTransfer.files]);
    el.text.focus();
  }

  // ---------- host messages ----------

  const validAgentRow = (r) => isObject(r) && typeof r.name === 'string' && typeof r.task === 'string';

  function validSession(msg) {
    return typeof msg.live === 'boolean' && typeof msg.working === 'boolean' && typeof msg.modePending === 'boolean' && isObject(msg.clock) && Array.isArray(msg.modes);
  }

  /** One delivery state to the transcript's bubble, and the draft's record of what is not Sent. */
  function showDelivery(clientId, state, text) {
    if (window.familiarTranscript && window.familiarTranscript.setDelivery) window.familiarTranscript.setDelivery(clientId, state, text);
    if (state === 'queued') queued.add(clientId);
    else queued.delete(clientId);
    if (state === 'sent') {
      pending.delete(clientId);
      unsent = unsent.filter((u) => u.clientId !== clientId);
    } else if (state === 'failed' && !unsent.some((u) => u.clientId === clientId)) unsent = [...unsent, { clientId, text }];
    saveDraft();
  }

  const handlers = {
    init(msg) {
      saveDraft();
      if (isObject(msg.state) && !msg.state.sessionId) el.text.focus();
    },
    'composer.session': (msg) => {
      if (!validSession(msg)) return;
      const waitChanged = (session.waiting === true) !== (msg.waiting === true);
      session = msg;
      renderAll();
      if (waitChanged) notice('', 'info');
    },
    'composer.git': (msg) => {
      const branch = isObject(msg.branch) && typeof msg.branch.name === 'string' ? { name: msg.branch.name, detached: msg.branch.detached === true } : null;
      const pr = isObject(msg.pr) && Number.isInteger(msg.pr.number) && typeof msg.pr.state === 'string' ? { number: msg.pr.number, state: msg.pr.state } : null;
      git = { branch, pr };
      renderStatus();
    },
    'composer.agents': (msg) => {
      if (!Array.isArray(msg.rows)) return;
      agentRows = msg.rows.filter(validAgentRow);
      agentsReadAt = Date.now();
      renderAgentList();
    },
    'composer.menu': (msg) => {
      if (Array.isArray(msg.sections)) menuSections = msg.sections.filter((s) => isObject(s) && Array.isArray(s.rows));
      menuVersion = String(msg.version || '');
    },
    'composer.commands': (msg) => {
      if (Array.isArray(msg.names)) commands = msg.names.filter((n) => typeof n === 'string');
    },
    'composer.attachments': (msg) => {
      const known = new Map(chips.filter((c) => c.id).map((c) => [c.id, c]));
      const named = Array.isArray(msg.items) ? msg.items.filter((c) => isObject(c) && typeof c.id === 'string').map((c) => ({ ...(known.get(c.id) || {}), ...c })) : [];
      // A picture the host has not named yet is not in its list: it stays.
      chips = [...named, ...chips.filter((c) => !c.id)];
      renderAll();
      saveDraft();
    },
    'composer.attached': (msg) => {
      if (typeof msg.id !== 'string' || chips.some((c) => c.id === msg.id)) return;
      if (typeof msg.ref === 'string' && cancelled.delete(msg.ref)) {
        post('composer.unattach', { id: msg.id });
        return;
      }
      const mine = typeof msg.ref === 'string' ? chips.find((c) => c.ref === msg.ref && !c.id) : undefined;
      if (typeof msg.ref === 'string' && !mine) {
        // The page dropped that picture meanwhile (an error took its chip): the host's copy goes too.
        post('composer.unattach', { id: msg.id });
        return;
      }
      if (mine) {
        mine.id = msg.id;
        mine.kind = msg.kind;
      } else if (msg.kind === 'image') {
        // A picked or dropped file the page never saw: it gets the next token at the caret, like a paste.
        const token = nextToken();
        chips = [...chips, { id: msg.id, kind: msg.kind, name: msg.name, token }];
        putToken(token);
      } else {
        chips = [...chips, { id: msg.id, kind: msg.kind, name: msg.name }];
      }
      renderAll();
      saveDraft();
      if (sendWhenNamed && chips.every((c) => c.id)) send();
    },
    'composer.context': (msg) => {
      const next = isObject(msg.context) ? msg.context : null;
      if (!next || !context || next.key !== context.key) dropped.clear();
      context = next;
      renderChips();
    },
    'composer.thumb': (msg) => {
      if (typeof msg.id === 'string' && typeof msg.mime === 'string' && typeof msg.data === 'string') makeThumb(msg.id, msg.mime, msg.data);
    },
    'composer.mentions': (msg) => {
      if (mentionState && msg.seq === mentionState.seq && Array.isArray(msg.items)) showMentions(msg.items);
    },
    'composer.notice': (msg) => {
      if (msg.tone === 'error') {
        undoEdit();
        sendWhenNamed = false;
        // A picture the host refused never gets a name: its chip and token go.
        for (const chip of chips.filter((c) => c.ref && !c.id)) dropUnnamed(chip.ref);
      }
      notice(String(msg.text || ''), msg.tone, msg.action);
    },
    'composer.focus': () => el.text.focus(),
    'input.delivery': (msg) => {
      const text = pending.get(msg.clientId);
      if (text === undefined) return;
      showDelivery(msg.clientId, msg.state, text);
    },
    // The host's messages that are not Sent yet, after the page was rebuilt; a draft's unsent text that the host does not know goes back into the box.
    'input.pending': (msg) => {
      const items = Array.isArray(msg.items) ? msg.items.filter((i) => isObject(i) && typeof i.clientId === 'string' && typeof i.text === 'string') : [];
      for (const item of items) {
        pending.set(item.clientId, item.text);
        showDelivery(item.clientId, item.state, item.text);
      }
      const known = new Set(items.map((i) => i.clientId));
      const lost = unsent.filter((u) => !known.has(u.clientId));
      if (lost.length) {
        const back = lost.map((u) => u.text).join('\n');
        el.text.value = el.text.value ? `${back}\n${el.text.value}` : back;
        unsent = unsent.filter((u) => known.has(u.clientId));
        renderAll();
      }
      saveDraft();
    },
    // The CLI gave the queued entries back: their bubbles go and their text goes into the box ahead of what is typed there, one entry per line.
    'composer.takenBack': (msg) => {
      const items = Array.isArray(msg.items) ? msg.items.filter((i) => isObject(i) && typeof i.clientId === 'string' && typeof i.text === 'string') : [];
      if (!items.length) return;
      for (const item of items) {
        pending.delete(item.clientId);
        queued.delete(item.clientId);
        unsent = unsent.filter((u) => u.clientId !== item.clientId);
        if (window.familiarTranscript && window.familiarTranscript.removeDelivery) window.familiarTranscript.removeDelivery(item.clientId);
      }
      const back = plain(items.map((i) => i.text).join('\n'));
      el.text.value = el.text.value ? `${back}\n${el.text.value}` : back;
      el.text.setSelectionRange(back.length, back.length);
      renderAll();
      saveDraft();
      el.text.focus();
    },
    // Nothing was written (a refusal): the bubble goes and the text returns to the box.
    'input.refused': (msg) => {
      const text = pending.get(msg.clientId);
      if (text === undefined) return;
      pending.delete(msg.clientId);
      queued.delete(msg.clientId);
      unsent = unsent.filter((u) => u.clientId !== msg.clientId);
      if (window.familiarTranscript && window.familiarTranscript.removeDelivery) window.familiarTranscript.removeDelivery(msg.clientId);
      el.text.value = el.text.value ? `${text}\n${el.text.value}` : text;
      renderAll();
      saveDraft();
    },
  };

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!isObject(msg) || msg.v !== protocol || !Object.prototype.hasOwnProperty.call(handlers, msg.type)) return;
    handlers[msg.type](msg);
  });

  // ---------- wiring ----------

  el.text.addEventListener('input', () => {
    edit = null;
    onInput();
  });
  el.text.addEventListener('keydown', onKeydown);
  el.text.addEventListener('paste', onPaste);
  el.box.addEventListener('dragenter', (event) => carriesFiles(event) && (event.preventDefault(), setDropTarget(true)));
  el.box.addEventListener('dragover', (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  el.box.addEventListener('dragleave', (event) => !el.box.contains(event.relatedTarget) && setDropTarget(false));
  el.box.addEventListener('drop', onDrop);
  el.text.addEventListener('focus', () => {
    focused = true;
    renderBorder();
  });
  el.text.addEventListener('blur', () => {
    focused = false;
    leaveNext = false;
    renderBorder();
  });
  el.text.addEventListener('keyup', () => saveDraft());
  el.send.addEventListener('click', () => !isOff(el.send) && send());
  el.queue.addEventListener('click', () => !isOff(el.queue) && send());
  el.stop.addEventListener('click', () => !isOff(el.stop) && post('composer.stop'));
  el.add.addEventListener('click', () => post('composer.attach'));
  el.cmds.addEventListener('click', () => (popKind === 'menu' ? closePop(true) : openMenu()));
  el.mode.addEventListener('click', () => (popKind === 'mode' ? closePop(true) : openModeMenu()));
  el.model.addEventListener('click', () => (popKind === 'model' ? closePop(true) : openModelMenu()));
  el.ring.addEventListener('click', () => (popKind === 'ctx' ? closePop(true) : openCtxMenu()));
  el.more.addEventListener('click', () => (popKind === 'more' ? closePop(true) : openMoreMenu()));
  el.agents.addEventListener('click', () => post('composer.command', { id: 'agents' }));
  el.tasks.addEventListener('click', () => post('composer.command', { id: 'agents' }));
  el.branch.addEventListener('click', () => post('composer.git', { action: 'copy' }));
  el.pr.addEventListener('click', () => post('composer.git', { action: 'pr' }));
  el['alist-head'].addEventListener('click', () => {
    alistOpen = !alistOpen;
    renderAgentList();
  });
  el['alist-more'].addEventListener('click', () => {
    alistAll = !alistAll;
    renderAgentList();
  });
  el.pop.addEventListener('keydown', popKey);
  document.addEventListener('keydown', onPageKey);
  document.addEventListener('pointerdown', (event) => {
    if (popKind && !el.pop.contains(event.target) && !el.footer.contains(event.target) && event.target !== el.text) closePop(false);
  });
  window.addEventListener('familiar:retry', (event) => {
    if (isObject(event.detail) && typeof event.detail.clientId === 'string') post('composer.retry', { clientId: event.detail.clientId });
  });
  window.addEventListener('familiar:sendNow', () => flushQueue());
  window.addEventListener('familiar:takeBack', () => takeBack());
  window.addEventListener('resize', () => renderAll());
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => layoutFooter()).observe(el.footer);
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => layoutStatus()).observe(el.status);

  // Copy on select (pain point 6): letting go of the mouse over selected page text copies it; text in a field is left alone.
  // The same selection gets a Quote offer (FC-CMP-13).
  let quoteButton;

  function hideQuote() {
    if (quoteButton) quoteButton.remove();
    quoteButton = undefined;
  }

  /** The selected transcript text, or '' when the selection is empty, inside a field or inside the composer. */
  function selectedText() {
    const selection = window.getSelection();
    const inField = document.activeElement && ['TEXTAREA', 'INPUT'].includes(document.activeElement.tagName);
    if (!selection || inField || selection.isCollapsed || !selection.toString().trim()) return '';
    if (!selection.rangeCount) return selection.toString();
    const region = document.getElementById('composer-region');
    return region && region.contains(selection.anchorNode) ? '' : selection.toString();
  }

  /** Offer to quote the selection from a button at the end of it, kept inside the page. */
  function offerQuote() {
    hideQuote();
    const text = selectedText();
    if (!text || !window.getSelection().rangeCount) return;
    const box = window.getSelection().getRangeAt(0).getBoundingClientRect();
    quoteButton = h('button', { cls: 'cmp-quote', attrs: { type: 'button' } }, [h('span', { text: t('cmp.quote') })]);
    quoteButton.addEventListener('pointerdown', (event) => event.preventDefault());
    quoteButton.addEventListener('click', () => {
      window.familiarComposer.insertQuote(text);
      window.getSelection().removeAllRanges();
      hideQuote();
    });
    document.body.append(quoteButton);
    const size = quoteButton.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(quoteButton).gap) || 0;
    quoteButton.style.left = `${Math.max(0, Math.min(box.right, window.innerWidth - size.width - gap))}px`;
    quoteButton.style.top = `${Math.max(0, Math.min(box.bottom + gap, window.innerHeight - size.height))}px`;
  }

  document.addEventListener('mouseup', () => {
    if (selectedText() && document.execCommand('copy')) notice(t('cmp.copied'), 'info');
    offerQuote();
  });
  document.addEventListener('keyup', (event) => (event.shiftKey || event.key.startsWith('Arrow') ? offerQuote() : undefined));
  document.addEventListener('keydown', (event) => event.key === 'Escape' && hideQuote());
  document.addEventListener('scroll', hideQuote, true);
  document.addEventListener('pointerdown', (event) => !(quoteButton && quoteButton.contains(event.target)) && hideQuote());

  /** For the transcript: quote selected lines into the box (FC-CMP-13) and focus it. */
  window.familiarComposer = Object.freeze({
    insertQuote(text) {
      const quoted = String(text).split('\n').map((line) => `> ${line}`).join('\n');
      const { value } = el.text;
      el.text.value = `${value}${value && !value.endsWith('\n') ? '\n' : ''}${quoted}\n\n`;
      el.text.setSelectionRange(el.text.value.length, el.text.value.length);
      el.text.focus();
      onInput();
    },
    beginEdit(text) {
      edit = { before: el.text.value };
      el.text.value = String(text);
      el.text.setSelectionRange(el.text.value.length, el.text.value.length);
      el.text.focus();
      onInput();
    },
    focus: () => el.text.focus(),
  });

  restoreDraft((api.getState() || {}).composer);
  renderAll();
}());
