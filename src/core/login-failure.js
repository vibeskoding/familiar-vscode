'use strict';
// The turn that failed because the login was refused or had expired, while it is still the last word of the conversation (no `vscode` import). The CLI
// writes it as an assistant record with `isApiErrorMessage` and `error: "authentication_failed"` (seen with CLI 2.1.357 against a server that answers 401,
// and after `/logout`). O(records).
const { failedPrompt, movesOn, keyOf } = require('./auto-compact');

const isRefused = (record) => Boolean(record) && record.type === 'assistant' && record.isSidechain !== true && record.isApiErrorMessage === true && record.error === 'authentication_failed';

/**
 * `{ key, prompt, at }` or undefined: `prompt` is the typed message that got no answer, undefined when it cannot be sent again as it was (a picture, a
 * command); `at` when it failed.
 */
function findRefused(records) {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (isRefused(record)) return { key: keyOf(record, i), prompt: failedPrompt(records, i), at: Date.parse(record.timestamp) || 0 };
    if (record && movesOn(record)) return undefined;
  }
  return undefined;
}

module.exports = { isRefused, findRefused };
