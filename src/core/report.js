'use strict';
// A problem report as text and as a prefilled GitHub "new issue" link (no `vscode` import). Nothing here sends anything: the
// link opens in the user's browser and the user submits it with their own account. The layout is fixed: Familiar writes every
// section, and what the user typed or edited is redacted and kept inside its own section. docs/privacy.md lists what it holds.
const diagnostics = require('./diagnostics');
const { featureOf } = require('./report-features');
const { redactReport } = require('./redact');

const ISSUE_URL = 'https://github.com/vibeskoding/familiar-vscode/issues/new';
const TEMPLATE = 'bug_report.yml';
/** The issue form's text fields, in the order of every report (`[id, heading]`). */
const SECTIONS = Object.freeze([
  ['summary', 'Summary'], ['cause', 'Cause'], ['effect', 'Effect'], ['expected', 'Expected'], ['steps', 'Steps to reproduce'],
  ['notes', 'User notes'], ['environment', 'Environment'], ['attachments', 'Attachments'],
]);
const NOT_PROVIDED = 'Not provided';
/** Measured 2026-12-22 with read-only requests: GitHub answered 302 at 6000 characters, 500 at 7000 and 414 at 8200. */
const MAX_URL_CHARS = 6000;
const PASTE_NOTE = 'The report is too long for a link. It is on your clipboard: replace this line by pasting it here.';
const DIAGNOSTICS_FILE = 'familiar-diagnostics.md';
const REMOTE_KINDS = Object.freeze(['ssh-remote', 'wsl', 'dev-container', 'attached-container', 'codespaces', 'tunnel']);
/** `vscode.ColorThemeKind`. */
const THEME_KINDS = Object.freeze({ 1: 'light', 2: 'dark', 3: 'high contrast dark', 4: 'high contrast light' });

/** `[key, value, enum]` of every setting of `properties` whose value `read(key)` is not its default, `familiar.claudePath` left out. */
function changedSettings(properties, read) {
  return diagnostics.settingValues(properties, read)
    .filter(([key, value]) => value !== undefined && JSON.stringify(value) !== JSON.stringify(properties[key].default));
}

/**
 * The environment, one `name: value` per line, every value checked against a closed shape (diagnostics.js). `info`:
 * `{ familiar, vscode, platform, arch, osRelease, remote, probe, panelWidth, themeKind, settings, claudePathSet, problems }`.
 */
function diagnosticsText(info) {
  const width = Number.isInteger(info.panelWidth) && info.panelWidth > 0 ? `${info.panelWidth} px` : 'unknown';
  const remote = info.remote ? (REMOTE_KINDS.includes(info.remote) ? info.remote : 'other') : 'local';
  const settings = (info.settings || []).map(([key, value, allowed]) => `${key} = ${diagnostics.settingText(value, allowed)}`);
  if (info.claudePathSet) settings.push(`${diagnostics.CLAUDE_PATH_SETTING} = set`);
  const recent = (info.problems || []).slice(0, 5).map((p) => `${p.code} x${p.count}`);
  return [
    `Familiar: ${diagnostics.versionText(info.familiar)}`,
    `Visual Studio Code: ${diagnostics.versionText(info.vscode)}`,
    ...diagnostics.cliLines(info.probe),
    `Operating system: ${diagnostics.labelText(info.platform)} ${diagnostics.releaseText(info.osRelease)} ${diagnostics.labelText(info.arch)}`,
    `Remote: ${remote}`,
    `Panel width: ${width}`,
    `Theme: ${THEME_KINDS[info.themeKind] || 'unknown'}`,
    `Changed settings: ${settings.join(', ') || 'none'}`,
    `Recent problems: ${recent.join(', ') || 'none'}`,
  ].join('\n');
}

/** Text in a table cell: it cannot end the cell or the row, open HTML, or mention anyone. */
const cell = (value) => value.replace(/[\\|<>`*_[\]]/g, '\\$&').replace(/@/g, '@\u200b');

/** `rows` of two cells under `head`. */
const table = (head, rows) => [`| ${head[0]} | ${head[1]} |`, '|---|---|', ...rows.map(([a, b]) => `| ${cell(a)} | ${cell(b)} |`)].join('\n');

/** `text` as a code block that nothing inside it can close: the fence is longer than any run of backticks in the text. */
function fenced(text) {
  const longest = (text.match(/`+/g) || []).reduce((n, run) => Math.max(n, run.length), 2);
  const fence = '`'.repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

