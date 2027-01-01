'use strict';
// The DOM of one transcript item (epic E3): a user bubble, a reply, a tool-call group with its rows and bodies, a compaction divider
// and the small rows. `render(item)` builds the element from the plain object the host sent; every string reaches the page as text,
// except the Markdown of a reply, which `renderMarkdown` made from a closed list of tags (see markdown.js). Clicks are not bound
// here: the list delegates them by `data-act` (a virtualised list re-creates rows all the time).
const { COPY: REPORT } = require('../core/report-copy');
const { h, markup, hitArea } = require('./dom');
const { glyph } = require('./glyph');
const { ownNodes } = require('./own-words');
const { outsideCode } = require('../core/own-code');
const { svg } = require('../core/panel-icons');
const { summarize, phrase } = require('../core/tool-summary');
const format = require('../core/panel-format');
const { waveSpan } = require('./wave');
const messageImages = require('../core/message-images');
const { todoItems } = require('./todo');
const { markdownInto, ownInParts } = require('./long-text');
const { planStory } = require('../core/card-plan-story');

/** Lines of a command's output drawn before the "{n} more lines" toggle. */
const OUTPUT_LINES = 12;
/** The glyph under the `$` prompt on the following lines of a multi-line command. */
const CONTINUATION = '\u21b3';
/** Rows a click on "Show more" adds to a group. */
const MORE_ROWS = 100;
/** A message that is one slash command with its arguments (LC-033: drawn in monospace). */
const SLASH_COMMAND = /^\/[\w:.-]+(?:[ \t][^\n]*)?$/;

