'use strict';
// The plan of a session that waits on a plan approval whose request the CLI has not written to the transcript (no `vscode` import). Observed
// on CLI 2.1.348 (2026-12-23): in a turn that follows a background agent's report, the ExitPlanMode record is absent for as long as the dialog
// is open, while the job file says `approve plan` and the plan is in `plans/<slug>.md` of the config folder, `slug` being on the transcript's
// records. The text read here is only SHOWN, for review: it names no call and no fingerprint, so no key can ever be derived from it.
// Complexity: O(records) to find the slug, O(plan) to read it.
const path = require('path');
const { openRegular, MAX_LINE_BYTES } = require('./util');

/** A slug is words joined by hyphens: nothing that can leave the plans folder. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CHUNK_BYTES = 65536;

/** The whole text of `handle`, or undefined past `max` bytes: never more than `max` + 1 are read, however the file grows meanwhile. O(bytes). */
async function textWithin(handle, max) {
  const chunks = [];
  let total = 0;
  while (total <= max) {
    const chunk = Buffer.alloc(Math.min(CHUNK_BYTES, max + 1 - total));
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, total);
    if (!bytesRead) return Buffer.concat(chunks).toString('utf8');
    chunks.push(chunk.subarray(0, bytesRead));
    total += bytesRead;
  }
  return undefined;
}

/** The text of the plan file of the session whose transcript tail is `records`, or undefined (no slug, no file, empty, not a regular file). `fsApi` as in `openRegular`. */
async function waitingPlan(records, configDir, fsApi) {
  const found = (Array.isArray(records) ? records : []).findLast((r) => r && typeof r.slug === 'string' && SLUG.test(r.slug));
  if (!found) return undefined;
  let handle;
  try {
    handle = await openRegular(path.join(configDir, 'plans', `${found.slug}.md`), fsApi);
    // A memory bound, the same as for one transcript line.
    const text = await textWithin(handle, MAX_LINE_BYTES);
    return text && text.trim() ? text : undefined;
  } catch {
    return undefined;
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

module.exports = { waitingPlan };
