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
];

module.exports = { DAY_MS, SAVED, BACKGROUND };
