'use strict';
// The problems Familiar saw on this machine (no `vscode` import): a small ring bounded by count and age, kept in the
// extension's global state and never sent anywhere. An entry is stored as catalogue codes and a few values of closed
// shapes, so no text of an error, no title and no path can be in it.
const catalogue = require('./issue-catalogue');

const STORE_KEY = 'familiar.issueLog';
const MAX_ENTRIES = 40;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_STEPS = 8;
/** A repeat within this time is the same occurrence (a failing listing is polled every few seconds). */
const REPEAT_MS = 60000;
const DURING = Object.freeze({ working: 'while the session was working', waiting: 'while the session was waiting for an answer' });
const CLI_CODE = /^(E[A-Z]{2,20}|EXIT_\d{1,5}|UNKNOWN)$/;
const MAX_FRAMES = 5;
// The only files a frame may name. No function name is kept: a forged "at ..." line in an error message could plant text in it.
const OWN_PATHS = '(?:dist\\/extension|dist\\/webview\\/(?:transcript|report|diagram-viewer|image-viewer)|media\\/panel\\/(?:panel|composer|composer-logic|cards|card-logic|history))\\.js';
/** `dist/file.js:12`: what `framesOf` writes. */
const FRAME = new RegExp(`^${OWN_PATHS}:\\d{1,7}$`);
const OWN_FILE = new RegExp(`^\\/?(${OWN_PATHS})$`);
const STACK_LINE = /^\s*at [^\n]*?((?:[a-z][a-z0-9+.-]*:\/\/|\/|[A-Za-z]:\/)[^()\n]*?):(\d{1,7}):\d{1,7}\)?$/;
const MAX_STACK_CHARS = 8000;

/**
 * The frames of `stack` that are in Familiar's own files under `root` (the extension folder, or the page's resource address):
 * the relative `file:line` only. Every other line is dropped. O(length).
 */
function framesOf(stack, root) {
  if (typeof stack !== 'string' || typeof root !== 'string' || !root) return [];
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '');
  const out = [];
  for (const line of stack.slice(0, MAX_STACK_CHARS).split('\n')) {
    const found = STACK_LINE.exec(line);
    if (!found) continue;
    const path = found[1].replace(/\\/g, '/').replace(/^file:\/\//, '').split('?')[0];
    const file = path.includes(`${base}/`) ? OWN_FILE.exec(path.slice(path.indexOf(`${base}/`) + base.length)) : null;
    if (file) out.push(`${file[1]}:${found[2]}`);
    if (out.length === MAX_FRAMES) break;
  }
  return out;
}

const stepsOf = (raw) => (Array.isArray(raw) ? raw.filter((s) => catalogue.actionOf(s)).slice(-MAX_STEPS) : []);

/** The entry with only values of the closed shapes, or undefined when its code or time is not one. */
function clean(raw) {
  if (!raw || !Number.isFinite(raw.at) || !catalogue.entryOf(raw.code)) return undefined;
  const entry = {
    at: raw.at,
    first: Number.isFinite(raw.first) ? raw.first : raw.at,
    count: Number.isInteger(raw.count) && raw.count > 0 ? raw.count : 1,
    code: raw.code,
    steps: stepsOf(raw.steps),
  };
  if (Object.prototype.hasOwnProperty.call(DURING, raw.during)) entry.during = raw.during;
  if (typeof raw.cli === 'string' && CLI_CODE.test(raw.cli)) entry.cli = raw.cli;
  const frames = Array.isArray(raw.frames) ? raw.frames.filter((f) => typeof f === 'string' && FRAME.test(f)).slice(0, MAX_FRAMES) : [];
  if (frames.length) entry.frames = frames;
  return entry;
}

const sameProblem = (a, b) => a.code === b.code && a.during === b.during && a.cli === b.cli;

/** A stored entry in words: `{ id, code, feature, severity, cause, effect, time, firstSeen, count, steps }`. */
function describe(entry) {
  const known = catalogue.entryOf(entry.code);
  return {
    id: [entry.code, entry.during || '', entry.cli || ''].join('|'),
    code: entry.code,
    feature: known.feature,
    severity: known.severity,
    cause: entry.during ? `${known.cause} ${DURING[entry.during]}` : known.cause,
    effect: [known.effect, entry.cli ? `(${entry.cli})` : '', entry.frames ? `at ${entry.frames.join(' < ')}` : ''].filter(Boolean).join(' '),
    time: new Date(entry.at).toISOString(),
    firstSeen: new Date(entry.first).toISOString(),
    count: entry.count,
    steps: entry.steps.map(catalogue.actionOf),
  };
}

class IssueLog {
  /** `memento` is `{ get(key), update(key, value) }`; without one the log lives in memory. */
  constructor({ memento, clock = Date.now } = {}) {
    this.memento = memento;
    this.clock = clock;
    /** The last actions of the user in this window, oldest first; in memory only. */
    this.trail = [];
    const stored = memento && memento.get(STORE_KEY);
    this.entries = this.bounded(Array.isArray(stored) ? stored.map(clean).filter(Boolean) : []);
  }

  bounded(entries) {
    const oldest = this.clock() - MAX_AGE_MS;
    return entries.filter((e) => e.at >= oldest).slice(-MAX_ENTRIES);
  }

  /** Remember what the user did (a code of the catalogue's actions). O(1). */
  step(code) {
    if (!catalogue.actionOf(code)) return;
    this.trail.push(code);
    if (this.trail.length > MAX_STEPS) this.trail.shift();
  }

  /** Record one problem; the same problem again is counted and moves to the end with the new time. O(entries). */
  add(code, { during, cli, frames } = {}) {
    const entry = clean({ at: this.clock(), code, during, cli, frames, steps: this.trail });
    if (!entry) return;
    const before = this.entries.find((e) => sameProblem(e, entry));
    if (before && entry.at - before.at < REPEAT_MS) return;
    if (before) Object.assign(entry, { first: before.first, count: before.count + 1 });
    this.entries = this.bounded([...this.entries.filter((e) => e !== before), entry]);
    this.save();
  }

  /** The problems, newest first. */
  list() {
    return this.bounded(this.entries).reverse().map(describe);
  }

  clear() {
    this.entries = [];
    this.save();
  }

  save() {
    if (this.memento) Promise.resolve(this.memento.update(STORE_KEY, this.entries)).catch(() => undefined);
  }
}

module.exports = { IssueLog, framesOf, STORE_KEY, MAX_ENTRIES, MAX_AGE_MS };
