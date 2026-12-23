'use strict';
// "Report Issue": the local problem log, the dialog's host side and the one way a report leaves Familiar, which is the user
// opening a prefilled GitHub page. Nothing here sends anything. With `familiar.reportIssue.enabled` off it records nothing,
// deletes what it had and shows nothing.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vscode = require('vscode');
const notify = require('./notify');
const { cfg, configuredClaude } = require('./editor');
const report = require('../core/report');
const catalogue = require('../core/issue-catalogue');
const { IssueLog, framesOf, STORE_KEY } = require('../core/issue-log');
const { FEATURE_IDS } = require('../core/report-features');
const { parseInbound, message, PROTOCOL_VERSION } = require('../core/panel-protocol');
const { reportHtml } = require('../core/report-html');

const SETTING = 'reportIssue.enabled';
const VIEW_TYPE = 'familiar.report';
const KEPT_FOLDERS = 5;
/** The dialog's messages; `report.ready` and `report.close` are only sent by the tab of its own. */
const PANEL_MESSAGES = Object.freeze(['report.ready', 'report.close', 'report.open', 'report.preview', 'report.clear', 'report.submit', 'report.fault']);
const MEDIA = ['media', 'panel'];
const WEBVIEW = ['dist', 'webview'];

const isEnabled = () => cfg().get(SETTING) !== false;

/** The names the redaction takes out, read now. A user or host that cannot be read is left out. */
function ownNames() {
  let user;
  try {
    ({ username: user } = os.userInfo());
  } catch {
    user = process.env.USER;
  }
  return { home: os.homedir(), user, host: os.hostname() };
}

/** `folder` with the home folder written as `~`. */
const shownFolder = (folder) => (folder.startsWith(os.homedir()) ? `~${folder.slice(os.homedir().length)}` : folder);

/** What a preview was made of; a Submit of anything else is not sent. */
const formKey = (msg, images) => JSON.stringify([msg.problem, msg.feature, msg.notes, msg.include, msg.diagnostics, images]);

class Reporter {
  /** `probe` is the CLI version probe, `panels` the ChatPanels (activeEntry, post, router). */
  constructor({ context, probe, panels }) {
    this.context = context;
    this.probe = probe;
    this.panels = panels;
    this.log = new IssueLog({ memento: context.globalState });
    /** What each dialog last showed (by its chat tab, or the tab of its own): Submit sends exactly that. */
    this.previews = new WeakMap();
    this.folderRoot = context.globalStorageUri ? path.join(context.globalStorageUri.fsPath, 'reports') : undefined;
    this.onRejection = (reason) => this.hostRejection(reason);
    process.on('unhandledRejection', this.onRejection);
    this.apply();
  }

  dispose() {
    process.removeListener('unhandledRejection', this.onRejection);
    notify.setProblems(undefined);
    if (this.tab) this.tab.dispose();
  }

  /** Follow the setting, at start and when it changes: off deletes the log and the saved report files. */
  apply() {
    const on = isEnabled();
    notify.setProblems(on ? this : undefined);
    if (!on) this.forget();
    for (const entry of this.panels.entries.values()) this.tellPanel(entry);
  }

  forget() {
    this.log.clear();
    this.log.trail = [];
    if (this.context.globalState.get(STORE_KEY) !== undefined) Promise.resolve(this.context.globalState.update(STORE_KEY, undefined)).catch(() => undefined);
    if (this.folderRoot) fs.promises.rm(this.folderRoot, { recursive: true, force: true }).catch(() => undefined);
    if (this.tab) this.tab.dispose();
  }

  tellPanel(entry) {
    this.panels.post(entry, message('report.enabled', { on: isEnabled() }));
  }

  // ---------- recording (silent: nothing is shown) ----------

  /** A notification of notify.js: the catalogue entry its text selects, recorded. Returns the code. */
  notice(level, text) {
    const code = catalogue.codeOfMessage(text, level === 'error' ? catalogue.UNLISTED_ERROR : catalogue.UNLISTED_WARNING);
    this.record(code);
    return code;
  }

