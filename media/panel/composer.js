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
  const el = Object.fromEntries(['box', 'chips', 'shell', 'shell-live', 'shell-note', 'text', 'size', 'footer', 'add', 'cmds', 'agents', 'agents-label', 'ring', 'ring-fill', 'ring-arc', 'ring-spin', 'model', 'model-name', 'model-effort',
    'clock', 'clock-text', 'tasks', 'tasks-label', 'mode', 'mode-name', 'mode-short', 'log', 'more', 'stop', 'queue', 'send', 'pop', 'notice'].map((k) => [k, byId(`cmp-${k}`)]));
  // The strings of the page: one JSON data block written by the host (never executed), so no string is built into a script.
  const COPY = JSON.parse((byId('familiar-copy') || { textContent: '{}' }).textContent);
  const t = (key, vars) => String(Object.prototype.hasOwnProperty.call(COPY, key) ? COPY[key] : key).replace(/\{(\w+)\}/g, (w, n) => (vars && n in vars ? vars[n] : w));
  const SVG = 'http://www.w3.org/2000/svg';
  const NOTICE_MS = 6000;
  const IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp|bmp|ico|svg|avif)$/i;
  /** The popovers that have a box of their own (the rest are wide lists or small cards). */
  const PICKER_KINDS = ['mode', 'model', 'ttl', 'ctx'];
  const TTLS = ['5m', '1h'];
  /** The window sizes the context popover offers besides a number of the user's own, as the CLI's command writes them (compact-window.js PRESETS). */
  const WINDOW_PRESETS = ['auto', '200k', '400k', '600k', '1m'];
  /** The window choice made in the open context popover: `{ size, pending, apply }`, then `{ size, ok, error, apply }`. */
  let winSave = null;
  /** Turn On or Turn Off of auto-compact in the open context popover: `{ on, pending }`, then `{ on, error }` when the host could not write it. */
  let autoSave = null;
  /** What the user typed in the window field and why it was refused, kept while the popover is drawn again. */
  let winDraft = { text: '', error: '', touched: false };
  /** The choice made in the open cache lifetime popover: `{ ttl, pending }`, then `{ ttl, ok, error }`. */
  let ttlSave = null;
  /** How long a switch the user just chose is drawn while the host has said nothing about it. */
  const PENDING_MS = 4000;
  /** The levels shown when the host names none (an older host, a test page): the five the CLI has had since the slider was designed. */
  const DEFAULT_EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
  /** The slider is 76 wide with its end steps 9 in: five steps sit 14 apart (the spec); another count spreads over the same width. */
  const SLIDER_WIDTH = 76;
  const SLIDER_EDGE = 9;
  const SLIDER_PITCH_FIVE = 14;
  const GLYPH = 16;
  /** Thumbnail size in pixels: twice the chip's 24 x 21, for sharp edges on a dense screen. */
  const THUMB_W = 48;
  const THUMB_H = 42;
  /** The largest file the page reads whole: the host's message limit for a file (base64 of three quarters of it). */
  const MAX_FILE_BYTES = 3 * 2 ** 26;
  const FOOTER_GAP = 8;
  const ACTION_SIZE = 26;

  let session = { live: false, working: false, readOnly: false, mode: null, modes: [], modePending: false, modeNext: null, model: null, effort: null, tokens: null, compacting: false, compactQueued: false, compactWindow: null, ringAt: undefined, ttlSetting: null, ttlSupported: false, ttlLocked: false, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false, version: '', agentVersion: null, testedVersion: '' };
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
  let menuVersionTitle = '';
  /** What the CLI (or the seed catalogue) offers, sent by the host as `composer.capabilities`: the picker (Default row, families with versions, other models) and the toggles; null until it arrives. */
  let catalogue = null;
  let toggles = null;
  /** The CLI's description and argument hint of its slash commands, by name. */
  let commandInfo = new Map();
  /** The model picker's step: '' is the list of families, else the id of the family whose versions it lists. */
  let modelStep = '';
  /** A level or switch chosen in the picker that the host has not taken over yet: `{ effort, ultracode }`. */
  let chosen = {};
  let pendingTimer;
  /** The effort track under a pressed pointer. */
  let dragging = null;
  let focusView = Boolean((api.getState() || {}).focusView);
  let focused = false;
  let popKind = '';
  /** True after Esc in the box that had no other job: the next Shift+Tab moves focus back instead of stepping the mode (O-6), so the box is no trap. */
  let leaveNext = false;
  /** The control that had focus when the popover opened from a button (not the box), so closing it can give the focus back there. */
  let popOrigin;
  let active = -1;
  /** True once the arrow keys moved the highlight of the open list since the text last changed: the row is then the user's choice. */
  let arrowed = false;
  /** The commands the panel closes its tab for instead of typing them (src/core/input-commands.js DETACH). */
  const DETACH_COMMANDS = ['exit', 'quit'];
  /** Commands the panel has its own control for (their CLI screen only shows in a terminal): typed alone they open that control. */
  const PANEL_COMMANDS = ['model', 'effort', 'focus', 'export', 'tasks'];
  /** Commands the host answers with a control or a view of the panel (src/core/command-routes.js ROUTED): typed alone they are never sent. */
  const HOST_COMMANDS = ['rewind', 'checkpoint', 'undo', 'autocompact', 'fast', 'resume', 'continue', 'agents', 'bashes', 'context', 'diff', 'add-dir',
    'usage', 'cost', 'stats', 'status', 'help', 'permissions', 'allowed-tools', 'memory', 'mcp', 'hooks', 'config', 'settings', 'copy', 'marketplace',
    'login', 'logout', 'upgrade', 'passes', 'usage-credits', 'privacy-settings', 'rate-limit-options',
    'ide', 'install-github-app', 'install-slack-app', 'terminal-setup', 'chrome', 'desktop', 'app', 'mobile', 'ios', 'android', 'web-setup', 'setup-bedrock', 'setup-vertex',
    'theme', 'color', 'tui', 'scroll-speed', 'vim', 'voice', 'keybindings',
    'plugin', 'plugins', 'skills', 'sandbox', 'goal', 'workflows', 'artifacts', 'access', 'changelog', 'release-notes', 'powerup', 'remote-env', 'teleport', 'tp', 'import', 'feedback', 'bug', 'radio', 'tags', 'project', 'buddy'];
  /** `text` is `/exit` or `/quit` alone: the panel closes its tab for it and never types it. */
  const isLeaveCommand = (text) => DETACH_COMMANDS.some((name) => text.trim() === `/${name}`);
  /** `text` is one whole command name (`/exit`) that the session lists or the panel handles itself. */
  const isCompleteCommand = (text) => {
    const found = /^\/([^\s/]+)$/.exec(text.trim());
    return Boolean(found) && (DETACH_COMMANDS.includes(found[1]) || PANEL_COMMANDS.includes(found[1]) || HOST_COMMANDS.includes(found[1]) || commands.includes(found[1]));
  };
  let noticeTimer;
  let mentionSeq = 0;
  let mentionState;
  let counter = 0;
  const pending = new Map();
  /** The messages on their way, in the client's own storage (composer-outbox.js). */
  const newOwner = () => (window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : `${Date.now()}`);
  const outbox = window.familiarComposerOutbox && window.familiarComposerOutbox.create({
    store: window.familiarStore, locks: window.navigator && window.navigator.locks, owner: newOwner(), chat: window.familiarStore && (window.familiarStore.chat || window.familiarStore.draft),
  });
  const stored = Boolean(outbox && outbox.active);
  /** A message in which a credential is recognised is not written to this device (copy-privacy.js); neither is one that cannot be looked at. */
  const holdsSecret = (value) => !(window.familiarTranscript && window.familiarTranscript.isPrivate) || window.familiarTranscript.isPrivate(value);
  /** The files of the messages that are on their way, by message: a refused one gives its files back to the box before its text. */
  const sentFiles = new Map();
  /** What became of message `clientId` is known, or the host keeps it from now on. */
  const settled = (clientId) => {
    sentFiles.delete(clientId);
    if (stored) outbox.settle(clientId);
  };
  /** The ids of the messages the host holds while the session works (`queue.items`): a message sent behind them is held too, so its bubble waits for the host. */
  let held = new Set();
  /**
   * What a send promises before the CLI has answered, so the working line and the Stop button show in the frame of the press (latency, owner rule 2026-12-22):
   * `{}` from the press, `{ sentAt }` once the message is Sent or Queued. It ends when the host says the session works (the host then owns the state), when
   * the message fails or is refused, or HOPE_MS after the message was seen in the transcript with no word of work (a turn that was too short to be listed,
   * or a message that starts none). A host answer of "idle" in between is not believed, because the listing may be a moment older than the CLI.
   */
  let hope = null;
  let hopeTimer;
  const HOPE_MS = 2500;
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
    if (shared.ensureIcon) shared.ensureIcon(name);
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

  /** A button that is only a cross, named `label`. */
  function crossButton(label, onClick) {
    const button = h('button', { cls: 'cmp-btn', attrs: { type: 'button', 'aria-label': label, title: label } }, [icon('close')]);
    button.addEventListener('click', onClick);
    return button;
  }

  /** One chip: the leading `visual` node, a label, and a cross that calls `onRemove` (shown on hover or focus). */
  function chipItem(visual, label, removeLabel, onRemove) {
    const remove = crossButton(removeLabel, () => {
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

  // A sent message taken up again (recall, or a pasted copy): its files come back as chips. The host names each by the page's `ref`; a send
  // waits for that like for a pasted picture. A file that is gone is a chip that says so, and it is never sent.
  let pasting = 0;

  /** The chips of the files `files` of a reused message, under `ref`. */
  const reusedChips = (files, ref) => files.map((f, k) => ({ kind: f.kind, name: f.token ? t('cmp.image', { n: f.token }) : f.name, token: f.token, ...(f.gone ? { gone: true } : { ref: `${ref}-${k}` }) }));

  /** The chips of a recalled message; the host is asked for their files. */
  function recalled(item) {
    if (!item.files) return [];
    const ref = newRef();
    post('composer.reuse', { ref, i: item.i });
    return reusedChips(item.files, ref).map((c) => ({ ...c, recalled: true }));
  }

  /** The draft that walking the sent messages has set aside, or undefined; and the chips of the box and of that draft. */
  const asideDraft = () => (recall ? recall.aside() : undefined);
  const allChips = () => [...chips, ...((asideDraft() || {}).chips || [])];

  /**
   * Recall replaces the box's chips: the files of a recalled message that leaves the box are released, so they do not come back after a send. A
   * send that waited for a picture's name was for the text that leaves the box, so it is off.
   */
  function replaceChips(next) {
    sendWhenNamed = false;
    for (const chip of chips.filter((c) => c.recalled && !next.includes(c))) {
      if (chip.id) post('composer.unattach', { id: chip.id });
      else if (chip.ref) cancelled.add(chip.ref);
    }
    chips = next;
  }

  /** The host's answer: a recalled message's chips that are gone after all, or the text and chips of a paste, numbered after what the box holds. */
  function onReused(msg) {
    if (typeof msg.text !== 'string') {
      const there = new Set(msg.chips.filter((c) => !c.gone).map((c) => c.ref));
      for (const chip of chips.filter((c) => !c.id && c.ref && c.ref.startsWith(`${msg.ref}-`) && !there.has(c.ref))) Object.assign(chip, { gone: true, ref: undefined });
    } else {
      // A rewind sends the message back unasked: no paste waits for it.
      pasting = Math.max(0, pasting - 1);
      const offset = nextToken() - 1;
      const added = reusedChips(msg.chips.map((c) => ({ ...c, token: c.token && c.token + offset })), msg.ref);
      chips = [...chips, ...added];
      insertAtCaret(msg.text.replace(/\[Image #(\d+)\]/g, (whole, n) => `[Image #${Number(n) + offset}]`));
    }
    renderAll();
    saveDraft();
    if (sendWhenNamed && !pasting && chips.every((c) => c.id || c.gone)) send(sendWhenNamed);
  }

  /** The mark in the HTML of a copied message with pictures or files (clipboard.js). */
  const COPY_MARK = 'data-familiar-copy';

  /** A pasted copy of a message that names Familiar's own files is taken up as that message, not as text with paths. */
  const OWN_MENTION = /(^|\n)@"?[^\n]*[\\/]attachments[\\/](paste-[0-9a-f]{16}\.|drop-[0-9a-f]{16}[\\/])/;

  /** The chips that count now: a chip with a token only while the token is in the text. */
  function visibleChips() {
    const present = new Set(logic.tokenNumbers(el.text.value));
    return chips.filter((c) => !c.token || present.has(c.token));
  }

  /** The number for the next picture: one more than any token the text or a chip holds, so a number is not used twice in one message. */
  const nextToken = () => 1 + Math.max(0, ...logic.tokenNumbers(el.text.value), ...chips.map((c) => c.token || 0));

  /** Put `piece` in place of the selection. `insertText` keeps the box's own undo history. */
  function insertAtCaret(piece) {
    const { value, selectionStart: start, selectionEnd: end } = el.text;
    el.text.focus();
    if (document.execCommand && document.execCommand('insertText', false, piece)) return;
    el.text.value = `${value.slice(0, start)}${piece}${value.slice(end)}`;
    el.text.setSelectionRange(start + piece.length, start + piece.length);
    onInput();
  }

  /** Put the token of picture `n` at the caret. `insertText` keeps the box's own undo history (Undo takes the token out, Redo puts it back). */
  function putToken(n) {
    const { value } = el.text;
    const start = Math.min(el.text.selectionStart, value.length);
    const end = Math.min(el.text.selectionEnd, value.length);
    const next = logic.insertToken(value, start, end, n);
    const piece = next.text.slice(start, next.caret);
    el.text.focus();
    el.text.setSelectionRange(start, next.replaceEnd);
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

  /** The picture of an image chip as a button: a click or Enter opens it larger in the image viewer (the host reads the file; a picture the host has not named yet cannot be opened). */
  function viewButton(chip, picture) {
    const label = t('cmp.chip.view');
    const open = h('button', { cls: 'cmp-view', attrs: { type: 'button', 'aria-label': label, title: label } }, [picture]);
    open.disabled = !chip.id;
    if (chip.gone) open.title = t('cmp.chip.gone', { name: chip.name });
    open.addEventListener('click', () => {
      const ids = logic.tokenNumbers(el.text.value).map((n) => chips.find((c) => c.token === n)).filter((c) => c && c.id).map((c) => c.id);
      post('composer.view', { id: chip.id, ids: [...new Set(ids)] });
    });
    return open;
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
      const picture = thumb ? h('img', { cls: 'cmp-thumb', attrs: { src: thumb, alt: '' } }) : icon(chip.kind === 'image' ? 'file-media' : 'file');
      const visual = chip.kind === 'image' ? viewButton(chip, picture) : picture;
      const label = chip.token ? t('cmp.image', { n: chip.token }) : chip.name;
      const node = chipItem(visual, chip.gone ? t('cmp.chip.gone', { name: label }) : label, t('cmp.chip.remove'), () => removeChip(chip));
      if (chip.gone) node.dataset.gone = 'true';
      nodes.push(node);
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
    if (!url || !allChips().some((c) => chipKey(c) === key)) return;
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

  /** A live session that is not read-only, or one that Send first continues here. */
  function canSend() {
    // A new session that is still starting takes messages too: the host holds them until it is ready.
    return session.sendContinues === true || session.draft === true || (session.live && !session.readOnly);
  }

  function renderButtons() {
    const hasText = el.text.value.trim().length > 0 || visibleChips().length > 0;
    const state = logic.buttons({ hasText, working: session.working, sendable: canSend(), held: session.waiting === true });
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
    el.ring.dataset.compacting = String(Boolean(session.compacting));
    // While a compaction runs the ring is the busy mark at any share, the figures known or not.
    el.ring.hidden = !session.compacting && !logic.ringVisible(percent, session.ringAt);
    if (el.ring.hidden) return;
    const label = session.compacting ? t('cmp.ctx.compacting') : withContextNote(t('cmp.ctx.aria', { pct: percent }), percent);
    el.ring.setAttribute('aria-label', label);
    el.ring.title = label;
    el['ring-spin'].setAttribute('d', session.compacting ? logic.busyArc() : '');
    const paths = logic.piePaths(percent === undefined ? 0 : percent);
    el['ring-fill'].setAttribute('d', paths.wedge);
    el['ring-arc'].setAttribute('d', paths.arc);
  }

  /** `words` with the warning of a filling context after them, when there is one. */
  function withContextNote(words, percent) {
    const note = logic.contextNote(percent);
    return note ? `${words}. ${t(note)}` : words;
  }

  function renderFooterFacts() {
    el.agents.hidden = session.agents <= 0;
    el['agents-label'].textContent = agentsLabel();
    el.tasks.hidden = tasksCount() <= 0;
    el['tasks-label'].textContent = tasksLabel();
    el.tasks.setAttribute('aria-label', tasksAria());
    el.tasks.title = el.tasks.getAttribute('aria-label');
    el.agents.setAttribute('aria-label', session.agents === 1 ? t('cmp.agents.aria.one') : t('cmp.agents.aria', { n: session.agents }));
    el['model-name'].textContent = session.model || '';
    el['model-effort'].textContent = shownEffort() ? effortText(shownEffort()) : '';
    el.model.hidden = !session.model && !shownEffort();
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
    el.box.dataset.border = logic.borderOf(focused);
    el.box.dataset.working = String(session.working);
  }

  /** FC-CMP-11: measure each item at its natural width, then move the ones that do not fit, in the contract's order, into the More options menu. */
  const tasksCount = () => (Number.isInteger(session.tasks) ? session.tasks : 0);
  const tasksLabel = () => (tasksCount() === 1 ? t('cmp.tasks.one') : t('cmp.tasks', { n: tasksCount() }));
  const tasksAria = () => (tasksCount() === 1 ? t('cmp.tasks.aria.one') : t('cmp.tasks.aria', { n: tasksCount() }));

  const agentsLabel = () => (session.agents === 1 ? t('cmp.agents.one') : t('cmp.agents', { n: session.agents }));

  function layoutFooter() {
    const movable = { model: el.model, ring: el.ring, commands: el.cmds };
    for (const node of Object.values(movable)) node.style.display = '';
    el['clock-text'].hidden = false;
    el['agents-label'].textContent = agentsLabel();
    el.mode.dataset.short = 'false';
    el.queue.dataset.short = 'false';
    el['tasks-label'].textContent = tasksLabel();
    for (const node of [el.tasks, el.log, el.agents, el.clock, el.mode]) node.style.display = '';
    for (const [name, node] of [['add', el.add], ['tasks', el.tasks], ['agents', el.agents], ['mode', el.mode], ['log', el.log], ['send', el.send], ['stop', el.stop], ['queue', el.queue]]) widths[name] = node.hidden ? 0 : node.offsetWidth;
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
    // Last resorts at 320 px (reflow, WCAG 1.4.10): everything movable is gone and the row still runs over. Each step is taken only while it does, in this
    // order: the mode shows its icon only, the agents chip its count only, the tasks chip its count only and then goes into the menu, Queue shows its icon only;
    // below that (about 265 px) the approvals button, the clock, the agents chip and the mode go into the menu too.
    // Send, Queue and Stop stay in the box at their 26 px target.
    const fold = (name, node) => {
      if (node.hidden) return;
      node.style.display = 'none';
      el.more.hidden = false;
      const names = el.more.dataset.moved.split(' ').filter(Boolean);
      if (!names.includes(name)) el.more.dataset.moved = [...names, name].join(' ');
    };
    const steps = [
      () => { el.mode.dataset.short = 'icon'; },
      () => { el['agents-label'].textContent = String(session.agents); },
      () => { el['tasks-label'].textContent = String(tasksCount()); },
      () => fold('tasks', el.tasks),
      () => { el.queue.dataset.short = 'true'; },
      () => fold('log', el.log),
      () => fold('clock', el.clock),
      () => fold('agents', el.agents),
      () => fold('mode', el.mode),
    ];
    for (const step of steps) {
      if (!(el.footer.scrollWidth > el.footer.clientWidth)) break;
      step();
    }
  }

  function renderAll() {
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

  // ---------- the header's folder and git tags ----------

  /**
   * The session's folder and its git tags live in the header (owner, 2026-12-22): the folder home-relative, its parent muted and its last name strong; the
   * branch (or the short sha of a detached HEAD), a linked worktree and the pull request as tags after it. The host decides what is shown and holds the path,
   * the branch name and the URL: a click names an action (`reveal`, `copy`, `pr`), never a path. The composer shows none of it.
   */
  const head = Object.fromEntries(['dir', 'dir-parent', 'dir-name', 'gt-branch', 'gt-branch-text', 'gt-wt', 'gt-pr', 'gt-pr-text'].map((k) => [k, byId(k)]));
  let headerDir = null;
  let headerGit = { branch: null, tree: null, pr: null };
  /** The glyph of each pull request status: a shape of its own, so the colour is never the only sign. */
  const PR_ICONS = { open: 'git-pull-request', draft: 'git-pull-request-draft', review: 'eye', approved: 'pass', changes: 'request-changes', merged: 'git-merge', closed: 'git-pull-request-closed' };

  function renderHeaderDir() {
    if (!head.dir) return;
    head.dir.hidden = !headerDir;
    if (!headerDir) return;
    head['dir-parent'].textContent = headerDir.parent;
    head['dir-name'].textContent = headerDir.name;
    head.dir.title = headerDir.full;
    head.dir.setAttribute('aria-label', t('hdr.dir.aria', { path: headerDir.full }));
    layoutHeader();
  }

  function renderHeaderGit() {
    if (!head['gt-branch']) return;
    const { branch, tree, pr } = headerGit;
    head['gt-branch'].hidden = !branch;
    if (branch) {
      head['gt-branch-text'].textContent = branch.name;
      const label = t(branch.detached ? 'cmp.git.detached.aria' : 'cmp.git.aria', { name: branch.name });
      head['gt-branch'].setAttribute('aria-label', label);
      head['gt-branch'].title = label;
    }
    head['gt-wt'].hidden = !(branch && tree);
    if (tree) {
      const label = t('hdr.git.worktree.aria', { name: tree });
      head['gt-wt'].setAttribute('aria-label', label);
      head['gt-wt'].title = label;
    }
    head['gt-pr'].hidden = !(branch && pr);
    if (pr) {
      head['gt-pr-text'].textContent = t('hdr.pr', { n: pr.number });
      head['gt-pr'].dataset.state = pr.state;
      const name = PR_ICONS[pr.state] || PR_ICONS.open;
      if (shared.ensureIcon) shared.ensureIcon(name);
      head['gt-pr'].querySelector('use').setAttribute('href', `#ci-${name}`);
      const label = t('cmp.pr.aria', { n: pr.number, state: t(`cmp.pr.${pr.state}`) });
      head['gt-pr'].setAttribute('aria-label', label);
      head['gt-pr'].title = label;
    }
    layoutHeader();
  }

  /** The branch tag's cap as a share of the header row (the style's `header-gtag-max`). */
  const BRANCH_SHARE = 0.4;

  /** True when `node` (shown) draws an ellipsis: its text is wider than its box, fractions of a pixel included. */
  function isCut(node) {
    if (!node || !node.offsetWidth) return false;
    const text = document.createRange();
    text.selectNodeContents(node);
    return text.getBoundingClientRect().width - node.getBoundingClientRect().width > 0.02;
  }

  /**
   * The narrow header, by what fits and not by a fixed width. The folder's parent gives way by itself; while the folder's name or the branch would be cut,
   * the pull request goes first, then the worktree tag. If the row still runs over (every button shown on a phone-narrow panel), the header tightens its
   * margin, buttons and pill; the branch keeps its glyph only before the folder's name is cut (the name says where you are, the tooltip has the branch).
   * Where that still runs over (below about 320 px with every button shown) the branch goes, then the folder's name (its glyph keeps the tooltip and the
   * click), then the folder; the diff goes last of all, so nothing ever lies over a button. O(1) layout reads.
   */
  function layoutHeader() {
    const header = byId('header');
    const last = byId('session-menu-button');
    if (!header || !head.dir || !last) return;
    for (const key of ['data-nopr', 'data-nowt', 'data-tight', 'data-glyph', 'data-nobranch', 'data-noname', 'data-nodir', 'data-nodiff']) header.removeAttribute(key);
    const inner = header.querySelector('.header-inner');
    const tags = byId('gtags');
    // Over: the last button leaves the row, or the left group clips a tag or the diff pill.
    const over = () => last.getBoundingClientRect().right - inner.getBoundingClientRect().right > 8.5 || tags.scrollWidth > tags.clientWidth;
    // A long branch name is cut at its cap (40 % of the row) at any width: that is not a squeeze, only a cut below the cap is.
    const branchSqueezed = () => isCut(head['gt-branch-text']) && head['gt-branch'].getBoundingClientRect().width < inner.clientWidth * BRANCH_SHARE - 1;
    const squeezed = () => isCut(head['dir-name']) || branchSqueezed() || over();
    for (const [key, needed] of [['data-nopr', squeezed], ['data-nowt', squeezed], ['data-tight', over], ['data-glyph', squeezed], ['data-nobranch', over], ['data-noname', over], ['data-nodir', over], ['data-nodiff', over]]) {
      if (needed()) header.setAttribute(key, '');
    }
  }

  // ---------- notices ----------

  /** The reason the session waits as the host last said it (a command's screen in the terminal), shown instead of the general one while it waits. */
  let waitText = '';
  /** The line about a removed login: it comes back after any other note until it is answered or closed. */
  let loginLine = '';

  /** The notice line. A waiting strip (FC-SND-10) is muted with an info glyph and the terminal step as a link (G-12); other tones are plain text. */
  function notice(text, tone, action) {
    clearTimeout(noticeTimer);
    if (text && tone === 'wait') waitText = text;
    // While the session waits, the reason stays under the box (FC-SND-09) whenever no other note is shown.
    if (!text && session.waiting === true) {
      text = waitText || t('cmp.note.waiting');
      tone = 'wait';
      action = 'terminal';
    } else if (!text && loginLine) {
      text = loginLine;
      tone = 'info';
      action = 'fork';
    }
    el.notice.dataset.login = String(action === 'fork' && Boolean(text));
    el.notice.hidden = !text;
    el.notice.dataset.tone = tone || 'info';
    if (tone === 'wait' && text) {
      const open = h('button', { cls: 'link-button', text: t('cmp.note.waiting.open'), attrs: { type: 'button' } });
      open.addEventListener('click', () => post('composer.terminal'));
      const buttons = action === 'terminal' || action === 'close' ? [open] : [];
      if (action === 'close') {
        const shut = h('button', { cls: 'link-button', text: t('cmp.note.screen.close'), attrs: { type: 'button' } });
        shut.addEventListener('click', () => post('composer.closeScreen'));
        buttons.unshift(shut);
      }
      el.notice.replaceChildren(icon('info'), h('span', { cls: 'cmp-notice-text', text }), ...buttons);
    } else if (action === 'compact' && text) {
      // A failed compaction stays until it is answered: Compact now tries again (the host queues it behind a running turn).
      const retry = h('button', { cls: 'link-button', text: t('cmp.ctx.compactNow'), attrs: { type: 'button' } });
      retry.addEventListener('click', () => {
        post('composer.compact');
        notice('', 'info');
      });
      el.notice.replaceChildren(icon('info'), h('span', { cls: 'cmp-notice-text', text }), retry);
      return;
    } else if (action === 'fork' && text) {
      // The line stays until it is answered or closed; the copy loses nothing.
      const answered = () => {
        loginLine = '';
        post('login.seen');
        notice('', 'info');
      };
      const copy = h('button', { cls: 'link-button', text: t('cmp.login.copy'), attrs: { type: 'button' } });
      copy.addEventListener('click', () => {
        post('menu.run', { item: 'fork' });
        answered();
      });
      el.notice.replaceChildren(icon('info'), h('span', { cls: 'cmp-notice-text', text }), copy, crossButton(t('cmp.login.close'), answered));
      return;
    } else if (action === 'retry' && text) {
      // It stays until it is answered or the next note.
      const button = h('button', { cls: 'link-button', text: t('cmp.login.retry'), attrs: { type: 'button' } });
      button.addEventListener('click', () => {
        post('login.retry');
        notice('', 'info');
      });
      el.notice.replaceChildren(icon('info'), h('span', { cls: 'cmp-notice-text', text }), button);
      return;
    } else if (tone === 'error' && text && document.body && document.body.dataset && document.body.dataset.report === 'on') {
      el.notice.replaceChildren(h('span', { cls: 'cmp-notice-text', text }), h('button', { cls: 'mini-button report-link', attrs: { type: 'button', 'data-report': 'composer', 'aria-label': 'Report this problem' } }));
    } else el.notice.textContent = text;
    if (text && (tone !== 'wait' || !session.waiting)) noticeTimer = setTimeout(() => notice('', 'info'), NOTICE_MS);
  }

  /** The host's line about a removed login; an empty one takes it away. The reason a session waits stays in front of it. */
  function loginNotice(text) {
    const shown = el.notice.dataset.login === 'true';
    loginLine = text;
    if (session.waiting !== true && (text || shown)) notice('', 'info');
  }

  // ---------- popovers ----------

  /** `refocus` gives the focus back: to the box after a choice, and with `toOrigin` (Escape, a cancel) to the button the popover opened from. */
  function closePop(refocus, toOrigin = false) {
    const origin = toOrigin ? popOrigin : undefined;
    el.pop.hidden = true;
    delete el.pop.dataset.keys;
    el.pop.replaceChildren();
    popKind = '';
    popOrigin = undefined;
    active = -1;
    mentionState = undefined;
    still.closed();
    el.text.removeAttribute('aria-activedescendant');
    if (!refocus) return;
    (origin && origin.isConnected && !origin.hidden ? origin : el.text).focus();
  }

  /** The popovers without a text field of their own. */
  const PICKER_TYPING_CLOSES = Object.freeze(['mode', 'model', 'ctx', 'ttl', 'more']);
  /** The popovers that show the session's own facts, so each session update draws them again. */
  const SESSION_POPS = Object.freeze(['mode', 'model', 'ctx', 'ttl']);
  /** The keys that move through a popover: only these show the highlighted row. */
  const MOVE_KEYS = Object.freeze(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Tab', 'Home', 'End', 'PageDown', 'PageUp']);

  /** The button that opens each popover; typing drives the mention list and the slash menu, so the box belongs to those. */
  const popAnchors = (kind) => ({ mode: [el.mode, el.more], model: [el.model, el.more], ttl: [el.clock, el.more], ctx: [el.ring, el.more], more: [el.more], menu: [el.cmds, el.more], mention: [el.text] })[kind] || [];
  const popup = {
    isOpen: () => Boolean(popKind),
    close: () => closePop(false),
    contains: (node) => el.pop.contains(node) || popAnchors(popKind).some((anchor) => anchor && anchor.contains(node)) || (node === el.text && popKind === 'menu' && logic.isSlashStart(el.text.value)),
  };

  function openPop(kind, small) {
    shared.opened(popup);
    still.drawn();
    if (!popKind) popOrigin = document.activeElement && document.activeElement !== el.text && !el.pop.contains(document.activeElement) && document.activeElement !== document.body ? document.activeElement : undefined;
    // Another popover in its place (a row of the commands menu opens the model picker) opens with no highlighted row on show.
    if (kind !== popKind) delete el.pop.dataset.keys;
    delete el.pop.dataset.typed;
    popKind = kind;
    el.pop.removeAttribute('style');
    el.pop.dataset.kind = PICKER_KINDS.includes(kind) ? kind : small ? 'small' : 'wide';
    el.pop.hidden = false;
    el.pop.setAttribute('aria-label', t(kind === 'mode' ? 'cmp.mode.menu.aria' : kind === 'model' ? 'cmp.model.menu.aria' : kind === 'ttl' ? 'cmp.ttl.title' : kind === 'ctx' ? 'cmp.ctx.compact' : 'cmp.menu.aria'));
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

  /** Highlights the row at `index`; an index outside the rows highlights none, and Enter then runs none. */
  function setActive(index) {
    const all = options();
    const node = all[index];
    active = node ? index : -1;
    all.forEach((other) => other.setAttribute('aria-selected', String(other === node)));
    for (const owner of [el.text, ...el.pop.querySelectorAll('.cmp-filter, .cmp-list')]) if (!node || owner !== popOwner()) owner.removeAttribute('aria-activedescendant');
    if (!node) return;
    node.scrollIntoView({ block: 'nearest' });
    popOwner().setAttribute('aria-activedescendant', node.id);
  }

  /** The id of the highlighted row, or undefined: a redraw finds the row again by it, wherever it is then. */
  const activeId = () => (options()[active] || {}).id;

  /** Highlights the row `id` again after a redraw, or the row at `start` when it is gone. */
  function keepActive(id, start) {
    const at = id ? options().findIndex((node) => node.id === id) : -1;
    setActive(at >= 0 ? at : start);
  }

  /** One row on (`by` 1) or back (-1), around the ends; with none highlighted, the first or the last. */
  function stepActive(by) {
    const count = options().length;
    setActive(active < 0 && by < 0 ? count - 1 : (active + by + count) % count);
  }

  /** The row a popover starts on when it has no current choice: none until the keys show it. */
  const firstShown = () => (el.pop.dataset.keys === 'true' ? 0 : -1);

  /** The effort levels of the current model, as the CLI reports them (an empty list: the model has no effort, no slider). */
  const levels = () => (Array.isArray(session.efforts) ? session.efforts : DEFAULT_EFFORT_LEVELS);
  const effortWord = (level) => COPY[`cmp.effort.${level}`] || level.charAt(0).toUpperCase() + level.slice(1);

  /** The effort track of the menu row (LC-097): five dots and a thumb on the current one; it only shows the level, the row opens the picker. */
  function slider(level, onPick) {
    const track = h('span', { cls: 'cmp-slider', attrs: { 'aria-hidden': 'true' } }, [h('span', { cls: 'cmp-slider-fill' }), ...levels().map((_, i) => { const dot = h('span', { cls: 'cmp-slider-dot', attrs: { 'data-filled': String(i <= level) } }); dot.style.setProperty('--cmp-dot', String(i)); return dot; })]);
    track.style.setProperty('--cmp-level', String(level));
    if (levels().length !== 5 && levels().length > 1) track.style.setProperty('--familiar-cmp-slider-pitch', `${(SLIDER_WIDTH - 2 * SLIDER_EDGE) / (levels().length - 1)}px`);
    else track.style.setProperty('--familiar-cmp-slider-pitch', `${SLIDER_PITCH_FIVE}px`);
    track.append(h('span', { cls: 'cmp-slider-thumb' }));
    if (onPick) dragToPick(track, onPick);
    return track;
  }

  /**
   * The slider is the control, the row around it only carries the label: a press on the track holds the pointer, the thumb follows it over the
   * nearest step, and the release picks that step, also outside the track. A click without a pointer (assistive technology) picks too.
   */
  function dragToPick(track, onPick) {
    const stepAt = (event) => {
      const box = track.getBoundingClientRect();
      return Math.max(0, Math.min(levels().length - 1, Math.floor(((event.clientX - box.left) / box.width) * levels().length)));
    };
    const follow = (step) => {
      delete track.dataset.unknown;
      track.style.setProperty('--cmp-level', String(step));
      track.querySelectorAll('.cmp-slider-dot').forEach((dot, i) => { dot.dataset.filled = String(i <= step); });
    };
    track.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      track.setPointerCapture(event.pointerId);
      dragging = track;
      follow(stepAt(event));
    });
    track.addEventListener('pointermove', (event) => {
      if (dragging === track) follow(stepAt(event));
    });
    track.addEventListener('pointerup', (event) => {
      if (dragging !== track) return;
      const step = stepAt(event);
      dragging = null;
      onPick(step);
    });
    // The system took the pointer: nothing is picked, the level shown before comes back.
    track.addEventListener('pointercancel', () => {
      dragging = null;
      refreshPop();
    });
    track.addEventListener('click', (event) => {
      event.stopPropagation();
      if (event.detail === 0) onPick(stepAt(event));
    });
  }

  /** The rows today's facts give the open popover, for the kinds that are a list the host's facts change. */
  const ROWS_NOW = Object.freeze({
    menu: () => menuRows(menuFilter().value),
    mention: () => mentionRows(),
    mode: () => modeRows(),
    model: () => modelRows(),
  });
  const rowKey = (node) => node.dataset.path || node.id || node.className;
  const keysOf = (nodes) => [...nodes].map(rowKey).join('\n');

  /** True when a redraw would add, drop or reorder rows. A list without a row to press (still loading) has nothing to keep still. O(rows). */
  function rowsMove() {
    if (!ROWS_NOW[popKind] || !options().length) return false;
    return keysOf(ROWS_NOW[popKind]()) !== keysOf(el.pop.querySelector('.cmp-list').children);
  }

  /** The host changed what the open popover shows: drawn at once, or once the pointer that is on it lets go or leaves (panel.js `steady`). */
  function refreshPop() {
    if (!still.holds(rowsMove)) redrawPop();
  }

  const REDRAW = Object.freeze({
    menu: () => redrawMenu(),
    mention: () => drawMentions(),
    mode: () => openModeMenu(true),
    model: () => openModelMenu(modelStep, true),
    ctx: () => openCtxMenu(),
    ttl: () => openTtlMenu(),
  });

  /** Draws the open popover again in place: the highlighted row stays, and the list stays where it was scrolled unless the keys drive it. */
  function redrawPop() {
    if (!REDRAW[popKind]) return;
    const list = () => el.pop.querySelector('.cmp-list');
    const top = list() ? list().scrollTop : 0;
    REDRAW[popKind]();
    if (list() && el.pop.dataset.keys !== 'true') list().scrollTop = top;
  }

  const still = shared.steady(el.pop, redrawPop);

  /** The level `index` of the slider, asked of the CLI as `/effort <level>`: the thumb moves at once, shown as pending until the host confirms. */
  function chooseEffort(index) {
    const level = levels()[index];
    if (!level || level === shownEffort()) return;
    chosen = { ...chosen, effort: level };
    holdPending();
    post('composer.effort', { effort: level });
    renderFooterFacts();
    layoutFooter();
    if (popKind === 'model') {
      active = options().findIndex((n) => n.id === 'cmp-opt-effort');
      redrawPop();
    }
  }

  function holdPending() {
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      chosen = {};
      renderAll();
      if (popKind === 'model') refreshPop();
    }, PENDING_MS);
  }

  /** The host's pending choice, else the one just made here, else what the session has. */
  const shownEffort = () => (session.effortAsk && session.effortAsk.level) || chosen.effort || session.effort;
  /** The word of `level`, saying that it is being applied or waits for the turn while it is not confirmed. */
  function effortText(level) {
    const state = session.effortAsk ? session.effortAsk.state : chosen.effort ? 'applying' : '';
    return state ? t(`cmp.effort.${state}`, { level: effortWord(level) }) : effortWord(level);
  }

  /** A switch row's state: true or false only when the host read it, otherwise null (unknown, drawn neutral and exposed as mixed). */
  const switchState = (r) => (typeof r.on === 'boolean' ? r.on : null);

  /** The label of a row; the level of the effort row, in its brackets, is muted (`Effort (High)`). */
  function labelNode(id, label) {
    const split = id === 'effort' ? /^(.*?)( \(.*\))$/.exec(label) : null;
    return split ? h('span', { cls: 'cmp-row-label' }, [document.createTextNode(split[1]), h('span', { cls: 'cmp-level', text: split[2] })]) : h('span', { cls: 'cmp-row-label', text: label });
  }

  /** A row of a popover: icon, label, hint and value; `run` is its action. */
  function row({ id, iconName, label, hint, value, off, tone, run, on, reason, current, level, onLevel }) {
    const slot = h('span', { cls: 'cmp-row-value', text: value || '' });
    if (id === 'terminal') slot.append(icon('terminal'));
    if (Number.isInteger(level) && level >= 0) slot.append(slider(level, onLevel));
    const isSwitch = on === true || on === false || on === null;
    if (isSwitch) slot.append(h('span', { cls: 'cmp-switch', attrs: { 'data-on': on === null ? 'unknown' : String(on), 'aria-hidden': 'true' } }));
    const node = h('li', { cls: 'cmp-row', attrs: { role: 'option', id: `cmp-opt-${id}`, 'aria-selected': 'false', 'aria-disabled': String(Boolean(off)), tabindex: '-1' } }, [
      iconName ? icon(iconName) : h('span'), labelNode(id, label), h('span', { cls: 'cmp-row-hint', text: hint || '' }), slot,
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
    post('composer.commandsWanted');
    const filter = h('input', { cls: 'cmp-filter', attrs: { type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-autocomplete': 'list', 'aria-label': t('menu.filter'), placeholder: t('menu.filter'), spellcheck: 'false', 'aria-controls': 'cmp-menu-list' } });
    const list = h('ul', { cls: 'cmp-list', attrs: { role: 'listbox', id: 'cmp-menu-list', 'aria-label': t('cmp.menu.aria') } });
    el.pop.replaceChildren(filter, list, h('div', { cls: 'cmp-version', text: menuVersion, attrs: menuVersionTitle ? { title: menuVersionTitle } : {} }));
    filter.value = initialFilter || '';
    const draw = () => {
      // Typed words pick a row, which Enter runs: it shows. A menu opened by its button shows none until the keys move (owner, 2026-12-25).
      el.pop.dataset.typed = String(initialFilter !== undefined || filter.value !== '');
      fillMenu();
      setActive(menuStart());
    };
    filter.addEventListener('input', draw);
    if (initialFilter === undefined) filter.focus();
    draw();
  }

  const menuFilter = () => el.pop.querySelector('.cmp-filter');
  const menuStart = () => (el.pop.dataset.typed === 'true' ? 0 : -1);

  function fillMenu() {
    still.drawn();
    el.pop.querySelector('.cmp-list').replaceChildren(...menuRows(menuFilter().value));
  }

  /** The host's rows or command names changed while the menu is open (it may have opened before they arrived): draw them, keeping the highlighted row. */
  function redrawMenu() {
    const id = activeId();
    fillMenu();
    keepActive(id, menuStart());
  }

  /** The rows of the menu for `filterText`: a filter that starts with `/` lists the session's commands only; the box typed `/` lists them below the menu. */
  function menuRows(filterText) {
    const out = [];
    const commandsOnly = filterText.startsWith('/');
    const typed = logic.isSlashStart(el.text.value);
    const q = filterText.replace(/^\//, '').trim();
    const ask = /^btw\s+(.+)$/i.exec(q);
    if (ask) out.push(row({ id: 'ask', iconName: 'comment', label: t('menu.btw.ask', { text: ask[1] }), run: () => runRow({ id: 'btw', local: '' }, ask[1]) }));
    for (const section of commandsOnly ? [] : menuSections) {
      const rows = section.rows.filter((r) => logic.matches(q, `${r.label} ${r.hint} ${r.id === 'btw' ? 'btw' : ''}`));
      if (!rows.length) continue;
      if (out.length) out.push(h('li', { cls: 'cmp-sep', attrs: { role: 'presentation' } }));
      out.push(h('li', { cls: 'cmp-section', text: section.label, attrs: { role: 'presentation' } }));
      for (const r of rows) {
        out.push(r.state === 'note' ? h('li', { cls: 'cmp-note-row', text: r.label, attrs: { role: 'presentation' } })
          : row({ id: r.id, iconName: r.icon, label: r.label, hint: r.hint, value: r.value, off: r.state === 'disabled', on: r.id === 'focus' ? focusView : r.switch ? switchState(r) : undefined, level: r.id === 'effort' ? levels().indexOf(shownEffort()) : undefined, onLevel: r.id === 'effort' ? chooseEffort : undefined, run: () => runRow(r) }));
      }
    }
    if (q || commandsOnly || typed) {
      const found = commands.filter((name) => logic.matches(q, name));
      if (out.length && found.length) out.push(h('li', { cls: 'cmp-sep', attrs: { role: 'presentation' } }));
      if (found.length) out.push(h('li', { cls: 'cmp-section', text: t('menu.slash'), attrs: { role: 'presentation' } }));
      else if (commandsOnly && !commands.length) out.push(h('li', { cls: 'cmp-note-row', text: t('menu.slash.loading'), attrs: { role: 'presentation' } }));
      for (const name of found) {
        const info = commandInfo.get(name);
        out.push(row({ id: `cmd-${name}`, iconName: 'terminal-cmd', label: `/${name}`, hint: info ? info.description : '', run: () => insertSlash(name) }));
        if (info && info.hint) out[out.length - 1].title = `${info.description} (${info.hint})`;
      }
    }
    if (!out.length) out.push(h('li', { cls: 'cmp-note-row', text: t('cmp.menu.empty'), attrs: { role: 'presentation' } }));
    return out;
  }

  /** The `/filter` typed to reach a row is not a message: it leaves the box when the row runs. */
  function dropTypedFilter() {
    if (!logic.isSlashStart(el.text.value)) return;
    el.text.value = '';
    renderAll();
    saveDraft();
  }

  function runRow(r, text) {
    if (r.local !== 'slash') dropTypedFilter();
    if (r.local === 'attach') post('composer.attach');
    else if (r.local === 'mention') {
      // The menu goes first: closing it later would throw away the file list the `@` asks for.
      closePop(true);
      const before = el.text.value.slice(0, el.text.selectionStart);
      insertAtCaret(before && !/\s$/.test(before) ? ' @' : '@');
      return;
    }
    else if (r.local === 'shell') {
      // Only a click of the user puts the box in Shell state; nothing sends it.
      if (!isShell()) el.text.value = `!${el.text.value}`;
      closePop(true);
      onInput();
      return;
    }
    else if (r.local === 'bookmarks') {
      // The header's own button opens the pane; a pane that is open already takes the focus instead.
      const button = byId('bookmark');
      if (button && button.getAttribute('aria-pressed') !== 'true') button.click();
      else if (byId('pane')) {
        closePop(false);
        const target = byId('pane').querySelector('button, input, [tabindex]');
        if (target) target.focus();
        return;
      }
    } else if (r.local === 'focus') {
      closePop(true);
      toggleFocusView();
      return;
    } else if (r.local === 'slash') {
      // The list of commands, in the menu's own filter: the draft in the box stays.
      const filter = el.pop.querySelector('.cmp-filter');
      filter.value = '/';
      filter.focus();
      filter.dispatchEvent(new Event('input'));
      return;
    } else if (r.local === 'model' || r.local === 'effort') {
      openPicker(r.local);
      return;
    } else if (r.local === 'drift') {
      showDrift();
      return;
    } else post('composer.command', text ? { id: r.id, text } : { id: r.id });
    closePop(true);
  }

  /** The model picker, with the keys in its list (also when the box opened it) and, for Effort, the slider highlighted. */
  function openPicker(row) {
    openModelMenu('');
    const list = el.pop.querySelector('.cmp-list');
    list.tabIndex = -1;
    list.focus({ preventScroll: true });
    const at = row === 'effort' ? options().findIndex((n) => n.id === 'cmp-opt-effort') : -1;
    setActive(at >= 0 ? at : active);
  }

  function toggleFocusView() {
    setFocusView(!focusView);
    post('composer.focusView', { on: focusView });
    notice(t(focusView ? 'cmp.note.focus.on' : 'cmp.note.focus.off'), 'info');
  }

  function setFocusView(on) {
    focusView = on;
    remember({ focusView });
    applyFocus();
  }

  /** Focus view (FC-TRN-10): the transcript collapses its tool calls and thoughts. The page attribute is what a transcript that starts later reads. */
  function applyFocus() {
    document.body.dataset.focus = String(focusView);
    if (window.familiarTranscript && window.familiarTranscript.setFocus) window.familiarTranscript.setFocus(focusView);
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

  /** The chosen command in the box; a draft that is there stays, as the command's argument. */
  function insertSlash(name) {
    const draft = logic.isSlashStart(el.text.value) ? '' : el.text.value;
    el.text.value = `/${name} ${draft}`;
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

  /** The codicon of each permission mode. */
  const MODE_ICONS = Object.freeze({ default: 'question', acceptEdits: 'edit', plan: 'checklist', auto: 'play', bypassPermissions: 'shield-off' });
  const BYPASS = 'bypassPermissions';

  /** Why no mode of this session can be changed now, or '': it is open elsewhere, or it does not run (a chat not started yet does not either). */
  function modesOff() {
    if (session.readOnly) return t('cmp.readonly', { client: session.holder || t('cmp.readonly.unknown') });
    return session.live ? '' : t('cmp.mode.off');
  }

  /** Why `mode` cannot be picked now, or ''. Where the host reads the screen (`modeAny`) every mode the session has can be picked; else only the next one. */
  function modeBlocked(mode) {
    if (mode === session.mode) return '';
    if (!session.modes.includes(mode)) return t('cmp.mode.bypass.off');
    const off = modesOff();
    if (off) return off;
    if (session.waiting === true) return t('cmp.mode.waiting');
    if (session.modeAny) return '';
    if (session.modePending) return t('mode.locked');
    if (!session.mode) return t('cmp.mode.unknown');
    return mode === session.modeNext ? '' : t('cmp.mode.step');
  }

  /** The one muted line of a mode: why it is off, else what it does (in a session with Bypass, plan mode no longer holds the tools back, and says so). */
  function modeLine(mode, blocked) {
    if (blocked) return blocked;
    return t(mode === 'plan' && session.modes.includes(BYPASS) ? 'mode.plan.hint.bypass' : `mode.${mode}.hint`);
  }

  /** A row of the mode menu: the mode's icon, its name over one line, and a check at the right for the current one. */
  function modeRow(mode) {
    const current = mode === session.mode;
    const blocked = modeBlocked(mode);
    const node = h('li', { cls: 'cmp-row cmp-mode-row', attrs: { role: 'option', id: `cmp-opt-mode-${mode}`, 'aria-selected': 'false', 'aria-checked': String(current), 'aria-disabled': String(Boolean(blocked)), tabindex: '-1' } }, [
      icon(MODE_ICONS[mode]), h('span', { cls: 'cmp-mode-title', text: t(`mode.${mode}`) }), h('span', { cls: 'cmp-mode-line', text: modeLine(mode, blocked) }),
      current ? icon('check') : h('span'),
    ]);
    if (mode === BYPASS) node.dataset.tone = 'danger';
    if (current) node.dataset.current = 'true';
    node.run = blocked ? undefined : () => (current ? closePop(true) : stepMode(mode));
    node.addEventListener('click', () => node.run && node.run());
    return node;
  }

  /** Every mode in the menu's order: the session's, then Bypass, always last; where the session does not have it, its row says why not. */
  const allModes = () => [...session.modes.filter((mode) => mode !== BYPASS), BYPASS];
  const modeRows = () => allModes().map(modeRow);

  /** The modes in which the user expects to be asked: there, and only there, a hook of their own that answers is worth a line. */
  const ASKING = ['default', 'acceptEdits', 'auto'];

  /** The mode menu, above its footer button. `keep` redraws in place and keeps the highlighted row. */
  function openModeMenu(keep) {
    const before = keep ? activeId() : undefined;
    openPop('mode', true);
    const note = session.hookAnswers && ASKING.includes(session.mode) ? h('p', { cls: 'cmp-mode-note', text: t('cmp.mode.hook'), attrs: { id: 'cmp-mode-note' } }) : undefined;
    const list = h('ul', { cls: 'cmp-list', attrs: { role: 'listbox', 'aria-label': t('cmp.mode.menu.aria'), ...(note ? { 'aria-describedby': note.id } : {}) } });
    list.append(...modeRows());
    el.pop.replaceChildren(list, ...(note ? [note] : []));
    // The menu opens with what is known; the host then reads the screen and corrects it.
    if (!keep) post('composer.modeOpen');
    placeAbove(el.mode);
    focusList(list);
    const at = allModes().indexOf(session.mode);
    keepActive(before, at >= 0 ? at : firstShown());
  }

  /** A change of the permission mode. The page only names the mode: where a question is due (Bypass) the extension asks it. */
  function stepMode(mode) {
    post('composer.mode', { mode });
    closePop(true);
  }

  /** `{description} · {price}`, the hint line of a model row. */
  const modelHint = (description, price) => (description && price ? t('cmp.model.row', { description, price }) : description || price || '');

  /** The family whose versions hold the current model, or undefined (no catalogue yet, or a model the catalogue does not list). */
  const currentFamily = () => (catalogue ? catalogue.families.find((f) => f.versions.some((v) => v.key === session.modelKey)) : undefined);

  /**
   * A two-line row of the model picker: the title (an optional tag, and on the current row the model the session runs, small and muted), the
   * description and price below it, and the check mark of the current one at the right, centred on both lines. The check alone marks it.
   */
  function modelRow({ id, title, tag, hint, now, checked, run, left }) {
    const head = h('span', { cls: 'cmp-model-title' }, [
      h('span', { cls: 'cmp-model-name', text: title }), ...(tag ? [h('span', { cls: 'cmp-model-tag', text: tag })] : []), ...(now ? [h('span', { cls: 'cmp-model-now', text: now })] : []),
    ]);
    const node = h('li', { cls: 'cmp-row cmp-model-row', attrs: { role: 'option', id: `cmp-opt-${id}`, 'aria-selected': 'false', 'aria-checked': String(Boolean(checked)), tabindex: '-1' } }, [
      head, h('span', { cls: 'cmp-model-hint', text: hint || '' }), checked ? icon('check') : h('span'),
    ]);
    if (checked) node.dataset.current = 'true';
    node.addEventListener('click', run);
    node.run = run;
    node.left = left;
    return node;
  }

  /** A control row below the model list (the effort slider, the Ultracode switch): the label at the left, the control at the right. */
  function controlRow({ id, label, control, run, left, right }) {
    const node = h('li', { cls: 'cmp-row cmp-control-row', attrs: { role: 'option', id: `cmp-opt-${id}`, 'aria-selected': 'false', tabindex: '-1' } }, [h('span', { cls: 'cmp-model-name', text: label }), control]);
    node.addEventListener('click', () => run && run());
    node.run = run;
    node.left = left;
    node.right = right;
    return node;
  }

  function effortRow() {
    const all = levels();
    if (all.length < 2) return undefined;
    const level = shownEffort();
    const at = all.indexOf(level);
    const label = level ? t('cmp.effort.row', { level: effortText(level) }) : t('cmp.effort');
    const step = (by) => () => chooseEffort(Math.max(0, Math.min(all.length - 1, (at < 0 ? Math.floor(all.length / 2) : at) + by)));
    const node = controlRow({ id: 'effort', label, control: slider(Math.max(at, 0), chooseEffort), left: step(-1), right: step(1) });
    node.setAttribute('aria-label', t('cmp.effort.slider') + (level ? `: ${effortText(level)}` : ''));
    if (at < 0) node.querySelector('.cmp-slider').dataset.unknown = 'true';
    return node;
  }

  function ultracodeRow() {
    if (toggles && toggles.ultracode === false) return undefined;
    const on = typeof chosen.ultracode === 'boolean' ? chosen.ultracode : typeof session.ultracode === 'boolean' ? session.ultracode : null;
    const toggle = () => {
      chosen = { ...chosen, ultracode: on !== true };
      holdPending();
      post('composer.ultracode', { on: on !== true });
      active = options().findIndex((n) => n.id === 'cmp-opt-ultracode');
      redrawPop();
    };
    const node = controlRow({ id: 'ultracode', label: t('cmp.ultracode'), control: h('span', { cls: 'cmp-switch', attrs: { 'data-on': on === null ? 'unknown' : String(on), 'aria-hidden': 'true' } }), run: toggle });
    node.setAttribute('role', 'option');
    node.setAttribute('aria-checked', on === null ? 'mixed' : String(on));
    node.title = t('menu.workflows.hint');
    return node;
  }

  const pickModel = (key) => {
    post('composer.model', { model: key });
    closePop(true);
  };

  /** The family whose versions step 2 shows, or undefined: step 1. */
  const familyOf = (step) => (catalogue ? catalogue.families.find((f) => f.id === step) : undefined);

  /** The rows of the picker's current step. */
  function modelRows() {
    const list = h('ul', {});
    const family = familyOf(modelStep);
    if (family) versionRows(list, family);
    else familyRows(list);
    return list.children;
  }

  /** Step 1: the Default row and the families (the current one checked); a model the catalogue does not list is the first row, checked, under its own id. */
  function familyRows(list) {
    list.append(h('li', { cls: 'cmp-section', text: t('cmp.model.list'), attrs: { role: 'presentation' } }));
    // A model the CLI does not offer (this CLI, or the seed catalogue) is the first row, checked, under its own id: never blank, never another model's name.
    if (session.modelRaw && !session.modelKey) list.append(modelRow({ id: 'model-current', title: session.modelRaw, hint: catalogue && catalogue.source === 'cli' ? t('cmp.model.gone') : t('cmp.model.unknown'), checked: true, run: () => closePop(true) }));
    if (catalogue) {
      const d = catalogue.default;
      list.append(modelRow({ id: 'model-default', title: d.title || t('cmp.model.default'), hint: modelHint(d.description || t('cmp.model.default.desc', { name: d.name }), d.price), run: () => pickModel(d.key) }));
      const mine = currentFamily();
      for (const f of catalogue.families) list.append(modelRow({ id: `model-${f.id}`, title: f.name, hint: modelHint(f.description, f.price), checked: f === mine, now: f === mine && session.model ? t('cmp.model.now', { name: session.model }) : '', run: () => openModelMenu(f.id) }));
      // A model that is no family's version (a plan alias, an id that does not parse) is a row of its own with the CLI's words: never hidden.
      for (const o of catalogue.other || []) list.append(modelRow({ id: `model-${o.key}`, title: o.name, hint: o.description, checked: o.key === session.modelKey, run: () => pickModel(o.key) }));
    }
    const effort = effortRow();
    const ultra = ultracodeRow();
    if (effort || ultra) list.append(h('li', { cls: 'cmp-sep', attrs: { role: 'presentation' } }), ...[effort, ultra].filter(Boolean));
  }

  /** Step 2: a back arrow and the family's name, then its versions (the newest tagged Latest), the current one checked. */
  function versionRows(list, family) {
    const back = h('button', { cls: 'cmp-back', attrs: { type: 'button', 'aria-label': t('cmp.model.back'), tabindex: '-1' } }, [icon('chevron-right')]);
    back.addEventListener('click', () => openModelMenu(''));
    list.append(h('li', { cls: 'cmp-model-head', attrs: { role: 'presentation' } }, [back, h('span', { cls: 'cmp-model-family', text: family.name })]));
    for (const v of family.versions) {
      list.append(modelRow({ id: `model-${v.key}`, title: v.name, tag: v.latest ? t('cmp.model.latest') : '', hint: modelHint(v.description, v.price), checked: v.key === session.modelKey, run: () => pickModel(v.key), left: () => openModelMenu('') }));
    }
  }

  /**
   * The model picker (FC-CMP-04), two steps in one surface: the families, then the versions of the one chosen. `keep` redraws in place (the session
   * changed, or a level was chosen) and keeps the highlighted row. The menu is built when it opens, not with the page.
   */
  function openModelMenu(step, keep) {
    modelStep = familyOf(step) ? step : '';
    const before = keep ? activeId() : undefined;
    openPop('model', true);
    const list = h('ul', { cls: 'cmp-list cmp-model-list', attrs: { role: 'listbox', 'aria-label': t('cmp.model.menu.aria') } });
    list.append(...modelRows());
    el.pop.replaceChildren(list);
    focusList(list);
    const checked = options().findIndex((n) => n.getAttribute('aria-checked') === 'true' && n.className.includes('cmp-model-row'));
    keepActive(before, checked >= 0 ? checked : firstShown());
  }

  /**
   * The context popover: the share in use and the figures beside Compact now, the bar, one line that says what the button does or why it cannot, and the
   * auto-compact window (the size in effect, where it comes from, Auto and the common sizes, a size of the user's own). A session update draws it again: the
   * control that had the focus keeps it (the typed size and the caret too); a first open focuses Compact now, or the window choice for `/autocompact`.
   */
  function openCtxMenu(focusOn) {
    const fresh = popKind !== 'ctx';
    if (fresh) {
      winSave = null;
      autoSave = null;
      winDraft = { text: '', error: '', touched: false };
    }
    const focused = !fresh && el.pop.contains(document.activeElement) ? document.activeElement : undefined;
    const caret = focused && typeof focused.selectionStart === 'number' ? [focused.selectionStart, focused.selectionEnd] : undefined;
    const keyOf = new Map();
    const keyed = (key, node) => { keyOf.set(key, node); node.ctxKey = key; return node; };
    openPop('ctx', true);
    const compact = compactParts(keyed);
    el.pop.replaceChildren(...compact.parts, ...windowParts(keyed));
    // Filled after the region is in the page, so a screen reader announces the change.
    const status = el.pop.querySelector('.cmp-win-status');
    if (status) status.textContent = windowStatus();
    const autoStatus = el.pop.querySelector('.cmp-auto-status');
    if (autoStatus) autoStatus.textContent = autoSave ? (autoSave.pending ? t('cmp.win.saving') : autoSave.error) : '';
    const key = focused ? focused.ctxKey : fresh ? (focusOn === 'window' ? 'win-current' : 'compact') : undefined;
    // A switch that is no longer offered after its click (a file above now decides) hands the focus to Compact now, never to the page.
    const target = keyOf.get(key) || (key === 'win-current' ? keyOf.get('win-field') : key === 'auto-toggle' ? keyOf.get('compact') : undefined);
    if (!target) return;
    target.focus();
    if (caret && typeof target.setSelectionRange === 'function') target.setSelectionRange(caret[0], caret[1]);
  }

  /** Compact now in one of its states: `ready`, `after` (a turn runs: it waits in the queue), `queued`, `running`, `off` (with why). */
  function compactState() {
    if (logic.compactBlocked({ live: session.live, readOnly: session.readOnly })) return 'off';
    if (session.compacting) return 'running';
    if (session.compactQueued) return 'queued';
    return session.working ? 'after' : 'ready';
  }

  /** The busy ring of the status icon, small, for the button of a compaction that runs: the arc turns over its dim track (still under reduced motion). */
  function busyRing() {
    const svg = document.createElementNS(SVG, 'svg');
    for (const [name, value] of [['class', 'cmp-busy-ring'], ['width', '14'], ['height', '14'], ['viewBox', '0 0 17 17'], ['aria-hidden', 'true'], ['focusable', 'false']]) svg.setAttribute(name, value);
    const track = document.createElementNS(SVG, 'circle');
    for (const [name, value] of [['class', 'cmp-busy-track'], ['cx', '8.5'], ['cy', '8.5'], ['r', '7.5'], ['fill', 'none']]) track.setAttribute(name, value);
    const arc = document.createElementNS(SVG, 'path');
    for (const [name, value] of [['class', 'cmp-busy-arc'], ['d', logic.busyArc()], ['fill', 'none']]) arc.setAttribute(name, value);
    svg.append(track, arc);
    return svg;
  }

  function compactParts(keyed) {
    const state = compactState();
    const percent = session.tokens ? logic.percentUsed(session.tokens.used, session.tokens.limit) : undefined;
    const label = h('span', { text: t(state === 'running' ? 'cmp.ctx.compacting.short' : state === 'queued' ? 'cmp.ctx.compact.queuedLabel' : 'cmp.ctx.compactNow') });
    const off = state === 'off' || state === 'running' || state === 'queued';
    const button = keyed('compact', h('button', { cls: 'cmp-pop-button cmp-compact-button', attrs: { type: 'button', 'data-state': state, 'aria-disabled': String(off), 'aria-describedby': 'cmp-compact-hint' } },
      [state === 'running' ? busyRing() : icon('cv-compress'), label]));
    if (state === 'running') button.setAttribute('aria-busy', 'true');
    // Never disabled by a running turn: the host queues `/compact` as a visible item that runs when the turn ends (owner rule, 2026-12-22).
    button.addEventListener('click', () => {
      if (off) return;
      post('composer.compact');
      closePop(true);
    });
    const holder = session.holder || t('cmp.readonly.unknown');
    const why = state === 'off' ? (session.readOnly ? t('cmp.ctx.compact.held', { client: holder }) : t('cmp.ctx.compact.noLive')) : t(`cmp.ctx.compact.${state}`);
    const hint = h('p', { cls: 'cmp-compact-hint', text: why, attrs: { id: 'cmp-compact-hint' } });
    hint.dataset.state = state;
    const figures = percent === undefined
      ? h('div', { cls: 'cmp-ctx-figures' }, [h('div', { text: t('cmp.ctx.unknown') })])
      : h('div', { cls: 'cmp-ctx-figures' }, [h('div', { text: scaleText(percent) }), h('div', { cls: 'cmp-row-hint', text: tokensText() })]);
    const parts = [h('div', { cls: 'cmp-ctx-head' }, [figures, button])];
    if (percent !== undefined) {
      const fill = h('div', { cls: 'cmp-bar-fill' });
      fill.style.width = `${percent}%`;
      parts.push(h('div', { cls: 'cmp-bar' }, [fill]));
      const note = logic.contextNote(percent);
      if (note) parts.push(h('p', { cls: 'cmp-pop-reason', text: t(note) }));
    }
    parts.push(hint);
    return { parts };
  }

  /** What 100 % of the ring is right now, with the share: the auto-compact window or the model's context (the host says which, compact-switch.js). */
  function scaleText(percent) {
    const auto = session.autoCompact;
    return auto ? t(`cmp.ctx.scale.${auto.scale}`, { pct: percent, size: logic.formatCount(session.tokens.limit) }) : t('cmp.ctx.aria', { pct: percent });
  }

  /** The tokens used of the limit, and where the CLI compacts when the host could tell it from the documentation. */
  function tokensText() {
    const auto = session.autoCompact;
    const figures = { used: logic.formatCount(session.tokens.used), limit: logic.formatCount(session.tokens.limit) };
    if (!auto) return t(windowNumber() ? 'cmp.ctx.figures.window' : 'cmp.ctx.figures', figures);
    return Number.isInteger(auto.at) ? t('cmp.ctx.figures.at', { ...figures, at: logic.formatCount(auto.at) }) : t('cmp.ctx.figures', figures);
  }

  /**
   * The auto-compact switch in one line: on, or off and what turns it off. Turn On (or, quietly, Turn Off) only where a write of the user settings decides
   * it; a variable, managed settings or a project file is named instead. Nothing is written until the click.
   */
  function autoParts(keyed) {
    const auto = session.autoCompact;
    if (!auto) return [];
    const from = auto.source === 'env' ? auto.name || '' : t(`cmp.auto.from.${auto.source}`);
    const row = [h('p', { cls: 'cmp-ttl-note cmp-auto-state', text: auto.on ? t('cmp.auto.on') : t('cmp.auto.off', { from }), attrs: { id: 'cmp-auto-state' } })];
    if (auto.canToggle) {
      const pending = Boolean(autoSave && autoSave.pending);
      const toggle = keyed('auto-toggle', h('button', {
        cls: auto.on ? 'cmp-auto-toggle cmp-auto-quiet' : 'cmp-pop-button cmp-auto-toggle', text: t(auto.on ? 'cmp.auto.turnOff' : 'cmp.auto.turnOn'),
        attrs: { type: 'button', 'aria-describedby': 'cmp-auto-state', 'aria-disabled': String(pending) },
      }));
      toggle.addEventListener('click', () => turnAutoCompact(!auto.on));
      row.push(toggle);
    }
    const status = h('p', { cls: 'cmp-ttl-status cmp-auto-status', attrs: { role: 'status' } });
    if (autoSave && autoSave.error) status.dataset.tone = 'error';
    return [h('div', { cls: 'cmp-auto-row' }, row), status];
  }

  /** Ask the host to write the switch; one ask at a time. */
  function turnAutoCompact(on) {
    if (autoSave && autoSave.pending) return;
    autoSave = { on, pending: true };
    post('composer.autoCompact', { on });
    openCtxMenu();
  }

  /** The answer to the open popover's own switch: a failure is said here (the note under the box that said it first is taken down); success shows in the next session read. */
  function showAutoResult(msg) {
    if (popKind !== 'ctx' || !autoSave || !autoSave.pending || msg.on !== autoSave.on) return;
    autoSave = msg.ok === true ? null : { on: msg.on, error: String(msg.text) };
    if (msg.ok !== true) notice('', 'info');
    refreshPop();
  }

  /** True when the limit of the figures is a window of a known size (the ring reads "how close to compacting"). */
  const windowNumber = () => Boolean(session.compactWindow && Number.isInteger(session.compactWindow.value));
  /** A window for the eye: `Auto` or `400k`. */
  const windowWord = (value) => (Number.isInteger(value) ? logic.formatCount(value) : t('cmp.win.auto'));
  /** A size as the command writes it (`auto`, `400k`), for a size the settings hold: the button it matches is the current one. */
  const sizeKey = (text) => {
    const parsed = typeof text === 'string' ? logic.parseWindowSize(text) : { ok: false };
    return parsed.ok ? logic.windowArg(parsed.value) : null;
  };

  /** The size the user settings hold for this model (or for every model), `auto` when nothing is saved and nothing else decides; after a save, the saved one. */
  function chosenWindow(win) {
    if (winSave && winSave.ok) return winSave.size;
    return sizeKey(win.saved) || sizeKey(win.all) || (win.source === 'default' ? 'auto' : null);
  }

  /** The window part of the context popover. */
  function windowParts(keyed) {
    const win = session.compactWindow;
    // While the CLI does not compact by itself the window decides nothing: it is still offered (it applies once auto-compact is on) but not shown as in effect.
    const off = Boolean(session.autoCompact && !session.autoCompact.on);
    const now = off ? t('cmp.win.off') : win ? t('cmp.win.now', { size: windowWord(win.value), from: t(`cmp.win.from.${win.source}`) }) : t('cmp.win.unknown');
    const parts = [h('div', { cls: 'cmp-win-rule', attrs: { 'aria-hidden': 'true' } }),
      h('div', { cls: 'cmp-ttl-head' }, [h('p', { cls: 'cmp-ttl-title', text: t('cmp.win.title'), attrs: { id: 'cmp-win-title' } }), h('p', { cls: 'cmp-ttl-now', text: now })]),
      ...autoParts(keyed), h('p', { cls: 'cmp-ttl-note', text: t('cmp.win.hint') })];
    if (!win || !win.writable) {
      if (win) parts.push(h('p', { cls: 'cmp-ttl-note', text: t('cmp.win.noModel') }));
      return parts;
    }
    const pending = Boolean(winSave && winSave.pending);
    const chosen = chosenWindow(win);
    const group = h('div', { cls: 'cmp-win-choices', attrs: { role: 'group', 'aria-labelledby': 'cmp-win-title', 'aria-busy': String(pending) } });
    if (off) group.dataset.off = 'true';
    for (const size of WINDOW_PRESETS) {
      const current = size === chosen;
      const word = size === 'auto' ? t('cmp.win.auto') : windowWord(logic.parseWindowSize(size).value);
      const node = h('button', { cls: 'cmp-win-option', attrs: { type: 'button', 'aria-pressed': String(current), 'aria-disabled': String(pending) } }, current ? [icon('check'), h('span', { text: word })] : [h('span', { text: word })]);
      if (current) node.dataset.current = 'true';
      node.addEventListener('click', () => chooseWindow(size));
      group.append(current ? keyed('win-current', node) : keyed(`win-${size}`, node));
    }
    parts.push(group);
    // A saved size that is not one of the buttons shows in the field, so the user sees it and can change it.
    if (!winDraft.touched && chosen && !WINDOW_PRESETS.includes(chosen)) winDraft = { ...winDraft, text: chosen };
    const field = keyed('win-field', h('input', { cls: 'cmp-win-field', attrs: { type: 'text', inputmode: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: t('cmp.win.custom.placeholder'), 'aria-label': t('cmp.win.custom.aria'), 'aria-invalid': String(Boolean(winDraft.error)), 'aria-describedby': 'cmp-win-error' } }));
    field.value = winDraft.text;
    field.addEventListener('input', () => {
      winDraft = { text: field.value, error: '', touched: true };
      field.setAttribute('aria-invalid', 'false');
      const error = el.pop.querySelector('.cmp-win-error');
      if (error) error.textContent = '';
    });
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      chooseWindow(field.value);
    });
    const save = keyed('win-save', h('button', { cls: 'cmp-pop-button cmp-win-save', text: t('cmp.win.save'), attrs: { type: 'button', 'aria-disabled': String(pending) } }));
    save.addEventListener('click', () => chooseWindow(field.value));
    if (chosen && !WINDOW_PRESETS.includes(chosen)) field.dataset.current = 'true';
    if (off) field.dataset.off = 'true';
    parts.push(h('div', { cls: 'cmp-win-custom' }, [h('span', { cls: 'cmp-win-custom-label', text: t('cmp.win.custom'), attrs: { 'aria-hidden': 'true' } }), field, save]),
      h('p', { cls: 'cmp-win-error', text: winDraft.error, attrs: { id: 'cmp-win-error' } }));
    if (win.override) parts.push(h('p', { cls: 'cmp-ttl-note cmp-win-over', text: t(`cmp.win.over.${win.override}`, { size: windowWord(win.value) }) }));
    parts.push(h('p', { cls: 'cmp-ttl-note', text: t('cmp.win.scope', { model: session.model || win.model }) }));
    const status = h('p', { cls: 'cmp-ttl-status cmp-win-status', attrs: { role: 'status' } });
    if (winSave && !winSave.pending) status.dataset.tone = winSave.error ? 'error' : 'info';
    parts.push(status);
    // The CLI reads per-model settings when a session starts (settings.md, "When edits take effect"): a live session takes the size from its own command.
    if (winSave && winSave.ok && !winSave.apply && session.live && !session.readOnly && !win.override && !off) {
      const apply = keyed('win-apply', h('button', { cls: 'link-button cmp-win-apply', text: t('cmp.win.apply', { size: winSave.size }), attrs: { type: 'button' } }));
      apply.addEventListener('click', () => chooseWindow(winSave.size, true));
      parts.push(h('p', { cls: 'cmp-ttl-note', text: t('cmp.win.live') }), apply);
    }
    return parts;
  }

  /** What the status line says about the last window choice. */
  function windowStatus() {
    if (!winSave) return '';
    if (winSave.pending) return t('cmp.win.saving');
    if (winSave.error) return winSave.error;
    return t(winSave.apply ? 'cmp.win.applied' : 'cmp.win.saved', { size: winSave.size });
  }

  /** Check the size here first (the host checks again), then the host saves it in the user settings and answers; `apply` also runs `/autocompact` in the session. */
  function chooseWindow(text, apply = false) {
    if (winSave && winSave.pending) return;
    const parsed = logic.parseWindowSize(text);
    if (!parsed.ok) {
      winDraft = { text: String(text), error: t(`cmp.win.bad.${parsed.reason}`), touched: true };
      openCtxMenu();
      return;
    }
    const size = logic.windowArg(parsed.value);
    winDraft = { ...winDraft, error: '' };
    winSave = { size, pending: true, apply };
    post('composer.compactWindow', apply ? { size, apply: true } : { size });
    openCtxMenu();
  }

  /** The answer to the open popover's own window choice. A failure is said here, so the note under the box that said it first is taken down. */
  function showWindowResult(msg) {
    if (popKind !== 'ctx' || !winSave || !winSave.pending || msg.size !== winSave.size) return;
    winSave = { size: msg.size, ok: msg.ok === true, apply: winSave.apply, error: msg.ok === true ? '' : String(msg.text) };
    if (!winSave.ok) notice('', 'info');
    refreshPop();
  }

  /** The cache lifetime popover: the lifetime now, one control with the two the CLI accepts and what each costs, and the scope; read-only when the choice is not offered. */
  function openTtlMenu() {
    const redraw = popKind === 'ttl';
    if (!redraw) ttlSave = null;
    openPop('ttl', true);
    const live = session.clock.ttl;
    const head = h('div', { cls: 'cmp-ttl-head' }, [h('p', { cls: 'cmp-ttl-title', text: t('cmp.ttl.title') }),
      h('p', { cls: 'cmp-ttl-now', text: live ? t('cmp.ttl.now', { ttl: t(`cmp.ttl.${live}`) }) : t('cmp.ttl.unknown') })]);
    if (!session.ttlSupported || session.ttlLocked) {
      el.pop.replaceChildren(head, ttlNote(t(session.ttlSupported ? 'cmp.ttl.locked' : 'cmp.ttl.unsupported')));
      placeAbove(el.clock);
      return;
    }
    const chosenTtl = ttlSave && ttlSave.ok ? ttlSave.ttl : session.ttlSetting;
    const list = h('ul', { cls: 'cmp-list cmp-ttl-choices', attrs: { role: 'listbox', 'aria-label': t('cmp.ttl.title'), 'aria-orientation': 'horizontal', 'aria-busy': String(Boolean(ttlSave && ttlSave.pending)) } });
    for (const ttl of TTLS) list.append(ttlOption(ttl, ttl === chosenTtl));
    const keep = redraw && active < TTLS.length ? active : TTLS.indexOf(chosenTtl);
    const parts = [head, list];
    if (!chosenTtl) parts.push(ttlNote(t('cmp.ttl.default')));
    parts.push(ttlNote(t('cmp.ttl.scope')));
    const status = h('p', { cls: 'cmp-ttl-status', attrs: { role: 'status' } });
    if (ttlSave) status.dataset.tone = ttlSave.error ? 'error' : 'info';
    parts.push(status);
    el.pop.replaceChildren(...parts);
    // Filled after the region is in the page, so a screen reader announces the change.
    status.textContent = !ttlSave ? '' : ttlSave.pending ? t('cmp.ttl.saving') : ttlSave.error || t('cmp.ttl.saved');
    placeAbove(el.clock);
    focusList(list);
    setActive(keep);
  }

  const ttlNote = (text) => h('p', { cls: 'cmp-ttl-note', text });

  function ttlOption(ttl, current) {
    const name = h('span', { text: t(`cmp.ttl.${ttl}`) });
    const label = h('span', { cls: 'cmp-ttl-label' }, current ? [icon('check'), name] : [name]);
    if (current) label.append(h('span', { cls: 'cmp-sr', text: ` ${t('cmp.ttl.current')}` }));
    const node = h('li', { cls: 'cmp-ttl-option', attrs: { role: 'option', id: `cmp-opt-ttl-${ttl}`, 'aria-selected': 'false' } }, [label, h('span', { cls: 'cmp-ttl-hint', text: t(`cmp.ttl.${ttl}.hint`) })]);
    if (current) node.dataset.current = 'true';
    node.run = () => chooseTtl(ttl);
    node.addEventListener('click', node.run);
    return node;
  }

  /**
   * The popover sits above its footer button, inside the composer: its right edge on the button's where the button is in the right half,
   * else its left edge on the button's; the footer's right end when the button is folded away.
   */
  function placeAbove(anchor) {
    const host = el.pop.offsetParent;
    if (!host) return;
    // Inside the host's border, which `left` counts from.
    const start = host.getBoundingClientRect().left + host.clientLeft;
    const room = host.clientWidth;
    const at = anchor.getBoundingClientRect();
    const width = el.pop.offsetWidth;
    let left = room - width;
    if (at.width) left = at.left + at.width / 2 > start + room / 2 ? at.right - start - width : at.left - start;
    el.pop.style.insetInline = 'auto';
    el.pop.style.margin = '0';
    el.pop.style.left = `${Math.max(0, Math.min(left, room - width))}px`;
  }

  /** The host writes the CLI setting and answers; the footer follows the transcript once the next request shows the new lifetime. */
  function chooseTtl(ttl) {
    if (ttlSave && ttlSave.pending) return;
    ttlSave = { ttl, pending: true };
    post('composer.cacheTtl', { ttl });
    openTtlMenu();
  }

  /** The answer to the open popover's own choice. A failure is said here, so the note under the box that said it first is taken down. */
  function showTtlResult(msg) {
    if (popKind !== 'ttl' || !ttlSave || !ttlSave.pending || msg.ttl !== ttlSave.ttl) return;
    ttlSave = { ttl: msg.ttl, ok: msg.ok === true, error: msg.ok === true ? '' : String(msg.text) };
    if (!ttlSave.ok) notice('', 'info');
    refreshPop();
  }

  function openMoreMenu() {
    openPop('more', true);
    const list = h('ul', { cls: 'cmp-list', attrs: { role: 'listbox', 'aria-label': t('cmp.more') } });
    const moved = (el.more.dataset.moved || '').split(' ').filter(Boolean);
    const entries = {
      clock: () => row({ id: 'more-clock', iconName: 'clock', label: el.clock.title, run: openTtlMenu }),
      model: () => row({ id: 'more-model', label: t('cmp.model'), value: [session.model, el['model-effort'].textContent].filter(Boolean).join(' '), run: () => openModelMenu('') }),
      ring: () => row({ id: 'more-ring', label: t('cmp.ctx.compact'), value: el.ring.title, run: openCtxMenu }),
      commands: () => row({ id: 'more-cmds', iconName: 'slash-box', label: t('cmp.cmds'), run: () => openMenu() }),
      tasks: () => row({ id: 'more-tasks', label: tasksAria(), run: () => { closePop(false); post('composer.command', { id: 'agents', text: 'tasks' }); } }),
      agents: () => row({ id: 'more-agents', label: agentsLabel(), run: () => { closePop(false); post('composer.command', { id: 'agents' }); } }),
      mode: () => row({ id: 'more-mode', iconName: 'shield', label: t('cmp.mode.menu.aria'), value: el['mode-name'].textContent, run: () => openModeMenu() }),
      // The popup belongs to the card script; its button is pressed for it.
      log: () => row({ id: 'more-log', iconName: 'pass', label: el.log.title, run: () => { closePop(false); el.log.click(); } }),
    };
    for (const name of moved) list.append(entries[name]());
    el.pop.replaceChildren(list);
    focusList(list);
    setActive(firstShown());
  }

  /** True for a text field of a popover's own (the window size), whose keys are typing. */
  const isPopField = (node) => Boolean(node) && typeof node.className === 'string' && node.className.split(' ').includes('cmp-win-field') && el.pop.contains(node);

  /** Keys inside a popover: arrows move, Enter (or Space off a text field) runs, Tab and Escape leave. */
  function popKey(event) {
    // A text field of the popover (the window size) keeps its keys; Escape and Tab still leave.
    if (isPopField(event.target) && event.key !== 'Escape' && event.key !== 'Tab') return;
    // Typing on a picker (not in a field of its own) means the person is writing: it closes, and the character goes to the box.
    if (PICKER_TYPING_CLOSES.includes(popKind) && event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      closePop(false);
      el.text.focus();
      return;
    }
    // The highlighted row shows once the person moves through the popover, never on open (owner, 2026-12-25).
    if (MOVE_KEYS.includes(event.key)) el.pop.dataset.keys = 'true';
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      arrowed = true;
      stepActive(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter' || (event.key === ' ' && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement))) {
      const node = options()[active];
      if (node && node.run) {
        event.preventDefault();
        node.run();
      }
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && popKind === 'model') {
      // The effort row moves its level, a version row goes back to the families, a family row opens its versions.
      const node = options()[active];
      const act = node && node[event.key === 'ArrowLeft' ? 'left' : 'right'];
      if (act) act();
      else if (event.key === 'ArrowLeft' && modelStep) openModelMenu('');
      else if (event.key === 'ArrowRight' && node && node.run && !modelStep && node.className.includes('cmp-model-row')) node.run();
      else return;
      event.preventDefault();
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && popKind === 'ttl') {
      event.preventDefault();
      arrowed = true;
      stepActive(event.key === 'ArrowRight' ? 1 : -1);
    } else if (event.key === 'Backspace' && popKind === 'model' && modelStep) {
      event.preventDefault();
      openModelMenu('');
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

  /** The file's glyph: the extension host exposes no file icon theme to a page, so the codicon of its kind (folder, picture, file). */
  function mentionIcon(item) {
    if (item.dir) return 'folder';
    return IMAGE_EXTENSION.test(item.path) ? 'file-media' : 'file';
  }

  /** The host's entries, each with its glyph, its name and its folder; `pending` while the folder is still being read (more will come). */
  function showMentions(items, pending) {
    if (!mentionState) return;
    const again = popKind === 'mention' && mentionState.answered;
    Object.assign(mentionState, { items, pending });
    // The answer to a new question is what was just typed: only the same question answered again waits for a pointer on its rows.
    if (again) refreshPop();
    else if (popKind !== 'mention' || !still.holds(() => false)) drawMentions();
  }

  function mentionRows() {
    const files = mentionState.items.filter((item) => isObject(item) && typeof item.path === 'string' && typeof item.name === 'string' && item.name);
    if (!files.length) return [h('li', { cls: 'cmp-note-row', text: t(mentionState.pending ? 'cmp.mention.reading' : 'cmp.mention.none'), attrs: { role: 'presentation' } })];
    return files.map((item, n) => {
      const node = row({ id: `m${n}`, iconName: mentionIcon(item), label: item.name, hint: typeof item.hint === 'string' ? item.hint : '', run: () => chooseMention(item) });
      node.dataset.path = item.path;
      return node;
    });
  }

  function drawMentions() {
    // A question not answered yet keeps the rows of the one before.
    if (!mentionState || !mentionState.items) return;
    // The same question answered again keeps the row the arrows were on.
    const held = popKind === 'mention' && mentionState.answered ? options()[active] : undefined;
    openPop('mention');
    el.pop.dataset.typed = 'true';
    mentionState.answered = true;
    const list = h('ul', { cls: 'cmp-list cmp-files', attrs: { role: 'listbox', 'aria-label': t('cmp.mention.aria') } });
    list.append(...mentionRows());
    el.pop.replaceChildren(list);
    setActive(held ? Math.max(0, options().findIndex((node) => node.dataset.path === held.dataset.path)) : 0);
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
    arrowed = false;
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

  /** Open the control of the page that `target` names (`command.open`). */
  function openControl(target) {
    if (target === 'model' || target === 'effort') openPicker(target);
    else if (target === 'focus') toggleFocusView();
    else if (target === 'context') openCtxMenu();
    else if (target === 'window') openCtxMenu('window');
    else if (target === 'mode') openModeMenu();
  }

  /** A command whose terminal screen the panel has its own control for: typed alone it opens that control. Returns true when it did. */
  function panelCommand(text) {
    const found = /^\/([a-z][a-z-]*)$/.exec(text.trim());
    if (!found || !(PANEL_COMMANDS.includes(found[1]) || HOST_COMMANDS.includes(found[1]))) return false;
    // A new chat that is still starting has nothing to export or to list yet: the host says so.
    const starting = session.draft === true && (found[1] === 'export' || found[1] === 'tasks');
    emptyBox();
    saveDraft();
    closePop(false);
    renderAll();
    if (starting) post('command.run', { name: found[1] });
    else if (found[1] === 'focus') toggleFocusView();
    else if (found[1] === 'export') post('composer.command', { id: 'export' });
    else if (found[1] === 'tasks') post('composer.command', { id: 'agents', text: 'tasks' });
    else if (HOST_COMMANDS.includes(found[1])) post('command.run', { name: found[1] });
    else openPicker(found[1]);
    return true;
  }

  /** Send, or queue while the agent works: the same message either way (the host decides from the session's state). */
  /** `now` (Ctrl or Cmd+Enter): the message goes to the CLI at once, as a held item's Send now does, instead of waiting for the end of the turn. */
  /** Empties the box once its text was used, and puts back the unsent draft that walking the sent messages had set aside. */
  function emptyBox() {
    const back = recall ? recall.reset() : null;
    el.text.value = back ? back.text : '';
    if (!back) return;
    replaceChips(back.chips);
    el.text.setSelectionRange(back.text.length, back.text.length);
  }

  function send({ now = false, queue = false } = {}) {
    const text = el.text.value;
    const shown = visibleChips();
    if (!shown.length && panelCommand(text)) return;
    // A waiting session is not written to (FC-SND-09): Enter does what the disabled Send does, and the draft stays in the box.
    // `/exit` and `/quit` only close this tab and write nothing, so they do not wait for a live session, a free one or the end of a wait: the page
    // may not have been told yet that the session is live (it starts not live), and the key must not depend on that race.
    const leaving = isLeaveCommand(text);
    // `/plan` alone while the session plans or waits opens the plan in its review tab and types nothing; otherwise it is the CLI's own command.
    if (text.trim() === '/plan' && !shown.length && (session.waiting === true || session.mode === 'plan')) {
      post('plan.review');
      emptyBox();
      renderAll();
      saveDraft();
      return true;
    }
    if ((!text.trim() && !shown.length) || (!leaving && (!canSend() || session.waiting === true))) return;
    if (shown.some((c) => c.gone)) {
      notice(t('cmp.note.chip.gone'), 'error');
      return;
    }
    if (pasting || shown.some((c) => !c.id)) {
      sendWhenNamed = { now, queue };
      return;
    }
    sendWhenNamed = false;
    const clientId = newClientId();
    const side = logic.slashParts(text.trim());
    const bubble = !(side && side.name === 'btw');
    if (bubble) {
      pending.set(clientId, text);
      // The box's own thumbnails go with the waiting bubble, so its [Image #N] tokens draw as chips with a picture before the transcript holds the files.
      const pics = {};
      for (const chip of shown) if (chip.token && thumbs.has(chipKey(chip))) pics[chip.token] = thumbs.get(chipKey(chip));
      for (const chip of shown) if (chip.token && !(chip.token in pics)) pics[chip.token] = '';
      const waiting = [clientId, 'sending', text];
      if (Object.keys(pics).length) waiting.push(pics);
      // While the session works (or messages are held) the host holds this one in its queue and draws it above the box: no bubble until it is sent.
      // A new session that is still starting is held whatever the key: there is nothing to write to yet.
      const holds = session.draft === true || (queue && (session.working || held.size > 0));
      if (!holds && window.familiarTranscript && window.familiarTranscript.setDelivery) window.familiarTranscript.setDelivery(...waiting);
      if (!holds) expectWork(text);
    }
    // The pictures go in the order of their tokens, then the other files; a chip whose token left the text is not sent and the host drops it.
    const order = logic.tokenNumbers(text);
    const pictures = [...new Set(order)].map((n) => shown.find((c) => c.token === n)).filter(Boolean);
    const sent = [...pictures, ...shown.filter((c) => !pictures.includes(c))];
    for (const chip of chips.filter((c) => !sent.includes(c))) {
      if (chip.id) post('composer.unattach', { id: chip.id });
      else if (chip.ref) cancelled.add(chip.ref);
    }
    const message = { text, clientId, attachments: sent.map((c) => c.id), ...contextKept(), ...(now ? { now: true } : {}), ...(queue ? { queue: true } : {}) };
    const files = sent.map((c) => ({ id: c.id, name: c.name }));
    if (files.length) sentFiles.set(clientId, new Set(message.attachments));
    const go = () => post('composer.send', message);
    const unkept = stored && bubble && holdsSecret([text, files]);
    // Stored before the host hears of it. A side question has no bubble and is asked again by hand.
    if (stored && bubble && !unkept) outbox.keep({ id: clientId, text, at: Date.now(), files }, go);
    else if (stored) outbox.follow(go);
    else go();
    chips = [];
    emptyBox();
    const kept = new Set(chips.map(chipKey));
    for (const name of [...thumbs.keys()]) if (!kept.has(name)) thumbs.delete(name);
    closePop(false);
    renderAll();
    saveDraft();
    el.text.focus();
    if (unkept) notice(t('cmp.note.outbox.secret'), 'info');
    return true;
  }

  /** Overlays that own Escape themselves: a dialog (history, side question), an approval card, the Bookmarks pane. */
  const OVERLAY = '[role="dialog"], .crd-card, #pane';
  /** An Esc that VS Code's keybinding forwards (`composer.escape`) this soon (ms) after the page saw one itself is that same press. */
  const SAME_PRESS_MS = 500;
  /** When the last idle Esc was pressed (Date.now()), so the next one is the CLI's double Esc; undefined when none is armed. */
  let escArmedAt;
  /** When the page itself last saw an Esc keydown. */
  let escSeenAt = -Infinity;
  /** The draft a double Esc cleared: Up in the empty box brings it back, as the CLI keeps it in its history. */
  let escDraft;

  /** A modal dialog of the page is shown (it owns Esc even when the focus is on the page's body). O(dialogs). */
  const modalShown = () => [...document.querySelectorAll('[aria-modal="true"]')].some((d) => !d.closest('[hidden]') && (!d.getClientRects || d.getClientRects().length > 0));
  const hasDraft = () => el.text.value.trim().length > 0 || visibleChips().length > 0;

  /** The double Esc on a draft: the box is cleared as one step of its own undo (Ctrl+Z brings it back), and Up brings it back too. */
  function clearDraft() {
    escDraft = el.text.value;
    el.text.focus();
    el.text.select();
    if (document.execCommand && document.execCommand('delete') && el.text.value === '') return;
    el.text.value = '';
    onInput();
  }

  /**
   * One Esc press from the box, the page, or VS Code's keybinding when the page has no focus (`event` undefined), one layer per press: an open
   * popover closes, a running turn stops (or the notice says why it cannot), and on an idle session a second press within DOUBLE_ESC_MS clears
   * the draft or, with an empty box, opens the /rewind view. Returns the action taken (`logic.escapeAction`). O(dialogs).
   */
  function escape(event) {
    const now = Date.now();
    const target = event && event.target;
    const action = logic.escapeAction({
      popOpen: Boolean(popKind), working: session.working, canStop: session.live && !session.readOnly, repeat: Boolean(event && event.repeat),
      composing: Boolean(event && event.isComposing), handled: Boolean(event && event.defaultPrevented),
      overlay: modalShown() || Boolean(target && target !== el.text && target.closest && target.closest(OVERLAY)),
      hasText: hasDraft(), sinceArmed: escArmedAt === undefined ? undefined : now - escArmedAt,
    });
    // A held key and an ignored press leave the armed press as it was; anything else starts again.
    if (action) escArmedAt = action === 'arm' ? now : undefined;
    if (!action || action === 'arm') return action;
    if (event) event.preventDefault();
    if (action === 'close') closePop(true, true);
    else if (action === 'stop') post('composer.stop');
    else if (action === 'cannotStop') notice(t('cmp.note.stop.off'), 'error');
    else if (action === 'clear') clearDraft();
    else post('command.run', { name: 'rewind' });
    return action;
  }

  /** Ctrl or Cmd+K toggles the Command menu from anywhere on the page; Esc anywhere on the page is `escape` (the box handles its own, FC-SND-05). */
  function onPageKey(event) {
    if (logic.isCommandChord(event)) {
      event.preventDefault();
      if (popKind === 'menu') closePop(true);
      else openMenu();
      return;
    }
    if (event.key === 'Escape' && event.target !== el.text) escape(event);
  }

  /** Every key the page sees, before any handler: an Esc is noted (for `composer.escape`), any other key ends an armed Esc, as in the CLI. */
  function onAnyKey(event) {
    if (event.key === 'Escape') escSeenAt = Date.now();
    else if (!MODIFIER_KEYS.includes(event.key)) escArmedAt = undefined;
  }

  /** Ctrl or Cmd+Enter: the typed text goes to the CLI at once; with an empty box the first held item does. */
  function sendNow() {
    if (el.text.value.trim() || chips.length) send({ now: true });
    else if (held.size) post('queue.sendNow', { id: held.values().next().value });
  }

  /** Text the panel puts into the box by itself never starts a shell command: one space goes before a leading exclamation mark (FC-SHL-06). */
  const plain = (text) => (text.trimStart().startsWith('!') ? ` ${text}` : text);

  const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'Meta'];

  /**
   * A picture token is one unit for the delete keys: Backspace, Delete and, with Ctrl or Alt, the word keys remove the whole `[Image #N]` when the
   * key reaches into it (the chip goes with it: it is only shown while its token is in the text). `execCommand('delete')` keeps the change one step
   * of the box's own undo. Returns true when it took the key.
   */
  function deleteToken(event) {
    if ((event.key !== 'Backspace' && event.key !== 'Delete') || event.isComposing || event.shiftKey || event.metaKey) return false;
    const range = logic.atomicRange(el.text.value, el.text.selectionStart, el.text.selectionEnd, event.key, event.ctrlKey || event.altKey);
    if (!range) return false;
    event.preventDefault();
    el.text.setSelectionRange(range.start, range.end);
    if (document.execCommand && document.execCommand('delete')) return true;
    const value = el.text.value;
    el.text.value = value.slice(0, range.start) + value.slice(range.end);
    el.text.setSelectionRange(range.start, range.start);
    onInput();
    return true;
  }

  /** A selection that covers part of a token takes in the whole token (after a mouse selection or Shift with the arrow keys). */
  function snapSelection() {
    const { selectionStart: start, selectionEnd: end } = el.text;
    if (start === end) return;
    const grown = logic.growOverTokens(el.text.value, start, end);
    if (grown.start !== start || grown.end !== end) el.text.setSelectionRange(grown.start, grown.end, el.text.selectionDirection);
  }

  /** Up in the empty box first brings back the draft a double Esc cleared (then Up walks the sent messages). Returns true when it took the key. */
  function restoreCleared(event) {
    if (event.key !== 'ArrowUp' || escDraft === undefined || el.text.value !== '' || event.isComposing || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;
    event.preventDefault();
    el.text.value = escDraft;
    escDraft = undefined;
    onInput();
    return true;
  }

  function onKeydown(event) {
    if (deleteToken(event)) return;
    const leave = leaveNext;
    if (!MODIFIER_KEYS.includes(event.key)) leaveNext = false;
    if (popKind && ['ArrowDown', 'ArrowUp', 'Escape'].includes(event.key)) {
      popKey(event);
      return;
    }
    if (restoreCleared(event)) return;
    // Up and Down walk through the messages this chat has sent (composer-recall.js); a popup that is open owns the arrows (handled above).
    if (recall && recall.key(event, { popup: Boolean(popKind) })) return;
    if (popKind === 'mention' || (popKind === 'menu' && logic.isSlashStart(el.text.value))) {
      if (event.key === 'Enter' || event.key === 'Tab') {
        const node = options()[active];
        // A command typed in full is sent by Enter, not completed or replaced by whichever menu row is highlighted: what the key does must not
        // depend on which rows the filter happens to match or on whether the session's command list has arrived (`/exit` closes the tab). Moving
        // the highlight with the arrow keys is the user choosing a row, and that choice stands.
        const typedInFull = event.key === 'Enter' && !arrowed && isCompleteCommand(el.text.value);
        if (node && node.run && !typedInFull) {
          event.preventDefault();
          node.run();
          return;
        }
      }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      // A held Enter sends once: the box may get the focus with the key already down (a card was just answered).
      if (event.repeat) return;
      if (event.ctrlKey || event.metaKey) sendNow();
      else send();
    } else if (event.key === 'Escape' && !session.working && isShell()) {
      // Esc leaves Shell state, as in the CLI; the command text stays.
      event.preventDefault();
      escArmedAt = undefined;
      el.text.value = el.text.value.replace(/^(\s*)!/, '$1');
      onInput();
    } else if (event.key === 'Escape') {
      const action = escape(event);
      if (action === 'arm') leaveNext = true;
      // While the turn runs a held or composing Esc does nothing else in the box either.
      else if (session.working) event.preventDefault();
    } else if (event.key === 'Tab' && event.shiftKey && !leave && session.modeNext && !session.modePending && !modesOff()) {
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

  /** A picture the host did not take: its chip and token go, from the draft a walk has set aside too. */
  function dropUnnamed(ref) {
    const chip = allChips().find((c) => c.ref === ref && !c.id);
    if (!chip) return;
    if (!chips.includes(chip)) {
      const aside = asideDraft();
      aside.chips = aside.chips.filter((c) => c !== chip);
      if (chip.token) aside.text = withoutToken(aside.text, chip.token);
      thumbs.delete(ref);
      return;
    }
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
    const html = (event.clipboardData && event.clipboardData.getData && event.clipboardData.getData('text/html')) || '';
    if (!files.length && pasted && (OWN_MENTION.test(pasted) || html.includes(COPY_MARK))) {
      event.preventDefault();
      pasting += 1;
      post('composer.reuse', { ref: newRef(), text: pasted });
      return;
    }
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

  function validSession(msg) {
    return typeof msg.live === 'boolean' && typeof msg.working === 'boolean' && typeof msg.modePending === 'boolean' && isObject(msg.clock) && Array.isArray(msg.modes);
  }

  /** Start promising work for a message that begins a turn (a command or a shell line does not), unless the session already works. */
  function expectWork(text) {
    if (session.working || !logic.startsTurn(text)) return;
    hope = {};
    session = { ...session, working: true };
    if (window.familiarTranscript && window.familiarTranscript.setHope) window.familiarTranscript.setHope(true);
  }

  /** Stop promising work; with `show` the box and the transcript fall back to what the host last said (idle). */
  function endHope(show) {
    if (!hope) return;
    hope = null;
    clearTimeout(hopeTimer);
    if (window.familiarTranscript && window.familiarTranscript.setHope) window.familiarTranscript.setHope(false);
    if (show) {
      session = { ...session, working: false };
      renderAll();
    }
  }

  /** The message was seen (Sent or Queued): the promise now has a bound. */
  function boundHope() {
    if (!hope || hope.sentAt !== undefined) return;
    hope.sentAt = Date.now();
    hopeTimer = setTimeout(() => endHope(true), HOPE_MS);
  }

  /** One delivery state to the transcript's bubble, and the draft's record of what is not Sent. */
  function showDelivery(clientId, state, text) {
    if (window.familiarTranscript && window.familiarTranscript.setDelivery) window.familiarTranscript.setDelivery(clientId, state, text);
    const done = state === 'sent' || state === 'unrecorded';
    const failed = state === 'failed' || state === 'unconfirmed';
    if (done || state === 'queued') boundHope();
    else if (failed) endHope(true);
    if (done) {
      pending.delete(clientId);
      settled(clientId);
      unsent = unsent.filter((u) => u.clientId !== clientId);
    } else if (failed && !stored && !unsent.some((u) => u.clientId === clientId)) unsent = [...unsent, { clientId, text }];
    saveDraft();
  }

  /**
   * The message box takes the focus of a tab that was just opened, and only while the user has done nothing in it. The host asks when the page
   * is ready, which may be after the user pressed something here (a box focused then closes the menu or popover just opened) or went on to a
   * quick pick or the command palette (focusing then would close it): without the focus it waits for the page to get it back.
   */
  let touched = false;
  for (const own of ['pointerdown', 'keydown', 'click']) document.addEventListener(own, () => { touched = true; }, true);
  document.addEventListener('focusin', (event) => { if (event.target !== el.text) touched = true; }, true);

  function focusOnOpen() {
    if (touched) return;
    if (document.hasFocus()) {
      el.text.focus();
      return;
    }
    // After the task of the focus: an element that brought the focus with it has it by then.
    window.addEventListener('focus', () => setTimeout(() => {
      if (!touched && (!document.activeElement || document.activeElement === document.body)) el.text.focus();
    }), { once: true });
  }

  /** What an earlier page of this chat sent and did not see through: its bubbles stand again at once, and the host says what became of each. */
  function takeBack(entries) {
    for (const entry of entries) {
      pending.set(entry.id, entry.text);
      showDelivery(entry.id, 'sending', entry.text);
    }
    post('outbox.back', { now: Date.now(), items: entries.map(({ id, chat, text, at, files }) => ({ clientId: id, chat: String(chat || ''), text, at, files: files.map((f) => ({ id: String(f.id || ''), name: String(f.name || '') })) })) });
  }

  /** The items of a transcript message hold these messages (`settled`): they are Sent, and leave the client's own storage with that. */
  function delivered(msg) {
    for (const id of Array.isArray(msg.settled) ? msg.settled : []) {
      held.delete(id);
      if (pending.has(id)) showDelivery(id, 'sent', pending.get(id));
      else settled(id);
    }
  }

  const handlers = {
    // The tab's chat has another name (a new session got its id, `/clear`): what is sent from now on is filed under it.
    'transcript.init': (msg) => {
      if (stored && typeof msg.chat === 'string') outbox.moveTo(msg.chat);
      delivered(msg);
    },
    'transcript.append': delivered,
    'transcript.items': delivered,
    init(msg) {
      saveDraft();
      // Another session, or a new page: the host says the line again where it holds.
      if (loginLine) loginNotice('');
      if (isObject(msg.state) && !msg.state.sessionId) el.text.focus();
    },
    'composer.session': (msg) => {
      if (!validSession(msg)) return;
      const waitChanged = (session.waiting === true) !== (msg.waiting === true);
      if (hope && msg.working) endHope(false);
      session = hope && !msg.working ? { ...msg, working: true } : msg;
      // A chosen level stays until the host says it took it over (its pending level) or the session shows it: a read that began earlier knows neither.
      const awaited = msg.effortAsk || msg.effort === chosen.effort ? undefined : chosen.effort;
      chosen = awaited ? { effort: awaited } : {};
      if (!awaited) clearTimeout(pendingTimer);
      renderAll();
      const tx = window.familiarTranscript;
      if (tx && tx.setContextLimit) tx.setContextLimit(session.tokens ? session.tokens.limit : undefined);
      if (tx && tx.setCompacting) tx.setCompacting(session.compacting);
      if (tx && tx.setOwnCompactions) tx.setOwnCompactions(Array.isArray(session.ownCompactions) ? session.ownCompactions : []);
      // The check mark follows a switch made anywhere, the terminal included.
      if (SESSION_POPS.includes(popKind)) refreshPop();
      if (waitChanged && msg.waiting !== true) waitText = '';
      if (waitChanged) notice('', 'info');
    },
    'composer.cacheTtlResult': showTtlResult,
    'composer.compactWindowResult': showWindowResult,
    'composer.autoCompactResult': showAutoResult,
    'header.dir': (msg) => {
      headerDir = isObject(msg.dir) && typeof msg.dir.name === 'string' && typeof msg.dir.parent === 'string' && typeof msg.dir.full === 'string' ? { parent: msg.dir.parent, name: msg.dir.name, full: msg.dir.full } : null;
      renderHeaderDir();
    },
    'header.git': (msg) => {
      const branch = isObject(msg.branch) && typeof msg.branch.name === 'string' ? { name: msg.branch.name, detached: msg.branch.detached === true } : null;
      const pr = isObject(msg.pr) && Number.isInteger(msg.pr.number) && typeof msg.pr.state === 'string' ? { number: msg.pr.number, state: msg.pr.state } : null;
      headerGit = { branch, tree: typeof msg.tree === 'string' && msg.tree ? msg.tree : null, pr };
      renderHeaderGit();
    },
    'composer.capabilities': (msg) => {
      if (!isObject(msg.picker) || !Array.isArray(msg.picker.families) || !isObject(msg.picker.default)) return;
      catalogue = msg.picker;
      toggles = isObject(msg.toggles) ? msg.toggles : null;
      if (popKind === 'model') refreshPop();
    },
    'composer.menu': (msg) => {
      if (Array.isArray(msg.sections)) menuSections = msg.sections.filter((s) => isObject(s) && Array.isArray(s.rows));
      menuVersion = String(msg.version || '');
      menuVersionTitle = String(msg.versionTitle || '');
      if (popKind === 'menu') refreshPop();
    },
    'composer.commands': (msg) => {
      if (Array.isArray(msg.names)) commands = msg.names.filter((n) => typeof n === 'string');
      if (Array.isArray(msg.info)) commandInfo = new Map(msg.info.filter((c) => isObject(c) && typeof c.name === 'string').map((c) => [c.name, c]));
      if (popKind === 'menu') refreshPop();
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
      const mine = typeof msg.ref === 'string' ? allChips().find((c) => c.ref === msg.ref && !c.id) : undefined;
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
      if (sendWhenNamed && !pasting && chips.every((c) => c.id || c.gone)) send(sendWhenNamed);
    },
    'composer.reused': (msg) => {
      if (Array.isArray(msg.chips)) onReused(msg);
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
      if (mentionState && msg.seq === mentionState.seq && Array.isArray(msg.items)) showMentions(msg.items, msg.pending === true);
    },
    'composer.notice': (msg) => {
      if (msg.tone === 'error') {
        sendWhenNamed = false;
        // A picture the host refused never gets a name: its chip and token go.
        for (const chip of allChips().filter((c) => c.ref && !c.id)) dropUnnamed(chip.ref);
      }
      if (msg.action === 'fork') loginNotice(String(msg.text || ''));
      else notice(String(msg.text || ''), msg.tone, msg.action);
    },
    // The host's held queue: a message it holds is no waiting bubble (its item is drawn above the box), and a bubble drawn for one that was held after all goes.
    'queue.items': (msg) => {
      held = new Set(Array.isArray(msg.items) ? msg.items.filter((i) => isObject(i) && typeof i.id === 'string').map((i) => i.id) : []);
      for (const id of held) {
        settled(id);
        pending.delete(id);
        if (window.familiarTranscript && window.familiarTranscript.removeDelivery) window.familiarTranscript.removeDelivery(id);
      }
    },
    'composer.focus': (msg) => (msg.onOpen ? focusOnOpen() : el.text.focus()),
    // VS Code's Esc keybinding while the tab is active and the page has no focus (the tab title, the webview's frame): the same press as on the page.
    'composer.escape': () => {
      if (Date.now() - escSeenAt >= SAME_PRESS_MS) escape(undefined);
    },
    // A slash command the host answers with one of the page's own controls.
    'command.open': (msg) => openControl(msg.target),
    'composer.focusView': (msg) => {
      if (typeof msg.on === 'boolean' && msg.on !== focusView) setFocusView(msg.on);
    },
    // Text the user chose with a click (a digest button with Shift, Undo, Something else): after the draft and a blank line, never replacing it; the caret goes after it.
    'composer.insert': (msg) => {
      const added = typeof msg.text === 'string' ? msg.text : '';
      if (!added) return;
      const current = el.text.value;
      const gap = !current.trim() ? '' : current.endsWith('\n\n') ? '' : current.endsWith('\n') ? '\n' : '\n\n';
      el.text.value = !current.trim() ? plain(added) : `${current}${gap}${added}`;
      el.text.setSelectionRange(el.text.value.length, el.text.value.length);
      renderAll();
      saveDraft();
      if (msg.focus) el.text.focus();
    },
    // A bubble that is not going out (a digest send refused): it goes, and the box keeps what the user typed.
    'input.dropped': (msg) => {
      settled(msg.clientId);
      pending.delete(msg.clientId);
      unsent = unsent.filter((u) => u.clientId !== msg.clientId);
      if (window.familiarTranscript && window.familiarTranscript.removeDelivery) window.familiarTranscript.removeDelivery(msg.clientId);
      saveDraft();
    },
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
    // Nothing was written (a refusal): the bubble goes and the text returns to the box. A box that holds something else by now (typed since, or
    // the draft a recalled message had set aside) keeps it, and the host keeps the message above the box as Not sent.
    'input.refused': (msg) => {
      const text = pending.get(msg.clientId);
      if (text === undefined) return;
      const files = sentFiles.get(msg.clientId) || new Set();
      const taken = el.text.value.trim() !== '' || chips.some((c) => !files.has(c.id));
      settled(msg.clientId);
      pending.delete(msg.clientId);
      unsent = unsent.filter((u) => u.clientId !== msg.clientId);
      if (window.familiarTranscript && window.familiarTranscript.removeDelivery) window.familiarTranscript.removeDelivery(msg.clientId);
      if (taken) post('queue.undo', { id: msg.clientId });
      else el.text.value = text;
      endHope(true);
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

  const recall = window.familiarComposerRecall
    ? window.familiarComposerRecall.mount({ shared, box: el.text, chips: { get: () => chips, set: replaceChips }, apply: onInput, reuse: recalled })
    : undefined;
  el.text.addEventListener('input', onInput);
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
  el.text.addEventListener('keyup', () => {
    snapSelection();
    saveDraft();
  });
  el.text.addEventListener('mouseup', snapSelection);
  el.send.addEventListener('click', () => !isOff(el.send) && send());
  el.queue.addEventListener('click', () => !isOff(el.queue) && send({ queue: true }));
  el.stop.addEventListener('click', () => !isOff(el.stop) && post('composer.stop'));
  el.stop.title = t('cmp.stop.tip');
  el.add.addEventListener('click', () => post('composer.attach'));
  el.cmds.addEventListener('click', () => (popKind === 'menu' ? closePop(true) : openMenu()));
  el.mode.addEventListener('click', () => (popKind === 'mode' ? closePop(true) : openModeMenu()));
  el.model.addEventListener('click', () => (popKind === 'model' ? closePop(true) : openModelMenu('')));
  el.clock.addEventListener('click', () => (popKind === 'ttl' ? closePop(true) : openTtlMenu()));
  el.ring.addEventListener('click', () => (popKind === 'ctx' ? closePop(true) : openCtxMenu()));
  el.more.addEventListener('click', () => (popKind === 'more' ? closePop(true) : openMoreMenu()));
  el.agents.addEventListener('click', () => post('composer.command', { id: 'agents' }));
  el.tasks.addEventListener('click', () => post('composer.command', { id: 'agents', text: 'tasks' }));
  if (head.dir && typeof ResizeObserver === 'function') {
    // The row's own size, and what changes the room of its left group: the figures of the pill, a button that appears. Those are watched by what the page
    // writes, not by size: the narrow steps resize them too, and an observer that changes what it observes is a loop the browser reports as an error.
    new ResizeObserver(() => layoutHeader()).observe(byId('header'));
    const items = new MutationObserver(() => layoutHeader());
    for (const node of ['pill', 'todo', 'decisions', 'approvals'].map(byId)) if (node) items.observe(node, { attributes: true, attributeFilter: ['hidden', 'data-state', 'data-reserve'], childList: true, characterData: true, subtree: true });
  }
  if (head.dir) {
    head.dir.addEventListener('click', () => post('header.act', { action: 'reveal' }));
    head['gt-branch'].addEventListener('click', () => post('header.act', { action: 'copy' }));
    head['gt-pr'].addEventListener('click', () => post('header.act', { action: 'pr' }));
  }
  el.pop.addEventListener('keydown', popKey);
  el.pop.addEventListener('pointermove', () => delete el.pop.dataset.keys);
  document.addEventListener('keydown', onPageKey);
  window.addEventListener('keydown', onAnyKey, true);
  window.addEventListener('familiar:retry', (event) => {
    if (isObject(event.detail) && typeof event.detail.clientId === 'string') post('composer.retry', { clientId: event.detail.clientId });
  });
  // Wide chat changed the column and not the window: the box, its footer, the header's narrow steps and an open popover are measured again.
  window.addEventListener('familiar:widened', () => {
    renderAll();
    if (head.dir) layoutHeader();
    if (popKind === 'mode') placeAbove(el.mode);
    else if (popKind === 'ttl') placeAbove(el.clock);
  });
  window.addEventListener('resize', () => {
    renderAll();
    if (popKind === 'mode') placeAbove(el.mode);
    else if (popKind === 'ttl') placeAbove(el.clock);
  });
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => layoutFooter()).observe(el.footer);
  // The card script shows or hides its button in the footer: the row is measured again.
  window.addEventListener('familiar:footer', () => layoutFooter());

  /** For the transcript: quote selected lines into the box (FC-CMP-13), the caret on the line below them, and focus it. */
  window.familiarComposer = Object.freeze({
    insertQuote(text) {
      const quoted = String(text).split('\n').map((line) => `> ${line}`).join('\n');
      const { value } = el.text;
      el.text.value = `${value}${value && !value.endsWith('\n') ? '\n' : ''}${quoted}\n`;
      el.text.setSelectionRange(el.text.value.length, el.text.value.length);
      el.text.focus();
      onInput();
      // The box has grown to its new height: the caret is at the end, so the end is what shows.
      el.text.scrollTop = el.text.scrollHeight;
    },
    focus: () => el.text.focus(),
  });

  restoreDraft((api.getState() || {}).composer);
  // Once every script has run (the bubbles are the transcript's, whose script comes after this one) and the page has said `ready`.
  if (stored) window.addEventListener('DOMContentLoaded', () => window.familiarStore.ready.then(() => outbox.adopt(takeBack)), { once: true });
  applyFocus();
  // Focus view saved by this page from before it was one setting of all tabs: the host takes it over when it has none.
  if (focusView) post('composer.focusSaved');
  renderAll();
}());
