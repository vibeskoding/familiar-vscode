'use strict';
// Release preflight check: the key route of the approval cards (`familiar.cards.keyAnswers`, decision D-9a) may default to ON in the development line
// (owner order 2026-12-22, who accepted the dogfood period), but a release must not carry that default unless the owner approved it in writing.
// The independent review (e5b-security, round 4) set the conditions: dialog signatures (B5), a real-CLI contract test per CLI release, and the
// result of the owner's dogfood period. The file below records the approval; this check never creates it. In a release a missing or incomplete file is
// a problem, otherwise a warning. `familiar.cards.terminalSessions` default ON must be named in the same file (review L-8).
// The default is read the way the editor reads it: `contributes.configuration` as one object or an array of objects, and `contributes.configurationDefaults`
// (review F-10a, F-10b); a default of true in any of them counts. The file is read as plain lines: text inside an HTML comment or a code fence is not an
// approval (F-10c); its `CLI range` must be exactly the key table's version gate, read from the code (F-10d); its `Commit` must be an ancestor of HEAD, the
// release commit, and none of the key-route files may differ from it (checked with git; a release where git cannot run fails, a development run only warns).
// Time O(size of the manifest + the file).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { OBSERVED_FROM, OBSERVED_BELOW } = require('../../src/core/waiting-hint');

const APPROVAL_FILE = 'docs/security/key-route-release-approval.md';
const KEY = 'familiar.cards.keyAnswers';
const TERMINAL = 'familiar.cards.terminalSessions';
/** The CLI versions the key table confirms (waiting-hint.js `shapesObserved`): the file must name exactly this range. */
const CLI_RANGE = `${OBSERVED_FROM.join('.')} to ${OBSERVED_BELOW.join('.')}`;
/** The files whose change after the approved commit voids the approval (the key route and its identity checks). */
const KEY_ROUTE_FILES = Object.freeze(['src/core/answer-keys.js', 'src/core/answer-gateway.js', 'src/core/waiting-hint.js', 'src/core/pending-call.js', 'src/core/open-calls.js', 'src/core/call-tracker.js', 'src/core/waiting-request.js', 'src/core/input-channel.js', 'src/core/input-frames.js', 'src/core/card-model.js', 'src/vscode/input.js', 'src/vscode/panel-cards.js', 'src/vscode/panel-waiting.js', 'src/core/dialog-signatures.js', 'src/core/dialog-reader.js', 'src/core/screen-snapshot.js', 'src/core/screen-reply.js', 'src/core/attach-screen.js', 'src/core/stream-launch.js', 'src/core/session-size.js']);
const GIT_TIMEOUT_MS = 15000;
/** What the file must say, each as a pattern (matched against its plain lines) and the words to show when it is missing. */
const REQUIRED = Object.freeze([
  { name: 'a date line "Approved: YYYY-MM-DD"', test: /^[ \t]*Approved:[ \t]*\d{4}-\d{2}-\d{2}[ \t]*$/m },
  { name: 'an owner line "Owner: <name>"', test: /^[ \t]*Owner:[ \t]*\S+/m },
  { name: 'a commit line "Commit: <sha>" (the commit the approval covers)', test: /^[ \t]*Commit:[ \t]*[0-9a-f]{7,40}[ \t]*$/m },
  { name: `a CLI line "CLI range: ${CLI_RANGE}" (exactly the versions the key table confirms)`, test: new RegExp(`^[ \\t]*CLI range:[ \\t]*${CLI_RANGE.replace(/\./g, '\\.')}[ \\t]*$`, 'm') },
  { name: 'condition B5 (dialog signatures)', test: /\bB5\b/ },
  { name: 'condition "real-CLI contract test" (one per CLI release)', test: /real-CLI contract test/i },
  { name: 'condition "dogfood" (the result of the owner\'s dogfood period)', test: /dogfood/i },
]);

/** True when `value` is an object. */
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Every configuration object of the manifest: `contributes.configuration` is one object or an array of them. */
function configurations(manifest) {
  const raw = manifest && manifest.contributes && manifest.contributes.configuration;
  return (Array.isArray(raw) ? raw : [raw]).filter(isObject);
}

/** True when any source the editor reads sets `key` to true by default. */
function defaultsToTrue(manifest, key) {
  const fromProperties = configurations(manifest).some((c) => isObject(c.properties) && isObject(c.properties[key]) && c.properties[key].default === true);
  const defaults = manifest && manifest.contributes && manifest.contributes.configurationDefaults;
  return fromProperties || (isObject(defaults) && defaults[key] === true);
}

