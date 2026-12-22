'use strict';
// Release preflight check: the key route of the approval cards (`familiar.cards.keyAnswers`, decision D-9a) may default to ON in the development line
// (owner order 2026-12-22, who accepted the dogfood period), but a release must not carry that default unless the owner approved it in writing.
// The independent review (e5b-security, round 4) set the conditions: dialog signatures (B5), a real-CLI contract test per CLI release, and the
// result of the owner's dogfood period. The file below records the approval; this check never creates it. In a release a missing or incomplete file is
// a problem, otherwise a warning. `familiar.cards.terminalSessions` default ON is only a note (the review's round 7 gave GO to merge).
// Time O(size of the file).
const fs = require('fs');
const path = require('path');

const APPROVAL_FILE = 'docs/security/key-route-release-approval.md';
const KEY = 'familiar.cards.keyAnswers';
const TERMINAL = 'familiar.cards.terminalSessions';
/** What the file must say, each as a pattern and the words to show when it is missing. */
const REQUIRED = Object.freeze([
  { name: 'a date line "Approved: YYYY-MM-DD"', test: /^[ \t]*Approved:[ \t]*\d{4}-\d{2}-\d{2}[ \t]*$/m },
  { name: 'an owner line "Owner: <name>"', test: /^[ \t]*Owner:[ \t]*\S+/m },
  { name: 'condition B5 (dialog signatures)', test: /\bB5\b/ },
  { name: 'condition "real-CLI contract test" (one per CLI release)', test: /real-CLI contract test/i },
  { name: 'condition "dogfood" (the result of the owner\'s dogfood period)', test: /dogfood/i },
]);

const defaultOf = (manifest, key) => {
  const property = manifest && manifest.contributes && manifest.contributes.configuration && manifest.contributes.configuration.properties[key];
  return property ? property.default : undefined;
};

/**
 * `{ problems, warnings }`. `root` is the checkout; `read(file)` returns the file's text or undefined (a test seam).
 */
function checkKeyRouteApproval(manifest, { release = false, root = path.resolve(__dirname, '..', '..'), read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined) } = {}) {
  const problems = [];
  const warnings = [];
  if (defaultOf(manifest, TERMINAL) === true) warnings.push(`${TERMINAL} defaults to true: approval requests of terminal sessions are watched from the first run, after a one-time information notice (note only; the review gave GO to merge)`);
  if (defaultOf(manifest, KEY) !== true) return { problems, warnings };
  const text = read(path.join(root, APPROVAL_FILE));
  const how = `Either set "default": false for ${KEY} in package.json, or have the owner write ${APPROVAL_FILE} with the lines "Approved: YYYY-MM-DD" and "Owner: <name>" and the three conditions of the independent review: B5 dialog signatures, a real-CLI contract test per CLI release, and the result of the dogfood period. Do not create that file without the owner's decision`;
  let message;
  if (text === undefined) message = `${KEY} has "default": true but ${APPROVAL_FILE} does not exist. ${how}`;
  else {
    const missing = REQUIRED.filter((r) => !r.test.test(text)).map((r) => r.name);
    if (missing.length) message = `${KEY} has "default": true and ${APPROVAL_FILE} exists but lacks: ${missing.join('; ')}. ${how}`;
  }
  if (message) (release ? problems : warnings).push(message);
  return { problems, warnings };
}

module.exports = { checkKeyRouteApproval, APPROVAL_FILE, REQUIRED };
