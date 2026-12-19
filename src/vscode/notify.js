'use strict';
// The one way a message reaches the user (notification or dialog). Text that comes from a session title, a folder name, a
// transcript or the CLI is untrusted: a notification renders `[text](command:...)` as a link and control or bidi characters
// can spoof it. Every message and every dialog detail passes through here, so no call site can forget to clean it.
const vscode = require('vscode');
const { text } = require('../core');

const MAX_MESSAGE_CHARS = 1000;
const MAX_DETAIL_LINE_CHARS = 500;

/** `message` as one clean line in which no Markdown link can form. */
const message = (value) => text.forNotice(value, MAX_MESSAGE_CHARS);

/** A dialog detail: its lines kept, each one cleaned the same way. */
const detail = (value) => String(value === undefined || value === null ? '' : value).split('\n').map((line) => text.forNotice(line, MAX_DETAIL_LINE_CHARS)).join('\n');

/** The arguments after the message: button labels stay, the options object has its `detail` cleaned. */
function rest(items) {
  return items.map((item) => (item && typeof item === 'object' && 'detail' in item ? { ...item, detail: detail(item.detail) } : item));
}

const show = (method) => (value, ...items) => vscode.window[method](message(value), ...rest(items));

module.exports = {
  info: show('showInformationMessage'),
  warn: show('showWarningMessage'),
  error: show('showErrorMessage'),
  message,
  detail,
};
