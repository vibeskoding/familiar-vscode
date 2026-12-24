'use strict';
// A known product bug, kept as a runnable reproduction. `knownBug({ bug, owner, expires })(it)(title, fn)` registers `fn` as an ordinary
// test and inverts its verdict until the bug is fixed:
//   - `fn` fails: the test passes and the failure is printed as `# TODO <bug>`, so the suite stays green while the bug is open;
//   - `fn` passes: the test FAILS ("fixed: remove the knownBug marker"), so a fix is never missed and a marker never goes stale;
//   - the expiry date (YYYY-MM-DD, at most 14 days after the marker was added) has passed: the test FAILS, so a bug cannot hide here.
// It is not `skip` (the body always runs) and not node:test's `todo` option, which the Node 20 runner of the VS Code floor refuses and which
// reports no unexpected pass. Remove the wrapper when the bug is fixed.
const MAX_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

function knownBug({ bug, owner, expires, added }) {
  if (!bug || !owner || !/^\d{4}-\d{2}-\d{2}$/.test(expires || '') || !/^\d{4}-\d{2}-\d{2}$/.test(added || '')) {
    throw new Error('knownBug needs bug, owner, added and expires (YYYY-MM-DD)');
  }
  if (Date.parse(expires) - Date.parse(added) > MAX_DAYS * DAY_MS) throw new Error(`knownBug ${bug}: the expiry is more than ${MAX_DAYS} days after ${added}`);
  const label = `${bug}, owner ${owner}, expires ${expires}`;
  return (it) => (title, fn) => it(`TODO known bug ${bug} (${owner}, expires ${expires}): ${title}`, async (...args) => {
    if (new Date().toISOString().slice(0, 10) > expires) throw new Error(`known bug ${label} has expired: fix it or renew the marker with a new owner decision`);
    let failure;
    try {
      await fn(...args);
    } catch (error) {
      failure = error;
    }
    if (!failure) throw new Error(`known bug ${label} now passes: the bug is fixed, remove the knownBug marker`);
    console.log(`# TODO ${label}: ${String(failure.message).split('\n')[0]}`);
  });
}

module.exports = { knownBug, MAX_DAYS };