  record(code, extra) {
    if (isEnabled()) this.log.add(code, extra);
  }

  step(code) {
    if (isEnabled()) this.log.step(code);
  }

  hostRejection(reason) {
    const frames = framesOf(reason && reason.stack, this.context.extensionPath);
    if (frames.length) this.record('host.rejection', { frames });
  }

  // ---------- the dialog ----------

  /**
   * Open the dialog, on the problem `code` or the newest one of `feature`: in the chat tab `entry` (the active one by default),
   * else in a tab of its own. Does nothing when reporting is off; returns whether it opened.
   */
  show({ code, feature, entry = this.panels.activeEntry() } = {}) {
    if (!isEnabled()) return false;
    const wanted = message('report.show', { ...(code ? { code } : {}), ...(FEATURE_IDS.includes(feature) ? { feature } : {}) });
    if (entry) {
      this.panels.post(entry, wanted);
      return true;
    }
    this.wanted = wanted;
    if (this.tab) {
      this.tab.reveal();
      this.postTab(wanted);
    } else this.openTab();
    return true;
  }

  openTab() {
    const uri = (dir, file) => vscode.Uri.file(path.join(this.context.extensionPath, ...dir, file));
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, 'Report Issue', vscode.ViewColumn.Active, {
      enableScripts: true, localResourceRoots: [MEDIA, WEBVIEW].map((dir) => uri(dir, '')),
    });
    this.tab = panel;
    const listener = panel.webview.onDidReceiveMessage((raw) => this.onTabMessage(raw));
    panel.onDidDispose(() => {
      listener.dispose();
      this.tab = undefined;
    });
    const src = (dir, file) => panel.webview.asWebviewUri(uri(dir, file)).toString();
    panel.webview.html = reportHtml({
      cspSource: panel.webview.cspSource, nonce: crypto.randomBytes(16).toString('hex'), protocol: PROTOCOL_VERSION,
      styleUri: src(MEDIA, 'panel.css'), reportStyleUri: src(MEDIA, 'report.css'), scriptUri: src(WEBVIEW, 'report.js'),
    });
  }

  postTab(msg) {
    if (this.tab) Promise.resolve(this.tab.webview.postMessage(msg)).catch(() => undefined);
  }

  onTabMessage(raw) {
    const parsed = parseInbound(raw);
    if (!parsed.ok) return;
    const { msg } = parsed;
    if (msg.type === 'report.ready') {
      this.postTab(message('report.enabled', { on: isEnabled() }));
      if (this.wanted) this.postTab(this.wanted);
    } else if (msg.type === 'report.close') {
      this.tab.dispose();
    } else if (PANEL_MESSAGES.includes(msg.type)) {
      this.handle(this.tab, (reply) => this.postTab(reply), msg).catch(() => this.postTab(message('report.done', { state: 'failed', files: [], folder: '' })));
    }
  }

  /** A message of the dialog in a chat tab. */
  fromPanel(entry, msg) {
    return this.handle(entry, (reply) => this.panels.post(entry, reply), msg);
  }

  async handle(dialog, post, msg) {
    if (!isEnabled()) return;
    if (msg.type === 'report.open') post(this.data(msg));
    else if (msg.type === 'report.clear') {
      this.log.clear();
      post(this.data(msg));
    } else if (msg.type === 'report.preview') this.preview(dialog, post, msg, msg.images, msg.seq);
    else if (msg.type === 'report.submit') {
      const shown = this.previews.get(dialog);
      if (msg.confirmed && shown && shown.key === formKey(msg, (msg.images || []).length)) post(await this.submit(msg, shown.built));
      else post(message('report.done', { state: 'review', files: [], folder: '' }));
    }
    else if (msg.type === 'report.fault') this.record(msg.kind, { frames: framesOf(msg.stack, msg.root) });
  }

  preview(dialog, post, msg, images, seq) {
    const built = this.build(msg, images);
    this.previews.set(dialog, { key: formKey(msg, images), built });
    post(message('report.preview', { text: `# ${built.title}\n\n${report.bodyOf(built)}`, seq }));
  }

  problems() {
    return this.log.list();
  }

  data({ width, code, feature }) {
    const problems = this.problems();
    const selected = problems.find((p) => (code ? p.code === code : p.feature === feature)) || (code || feature ? undefined : problems[0]);
    return message('report.data', {
      problems: problems.map(({ id, feature: of, cause, effect, time, count }) => ({ id, feature: of, cause, effect, time, count })),
      selected: selected ? selected.id : '',
      feature: (selected && selected.feature) || feature || 'other',
      diagnostics: this.diagnostics(width),
    });
  }

  diagnostics(width) {
    const properties = this.context.extension.packageJSON.contributes.configuration.properties;
    const claudePath = configuredClaude();
    return report.diagnosticsText({
      familiar: this.context.extension.packageJSON.version,
      vscode: vscode.version,
      platform: os.platform(),
      arch: os.arch(),
      osRelease: os.release(),
      remote: vscode.env.remoteName,
      probe: this.probe.result,
      panelWidth: width,
      themeKind: vscode.window.activeColorTheme && vscode.window.activeColorTheme.kind,
      settings: report.changedSettings(properties, (key) => cfg().get(key.slice('familiar.'.length))),
      claudePathSet: typeof claudePath === 'string' && claudePath.trim() !== '',
      problems: this.problems(),
    });
  }

  /** The names the attached files get: ours, never the name a file had on the user's disk. */
  fileNames(images, include) {
    const names = Array.from({ length: images }, (_, i) => `screenshot-${i + 1}.png`);
    return names.length && include ? [...names, report.DIAGNOSTICS_FILE] : names;
  }

  build(msg, images) {
    const problem = this.problems().find((p) => p.id === msg.problem);
    return report.render({
      feature: msg.feature, problem, notes: msg.notes, diagnostics: msg.include ? msg.diagnostics : '', files: this.fileNames(images, msg.include),
    }, ownNames());
  }

  /** Save the attachments, put a long report on the clipboard, open the folder and the issue page. Resolves the `report.done`. */
  async submit(msg, built) {
    const images = msg.images || [];
    const files = this.fileNames(images.length, msg.include);
    let folder = '';
    try {
      if (files.length) folder = await this.save(built, images, msg.include);
      const { url, clipboard } = report.linkOf(built);
      if (clipboard !== undefined) await vscode.env.clipboard.writeText(clipboard);
      // A local window can show the folder; in a remote one the files are on the other machine, so only the path is told.
      if (folder && !vscode.env.remoteName) await vscode.env.openExternal(vscode.Uri.file(folder));
      // The address goes as a string: a Uri is decoded and encoded again, which breaks `&` and `#` inside a parameter (microsoft/vscode#85930).
      if (!await vscode.env.openExternal(url)) return message('report.done', { state: 'failed', files: [], folder: '' });
      return message('report.done', { state: clipboard === undefined ? 'opened' : 'clipboard', files, folder: folder && shownFolder(folder) });
    } catch {
      return message('report.done', { state: 'failed', files: [], folder: '' });
    }
  }

  /** A new folder with the images and the diagnostics file; only the newest few folders are kept. */
  async save(built, images, include) {
    if (!this.folderRoot) throw new Error('no storage folder');
    const stamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
    const folder = path.join(this.folderRoot, `${stamp}-${crypto.randomBytes(3).toString('hex')}`);
    await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 });
    await Promise.all(images.map((data, i) => fs.promises.writeFile(path.join(folder, `screenshot-${i + 1}.png`), Buffer.from(data, 'base64'), { mode: 0o600 })));
    if (include) await fs.promises.writeFile(path.join(folder, report.DIAGNOSTICS_FILE), report.diagnosticsFile(built), { mode: 0o600 });
    const old = (await fs.promises.readdir(this.folderRoot)).sort().slice(0, -KEPT_FOLDERS);
    await Promise.all(old.map((name) => fs.promises.rm(path.join(this.folderRoot, name), { recursive: true, force: true })));
    return folder;
  }
}

module.exports = { Reporter, isEnabled, SETTING, PANEL_MESSAGES };
