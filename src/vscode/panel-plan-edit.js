'use strict';
// The plan file of a hook's plan card: "Edit plan" opens it beside the chat, the card then shows what is saved, and an approval is sent only
// for the text that was on screen. The CLI takes the file's text when an approval leaves the input unchanged
// (docs/chat-panel/spikes/edited-plan.md), so the file is read again before every approval, whether Familiar opened it or not. Which file may
// be read is decided by core/card-plan-file.js; the page never names one. Complexity: O(plan file) per change or answer; one watcher per open
// plan card with a file, closed with the card.
const nodeFs = require('fs');
const path = require('path');
const vscode = require('vscode');
const card = require('../core/card-model');
const { namedPlanFile, readPlanFile } = require('../core/card-plan-file');

/** One save is several file events: they are read once. */
const SETTLE_MS = 50;

/** The editor calls, replaceable in tests. */
const editorOf = () => ({
  open: async (file) => {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: false });
  },
  unsaved: (file) => (vscode.workspace.textDocuments || []).some((d) => d.isDirty && d.uri.fsPath === file),
  onSave: (listener) => (vscode.workspace.onDidSaveTextDocument ? vscode.workspace.onDidSaveTextDocument((d) => listener(d.uri.fsPath, d)) : undefined),
});

class PlanFiles {
  /** `push(rec, item)` draws a card again; `life` has the timers; `watch(folder, listener)` returns `{ close() }` (a seam, `fs.watch`). */
  constructor({ configDir, life, push, editor = editorOf(), watch = (folder, listener) => nodeFs.watch(folder, listener) }) {
    this.configDir = configDir;
    this.life = life;
    this.push = push;
    this.editor = editor;
    this.watchDir = watch;
    /** Card item to `{ rec, watcher?, timer? }`, for the open cards with a plan file. */
    this.watched = new Map();
    this.saves = undefined;
  }

  /** A hook's plan card was added: `item.planCheck` resolves once its file was looked at. `saved` is the text a dropped tab had seen saved. */
  attach(rec, item, saved) {
    const file = namedPlanFile(item.request, this.configDir);
    if (!file) return;
    item.planSaved = saved;
    const entry = { rec };
    this.watched.set(item, entry);
    item.planCheck = this.read(rec, item, file).then(() => {
      if (!item.planFile || !this.watched.has(item)) return;
      this.listenForSaves();
      try {
        entry.watcher = this.watchDir(path.dirname(file), (event, name) => {
          if (!name || String(name) === path.basename(file)) this.later(item);
        });
        entry.watcher.on('error', () => entry.watcher.close());
      } catch {
        // No watcher on this file system: the read before an approval still finds a change.
      }
    });
  }

  listenForSaves() {
    if (this.saves) return;
    this.saves = this.editor.onSave((file, doc) => {
      for (const [item, { rec }] of this.watched) {
        if (item.planFile !== file) continue;
        item.planSaved = doc.getText();
        this.sync(rec, item).catch(() => undefined);
      }
    });
  }

  later(item) {
    const entry = this.watched.get(item);
    if (!entry) return;
    this.life.clearTimeout(entry.timer);
    entry.timer = this.life.setTimeout(() => this.sync(entry.rec, item).catch(() => undefined), SETTLE_MS);
  }

  /** Read `file` into `item`; true when what the card shows changed. The card is drawn again when it did. */
  async read(rec, item, file) {
    const found = await readPlanFile(file);
    if (rec.disposed || !card.PENDING_STATES.includes(item.state)) return false;
    item.planUnsafe = Boolean(found.unsafe);
    // A file that is gone or may not be read leaves the text on screen as it is.
    if (found.text === undefined) return false;
    item.planFile = file;
    return this.take(rec, item, found.text);
  }

  take(rec, item, text) {
    const changed = text !== item.planText;
    let source;
    if (text !== item.request.toolInput.plan) source = text === item.planSaved ? 'you' : 'disk';
    const drawn = item.planDrawn;
    item.planDrawn = true;
    if (!changed && source === item.planSource && drawn) return false;
    if (changed) {
      card.setPlan(item, text);
      item.planNote = undefined;
    }
    item.planSource = source;
    this.push(rec, item);
    return changed;
  }

  sync(rec, item) {
    return item.planFile ? this.read(rec, item, item.planFile) : Promise.resolve(false);
  }

  /** Open the plan's own file; nothing for a card without one. */
  open(item) {
    return item.planFile ? this.editor.open(item.planFile) : undefined;
  }

  /** Why an approval of the text `rev` marks cannot be sent now, or undefined when it may. Reads the file again. */
  async refusal(rec, item, rev) {
    await item.planCheck;
    if (rev !== undefined && rev !== item.planRev) return 'changed';
    if (await this.sync(rec, item)) return 'changed';
    // A card whose file appeared only now was never answered with it on screen.
    if (item.planFile && rev !== item.planRev) return 'changed';
    if (item.planFile && this.editor.unsaved(item.planFile)) return 'unsaved';
    // An unchanged input makes the CLI read the file: one we may not read is not approved. An edited text is sent itself.
    if (item.planUnsafe && item.planText === item.request.toolInput.plan) return 'unsafe';
    return item.planText.trim() ? undefined : 'empty';
  }

  /** True when the approval may be sent; else the card says why and is drawn again, which asks for the answer once more. */
  async approvable(rec, item, rev) {
    const why = await this.refusal(rec, item, rev);
    if (rec.disposed || item.state !== 'pending') return false;
    item.planNote = why;
    if (why) this.push(rec, item);
    return !why;
  }

  /** The card is closed or its tab is gone: its watcher and timer go. */
  release(item) {
    const entry = this.watched.get(item);
    if (!entry) return;
    this.watched.delete(item);
    this.life.clearTimeout(entry.timer);
    if (entry.watcher) entry.watcher.close();
  }

  dispose() {
    for (const item of [...this.watched.keys()]) this.release(item);
    if (this.saves) this.saves.dispose();
    this.saves = undefined;
  }
}

module.exports = { PlanFiles, SETTLE_MS };
