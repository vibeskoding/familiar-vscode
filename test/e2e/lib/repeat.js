'use strict';
// How many times a file runs inside one VS Code window (FAMILIAR_E2E_REPEAT, default 1): the flake check repeats journeys
// without paying for a new window each time. The main journeys repeat on every run that asks for it; with FAMILIAR_E2E_ONLY
// set, the selected files that can repeat do too, so one flaky file can be checked on its own
// (`FAMILIAR_E2E_ONLY=moving FAMILIAR_E2E_REPEAT=20 node test/e2e/run.js`).
const REPEAT = Math.max(1, Math.floor(Number(process.env.FAMILIAR_E2E_REPEAT)) || 1);
const MAIN_FILE = 'familiar.e2e.js';
// Files whose `describe` is written as a loop over `rounds(file)`.
const REPEATABLE = new Set([MAIN_FILE, 'moving.e2e.js', 'inline-actions.e2e.js', 'remove-restore.e2e.js', 'open-flow.e2e.js']);

/** How many `describe` blocks (rounds) the file registers: REPEAT for the main journeys, and for a repeatable file selected with FAMILIAR_E2E_ONLY; else 1. */
function roundsOf(file) {
  return REPEATABLE.has(file) && (file === MAIN_FILE || process.env.FAMILIAR_E2E_ONLY) ? REPEAT : 1;
}

/** The round numbers `1..roundsOf(file)` of a file, and a title that says the round when there are several. */
function rounds(file, title) {
  const total = roundsOf(file);
  return Array.from({ length: total }, (_, i) => ({ round: i + 1, title: total > 1 ? `${title} (round ${i + 1} of ${total})` : title }));
}

module.exports = { REPEAT, roundsOf, rounds };
