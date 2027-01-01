'use strict';
// The plan file of a hook's plan card: "Edit plan" opens it beside the chat, the card then shows what is saved, and an approval is sent only
// for the text that was on screen. The CLI takes the file's text when an approval leaves the input unchanged
// (docs/chat-panel/spikes/edited-plan.md), so the file the request names is read again before every approval, whether an earlier read worked
// or not and wherever it is. How it may be read, and whether it may be edited, is core/card-plan-file.js's; the page never names one.
// Complexity: O(plan file) per change or answer; one watcher per open plan card with an editable file, closed with the card.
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
    /** Card item to `{ rec, watcher?, timer? }`, for the open cards whose request names a plan file. */
    this.watched = new Map();
    this.saves = undefined;
  }

  /**
   * A hook's plan card was added. From now on the file its request names (`item.planPath`) is read before every approval, whether or not it
   * could be read so far; `item.planCheck` resolves once it was looked at first. `saved` is the text a dropped tab had seen saved.
   */
  attach(rec, item, saved) {
    const named = namedPlanFile(item.request, this.configDir);
    if (!named) return;
    item.planSaved = saved;
    item.planPath = named.file;
    item.planEditable = named.editable;
    const entry = { rec };
    this.watched.set(item, entry);
    if (named.editable) this.follow(entry, item);
    if (named.file) {
      item.planCheck = this.read(rec, item);
      return;
    }
    item.planCheck = Promise.resolve();
    item.planUnsafe = true;
    item.planNote = 'unsafe';
    this.push(rec, item);
  }

  /** Watch the plans folder for `item`'s file, there or not yet. */
  follow(entry, item) {
    this.listenForSaves();
    try {
      entry.watcher = this.watchDir(path.dirname(item.planPath), (event, name) => {
        if (!name || String(name) === path.basename(item.planPath)) this.later(item);
      });
      entry.watcher.on('error', () => entry.watcher.close());
    } catch {
      // No such folder, or no watcher on this file system: the read before an approval still finds a change.
    }
  }

  listenForSaves() {
    if (this.saves) return;
    this.saves = this.editor.onSave((file, doc) => {
      for (const [item, { rec }] of this.watched) {
        if (item.planPath !== file) continue;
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

  /** Read the card's file into `item`; true when the text on the card changed. The card is drawn again when what it says did. */
  async read(rec, item) {
    const found = await readPlanFile(item.planPath);
    // Once an answer is on its way the card keeps the text it was given for: a retry sends that answer again.
    if (rec.disposed || item.state !== 'pending') return false;
    const said = () => [item.planRev, item.planSource, item.planNote, item.planEdit].join('|');
    const before = said();
    const changed = found.text !== undefined && this.take(item, found.text);
    item.planUnsafe = Boolean(found.unsafe);
    if (item.planUnsafe) item.planNote = 'unsafe';
    else if (item.planNote === 'unsafe') item.planNote = undefined;
    item.planEdit = item.planEditable && found.text !== undefined;
    if (said() !== before) this.push(rec, item);
    return changed;
  }

  /** `text` is what the file holds: the card shows it, and says who changed it. True when it is another text than the card had. */
  take(item, text) {
    const changed = text !== item.planText;
    if (changed) {
      card.setPlan(item, text);
      item.planNote = undefined;
    }
    item.planSource = text === item.request.toolInput.plan ? undefined : text === item.planSaved ? 'you' : 'disk';
    return changed;
  }

  sync(rec, item) {
    return item.planPath ? this.read(rec, item) : Promise.resolve(false);
  }

  /** Open the plan's own file; nothing for a card that does not offer it. */
  open(item) {
    return item.planEdit ? this.editor.open(item.planPath) : undefined;
  }

  /** Why an approval of the text `rev` marks cannot be sent now, or undefined when it may. Reads the file again. */
  async refusal(rec, item, rev) {
    await item.planCheck;
    await this.sync(rec, item);
    // Looked at after the read: a change the watcher applied meanwhile counts as well.
    if (rev !== item.planRev) return 'changed';
    if (item.planPath && this.editor.unsaved(item.planPath)) return 'unsaved';
    // The CLI reads that file, and writes an edited text into it: a link or no plain file is not approved at all.
    if (item.planUnsafe) return 'unsafe';
    return item.planText.trim() ? undefined : 'empty';
  }

  /**
   * The one gate of a plan approval, whatever asks (card, review tab, Bypass question, Retry): true when `rev` marks the text the file holds
   * now; else the card says why and is drawn again, which asks for the answer once more.
   */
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
