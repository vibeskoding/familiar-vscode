'use strict';
// The one way a message reaches the user: a VS Code notification; a modal dialog only where a contract rule asks for one (`modal`). Text that
// comes from a session title, a folder name, a transcript or the CLI is untrusted: a notification renders
// `[text](command:...)` as a link and control or bidi characters can spoof it. Every message and every detail passes
// through here, so no call site can forget to clean it.
const vscode = require('vscode');
const { text } = require('../core');

const MAX_MESSAGE_CHARS = 1000;
/** A question unanswered this long is no: a later click from the bell would act on a list or a check that is out of date. */
const CONFIRM_TIMEOUT_MS = 60000;
const MAX_DETAIL_LINE_CHARS = 500;
/** A modal dialog stays until it is answered or cancelled and cannot be missed, so it has no expiry of its own (the largest timer delay); `life` still ends it with the extension. */
const MODAL_TIMEOUT_MS = 2 ** 31 - 1;

/** `message` as one clean line in which no Markdown link can form. */
const message = (value) => text.forNotice(value, MAX_MESSAGE_CHARS);

/** A dialog detail: its lines kept, each one cleaned the same way. */
const detail = (value) => String(value === undefined || value === null ? '' : value).split('\n').map((line) => text.forNotice(line, MAX_DETAIL_LINE_CHARS)).join('\n');

/** The arguments after the message: button labels stay, the options object has its `detail` cleaned. */
function rest(items) {
  return items.map((item) => (item && typeof item === 'object' && 'detail' in item ? { ...item, detail: detail(item.detail) } : item));
}

const show = (method) => (value, ...items) => vscode.window[method](message(value), ...rest(items));

const REPORT = 'Report';
/** The problem log of "Report Issue" (vscode/report.js), or undefined when reporting is off: then nothing below does anything. */
let problems;

/** Record an error or a warning, and offer "Report" after the caller's own buttons. Choosing it opens the dialog and answers the caller with nothing. */
const showProblem = (level, method) => (value, ...items) => {
  if (!problems) return show(method)(value, ...items);
  const log = problems;
  const code = log.notice(level, value);
  return Promise.resolve(show(method)(value, ...items, REPORT)).then((choice) => {
    if (choice !== REPORT) return choice;
    log.show({ code });
    return undefined;
  });
};

/** One line of a question's detail as a sentence: it ends in a stop unless it already ends in punctuation. */
const sentence = (line) => (/[.!?…:;)]$/.test(line) ? line : `${line}.`);

/** The notification a question is shown with: `info` for a choice of ways forward, `warn` (the default) for a question about something destructive. */
const SEVERITY_METHOD = { info: 'showInformationMessage', warn: 'showWarningMessage' };
const EXPIRED = 'That question expired, so nothing was done. Run the command again.';

/**
 * A wait of `ms` that ends the question: `{ over, cancel }`. `over` resolves when the time has passed or, with `life`
 * (Lifecycle), when the extension is disposed, so a question never outlives it; `cancel()` clears the timer at once. Without
 * `life` it is a plain timer. O(1).
 */
function deadline(ms, life) {
  let cancel;
  const over = new Promise((resolve) => {
    if (!life) {
      const timer = setTimeout(resolve, ms);
      cancel = () => clearTimeout(timer);
      return;
    }
    const entry = life.setTimeout(resolve, ms);
    if (!entry) {
      resolve();
      return;
    }
    // Lifecycle.dispose() calls `wake` of an armed entry (as it does for a sleep); an answered question clears it first.
    entry.wake = resolve;
    cancel = () => {
      entry.wake = undefined;
      life.clearTimeout(entry);
    };
  });
  return { over, cancel: cancel || (() => undefined) };
}

/**
 * A question with several action buttons, as a VS Code notification (a modal dialog of the host only with `options.modal`). Resolves the label of the chosen button, or undefined when the notification was closed or nobody
 * answered within `timeoutMs` (60 s): no answer means no decision, and a click after that only says the question expired. The
 * timer is cleared as soon as the question is answered, and with `options.life` (Lifecycle) it also ends when the extension is
 * disposed. VS Code renders the first button as the primary one and the others as
 * secondary (notificationsViewer.ts: `secondary: i > 0`), so list the preferred action first. `options.detail` (optional) goes
 * along as the dialog option (VS Code shows it only for modal messages; tests read it there). `options.severity`: `warn` (default) or `info`.
 * `options.modal` shows a modal dialog of the host instead (only the mode steps of the chat panel use it, FC-CMP-16): it cannot be missed and does not expire.
 * O(buttons) time and space.
 */
async function choose(question, buttons, { timeoutMs = CONFIRM_TIMEOUT_MS, detail: detailText, severity = 'warn', life, modal = false } = {}) {
  const options = detailText === undefined && !modal ? [] : [{ ...(modal ? { modal: true } : {}), ...(detailText === undefined ? {} : { detail: detail(detailText) }) }];
  let expired = false;
  const wait = deadline(timeoutMs, life);
  const answer = Promise.resolve(vscode.window[SEVERITY_METHOD[severity]](message(question), ...options, ...buttons)).then((choice) => {
    if (expired && !(life && life.disposed) && buttons.includes(choice)) vscode.window.showInformationMessage(EXPIRED);
    return choice;
  });
  const timeout = wait.over.then(() => {
    expired = true;
    return undefined;
  });
  try {
    return await Promise.race([answer, timeout]);
  } finally {
    wait.cancel();
  }
}

/**
 * A question with one action button (see `choose`): the question, then its detail folded into the same text, since a
 * notification has no separate detail. Resolves true only when the button was chosen within `timeoutMs`; closing the
 * notification, or no answer in time, is no.
 */
async function confirm(question, detailText, button, { timeoutMs = CONFIRM_TIMEOUT_MS, life, modal = false } = {}) {
  if (modal) return (await choose(question, [button], { timeoutMs: MODAL_TIMEOUT_MS, detail: detailText, life, modal })) === button;
  const detailString = String(detailText === undefined || detailText === null ? '' : detailText);
  const lines = detailString.split('\n').map((l) => l.trim()).filter(Boolean);
  const folded = [question, ...lines.map(sentence)].join(' ');
  return (await choose(folded, [button], { timeoutMs, detail: detailString, life })) === button;
}

module.exports = {
  info: show('showInformationMessage'),
  warn: showProblem('warning', 'showWarningMessage'),
  error: showProblem('error', 'showErrorMessage'),
  /** A warning that asks for the user's attention and is no problem (a session needs input): never recorded, no Report button. */
  attention: show('showWarningMessage'),
  REPORT,
  setProblems(log) {
    problems = log;
  },
  /** A problem that shows somewhere other than a notification, and what the user did: both silent. */
  record(code, extra) {
    if (problems) problems.record(code, extra);
  },
  step(code) {
    if (problems) problems.step(code);
  },
  confirm,
  choose,
  CONFIRM_TIMEOUT_MS,
  message,
  detail,
};
