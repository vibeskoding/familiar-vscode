'use strict';
// Repeated closing lines (no `vscode` import): a session that waits for background work is woken by every notification and closes each time with
// nearly the same line ("Still running. I will tell you when it is ready."). A run of such lines is drawn as its latest one, which opens to show all.
//
// The rule hides only what the visible line says too. A line takes part when it is the only text of its wake (from one task notification to the next),
// nothing but thinking and calls that only read stand beside it, and it is one short plain paragraph. Two lines are near-identical when their words are
// equal in order after case, spacing, sentence punctuation and a few words that carry no news are set aside: any other word, name or number is news.
// Complexity: `closingKey` O(length) of a line of at most MAX_CHARS characters; `markFolds` O(records of the entries it is given).

const MAX_CHARS = 200;
/** What a plain sentence does not hold: a line break, Markdown (code, table, list, link, heading, emphasis, quote), or a question. */
const NOT_PLAIN = /[\n\r`|<>#[\]*_~$\\?\uff1f\u061f]|:\/\/|^(?:[-+\u2022]|\d+[.)])\s/;
/** Other ways to write the same words, before the words are compared. */
const SAME_WORDS = [[/\u2019/g, "'"], [/'ll\b/g, ' will'], [/'(?:m|s|re)\b/g, ' is'], [/\blet you know\b/g, 'tell you'], [/\b(?:once|as soon as)\b/g, 'when']];
/** Words whose presence changes nothing. No negation, tense, order, quantity or outcome or pronoun belongs here ("will", "not", "again", "all", "done", "I", "it"). */
const FILLER = new Set(['a', 'an', 'the', 'is', 'am', 'are', 'and', 'so', 'just', 'still', 'now']);
const EDGE_PUNCTUATION = /^[.,;:!()"'\u201c\u201d\u2018\u2026]+|[.,;:!()"'\u201c\u201d\u2018\u2026]+$/g;
const BETWEEN_WORDS = /[\s\u2013\u2014]+/;

/** Calls that change nothing: any other tool, a shell command included, may have. */
const READING_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'TaskOutput', 'BashOutput', 'TaskGet', 'TaskList']);

/** What the message `content` (blocks) says, for comparing: equal keys are near-identical lines. Undefined when it is not one short plain paragraph. */
function closingKey(content) {
  if (!Array.isArray(content) || content.length !== 1 || !content[0] || content[0].type !== 'text' || typeof content[0].text !== 'string') return undefined;
  const text = content[0].text.trim();
  if (text.length > MAX_CHARS || NOT_PLAIN.test(text)) return undefined;
  const same = SAME_WORDS.reduce((words, [from, to]) => words.replace(from, to), text.toLowerCase());
  return same.split(BETWEEN_WORDS).map((word) => word.replace(EDGE_PUNCTUATION, '')).filter((word) => word && !FILLER.has(word)).join(' ') || undefined;
}

/**
 * Give each entry of a run its `fold` `{ first, earlier }`: `first` is the entry the run starts with (the same for all), `earlier` how many lines the
 * latest one stands for, 0 on the lines it hides. `roleOf(entry)` says what an entry is here: `{ wake: true }` a task notification, `{ quiet: true }`
 * thinking and reading calls, `{ key }` a closing line, `{ aside: true }` a line that changes nothing (a plugin's), anything else ends the run. One pass from `from`, where no run is under way.
 */
function markFolds(entries, from, roleOf) {
  let run = [];
  let runKey;
  // The wake being read: undefined outside one, else the closing line it has so far (`line` and `key` are not set before it).
  let wake;
  const endRun = () => {
    const latest = run.length - 1;
    if (latest > 0) run.forEach((entry, k) => { entry.fold = { first: run[0], earlier: k === latest ? latest : 0 }; });
    run = [];
  };
  const endWake = () => {
    if (!wake || !wake.line) return;
    if (wake.key !== runKey) endRun();
    runKey = wake.key;
    run.push(wake.line);
  };
  for (let i = from; i < entries.length; i += 1) {
    const role = roleOf(entries[i]);
    if (role.aside) continue;
    if (role.wake) {
      endWake();
      wake = {};
    } else if (wake && !wake.line && role.key) {
      wake = { line: entries[i], key: role.key };
    } else if (!(wake && !wake.line && role.quiet)) {
      endRun();
      wake = undefined;
    }
  }
  endWake();
  endRun();
}

module.exports = { closingKey, markFolds, READING_TOOLS, MAX_CHARS };
