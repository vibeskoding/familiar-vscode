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

/** The notification a question is shown with: `info` for a choice of ways forward, `warn` (the default) for a question about something destructive. */
const SEVERITY_METHOD = { info: 'showInformationMessage', warn: 'showWarningMessage' };
const EXPIRED = 'That question expired, so nothing was done. Run the command again.';

/**
 * A question with several action buttons, always as a VS Code notification and never as an operating-system dialog (Familiar
 * shows no modal at all). Resolves the label of the chosen button, or undefined when the notification was closed or nobody
 * answered within `timeoutMs` (60 s): no answer means no decision, and a click after that only says the question expired. The
 * timer is cleared as soon as the question is answered. VS Code renders the first button as the primary one and the others as
 * secondary (notificationsViewer.ts: `secondary: i > 0`), so list the preferred action first. `options.detail` (optional) goes
 * along as the dialog option (VS Code shows it only for modal messages; tests read it there). `options.severity`: `warn` (default) or `info`.
 * O(buttons) time and space.
 */
async function choose(question, buttons, { timeoutMs = CONFIRM_TIMEOUT_MS, detail: detailText, severity = 'warn' } = {}) {
  const options = detailText === undefined ? [] : [{ detail: detail(detailText) }];
  let expired = false;
  let timer;
  const answer = Promise.resolve(vscode.window[SEVERITY_METHOD[severity]](message(question), ...options, ...buttons)).then((choice) => {
    if (expired && buttons.includes(choice)) vscode.window.showInformationMessage(EXPIRED);
    return choice;
  });
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      resolve(undefined);
    }, timeoutMs);
  });
  try {
    return await Promise.race([answer, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A question with one action button (see `choose`): the question, then its detail folded into the same text, since a
 * notification has no separate detail. Resolves true only when the button was chosen within `timeoutMs`; closing the
 * notification, or no answer in time, is no.
 */
async function confirm(question, detailText, button, { timeoutMs = CONFIRM_TIMEOUT_MS } = {}) {
  const lines = String(detailText === undefined || detailText === null ? '' : detailText).split('\n').map((l) => l.trim()).filter(Boolean);
  const folded = [question, ...lines.map(sentence)].join(' ');
  return (await choose(folded, [button], { timeoutMs, detail: detailText === undefined || detailText === null ? '' : detailText })) === button;
}

module.exports = {
  info: show('showInformationMessage'),
  warn: show('showWarningMessage'),
  error: show('showErrorMessage'),
  confirm,
  choose,
  CONFIRM_TIMEOUT_MS,
  message,
  detail,
};