/** A file mention in a sent message (LC-272): `@path`, or `@"path with spaces"`, at the start or after white space; trailing punctuation stays outside it. */
const MENTION = /(^|\s)(@(?:"[^"\n]+"|[^\s"]*[^\s".,;:!?)\]]))/g;
const { viewText } = messageImages;

/** A message of more rendered lines than this starts collapsed to two (Q-24); one of 4 lines or fewer is never collapsed. */
const COLLAPSE_ABOVE_LINES = 8;
/** A one-line message of at most this many characters is a single flat element: it cannot render to more than a few lines, so it never collapses. */
const FLAT_MAX_CHARS = 90;

/** A template's `{name}` placeholders filled from `vars`. */
const fillText = (template, vars) => template.replace(/\{(\w+)\}/g, (whole, name) => (vars[name] === undefined ? whole : String(vars[name])));

/** The agent tally: tokens, tools (singular for one) and elapsed time joined by a middle dot; a part that is not known is left out. */
function tallyText(tally, t) {
  const known = {
    tokens: tally.tokens === undefined ? undefined : format.tokens(tally.tokens, t),
    tools: tally.tools === undefined ? undefined : tally.tools,
    time: tally.ms === undefined ? undefined : format.duration(tally.ms, t),
  };
  return t('tool.agent.tally').split(' \u00b7 ').map((part) => {
    const name = /\{(\w+)\}/.exec(part)[1];
    if (known[name] === undefined) return '';
    return name === 'tools' && known.tools === 1 ? t('fmt.tool.one') : fillText(part, known);
  }).filter(Boolean).join(' \u00b7 ');
}


/**
 * `{ render(item) }`. `t(key, vars)` is the copy lookup; `ui` is the page's shared state (`bookmarks` Set of ids, `openGroups` Set of
 * item indexes, `openRows` Map of "item:row" to boolean, `working` and `lastIndex`); `renderMarkdown(source)` returns safe HTML,
 * and `renderPlan(source)` the same for a plan, verbatim.
 */
/** The CLI's own words for a context that no longer fits (docs/chat-panel/spikes/compaction.md). */
const TOO_LONG = /^Prompt is too long/;

function createItemRenderer({ t, ui, renderMarkdown, renderPlan = renderMarkdown, locale, agentBody }) {
  const time = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms) : undefined);
  const clock = (ms) => {
    const d = time(ms);
    return d ? d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }) : '';
  };
  const stamp = (ms) => {
    const d = time(ms);
    return d ? h('time', { class: 'msg-time', datetime: d.toISOString(), title: d.toLocaleString(locale), text: clock(ms) }) : undefined;
  };

  /** `source` as Markdown inside `box`; a long one in parts that are drawn as they come near the view (long-text.js). */
  const markdownBox = (box, source, key, render = renderMarkdown) => markdownInto(box, source, { long: ui.long, render, key, root: ui.root });

  /** Rewind to here (LC-037): while the agent works it stays in the tab order, says why ("Stop the turn first") and does nothing. */
  function rewindButton() {
    const off = Boolean(ui.working);
    const label = t('trn.rewind');
    return h('button', { type: 'button', class: 'icon-button rewind', 'data-act': 'rewind', 'aria-label': label, title: off ? t('trn.act.off') : label, 'aria-disabled': off ? 'true' : undefined }, glyph('discard'));
  }

  /**
   * What a user message shows on hover or focus: Rewind and Copy at the left of its bubble, its time under it. Built when the pointer or focus
   * first reaches the message (DOM budget; a screen reader gets the time from the bubble's description); both have their room at all times, so
   * nothing moves when they show.
   */
  function reachUser(bubble, item) {
    const message = bubble.parentElement;
    if (message.querySelector(':scope > .user-row')) return;
    const copy = h('button', { type: 'button', class: 'icon-button', 'data-act': 'copy', 'aria-label': t('trn.copy'), title: t('trn.copy') }, glyph('copy'));
    bubble.append(h('div', { class: 'user-tools' }, rewindButton(), copy));
    message.append(h('div', { class: 'user-row' }, item ? stamp(item.ts) : undefined));
  }

  const sentAt = (ms) => (time(ms) ? t('trn.user.time.aria', { time: clock(ms) }) : undefined);

  /**
   * One attachment chip (LC-035): a thumbnail box and its label. The box holds a real `<img>` once the page has the picture (`ui.picture` asks the
   * host for it the first time and answers a data URL when it is ready); until then, and for a picture the transcript does not hold, it is an empty box.
   */
  function attachChip(item, n, inline) {
    return chipNode(n, inline, ui.picture ? ui.picture(item.i, n) : undefined, `${item.i}:${n}`);
  }

  /** A picture chip: its thumbnail box (with the image when `url` is known) and its numbered label; `pic` names the box for the page's later thumbnails. */
  function chipNode(n, inline, url, pic) {
    const thumb = h('span', { class: `thumb${url ? ' has-img' : ''}`, 'aria-hidden': 'true', 'data-pic': pic });
    if (url) thumb.append(h('img', { class: 'thumb-img', src: url, alt: '' }));
    // A button: a click or Enter opens the picture larger in the image viewer (the host reads the bytes; the picture may be gone, the viewer says so).
    return h('button', { type: 'button', class: `chip${inline ? ' inline' : ''}`, 'data-act': 'view-image', 'data-n': String(n), 'aria-label': t('trn.attach.open', { n }), title: t('trn.attach.open', { n }) }, thumb, h('span', { text: t('trn.attach.n', { n }) }));
  }

  /**
   * The text of a message that waits to be sent, as nodes: the same view as a sent one (mentions, no wrapper lines), and each `[Image #N]` of a picture
   * the box held as a chip with its thumbnail, from `pics` (number to data URL, the box's own thumbnails; a missing one leaves the empty box). `key` names the message across redraws. O(length).
   */
  function pendingParts(text, pics, key) {
    const known = pics || {};
    const split = messageImages.splitImageMentions(String(text));
    const shown = viewText(split.text);
    // A picture whose thumbnail is gone (the page was rebuilt) still draws as a chip, without its picture, never as the raw token.
    const count = [...Object.keys(known), ...Array.from(shown.matchAll(/\[Image #(\d+)\]/g), (m) => m[1])].reduce((most, n) => Math.max(most, Number(n)), 0);
    return [...fileChips(split.files), ...inParts(shown, key, (part, continues) => wordNodes(part, count, (n) => chipNode(n, true, known[n], undefined), continues))];
  }

  /** One chip for each attached file that is no picture. */
  const fileChips = (paths) => (ui.files ? paths.map((path) => ui.files.chip(path)) : []);

  /** `text` as strings and file-link spans (file-links.js); plain strings when the page has no file links. */
  const pathNodes = (text) => (ui.files ? ui.files.nodes(text) : [text]);

  /** `text` as strings and `mention` spans: each file mention is its own chip, the rest stays text. O(length). */
  function mentions(text) {
    const out = [];
    let at = 0;
    for (const match of text.matchAll(MENTION)) {
      const start = match.index + match[1].length;
      if (start > at) out.push(...pathNodes(text.slice(at, start)));
      out.push(ui.files ? ui.files.mention(match[2]) : h('span', { class: 'mention', text: match[2] }));
      at = start + match[2].length;
    }
    if (at < text.length) out.push(...pathNodes(text.slice(at)));
    return out;
  }

  /** The user's own `text` as nodes (own-words.js): outside its code, each `[Image #N]` token of the `count` pictures becomes `chipOf(n)` in place. */
  const wordNodes = (text, count, chipOf, continues) => ownNodes(text, {
    plain: (piece) => messageImages.segments(piece, count).flatMap((part) => (part.image === undefined ? mentions(part.text) : [chipOf(part.image)])),
    files: ui.files, t, continues,
  });

  /** The text of a sent prompt. */
  const textParts = (text, item, continues) => wordNodes(text, item.images || 0, (n) => attachChip(item, n, true), continues);

  /** The numbers of the pictures `text` places in itself, among the `count` the message has; a token inside code is code. O(length). */
  const placedImages = (text, count) => new Set([...outsideCode(text).matchAll(/\[Image #(\d+)\]/g)].map((m) => Number(m[1])).filter((n) => n >= 1 && n <= count));

  /** The user's own `text` as `draw(part, continues)` makes it: at once, or in parts near the view when it is long or holds much code (long-text.js). */
  const inParts = (text, key, draw) => ownInParts(text, { long: ui.long, key, root: ui.root, draw });

  function user(item) {
    // The host took the attached paths out already (`images`, `files`): splitting again would drop a mention that now ends the text, with no chip.
    const text = viewText(item.text);
    const used = placedImages(text, item.images || 0);
    const parts = inParts(text, item.id || item.i, (part, continues) => textParts(part, item, continues));
    const shown = text.trim() !== '';
    const loose = [...Array.from({ length: item.images || 0 }, (_, n) => n + 1).filter((n) => !used.has(n)).map((n) => attachChip(item, n, false)), ...fileChips(item.files || [])];
    // A short message with no chip is one element, the bubble that holds its text (it can never reach the collapse line count, even at 320 px);
    // any other keeps the text in its own box, with a chevron that the page shows only when the message renders to more than COLLAPSE_ABOVE_LINES lines.
    const flat = shown && text.length <= FLAT_MAX_CHARS && !text.includes('\n') && !loose.length;
    const slash = shown && SLASH_COMMAND.test(text) ? ' slash' : '';
    const label = { role: 'group', tabindex: '0', 'aria-label': t('trn.message.aria'), 'aria-description': sentAt(item.ts) };
    const bubble = flat ? h('div', { class: `bubble bubble-text${slash}`, ...label }, ...parts) : h('div', { class: 'bubble', ...label },
      loose.length ? h('div', { class: 'chips' }, loose) : undefined,
      shown ? h('div', { class: `bubble-text${slash}` }, ...parts) : undefined,
      shown ? h('button', { type: 'button', hidden: true, class: 'icon-button bubble-chev', 'data-act': 'bubble', 'aria-expanded': 'false', 'aria-label': t('trn.expandMsg'), title: t('trn.expandMsg') }, glyph('chevron-down')) : undefined);
    return h('div', { class: `tx-item user${item.afterActions ? ' after-actions' : ''}` }, bubble,
      item.unread ? h('div', { class: 'user-unread' }, glyph('info'), h('span', { class: 'note-text', text: unsupportedText(item.unread) })) : undefined);
  }

  function actions(item) {
    const on = ui.bookmarks.has(item.id);
    const label = on ? t('trn.bookmark.off') : t('trn.bookmark');
    return h('div', { class: `actions-row${item.last === 2 ? ' always' : ''}` },
      h('button', { type: 'button', class: 'icon-button', 'data-act': 'copy', 'aria-label': t('trn.copy'), title: t('trn.copy') }, glyph('copy')),
      item.md ? h('button', { type: 'button', class: 'icon-button copy-more', 'data-act': 'copy-menu', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': t('trn.copyOptions'), title: t('trn.copyOptions') }, glyph('chevron-down')) : undefined,
      item.id ? h('button', { type: 'button', class: `icon-button bookmark${on ? ' on' : ''}`, 'data-act': 'bookmark', 'data-id': item.id, 'aria-pressed': String(on), 'aria-label': label, title: label }, glyph('bookmark', 'outline'), glyph('bookmark-solid', 'solid')) : undefined,
      stamp(item.ts));
  }

  /** Whether a run of repeated closing lines hides this reply: not its latest line, not opened, and not one the reader bookmarked. */
  const isFolded = ({ id, fold }) => Boolean(fold) && fold.earlier === 0 && !ui.openFolds.has(fold.id) && !ui.bookmarks.has(id);

  /** The line above the latest reply of such a run: how many it stands for, and the chevron that shows them in their places. */
  function foldToggle({ id, earlier }) {
    const open = ui.openFolds.has(id);
    return h('button', { type: 'button', class: 'fold-toggle ui-hit muted', 'data-act': 'fold', 'aria-expanded': String(open), title: t(open ? 'trn.fold.hide' : 'trn.fold.show') },
      h('span', { text: t('trn.fold', { n: earlier }) }), glyph(open ? 'chevron-down' : 'chevron-right'));
  }

  function reply(item) {
    // It keeps its place in the list with no height; as a quiet row it also leaves the rows around it on their pitch.
    if (isFolded(item)) return h('div', { class: 'tx-item note folded' });
    const body = h('div', { class: 'md', role: 'article', 'aria-label': t('trn.reply.aria') });
    markdownBox(body, item.md, `${item.id || item.i}:md`);
    return h('div', { class: `tx-item reply${item.last ? ' acted' : ''}` }, item.fold && item.fold.earlier ? foldToggle(item.fold) : undefined, body, item.last ? actions(item) : undefined);
  }

  /** The file part of a row: the name as a button that opens the file, the lines read, and the full path (LC-205). */
  function fileParts(row, item, index) {
    const parts = [h('button', { type: 'button', class: 'file-link', 'data-act': 'file', 'data-row': String(index), text: row.file.name })];
    if (row.range) parts.push(h('span', { class: 'muted', text: t('tool.range', { from: row.range.from, to: row.range.to === undefined ? '\u2026' : row.range.to }) }));
    if (row.kind !== 'read') parts.push(h('span', { class: 'path', title: row.file.path, text: row.file.shown || row.file.path }));
    return parts;
  }

  function meta(row) {
    if (row.state === 'blocked') return h('span', { class: 'badge blocked', text: t('tool.row.blocked') });
    if (row.kind === 'edit' || row.kind === 'write') {
      return h('span', { class: 'figs' }, row.add ? h('span', { class: 'add', text: `+${format.figure(row.add, t)}` }) : undefined, row.del ? h('span', { class: 'del', text: `\u2212${format.figure(row.del, t)}` }) : undefined);
    }
    if (row.kind === 'agent' && row.tally && tallyText(row.tally, t)) return h('span', { class: 'tally', text: tallyText(row.tally, t) });
    if (row.kind === 'todo' && row.todo) return h('span', { class: 'muted', text: row.todo.total === undefined ? t(`todo.state.${row.todo.state}`) : t('todo.progress', { done: row.todo.done, total: row.todo.total }) });
    if (row.kind === 'message' && row.queued) return h('span', { class: 'muted', text: t('tool.row.queued') });
    if (row.lines) return h('span', { class: 'muted', text: row.lines === 1 ? t('tool.result.line1') : t('tool.result.lines', { n: row.lines }) });
    return undefined;
  }

  function diffBody(body, file) {
    const rows = body.rows.map((r) => {
      const code = h('code', { class: 'code-text', 'data-hl': r.hl && r.hl.length ? JSON.stringify(r.hl) : undefined });
      if (r.hl && r.hl.length) {
        let at = 0;
        for (const [from, to] of r.hl) {
          if (from > at) code.append(r.text.slice(at, from));
          code.append(h('mark', { class: 'word', text: r.text.slice(from, to) }));
          at = to;
        }
        if (at < r.text.length) code.append(r.text.slice(at));
      } else {
        code.textContent = r.text;
      }
      return h('div', { class: `diff-row ${r.t}` }, h('span', { class: 'ln', text: r.n === null ? '' : String(r.n) }), h('span', { class: 'mk', 'aria-hidden': 'true', text: r.t === 'add' ? '+' : r.t === 'del' ? '\u2212' : '' }), code);
    });
    if (body.more) rows.push(h('div', { class: 'diff-more muted', text: t('tool.moreLines', { n: body.more }) }));
    return h('div', { class: 'block diff', role: 'group', 'data-file': file }, rows);
  }

  /**
   * A folded output of a body: the text in a code box clipped to OUTPUT_LINES with "{n} more lines", and "Show the full output" when the host cut it.
   * `part` names what the host is asked for (`out`, or `err` for standard error); the whole text is kept in `ui.full` under `key`.
   */
  function outputPre(item, index, text, cut, part) {
    const key = part === 'out' ? `${item.i}:${index}` : `${item.i}:${index}:${part}`;
    const full = ui.full.has(key);
    const out = full ? ui.full.get(key) : text;
    const lines = out.split('\n');
    const long = lines.length > OUTPUT_LINES && !ui.unfolded.has(key);
    return [
      h('pre', { class: `out code-text${part === 'err' ? ' err' : ''}${long ? ' clipped' : ''}`, text: out.replace(/\n$/, '') }),
      long ? h('button', { type: 'button', class: 'link-button', 'data-act': 'more-out', 'data-fold': key, text: t('tool.moreLines', { n: lines.length - OUTPUT_LINES }) }) : undefined,
      cut && !full ? h('button', { type: 'button', class: 'link-button', 'data-act': 'full', 'data-part': part, 'data-row': String(index), text: t('tool.full') }) : undefined,
    ];
  }

  /** The command box (LC-207): a `$` prompt on the first line and a continuation glyph on each following line of a multi-line command, the program name in bold. */
  function commandLines(command) {
    return command.split('\n').map((line, n) => {
      const [first, ...rest] = line.split(' ');
      const code = n === 0 ? [h('strong', { text: first }), rest.length ? ` ${rest.join(' ')}` : ''] : [line];
      return h('div', { class: 'cmd-line' }, h('span', { class: 'prompt', 'aria-hidden': 'true', text: n === 0 ? '$' : CONTINUATION }), h('code', { class: 'code-text' }, code));
    });
  }

  /** The hook band: a bold label, the text the hook returned and a muted line with the event (LC-208). */
  function hookBand(row, item, index) {
    const hookFull = ui.full.has(`${item.i}:${index}:hook`);
    return h('div', { class: 'hook' }, h('strong', { text: `${t('tool.hook')} ` }), hookFull ? ui.full.get(`${item.i}:${index}:hook`) : row.hook.text, h('div', { class: 'muted', text: row.hook.event }),
      row.hook.cut && !hookFull ? h('button', { type: 'button', class: 'link-button', 'data-act': 'full', 'data-part': 'hook', 'data-row': String(index), text: t('tool.fullText') }) : undefined);
  }

  function commandBody(row, item, index) {
    const body = row.body;
    const key = `${item.i}:${index}`;
    const command = ui.full.has(`${key}:cmd`) ? ui.full.get(`${key}:cmd`) : body.cmd;
    const kids = commandLines(command);
    if (body.cmdCut && !ui.full.has(`${key}:cmd`)) kids.push(h('button', { type: 'button', class: 'link-button', 'data-act': 'full', 'data-part': 'cmd', 'data-row': String(index), text: t('tool.fullCommand') }));
    if (row.hook) {
      kids.push(hookBand(row, item, index));
    } else {
      if (body.out) kids.push(...outputPre(item, index, body.out, body.outCut, 'out'));
      if (body.err) kids.push(h('div', { class: 'shell-label muted', text: t('shell.stderr') }), ...outputPre(item, index, body.err, body.errCut, 'err'));
      if (body.exit) kids.push(h('div', { class: 'exit-state', text: t('tool.exit', { n: body.exit }) }));
    }
    return h('div', { class: 'block cmd' }, kids);
  }

  /** The result of a search or a fetch: the text as a folded output. */
  function resultBlock(row, item, index) {
    return h('div', { class: 'block cmd result' }, outputPre(item, index, row.body.out, row.body.outCut, 'out'));
  }

  /** The body of a tool we have no kind for: the input as key and value rows, then the result text. */
  function keyValueBody(row, item, index) {
    const body = row.body;
    const list = h('dl', { class: 'kv' }, body.rows.flatMap((r) => [h('dt', { class: 'muted', text: r.k }), h('dd', { text: r.v })]));
    return h('div', { class: 'block kvbox' }, body.rows.length ? list : undefined, body.out !== undefined ? outputPre(item, index, body.out, body.outCut, 'out') : undefined);
  }

  function messageBody(body, item, index) {
    const full = ui.full.has(`${item.i}:${index}:msg`);
    return h('div', { class: 'block msg' }, h('div', { class: 'muted', text: t('tool.msg.to', { recipient: body.to }) }), h('div', { text: full ? ui.full.get(`${item.i}:${index}:msg`) : body.text }),
      body.textCut && !full ? h('button', { type: 'button', class: 'link-button', 'data-act': 'full', 'data-part': 'msg', 'data-row': String(index), text: t('tool.fullText') }) : undefined,
      body.reply ? h('div', { class: 'msg-foot code-text', text: body.reply }) : undefined);
  }

  /** The status line under a message card: whether the recipient still works or is done, with a small document glyph, `message-log` (inert: the recipient's transcript is not reachable from here). */
  function messageStatus(row) {
    return h('div', { class: 'msg-status muted' }, h('span', { text: t(row.state === 'pending' ? 'trn.msg.running' : 'trn.msg.done') }), glyph('message-log', 'msg-glyph'));
  }

  /**
   * Whether a call is running now. A call that went to the background (`bg`) outlives its turn: it runs while the session has a live process
   * (`ui.live`: a pid or a running job), working or idle, and is done once the process is gone. Any other call runs only while its group is
   * the last one and the session works.
   */
  const running = (item, r) => r.state === 'pending' && (r.bg ? ui.live : ui.workingLast(item.i));
  /**
   * A call with no result while the session is alive, the transcript ends on it and nothing works: it waits for the reader (a permission prompt)
   * and is not done. A background call never waits.
   */
  const waiting = (item, r) => r.state === 'pending' && !r.bg && ui.live && !ui.working && item.i === ui.lastTurnIndex();
  /** A hidden-tag block that came with a tool result (text a file or a page put in front of the model): a collapsed muted line, the text one click away. */
  function systemNote(item, index, k, note) {
    const key = `s${item.i}:${index}:${k}`;
    const open = ui.openGroups.has(key);
    const label = t(open ? 'tool.note.hide' : 'tool.note.show');
    const line = h('div', { class: 'notice-line ui-hit', 'data-act': 'sysnote', 'data-key': key }, glyph('info'), h('span', { class: 'note-text', text: t('tool.note') }),
      h('button', { type: 'button', class: 'notice-toggle', 'data-act': 'sysnote', 'data-key': key, 'aria-expanded': String(open), 'aria-label': `${t('tool.note')}. ${label}`, title: label }, glyph(open ? 'chevron-down' : 'chevron-right')));
    return h('div', { class: 'sys-note' }, line, open ? h('pre', { class: 'block notice-detail code-text', text: note.text }) : undefined);
  }

  /** Focus view closes every default group of the transcript; `aside` marks a group drawn elsewhere (the Agents pane), which is its view's content and stays. */
  const collapsing = (item) => ui.focus && !item.aside;

  /** Whether row `index` of the group at `item` is open: the user's choice, else the default of its kind (FC-TRN-30), closed in focus view. */
  const rowOpen = (row, item, index) => (ui.openRows.has(`${item.i}:${index}`) ? ui.openRows.get(`${item.i}:${index}`) : row.open === true && !ui.focus);

  function row(item, r, index) {
    if (r.kind === 'think') {
      const text = r.ms ? t('tool.thought', { time: format.duration(r.ms, t) }) : t('tool.thinking');
      return h('div', { class: 'row think', role: 'listitem' }, h('div', { class: 'row-line' }, h('span', { class: 'dot', 'data-state': 'think' }), h('span', { class: 'muted', text })));
    }
    index = r.ri !== undefined ? r.ri : index;
    const open = rowOpen(r, item, index);
    const expandable = Boolean(r.body) || Boolean(r.hook) || r.big || (r.kind === 'agent' && Boolean(agentBody));
    const state = r.state === 'pending' ? (running(item, r) ? 'running' : waiting(item, r) ? 'waiting' : r.bg ? 'done' : 'stopped') : r.state;
    const descFull = ui.full.has(`${item.i}:${index}:desc`);
    const descText = descFull ? ui.full.get(`${item.i}:${index}:desc`) : r.desc;
    const desc = r.file ? undefined : h('span', { class: `desc${descFull ? ' whole' : ''}`, title: descFull ? undefined : r.desc }, ...pathNodes(descText));
    const descMore = r.descCut && !descFull && !r.file ? h('button', { type: 'button', class: 'link-button', 'data-act': 'full', 'data-part': 'desc', 'data-row': String(index), text: t('tool.fullText') }) : undefined;
    // The figures of an agent and the badge of a blocked call stand at the row end, away from the text: outside the click area, with no chevron at rest.
    const metaAtEnd = r.state === 'blocked' || r.kind === 'agent';
    const metaNode = h('span', { class: 'meta' }, meta(r));
    const line = h('div', { class: 'row-line', 'data-row': String(index) },
      h('span', { class: 'dot', 'data-state': state }),
      hitArea(expandable ? 'row' : undefined,
        r.kind === 'agent' ? undefined : h('span', { class: 'kind muted', text: t(`tool.kind.${r.kind}`) }),
        desc,
        descMore,
        r.file ? fileParts(r, item, index) : undefined,
        metaAtEnd ? undefined : metaNode,
        expandable ? h('button', { type: 'button', class: `icon-button chev${metaAtEnd ? ' ghost' : ''}`, 'data-act': 'row', 'data-row': String(index), 'aria-expanded': String(open), 'aria-label': [t(`tool.kind.${r.kind}`), r.file ? r.file.name : r.desc].filter(Boolean).join(' ') }, glyph(open && !(r.body && r.body.t === 'msg') ? 'chevron-down' : 'chevron-right')) : undefined),
      (r.kind === 'edit' || r.kind === 'write') && r.id ? h('button', { type: 'button', class: 'icon-button row-diff', 'data-act': 'diff', 'data-id': r.id, 'aria-label': t('tool.openEditor'), title: t('tool.openEditor') }, glyph('go-to-file')) : undefined,
      metaAtEnd ? metaNode : undefined);
    const wrap = h('div', { class: 'row', role: 'listitem', 'data-state': state, 'data-kind': r.kind, 'data-bg': r.bg ? '' : undefined }, line);
    // A read row's path sits on its own line under the row, from the label start (LC-205); edit and write rows keep it on the row line.
    if (r.kind === 'read' && r.file) wrap.append(h('div', { class: 'path path-line', title: r.file.path, text: r.file.shown || r.file.path }));
    if (expandable && open) {
      if (r.body && r.body.t === 'cmd') wrap.append(commandBody(r, item, index));
      else if (r.body && r.body.t === 'diff') wrap.append(diffBody(r.body, r.file && r.file.name));
      else if (r.body && r.body.t === 'msg') wrap.append(messageBody(r.body, item, index), messageStatus(r));
      else if (r.body && r.body.t === 'out') wrap.append(resultBlock(r, item, index));
      else if (r.body && r.body.t === 'kv') wrap.append(keyValueBody(r, item, index));
      else if (r.body && r.body.t === 'todo') wrap.append(h('div', { class: 'block todo-block' }, todoItems(r.body.items, t, pathNodes)));
      else if (r.big) wrap.append(h('div', { class: 'block muted', text: t('trn.large', { size: format.size(r.big, t) }) }), ...largeBody(item, r.bigRec, r.big));
      else if (r.kind === 'agent') wrap.append(agentBody(r, item, index));
      if (r.hook && !(r.body && r.body.t === 'cmd')) wrap.append(h('div', { class: 'block hook-box' }, hookBand(r, item, index)));
    }
    // The pictures of the result, filled by the tool-images format; rows drawn aside (a subagent's) are not of this list.
    if (r.pics && !item.aside) wrap.append(h('div', { class: 'tool-pics', 'data-row': String(index), 'data-n': String(r.pics) }));
    if (r.notes) r.notes.forEach((note, k) => wrap.append(systemNote(item, index, k, note)));
    return wrap;
  }

  /**
   * A plan the model submitted (ExitPlanMode, FC-CRD-04): the Markdown text in a block of its own, outside the folded tool group, with the
   * button that opens it in an editor tab and, once there is one, how the review ended: approved and into which mode, sent back with the text
   * below, or answered by a hook of this computer (core/card-plan-story.js).
   */
  function plan(item, r, index) {
    const body = h('div', { class: 'md plan-text' });
    markdownBox(body, r.body.md, `${item.i}:${index}:plan`, renderPlan);
    const said = planStory(r.outcome, { story: r.body.story, edited: r.edited, feedback: r.feedback });
    const byHook = said.key.startsWith('tool.plan.hook.');
    return h('section', { class: 'plan-block', 'data-outcome': r.outcome || 'waiting', ...(byHook ? { 'data-by': 'hook' } : {}), 'aria-label': t('tool.plan.title') },
      h('div', { class: 'plan-head' },
        h('span', { class: 'plan-title', text: t('tool.plan.title') }),
        h('span', { class: 'plan-outcome', text: t(said.key) }),
        said.edited ? h('span', { class: 'plan-edited', text: t(said.edited) }) : undefined,
        h('button', { type: 'button', class: 'link-button plan-open', 'data-act': 'plan', 'data-row': String(index), text: t('tool.plan.open') })),
      body,
      r.feedback ? h('div', { class: 'plan-feedback' }, h('span', { class: 'plan-title', text: t('tool.plan.feedback') }), h('p', { class: 'plan-feedback-text', text: r.feedback })) : undefined);
  }

  function group(item) {
    const view = ui.groupRows(item);
    const isPlan = (r) => r.kind === 'plan' && r.body && r.body.t === 'plan';
    const indexed = view.drawable.map((r, i) => ({ r, i: r.ri !== undefined ? r.ri : i }));
    const blocks = indexed.filter(({ r }) => isPlan(r)).map(({ r, i }) => plan(item, r, i));
    if (!blocks.length) return groupOf(item, view, [], blocks);
    const kept = indexed.filter(({ r }) => !isPlan(r));
    if (!kept.length && !view.stubs.length) return h('div', { class: 'tx-item plan-group' }, blocks);
    return groupOf(item, { ...view, drawable: kept.map(({ r }) => r) }, kept.map(({ i }) => i), blocks);
  }

  /** The folded group of the calls of `item`; `at` holds the row index of each drawable row when some rows were taken out, `after` the plan blocks that follow it. */
  function groupOf(item, view, at, after) {
    const rows = [...view.drawable, ...view.stubs];
    const live = rows.filter((r) => running(item, r)).length;
    const isRunning = live > 0;
    const held = rows.filter((r) => waiting(item, r)).length;
    // What waits has changed nothing yet: it is left out of the words and the figures of what was done.
    const sum = summarize(rows.filter((r) => !waiting(item, r)), t);
    const state = isRunning ? 'running' : held ? 'waiting' : 'done';
    // A group the user closed while agents run stays closed, but the running agents keep their rows under the header (FC-CGP-01), except in focus view.
    const open = ui.openGroups.has(item.i) || ((isRunning || held > 0) && !collapsing(item) && !ui.closedGroups.has(item.i));
    const peek = !open && isRunning && !collapsing(item) ? view.drawable.filter((r) => r.kind === 'agent' && running(item, r)) : [];
    const sentence = sum.sentence || (held ? phrase(t('tool.sum.waiting'), held) : rows.some((r) => r.ms) ? t('tool.thought', { time: format.duration(rows.find((r) => r.ms).ms, t) }) : t('tool.thinking'));
    const dotted = (cls, text) => h('span', { class: cls, text: ` \u00b7 ${text}` });
    const thinkOnly = rows.length > 0 && rows.every((r) => r.kind === 'think');
    const head = h('button', { type: 'button', class: `group-head ui-hit${thinkOnly ? ' think-only' : ''}`, 'data-act': 'group', 'aria-expanded': String(open) },
      h('span', { class: `mark${sum.blocked ? ' warn' : sum.failed ? ' fail' : ''}`, 'data-state': state, 'aria-hidden': 'true' }),
      h('span', { class: 'sentence', text: sentence }),
      sum.added || sum.removed ? h('span', { class: 'figs' }, sum.added ? h('span', { class: 'add', text: `+${format.figure(sum.added, t)}` }) : undefined, sum.removed ? h('span', { class: 'del', text: `\u2212${format.figure(sum.removed, t)}` }) : undefined) : undefined,
      h('span', { class: 'suffix' }, sum.blocked ? dotted('blocked-count', t('tool.blocked', { n: sum.blocked })) : undefined, sum.failed ? dotted('failed-count', t('tool.failed', { n: sum.failed })) : undefined, sum.stopped ? dotted('muted', t('tool.stopped', { n: sum.stopped })) : undefined,
        isRunning ? dotted('running-count', t('tool.running.n', { n: live })) : undefined, held && sum.count ? dotted('running-count', t('tool.waiting.n', { n: held })) : undefined),
      glyph(open ? 'chevron-down' : 'chevron-right', 'group-chev'));
    const wrap = h('div', { class: 'tx-item group', 'data-state': state }, head);
    if (open) {
      // At most `limit` full rows are in the DOM; the rest of the group is one button away (rows already fetched show at once, the others are
      // read from the file a page at a time), so no call of a group is ever out of reach.
      const shown = view.drawable.slice(0, view.limit);
      const hidden = view.drawable.length - shown.length;
      const waiting = view.remainingCalls;
      const list = h('div', { class: 'group-rows', role: 'list' }, shown.map((r, i) => row(item, r, at.length ? at[i] : i)),
        hidden + waiting > 0 ? h('button', { type: 'button', class: 'link-button more-calls', 'data-act': 'more-rows', text: t('tool.showMore', { n: Math.min(MORE_ROWS, hidden > 0 ? hidden : waiting) }) }) : undefined);
      if (state === 'done') list.append(h('button', { type: 'button', class: 'link-button collapse', 'data-act': 'group' }, t('tool.collapse'), glyph('chevron-down')));
      wrap.append(list);
    } else if (peek.length) {
      wrap.append(h('div', { class: 'group-rows peek', role: 'list' }, peek.map((r, i) => row(item, r, i))));
    }
    wrap.append(...after);
    return wrap;
  }

  /** One part (stdout or stderr) of a shell command's output: closed by default under a chevron (FC-SHL-11), dropped when empty. */
  function shellPart(item, rowIndex, text, labelKey) {
    const key = `${item.i}:${rowIndex}`;
    const full = ui.full.has(key);
    const body = full ? ui.full.get(key) : text;
    if (!body) return undefined;
    const lineTotal = body.replace(/\n$/, '').split('\n').length;
    const long = lineTotal > OUTPUT_LINES && !ui.unfolded.has(`s${key}`);
    const cut = rowIndex === 0 ? item.stdoutCut : item.stderrCut;
    const open = ui.openGroups.has(`s${key}`);
    const label = t(labelKey);
    const head = h('button', { type: 'button', class: 'shell-label ui-hit muted', 'data-act': 'shell-part', 'data-row': String(rowIndex), 'aria-expanded': String(open), 'aria-label': label, title: label }, glyph(open ? 'chevron-down' : 'chevron-right'), h('span', { text: label }));
    return h('div', { class: `shell-part${rowIndex === 1 ? ' err' : ''}` }, head, ...(open ? [
      h('pre', { class: `out code-text${long ? ' clipped' : ''}`, text: body.replace(/\n$/, '') }),
      long ? h('button', { type: 'button', class: 'link-button', 'data-act': 'more-out', 'data-fold': `s${key}`, text: t('tool.moreLines', { n: lineTotal - OUTPUT_LINES }) }) : undefined,
      cut && !full ? h('button', { type: 'button', class: 'link-button', 'data-act': 'full', 'data-row': String(rowIndex), text: t('tool.full') }) : undefined,
    ] : []));
  }

  /** A command the user ran with `!` (not a model tool call): the command after a `$` in a code box, then its output and errors. */
  function shell(item) {
    const command = item.command.replace(/^ /, '');
    const parts = [shellPart(item, 0, item.stdout, 'shell.stdout'), shellPart(item, 1, item.stderr, 'shell.stderr')].filter(Boolean);
    const body = h('div', { class: 'block cmd shell-box' },
      h('div', { class: 'cmd-line' }, h('span', { class: 'prompt', 'aria-hidden': 'true', text: '$' }), h('code', { class: 'code-text', text: command })));
    if (item.pending) body.append(h('div', { class: 'shell-label muted', text: t('shell.running') }));
    return h('div', { class: 'tx-item shell' },
      h('div', { class: 'shell-head muted' }, glyph('terminal'), h('span', { text: t('shell.label') }), stamp(item.ts)), body, parts);
  }

  /** The context window a compaction's "before" figure is a share of: the session's own window, or the large one when the figure does not fit it. */
  const windowOf = (before) => format.windowFor(before, ui.contextLimit);

  /** The divider of a compaction (owner, 2026-12-22): a wavy rule, the label "Compacted . 97% of 1M context . 14:32" ("Auto-compacted" for the CLI's own), the summary folded under it. */
  function compact(item) {
    const stampOf = format.localStamp(item.ts);
    const win = item.before === undefined ? undefined : windowOf(item.before);
    // The CLI records a `/compact` Familiar typed as manual: the host says which boundaries were its own.
    const suffix = item.auto || ui.ownCompactions.has(item.boundary) ? '.auto' : '';
    let label;
    if (win && stampOf) label = t(`trn.compact${suffix}`, { pct: Math.round((item.before / win) * 100), window: format.figure(win, t), time: clock(item.ts) });
    else if (stampOf) label = t(`trn.compact.time${suffix}`, { time: clock(item.ts) });
    else label = t(`trn.compact.plain${suffix}`);
    const open = ui.openGroups.has(`c${item.i}`);
    const labelNode = h('span', { class: 'label', text: label });
    if (stampOf) {
      const vars = { when: stampOf.full, utc: stampOf.utc };
      if (item.before === undefined) labelNode.title = t('trn.compact.tip.time', vars);
      else labelNode.title = t(item.after === undefined ? 'trn.compact.tip.before' : 'trn.compact.tip', { ...vars, before: format.figure(item.before, t), after: item.after === undefined ? '' : format.figure(item.after, t) });
    }
    const head = h('div', { class: 'divider wavy' }, waveSpan('rule'), hitArea(item.summary ? 'compact' : undefined, labelNode,
      item.summary ? h('button', { type: 'button', class: 'icon-button', 'data-act': 'compact', 'aria-expanded': String(open), 'aria-label': t(open ? 'trn.compact.hide' : 'trn.compact.show'), title: t(open ? 'trn.compact.hide' : 'trn.compact.show') }, glyph(open ? 'chevron-down' : 'chevron-right')) : undefined),
      waveSpan('rule'));
    const wrap = h('div', { class: 'tx-item compact' }, head);
    if (open && item.summary) markdownBox(wrap.appendChild(h('div', { class: 'block md summary' })), item.summary, `${item.i}:summary`);
    return wrap;
  }

  /** The status word of a task notice: our own word for the ones the CLI writes, else the word itself (as text). */
  const NOTICE_STATUS = Object.freeze({ completed: 'completed', failed: 'failed', stopped: 'stopped', killed: 'stopped' });
  const noticeStatus = (status) => (Object.prototype.hasOwnProperty.call(NOTICE_STATUS, status) ? t(`trn.notice.status.${NOTICE_STATUS[status]}`) : status);

  /** A system-injected user record (a background task that ended, a slash command, a local command's output): one compact line, detail folded (LC-195). */
  function notice(item) {
    const key = `n${item.i}`;
    const open = ui.openGroups.has(key);
    const text = item.variant === 'command' ? t('trn.notice.command', { name: item.name || '?' })
      : item.variant === 'task' ? item.summary || t('trn.notice.task')
        : item.summary || t('trn.notice.output.empty');
    const state = item.status === 'failed' ? 'failed' : item.status === 'stopped' || item.status === 'killed' ? 'stopped' : 'done';
    const label = t(open ? 'trn.notice.hide' : 'trn.notice.show');
    // One line (owner, 2026-12-25): a text that does not fit ends in an ellipsis and gets the chevron (transcript.js `fitNotice`), which shows it whole.
    // A failed notice shows the error glyph in the error colour, named for a screen reader; the text itself is always in the page.
    const mark = state === 'failed' ? markup(h('span', { class: 'glyph notice-error', role: 'img', 'aria-label': noticeStatus(item.status) }), svg('warning')) : glyph('info');
    const line = h('div', { class: 'notice-line ui-hit', 'data-act': item.detail || open ? 'notice' : undefined }, mark, h('span', { class: 'note-text', text }),
      item.status ? h('span', { class: 'notice-status', 'data-state': state, text: `\u00b7 ${noticeStatus(item.status)}` }) : undefined,
      h('button', { type: 'button', class: 'notice-toggle', 'data-act': 'notice', hidden: !(item.detail || open), 'aria-expanded': String(open), 'aria-label': `${text}${item.status ? `, ${noticeStatus(item.status)}` : ''}. ${label}`, title: label }, glyph(open ? 'chevron-down' : 'chevron-right')));
    const wrap = h('div', { class: `tx-item notice${open ? ' open' : ''}`, 'data-variant': item.variant, 'data-detail': item.detail ? '' : undefined }, line);
    if (open && item.detail) wrap.append(h('pre', { class: 'block notice-detail code-text', text: item.detail }));
    return wrap;
  }

  /** The words of an unsupported row, the type cut for the line. */
  const unsupportedText = (type) => t('trn.unsupported', { kind: String(type || '?').slice(0, 40) + (String(type || '').length > 40 ? '\u2026' : '') });

  /** What helps with a failed turn: a compaction when the context did not fit, signing in when the login was refused. */
  function errorAction(item) {
    if (item.signIn) return h('button', { type: 'button', class: 'link-button', 'data-act': 'sign-in', title: t('trn.signIn.hint'), text: t('trn.signIn') });
    if (!TOO_LONG.test(item.text || '')) return undefined;
    return h('button', { type: 'button', class: 'link-button compact-now-button', 'data-act': 'compact-now', title: t('trn.compactNow.hint'), text: t('trn.compactNow') });
  }

  /** A line a plugin logged: one quiet line of words, named by the plugin on hover and for a screen reader. Never markup, never a link. */
  function pluginLine(item) {
    return h('div', { class: 'tx-item note plugin-line', role: 'note', 'aria-label': item.name, title: item.name }, h('span', { class: 'note-text', text: item.text }));
  }

  function note(cls, name, text, action, ...more) {
    return h('div', { class: `tx-item note ${cls}` }, glyph(name), h('span', { class: 'note-text', text }), action, ...more);
  }

  /**
   * A note row on one line, like a notice (owner, 2026-12-25): the chevron after its text opens it whole when it does not fit (transcript.js
   * `fitNotice`); an error shows the error glyph, an exclamation mark, in the error colour and named for a screen reader.
   */
  function oneLine(el, item) {
    const open = ui.openGroups.has(`n${item.i}`);
    el.classList.add('one-line');
    if (open) el.classList.add('open');
    if (item.k === 'error') el.querySelector('.glyph').replaceWith(markup(h('span', { class: 'glyph notice-error', role: 'img', 'aria-label': t('trn.notice.status.failed') }), svg('warning')));
    const label = t(open ? 'trn.notice.hide' : 'trn.notice.show');
    const text = [...el.querySelectorAll('.note-text')].pop();
    text.after(h('button', { type: 'button', class: 'notice-toggle', 'data-act': 'notice', hidden: !open, 'aria-expanded': String(open), 'aria-label': `${el.querySelector('.note-text').textContent}. ${label}`, title: label }, glyph(open ? 'chevron-down' : 'chevron-right')));
  }

  /**
   * The text of a large record (over 1 MiB) drawn in pages, never refused: the first page is asked for when the record is first drawn, and a
   * button brings the next one for as long as there is one (`ui.large` holds the pages; `ui.askLarge` asks the host). The block is one text
   * node with an inner scroll, so the DOM stays small whatever the size. O(pages drawn).
   */
  function largeBody(item, rec, total) {
    if (!Number.isInteger(rec)) return [];
    let state = ui.large.get(rec);
    if (!state) {
      state = { parts: [], next: 0, total, waiting: true };
      ui.large.set(rec, state);
      ui.askLarge(item.i, rec, 0);
    }
    const left = state.next === undefined ? 0 : state.total - state.next;
    return [
      state.parts.length ? h('pre', { class: 'block notice-detail code-text large-text', tabindex: '0', text: state.parts.join('') }) : undefined,
      left > 0 ? h('button', { type: 'button', class: 'link-button', 'data-act': 'large-more', 'data-rec': String(rec), 'aria-disabled': String(state.waiting), text: t('trn.large.more', { size: format.size(left, t) }) }) : undefined,
    ].filter(Boolean);
  }

  function render(item) {
    let el;
    if (item.k === 'user') el = user(item);
    else if (item.k === 'assistant') el = reply(item);
    else if (item.k === 'tools') el = group(item);
    else if (item.k === 'compact') el = compact(item);
    else if (item.k === 'shell') el = shell(item);
    else if (item.k === 'notice') el = notice(item);
    else if (item.k === 'plugin') el = pluginLine(item);
    // Too long: the row offers the compaction itself, for when nothing was sent by itself (an old error, the setting off, another window).
    else if (item.k === 'error') el = note('error', 'error', item.text, errorAction(item),
      h('button', { type: 'button', class: 'mini-button report-link', 'data-report': 'transcript', 'aria-label': REPORT.reportLabel }));
    else if (item.k === 'interrupted') el = note('interrupted', 'info', t('trn.interrupted'), item.unread ? h('span', { class: 'note-text', text: unsupportedText(item.unread) }) : undefined);
    else if (item.k === 'large') {
      el = note('large', 'info', t('trn.large', { size: format.size(item.size, t) }), h('button', { type: 'button', class: 'link-button', 'data-act': 'open', text: t('trn.large.open') }), ...largeBody(item, item.rec, item.size));
    } else el = note('unsupported', 'info', unsupportedText(item.type));
    if (item.k === 'error' || item.k === 'interrupted' || item.k === 'unsupported') oneLine(el, item);
    el.dataset.i = String(item.i);
    el.dataset.k = item.k;
    return el;
  }

  return { render, clock, reachUser, pendingParts };
}

module.exports = { createItemRenderer, tallyText, MORE_ROWS, OUTPUT_LINES, COLLAPSE_ABOVE_LINES };