/** The environment lines as a table; a line without a colon (the user edited it) is a row of its own. */
function environmentTable(text) {
  const rows = text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const at = line.indexOf(': ');
    return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 2)];
  });
  return rows.length ? table(['Item', 'Value'], rows) : NOT_PROVIDED;
}

/**
 * The hidden line by which two reports of the same problem are recognised. Pure; only the feature id and the catalogue code
 * go in, so it holds nothing of the user. A value outside its closed shape reads as `other` or `none`.
 */
function reportFingerprint(featureId, code) {
  const known = typeof code === 'string' && /^[a-z][a-zA-Z.-]{0,60}$/.test(code) ? code : 'none';
  return `<!-- familiar-report v=1 feature=${featureOf(featureId).id} code=${known} -->`;
}

function summaryOf(feature, problem) {
  const rows = [
    ['Feature', feature.label],
    ['Severity', problem ? problem.severity : NOT_PROVIDED],
    ['Code', problem ? problem.code : NOT_PROVIDED],
    ['First seen', problem ? problem.firstSeen : NOT_PROVIDED],
    ['Count', problem ? String(problem.count) : NOT_PROVIDED],
  ];
  return `${reportFingerprint(feature.id, problem && problem.code)}\n\n${table(['Item', 'Value'], rows)}`;
}

/**
 * The whole report: `{ feature, title, sections }`, `sections` being `{ <id>: markdown }` for every section of SECTIONS.
 * `form`: `{ feature (id), problem (a log entry or undefined), notes, diagnostics (the environment lines, '' when the user
 * left them out), files (names of the files the user will attach) }`. The one renderer of the link, the clipboard text and
 * the preview. O(length).
 */
function render(form, names) {
  const feature = featureOf(form.feature);
  const { problem } = form;
  const safe = (value) => redactReport(value, names).replace(/\r\n?/g, '\n').trim();
  const notes = safe(form.notes);
  const environment = safe(form.diagnostics);
  const cause = problem ? problem.cause : 'Reported by the user';
  const effect = problem ? problem.effect : 'No failure was recorded';
  const steps = problem ? problem.steps : [];
  const files = form.files || [];
  const sections = {
    summary: summaryOf(feature, problem),
    cause,
    effect,
    expected: feature.expected,
    steps: steps.length ? steps.map((s, i) => `${i + 1}. ${s}`).join('\n') : NOT_PROVIDED,
    notes: notes ? fenced(notes) : NOT_PROVIDED,
    environment: environment ? environmentTable(environment) : NOT_PROVIDED,
    attachments: files.length ? files.map((f) => `- [ ] \`${f}\` (check it, then drag it into this issue)`).join('\n') : NOT_PROVIDED,
  };
  // The title is built from the catalogue only; the redaction is for the effect's frames, which are already relative.
  return { feature, title: safe(`[${feature.label}] ${cause} → ${effect}`), sections };
}

/** The report as markdown, the way GitHub shows a submitted form. */
const bodyOf = (report) => SECTIONS.map(([id, heading]) => `### ${heading}\n\n${report.sections[id]}`).join('\n\n');

const address = (params) => `${ISSUE_URL}?${new URLSearchParams(params)}`;

/** `{ url, clipboard }` of a rendered report: `clipboard` is set only when the whole report does not fit in the address. */
function linkOf(report) {
  const base = { template: TEMPLATE, title: report.title, feature: report.feature.label };
  const url = address({ ...base, ...report.sections });
  if (url.length <= MAX_URL_CHARS) return { url, clipboard: undefined };
  return { url: address({ ...base, summary: report.sections.summary, cause: PASTE_NOTE }), clipboard: bodyOf(report) };
}

/** The text of the diagnostics file the user attaches: the environment table under a heading. */
const diagnosticsFile = (report) => `# Familiar diagnostics\n\n${report.sections.environment}\n`;

module.exports = { ISSUE_URL, TEMPLATE, SECTIONS, NOT_PROVIDED, MAX_URL_CHARS, PASTE_NOTE, DIAGNOSTICS_FILE, render, bodyOf, linkOf, diagnosticsFile, diagnosticsText, changedSettings, reportFingerprint };
