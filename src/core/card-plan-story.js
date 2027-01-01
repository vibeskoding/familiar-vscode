'use strict';
// The words for how a plan ended, shared by the transcript's plan row (the page) and the review tab (the host), so both say the same. No
// Node module: the page bundles it. `story` is a record of core/card-outcomes.js, or undefined when Familiar knows nothing more than the
// transcript; "by a hook" is said only for a record that says so. O(1).
const MODE_KEYS = Object.freeze({ default: 'tool.plan.ok.ask', auto: 'tool.plan.ok.auto', acceptEdits: 'tool.plan.ok.edits', bypassPermissions: 'tool.plan.ok.bypass' });

function outcomeKey(outcome, story, feedback) {
  if (!outcome) return 'tool.plan.waiting';
  if (outcome === 'failed') return 'tool.plan.failed';
  const approved = outcome === 'approved';
  if (story && story.by === 'hook') return `tool.plan.hook.${approved ? 'ok' : 'revise'}${story.asked ? '.asked' : ''}`;
  if (approved) return (story && MODE_KEYS[story.mode]) || 'tool.plan.ok';
  return feedback ? 'tool.plan.sent' : 'tool.plan.revise';
}

/** `{ key, edited? }`: the string key of the outcome, and of the "edited" mark of an approved plan whose text is not the one first asked about. */
function planStory(outcome, { story, edited, feedback } = {}) {
  const key = outcomeKey(outcome, story, feedback);
  if (outcome !== 'approved' || !edited) return { key };
  return { key, edited: story && story.edited === 'you' ? 'tool.plan.edited.you' : 'tool.plan.edited' };
}

module.exports = { planStory };
