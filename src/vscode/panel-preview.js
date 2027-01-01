'use strict';
// The viewer tab (an editor tab beside the chat): a picture, a fenced block of a reply (`preview.open` from the chat page's Full view, then
// `preview.update` when its source changes) or a file, drawn by the chat page's own formats with zoom, pan, fit, Show source and Copy. One
// tab is reused. What it was opened from gives it a list to step through (preview-walk.js): the whole chat, a folder, or the pictures of the
// message being written; the neighbours are read ahead, one each way, and only those are held. A file is read here (the page never names a
// path) and watched while it is on show, so the preview follows it. A format that is source only, a binary file that is no picture and
// anything no format claims is not previewed. Content is untrusted: the page runs the policy of the chat page (core/render-csp.js) and this
// host takes from it only `ready`, `step`, `allow`, `message`, `close`, `copy`, `clip`, `code.open` and `edit`.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vscode = require('vscode');
const panelCopy = require('../core/panel-copy');
const { answerInOrder } = require('../core/clip-answer');
const { editorLanguage } = require('../core/code-language');
const notify = require('./notify');
const { openCodeDocument } = require('./panel-transcript');
const { renderCsp } = require('../core/render-csp');
const { viewerHtml } = require('../core/diagram-viewer');
const { isSourceOnly, restoredState, blockTitle } = require('../core/preview-viewer');
const { cleanTitle, MAX_CLIP_CHARS } = require('../core/panel-protocol');
const { isSessionId } = require('../core/ids');
const { realpathNoShare } = require('../core/safe-path');
const { pictureUrl } = require('../core/image-viewer');
const { imageExtension } = require('../core/composer-attachments');
const { blockPrint } = require('../core/preview-entries');
const { AHEAD_BYTES, FolderWalk } = require('./preview-walk');
const { readPicture } = require('./reply-images');
const { pagesOf } = require('../webview/renderers/drawio/source');
const { formatFor } = require('../webview/renderers/registry');
const { HEAD_CHARS } = require('../webview/renderers/detect');

const VIEW_TYPE = 'familiar.preview';
const NONCE_BYTES = 18;
const MEDIA_DIR = ['media', 'panel'];
const WEBVIEW_DIR = ['dist', 'webview'];
/** A save is often several file events; the file is read once after they stop. */
const RELOAD_MS = 100;
const NOOP = () => {};
/** A draw.io export: a picture that carries the diagram file inside it. */
const DRAWIO_EXPORT = /\.drawio\.(svg|png)$/i;

/** The user's own folders: a link into a network share is followed only inside one of them. */
const ownFolders = () => [os.homedir(), ...(vscode.workspace.workspaceFolders || []).map((folder) => folder.uri.fsPath)];

/** True when a format of the chat page draws this input. O(formats). */
const drawable = (input) => {
  const found = formatFor(input);
  return Boolean(found && found.format.preview && found.format.trust !== 'never');
};

