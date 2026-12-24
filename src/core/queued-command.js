'use strict';
// A message the CLI took in the middle of a turn (no `vscode` import). It is not written as a `user` record: it is an `attachment` record of
// type `queued_command` with `commandMode: "prompt"` and a human origin, the text in `attachment.prompt` (observed with CLI 2.1.348 on a turn
// that used tools, 2026-12-22). Task notifications use the same attachment type with another `commandMode` and are not messages.
// UNVERIFIED: the shape of `prompt` for a message with pictures; a string and a list of content blocks are both read.

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** True for the record of a person's message that was delivered mid-turn. O(1). */
function isMidTurnMessage(record) {
  const attachment = isObject(record) && record.type === 'attachment' ? record.attachment : undefined;
  if (!isObject(attachment) || attachment.type !== 'queued_command' || attachment.commandMode !== 'prompt') return false;
  return !isObject(attachment.origin) || attachment.origin.kind === 'human';
}

/** The content of a record that holds what a person said: `message.content`, or a mid-turn message's `prompt`; else undefined. */
function contentOf(record) {
  if (!isObject(record)) return undefined;
  if (isObject(record.message)) return record.message.content;
  return isMidTurnMessage(record) ? record.attachment.prompt : undefined;
}

module.exports = { isMidTurnMessage, contentOf };
