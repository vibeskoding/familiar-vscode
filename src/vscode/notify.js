'use strict';
// The one way a message reaches the user: a VS Code notification, never a modal (operating-system) dialog. Text that
// comes from a session title, a folder name, a transcript or the CLI is untrusted: a notification renders
// `[text](command:...)` as a link and control or bidi characters can spoof it. Every message and every detail passes
// through here, so no call site can forget to clean it.
const vscode = require('vscode');
const { text } = require('../core');

const MAX_MESSAGE_CHARS = 1000;
/** A question unanswered this long is no: a later click from the bell would act on a list or a check that is out of date. */
const CONFIRM_TIMEOUT_MS = 60000;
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

/** One line of a question's detail as a sentence: it ends in a stop unless it already ends in punctuation. */
const sentence = (line) => (/[.!?…:;)]$/.test(line) ? line : `${line}.`);

/**
 * A question with one action button, always as a VS Code notification and never as an operating-system dialog (Familiar
 * shows no modal at all): the question, then its detail folded into the same text, since a notification has no separate
 * detail. Resolves true only when the button was chosen within `timeoutMs` (60 s); closing the notification, or no answer
 * in time, is no, and a click after that only says the question expired. The timer is cleared as soon as the question is
 * answered. The detail also goes along as an option (VS Code shows it only for modal messages; tests read it there).
 */
async function confirm(question, detailText, button, { timeoutMs = CONFIRM_TIMEOUT_MS } = {}) {
  const lines = String(detailText === undefined || detailText === null ? '' : detailText).split('\n').map((l) => l.trim()).filter(Boolean);
  const folded = [question, ...lines.map(sentence)].join(' ');
  let expired = false;
  let timer;
  const answer = Promise.resolve(vscode.window.showWarningMessage(message(folded), { detail: detail(detailText) }, button)).then((choice) => {
    if (expired && choice === button) vscode.window.showInformationMessage('That question expired, so nothing was done. Run the command again.');
    return choice;
  });
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      resolve(undefined);
    }, timeoutMs);
  });
  try {
    return (await Promise.race([answer, timeout])) === button;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  info: show('showInformationMessage'),
  warn: show('showWarningMessage'),
  error: show('showErrorMessage'),
  confirm,
  CONFIRM_TIMEOUT_MS,
  message,
  detail,
};
