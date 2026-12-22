'use strict';
// The strings of the side question popup (no `vscode` import), keyed as in the contract's copy catalogue 0.3, section 9.6. The wording is
// kept identical to the mobile app on purpose. Keys marked "ours" are new here and wait for the catalogue's next version. `panel-copy.js`
// merges this table into the one copy table; the `sq.` family travels to the page with the transcript strings.
const COPY = Object.freeze({
  'sq.title': 'Side question',
  'sq.placeholder': 'Ask about this session…',
  'sq.ask': 'Ask',
  'sq.note': 'From this conversation only. Not saved in it.',
  'sq.copy': 'Copy answer',
  'sq.copied': 'Answer copied',
  'sq.clear': 'Clear',
  'sq.cleared': 'Side questions cleared',
  'sq.close': 'Close side question',
  'sq.empty': 'Ask a quick question about this session. It is not added to the conversation.',
  'sq.ex1': 'What did you change in the last turn?',
  'sq.ex2': 'Which files have you read so far?',
  'sq.ex3': 'Why did you pick that approach?',
  'sq.asking': 'Answering…',
  'sq.wait': 'Wait for the answer',
  'sq.error': 'Could not get an answer: {reason}',
  'sq.readonly': 'This session is open elsewhere. Earlier answers stay readable.',
  'sq.older': '{n} older questions',
  'sq.tooLong': 'A question can have up to 2,000 characters',
  'sq.announce.ok': 'Answer ready',
  'sq.announce.fail': 'Could not get an answer',
  'sq.undo': 'Undo', // ours
  'sq.offline': 'Side questions need a trusted folder. Earlier answers stay readable.', // ours
  'sq.earlier.aria': 'Earlier question: {q}', // ours
});

module.exports = { COPY };