/** The approval file as plain lines: HTML comments, fenced code blocks (``` or ~~~) and indented code (four spaces or a tab) removed. */
function plainText(text) {
  const noComments = text.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  const kept = [];
  let fence;
  for (const line of noComments.split(/\r?\n/)) {
    const mark = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length) fence = undefined;
    } else if (mark) {
      fence = mark[1];
    } else if (!/^( {4}|\t)/.test(line)) kept.push(line);
  }
  return kept.join('\n');
}

/** `{ ok: true }`, `{ ok: false, why }` or `{ unavailable: true }` for the commit named in the file, with git (a seam: `git(args)` returns stdout and throws with `status` on a non-zero exit). */
function checkCommit(sha, git) {
  const run = (args) => {
    try {
      git(args);
      return { ok: true };
    } catch (e) {
      return e && typeof e.status === 'number' ? { ok: false } : { unavailable: true };
    }
  };
  const known = run(['cat-file', '-e', `${sha}^{commit}`]);
  if (known.unavailable) return known;
  if (!known.ok) return { ok: false, why: `commit ${sha} is not in this repository` };
  const ancestor = run(['merge-base', '--is-ancestor', sha, 'HEAD']);
  if (ancestor.unavailable) return ancestor;
  if (!ancestor.ok) return { ok: false, why: `commit ${sha} is not an ancestor of HEAD (the release commit)` };
  let changed = '';
  try {
    changed = String(git(['diff', '--name-only', sha, 'HEAD', '--', ...KEY_ROUTE_FILES]));
  } catch {
    return { unavailable: true };
  }
  const files = changed.split('\n').filter(Boolean);
  return files.length ? { ok: false, why: `the key-route files changed after the approved commit ${sha}: ${files.join(', ')}` } : { ok: true };
}

const defaultGit = (root) => (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] });

/**
 * `{ problems, warnings }`. `root` is the checkout; `read(file)` returns the file's text or undefined, and `git(args)` runs git (both test seams).
 */
function checkKeyRouteApproval(manifest, { release = false, root = path.resolve(__dirname, '..', '..'), read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined), git = defaultGit(root) } = {}) {
  const problems = [];
  const warnings = [];
  const raw = read(path.join(root, APPROVAL_FILE));
  const text = raw === undefined ? undefined : plainText(raw);
  if (defaultsToTrue(manifest, TERMINAL)) {
    const note = `${TERMINAL} defaults to true: approval requests of terminal sessions are watched from the first run, after a one-time information notice`;
    if (text !== undefined && text.includes(TERMINAL)) warnings.push(`${note} (named in ${APPROVAL_FILE})`);
    else (release ? problems : warnings).push(`${note}, but ${APPROVAL_FILE} does not name ${TERMINAL}. Either set "default": false for ${TERMINAL} in package.json, or have the owner name it in ${APPROVAL_FILE} (one line saying the default-on watching of terminal sessions is accepted for this release)`);
  }
  if (!defaultsToTrue(manifest, KEY)) return { problems, warnings };
  const how = `Either set "default": false for ${KEY} in package.json (and remove it from contributes.configurationDefaults), or have the owner write ${APPROVAL_FILE} with the lines "Approved: YYYY-MM-DD", "Owner: <name>", "Commit: <sha>" and "CLI range: ${CLI_RANGE}", the three conditions of the independent review: B5 dialog signatures, a real-CLI contract test per CLI release, and the result of the dogfood period (plain lines, not inside a comment or a code fence). Do not create that file without the owner's decision`;
  const fail = (message) => (release ? problems : warnings).push(message);
  if (text === undefined) {
    fail(`${KEY} has "default": true but ${APPROVAL_FILE} does not exist. ${how}`);
    return { problems, warnings };
  }
  const missing = REQUIRED.filter((r) => !r.test.test(text)).map((r) => r.name);
  if (missing.length) {
    fail(`${KEY} has "default": true and ${APPROVAL_FILE} exists but lacks: ${missing.join('; ')}. ${how}`);
    return { problems, warnings };
  }
  const sha = /^[ \t]*Commit:[ \t]*([0-9a-f]{7,40})[ \t]*$/m.exec(text)[1];
  const commit = checkCommit(sha, git);
  if (commit.unavailable) (release ? problems : warnings).push(`${APPROVAL_FILE} names commit ${sha}, which could not be checked because git cannot run here (the release job needs git and the full history: actions/checkout with fetch-depth: 0). A release that cannot verify the approved commit does not pass`);
  else if (!commit.ok) fail(`${KEY} has "default": true and ${APPROVAL_FILE} is out of date: ${commit.why}. The owner must approve the commit that is released (update "Commit:" after re-reading the key-route changes)`);
  return { problems, warnings };
}

module.exports = { checkKeyRouteApproval, plainText, defaultsToTrue, APPROVAL_FILE, REQUIRED, CLI_RANGE, KEY_ROUTE_FILES };
