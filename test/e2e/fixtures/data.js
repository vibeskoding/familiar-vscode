'use strict';
// The synthetic sessions of the end-to-end tests: the single source of the expected results. No real user data.
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Saved conversations that never ran in the background (only Projects lists them). */
const SAVED = [
  {
    sessionId: '11111111-1111-4111-8111-111111111111', folder: 'alpha', title: 'Add pagination to the orders list',
    reply: 'Use keyset pagination and keep the idempotency key per page request.', ageMs: 3 * DAY_MS,
  },
  {
    sessionId: '22222222-2222-4222-8222-222222222222', folder: 'alpha/docs', title: 'Document the webhook retry policy',
    reply: 'Retries back off exponentially up to six attempts.', ageMs: 2 * DAY_MS,
  },
];

/**
 * Saved conversations of the alpha folder whose last record says how they ended (Projects shows that as a state word). The
 * fork is a NEW session that copied the first records of REWOUND (each marked `forkedFrom`) and was written later, so REWOUND
 * is the "rewound" original. REWOUND ends on a prompt nobody answered, which alone would read as "failed". INTERRUPTED ends
 * with the record Claude Code writes when the user stops a turn. FAILED is the contrast: the same ending as REWOUND, no fork.
 */
const REWOUND = {
  sessionId: '77777777-7777-4777-8777-777777777777', folder: 'alpha', title: 'Plan the data export',
  reply: 'Export in batches of one thousand rows.', ending: 'unanswered', ageMs: 4 * DAY_MS,
};
const FORK = {
  sessionId: '88888888-8888-4888-8888-888888888888', folder: 'alpha', title: 'Export plan, second attempt', prompt: 'Plan the data export',
  reply: 'Export in batches of five hundred rows instead.', forkedFrom: REWOUND.sessionId, ageMs: 3 * DAY_MS,
};
const INTERRUPTED = {
  sessionId: '99999999-9999-4999-8999-999999999999', folder: 'alpha', title: 'Tune the report query',
  reply: 'Start from the slowest join.', ending: 'interrupted', ageMs: 2 * DAY_MS,
};
const FAILED = {
  sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', folder: 'alpha', title: 'Fix the flaky upload test',
  reply: 'The upload test races the cleanup.', ending: 'unanswered', ageMs: 2 * DAY_MS,
};
const ENDINGS = [REWOUND, FORK, INTERRUPTED, FAILED];

/** Agent-view sessions (`claude agents --json --all`); `alive` rows get the pid of the test launcher, the others have none. */
const BACKGROUND = [
  {
    id: 'a1b2c3d4', sessionId: '33333333-3333-4333-8333-333333333333', folder: 'alpha', name: 'Fix the login bug',
    state: 'working', alive: true, ageMs: 5 * MINUTE_MS, detail: 'Running the auth tests', reply: 'The session cookie lacked SameSite.',
  },
  {
    id: 'b2c3d4e5', sessionId: '44444444-4444-4444-8444-444444444444', folder: 'alpha', name: 'Refactor billing module',
    state: 'working', alive: true, ageMs: 2 * HOUR_MS, detail: 'Splitting invoice rendering', reply: 'Invoice totals now use integer cents.',
  },
  {
    id: 'c3d4e5f6', sessionId: '55555555-5555-4555-8555-555555555555', folder: 'beta', name: 'Write release notes',
    state: 'stopped', alive: false, ageMs: 1 * DAY_MS, detail: 'Drafted the changelog', reply: 'Release notes drafted for version two.',
  },
  {
    id: 'd4e5f6a7', sessionId: '66666666-6666-4666-8666-666666666666', folder: 'alpha', name: 'Old spike on caching',
    state: 'stopped', alive: false, ageMs: 30 * DAY_MS, detail: 'Spike abandoned', reply: 'The cache hit rate stayed flat.',
  },
  {
    id: 'e5f6a7b8', sessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', folder: 'beta', name: 'Old beta experiment',
    state: 'stopped', alive: false, ageMs: 40 * DAY_MS, detail: 'Experiment abandoned', reply: 'The experiment showed no gain.',
  },
];

module.exports = { MINUTE_MS, HOUR_MS, DAY_MS, SAVED, ENDINGS, REWOUND, FORK, INTERRUPTED, FAILED, BACKGROUND };