/** The first HEAD_CHARS bytes of `file`, one character each. */
async function headOf(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_CHARS), 0, HEAD_CHARS, 0);
    return buffer.toString('latin1', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** `file` with its links followed; throws when it leads to a network share outside the `trusted` folders, or is not there. */
async function reach(file, trusted) {
  const real = await realpathNoShare(file, trusted);
  if (!real) throw new Error('not reachable');
  return real;
}

/** Throws unless `file` is a regular file: a pipe or a device put where the file was would never end. */
async function assertFile(file) {
  if (!(await fs.promises.stat(file)).isFile()) throw new Error('not a file');
}

/** The `data:` address of a picture file. O(size). */
async function urlOf(file, trusted) {
  const found = await readPicture(await reach(file, trusted));
  const url = found && pictureUrl(found.mime, found.data);
  if (!url) throw new Error('not a picture');
  return url;
}

/** The text of a file without a byte order mark. O(size). */
async function textOf(file, trusted) {
  const real = await reach(file, trusted);
  await assertFile(real);
  return (await fs.promises.readFile(real, 'utf8')).replace(/^\uFEFF/, '');
}

/** A PNG as the data URL the draw.io format reads. O(size). */
async function pngOf(file, trusted) {
  const real = await reach(file, trusted);
  await assertFile(real);
  return `data:image/png;base64,${(await fs.promises.readFile(real)).toString('base64')}`;
}

/**
 * The source of a draw.io export to be drawn as draw.io: one with several pages (the page picker), or a one-page SVG that no picture
 * format draws. Undefined otherwise: the picture itself (draw.io's own rendering) is the better view. O(size).
 */
async function drawnExport(file, trusted) {
  const kind = DRAWIO_EXPORT.exec(file);
  if (!kind) return undefined;
  const png = kind[1].toLowerCase() === 'png';
  const load = png ? pngOf : textOf;
  try {
    const source = await load(file, trusted);
    const pages = await pagesOf(source);
    if (!pages || (pages.length === 1 && (png || drawable({ name: path.basename(file), head: source })))) return undefined;
    return { load, source };
  } catch {
    return undefined;
  }
}

/** The states that wait for the reader's button: outside the project, a link out of its folder, a sign-in file. */
const HELD_STATES = new Set(['ask', 'linked', 'secret']);

class PreviewPanel {
  /**
   * `extensionPath` is the folder of the extension; `openEditor(file)` opens a file in the editor and `openCode(text, language)` a code block;
   * `goneReason(sessionId)` says why a session is
   * no longer there (undefined while it is); `walkOf(entry)` gives the list of a chat tab; `copy` and `watch` are test seams.
   */
  constructor({ extensionPath, openEditor, goneReason = async () => undefined, walkOf = () => undefined, copy = (text) => vscode.env.clipboard.writeText(text), watch = fs.watch, reloadMs = RELOAD_MS, openCode = openCodeDocument }) {
    this.walkOf = walkOf;
    this.walk = undefined;
    this.at = undefined;
    this.ahead = new Map();
    this.seq = 0;
    this.uses = 0;
    this.pressed = 0;
    this.stepping = false;
    this.extensionPath = extensionPath;
    this.openEditor = openEditor;
    this.openCode = openCode;
    this.goneReason = goneReason;
    this.copy = copy;
    this.watch = watch;
    this.reloadMs = reloadMs;
    this.panel = undefined;
    this.ready = false;
    this.current = undefined;
    this.listeners = [];
    this.watcher = undefined;
    this.timer = undefined;
  }

  /** Handle the chat page's `preview.*`. A block is named by its chat tab and its place there. */
  register(router) {
    router.on('preview.open', (entry, msg) => this.showBlock(`${entry.key}|${msg.key}`, msg, entry.state.sessionId, this.walkOf(entry)));
    router.on('preview.update', (entry, msg) => this.updateBlock(`${entry.key}|${msg.key}`, msg.source));
    return this;
  }

  /** The serializer that brings a restored tab back. */
  serialize() {
    return vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, { deserializeWebviewPanel: (panel, state) => this.revive(panel, state) });
  }

  /** Show a block, with `walk` the list of its chat. False, and nothing opens or changes, when no format draws it. */
  showBlock(id, { lang, source, title }, session, walk = undefined) {
    // The page offers no preview for a fence without a language, so the host takes none.
    if (!lang || !drawable({ lang, head: source })) return false;
    const shown = this.use(walk, { id, lang, source, session, name: '', title: title || blockTitle(lang, source, panelCopy.copy) });
    if (shown && walk) this.settle({ key: blockPrint(lang, source) }).catch(NOOP);
    return shown;
  }

  updateBlock(id, source) {
    if (!this.current || this.current.id !== id || !drawable({ lang: this.current.lang, head: source })) return false;
    this.current.source = source;
    this.send();
    return true;
  }

  /**
   * Show `file` (an absolute path that was checked to be a file), with the other files of its folder to step through. `trusted` are the
   * folders that count beside the user's own. Resolves false when it is not one to draw: the caller opens it in the editor.
   */
  async openFile(file, trusted = []) {
    this.seq += 1;
    const mine = this.seq;
    const content = await this.read(file, [...trusted, ...ownFolders()]);
    if (content === undefined) return false;
    // Something newer was asked for while the file was read: it stays on show.
    if (mine !== this.seq) return true;
    const walk = new FolderWalk({ folder: path.dirname(file), drawable, read: (f, own) => this.read(f, [...own, ...ownFolders()]) });
    const shown = this.use(walk, content);
    if (shown) await this.settle({ key: `f:${file}` });
    return shown;
  }

  /** Show the entry `target` of `walk`, as the reader's click on it; one that is gone says so. */
  async open(walk, target) {
    this.seq += 1;
    const mine = this.seq;
    const found = await walk.load(target, { asked: true }).catch(() => undefined);
    if (mine !== this.seq) return false;
    const shown = this.use(walk, this.contentOf(target, found, walk.owner));
    if (shown) await this.settle(target);
    return shown;
  }

  /** What the tab shows for `entry`: its content, or the state that stands in for it. */
  contentOf(entry, found, session) {
    if (found && !found.ask && !found.unreadable) return { ...found, session };
    const name = (found && (found.ask || found.unreadable)) || entry.label || '';
    let state = 'gone';
    if (found) state = found.ask ? found.why || 'ask' : 'unreadable';
    return { id: entry.key || entry.id || state, state, name, title: name || panelCopy.copy('prv.image'), lang: '', source: '', session };
  }

  /** Make `walk` the list of the tab and show `content`. */
  use(walk, content) {
    // A step or an open still being read was for what is replaced: it is dropped.
    this.seq += 1;
    this.uses += 1;
    this.pressed = 0;
    this.walk = walk;
    this.at = undefined;
    this.ahead.clear();
    return this.show(content);
  }

  /** Find where the entry on show stands in its list, which is built now, and read its neighbours ahead. */
  async settle(target) {
    const { walk } = this;
    if (!walk) return;
    const mine = this.uses;
    await walk.refresh();
    // Another content of the same list may have been put on show while it was built.
    if (this.walk !== walk || this.uses !== mine) return;
    const index = walk.indexOf(target.key);
    this.at = index < 0 ? undefined : walk.entries[index].key;
    this.navigate();
    await this.readAhead();
  }

  /** Where the entry on show stands, or undefined for one that is in no list. */
  position() {
    const index = this.walk && this.at !== undefined ? this.walk.indexOf(this.at) : -1;
    return index < 0 ? undefined : { at: index + 1, count: this.walk.entries.length, message: Boolean(this.walk.message && this.walk.entries[index].item !== undefined) };
  }

  navigate() {
    this.post({ type: 'nav', nav: this.position() || null });
  }

  /** The chat of session `session` gained records: the count rises and the entry on show stays. */
  async grown(session) {
    const { walk } = this;
    if (!walk || !this.panel || walk.owner !== session || this.at === undefined) return;
    await walk.refresh();
    if (this.walk !== walk) return;
    this.navigate();
    await this.readAhead();
  }

  /** Hold the content of the neighbours of the entry on show, one each way, and nothing else; never a file that waits for the reader. */
  async readAhead() {
    const { walk } = this;
    const index = walk && this.at !== undefined ? walk.indexOf(this.at) : -1;
    if (index < 0) return;
    const near = [walk.entries[index - 1], walk.entries[index + 1]].filter(Boolean);
    for (const key of this.ahead.keys()) if (!near.some((entry) => entry.key === key)) this.ahead.delete(key);
    await Promise.all(near.filter((entry) => !this.ahead.has(entry.key)).map(async (entry) => {
      const found = await walk.load(entry, { asked: false, most: AHEAD_BYTES }).catch(() => undefined);
      if (this.walk === walk && found && !found.ask && !found.unreadable) this.ahead.set(entry.key, found);
    }));
  }

  /**
   * The first entry still there from `places` entries before (negative) or after the one on show, as `{ entry, found, held, passed, note }`; `passed`
   * are the keys found gone on the way. O(entries) plus a load for each entry passed.
   */
  async seek(walk, places, mine) {
    const by = Math.sign(places);
    // One reading of the list: what is passed leaves it after the search, so no place moves under it.
    const { entries } = walk;
    const from = walk.indexOf(this.at);
    const passed = [];
    let note = '';
    const first = Math.max(0, Math.min(entries.length - 1, from + places));
    for (let i = first; from >= 0 && i !== from && entries[i] && mine === this.seq && this.walk === walk; i += by) {
      const entry = entries[i];
      let held = this.ahead.get(entry.key);
      // Content read ahead from a file that has gone since is not shown: the entry is loaded, and so found gone.
      if (held && held.file && await fs.promises.access(held.file).then(() => false, () => true)) held = undefined;
      const found = held || await walk.load(entry, { asked: false }).catch(() => undefined);
      if (found && !found.unreadable) return { entry, found, held: Boolean(held), passed, note };
      note = panelCopy.copy(found ? 'prv.unreadable' : 'prv.missing', { name: entry.label || panelCopy.copy('prv.image') });
      passed.push(entry.key);
    }
    return { passed, note };
  }

  /** One entry back (`by` -1) or on (1). Presses made while one is being answered are added up and answered together. */
  async step(by) {
    if (!this.walk || this.at === undefined) return;
    this.pressed += by;
    if (this.stepping) return;
    this.stepping = true;
    try {
      while (this.pressed) {
        const places = this.pressed;
        this.pressed = 0;
        await this.move(places);
      }
    } finally {
      this.stepping = false;
    }
  }

  /** Go `places` entries back (negative) or on. Entries that are gone are passed with a quiet note; the ends stop. */
  async move(places) {
    const { walk } = this;
    if (!walk || this.at === undefined) return;
    this.seq += 1;
    const mine = this.seq;
    const { entry, found, held, passed, note } = await this.seek(walk, places, mine);
    // What was found gone stays out, also when a newer step overtook this one.
    if (passed.length) walk.forget(passed);
    if (mine !== this.seq || this.walk !== walk) return;
    if (!entry) {
      // Everything from there on is gone: what lies between is one step away.
      if (Math.abs(places) > 1) this.pressed += Math.sign(places);
      if (note) this.post({ type: 'note', text: note });
      this.navigate();
      return;
    }
    this.at = entry.key;
    this.show({ ...this.contentOf(entry, found, walk.owner), note });
    if (held && found.file) await this.catchUp(found.file);
    // Not awaited: the next press does not wait for the neighbours to be read.
    this.readAhead().catch(NOOP);
  }

  /** The reader's yes to a file that waits for it. */
  async allow() {
    const { walk } = this;
    const index = walk && this.current && HELD_STATES.has(this.current.state) ? walk.indexOf(this.at) : -1;
    if (index < 0) return;
    const entry = walk.entries[index];
    this.seq += 1;
    const mine = this.seq;
    const found = await walk.load(entry, { asked: true }).catch(() => undefined);
    if (mine === this.seq && this.walk === walk) this.show(this.contentOf(entry, found, walk.owner));
  }

  /** What `file` holds to draw, or undefined. */
  async read(file, trusted) {
    const name = path.basename(file);
    if (isSourceOnly(name)) return undefined;
    const shared = { id: file, file, name, trusted, title: cleanTitle(name, name) };
    try {
      const drawn = await drawnExport(file, trusted);
      if (drawn) return { ...shared, lang: 'drawio', ...drawn };
      const real = await reach(file, trusted);
      await assertFile(real);
      const head = await headOf(real);
      if (imageExtension(Buffer.from(head, 'latin1'))) return { ...shared, lang: '', source: '', url: await urlOf(file, trusted), load: urlOf };
      if (head.includes('\0') || !drawable({ name, head })) return undefined;
      return { ...shared, lang: '', source: await textOf(file, trusted), load: textOf };
    } catch {
      return undefined;
    }
  }

  /** Put `content` on show, in the tab there is or in a new one (`panel` is a restored tab). */
  show(content, panel) {
    this.current = content;
    this.follow(content.file);
    if (this.panel && !panel) {
      this.panel.title = content.title;
      this.panel.reveal(undefined, false);
      this.send();
      return true;
    }
    return this.attach(panel || this.create(content.title), content.title);
  }

  options() {
    return { enableScripts: true, localResourceRoots: [MEDIA_DIR, WEBVIEW_DIR].map((dir) => vscode.Uri.file(path.join(this.extensionPath, ...dir))) };
  }

  create(title) {
    // The drawing of a large source is expensive to rebuild: it keeps its zoom and position while its tab is in the background.
    return vscode.window.createWebviewPanel(VIEW_TYPE, title, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, { ...this.options(), retainContextWhenHidden: true });
  }

  attach(panel, title) {
    this.panel = panel;
    this.ready = false;
    panel.title = title;
    this.listeners.push(panel.webview.onDidReceiveMessage((msg) => this.onMessage(msg)), panel.onDidDispose(() => this.closed()));
    try {
      panel.webview.options = this.options();
      panel.webview.html = this.html(panel, title);
    } catch (e) {
      console.error('Familiar preview panel could not load:', e && e.message);
      panel.dispose();
      return false;
    }
    return true;
  }

  html(panel, title) {
    const uri = (dir, file) => panel.webview.asWebviewUri(vscode.Uri.file(path.join(this.extensionPath, ...dir, file))).toString();
    return viewerHtml({
      cspSource: panel.webview.cspSource, nonce: crypto.randomBytes(NONCE_BYTES).toString('hex'), title, copy: panelCopy.previewCopy(), csp: renderCsp(),
      scriptUri: uri(WEBVIEW_DIR, 'preview.js'), styleUri: uri(MEDIA_DIR, 'diagram-viewer.css'),
      // The Markdown cells of a notebook are styled as in the chat.
      extraStyleUris: [uri(WEBVIEW_DIR, 'renderers.css'), uri(MEDIA_DIR, 'transcript.css')],
      assetBase: uri(WEBVIEW_DIR, ''),
    });
  }

  /** A restored tab: its state is checked again and a file is read again. */
  async revive(panel, state) {
    const saved = restoredState(state);
    if (this.panel || !saved) {
      panel.dispose();
      return;
    }
    const content = saved.file ? await this.read(saved.file, ownFolders()) : drawable({ lang: saved.lang, head: saved.source }) && { id: 'restored', name: '', ...saved };
    const gone = isSessionId(state.session) && await this.goneReason(state.session);
    if (!content || gone || this.panel) panel.dispose();
    else this.show({ ...content, session: state.session }, panel);
  }

  /** Close the preview when what it shows was opened from the chat tab of session `sessionId`. */
  closeOf(sessionId) {
    if (this.current && this.current.session === sessionId) this.dispose();
  }

  /**
   * `ready` from the page, `step` to a neighbour, `allow` a file outside the session's folders, `message` to go to where the entry comes
   * from, `close` for Esc, `copy`, `edit`, and `clip` and `code.open` (the buttons inside a drawn notebook); anything else is dropped.
   */
  onMessage(msg) {
    if (!msg || typeof msg !== 'object' || !this.current) return;
    if (msg.type === 'ready') {
      this.ready = true;
      this.send();
    } else if (msg.type === 'step' && (msg.by === 1 || msg.by === -1)) {
      this.step(msg.by).catch(NOOP);
    } else if (msg.type === 'allow') {
      this.allow().catch(NOOP);
    } else if (msg.type === 'message' && this.position() && this.position().message) {
      Promise.resolve(this.walk.message(this.walk.entries[this.walk.indexOf(this.at)])).catch(NOOP);
    } else if (msg.type === 'close' && this.walk && this.walk.back) {
      const { back } = this.walk;
      this.dispose();
      Promise.resolve(back()).catch(NOOP);
    } else if (msg.type === 'copy') {
      this.clip(this.current.source);
    } else if (msg.type === 'clip' && typeof msg.text === 'string' && msg.text.length <= MAX_CLIP_CHARS) {
      this.clip(msg.text);
    } else if (msg.type === 'code.open' && typeof msg.text === 'string' && msg.text.length <= MAX_CLIP_CHARS) {
      // An untitled document; nothing is run or written.
      const language = editorLanguage(typeof msg.language === 'string' ? msg.language : '');
      Promise.resolve(this.openCode(msg.text, language)).catch(() => notify.warn(panelCopy.copy('code.openFailed')));
    } else if (msg.type === 'edit' && this.current.file) {
      Promise.resolve(this.openEditor(this.current.file)).catch(NOOP);
    }
  }

  /** Write the clipboard and tell the page whether it holds the text: its button shows it. Never rejects. */
  clip(text) {
    return answerInOrder(this, () => this.copy(text), (ok) => this.post({ type: 'clipped', ok }));
  }

  send() {
    if (!this.current) return;
    const { id, lang, name, source, file, title, session, url, state, note } = this.current;
    this.post({
      type: 'show', id, lang, name, source, title, nav: this.position() || null,
      ...(file ? { file } : {}), ...(session ? { session } : {}), ...(url ? { url } : {}), ...(state ? { state } : {}), ...(note ? { note } : {}),
    });
    // A note is said once: a later redraw does not bring it back.
    delete this.current.note;
  }

  /** A page that is not ready yet gets the content on its `ready`. */
  post(message) {
    if (this.panel && this.ready) Promise.resolve(this.panel.webview.postMessage(message)).catch(NOOP);
  }

  /** Watch the folder of `file` (a save that renames a new file over the old one keeps being seen), or nothing for a block. */
  follow(file) {
    this.unfollow();
    if (!file) return;
    const name = path.basename(file);
    try {
      this.watcher = this.watch(path.dirname(file), { persistent: false }, (_event, changed) => {
        if (changed && changed.toString() !== name) {
          this.folderChanged();
          return;
        }
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.reload(file).catch(NOOP), this.reloadMs);
      });
      this.watcher.on('error', NOOP);
    } catch {
      // A folder that cannot be watched: the preview shows the file as it was opened.
    }
  }

  /** A file came or went beside the one on show: the count of a folder's list follows. */
  folderChanged() {
    if (!this.walk || !this.walk.folderChanges || this.at === undefined) return;
    clearTimeout(this.listTimer);
    this.listTimer = setTimeout(() => this.settle({ key: this.at }).catch(NOOP), this.reloadMs);
  }

  unfollow() {
    clearTimeout(this.listTimer);
    clearTimeout(this.timer);
    if (this.watcher) this.watcher.close();
    this.watcher = undefined;
  }

  /** Send the file on show again when it changed after it was read ahead. */
  async catchUp(file) {
    const shown = this.current;
    if (!shown || shown.file !== file) return;
    const value = await shown.load(file, shown.trusted).catch(() => undefined);
    const held = shown.url ? 'url' : 'source';
    if (value === undefined || this.current !== shown || value === shown[held]) return;
    shown[held] = value;
    this.send();
  }

  /** Read the file on show again and send it (the page redraws only a changed one); a file that cannot be read is said to be gone. */
  async reload(file) {
    const shown = this.current;
    if (!shown || shown.file !== file) return;
    let value;
    try {
      value = await shown.load(file, shown.trusted);
    } catch {
      if (this.current && this.current.file === file) this.post({ type: 'gone' });
      return;
    }
    if (!this.current || this.current.file !== file) return;
    this.current[shown.url ? 'url' : 'source'] = value;
    this.send();
  }

  closed() {
    this.unfollow();
    for (const listener of this.listeners) listener.dispose();
    this.listeners = [];
    this.panel = undefined;
    this.ready = false;
    this.current = undefined;
    this.walk = undefined;
    this.at = undefined;
    this.seq += 1;
    this.ahead.clear();
  }

  dispose() {
    const panel = this.panel;
    this.closed();
    if (panel) panel.dispose();
  }
}

module.exports = { PreviewPanel, VIEW_TYPE };
