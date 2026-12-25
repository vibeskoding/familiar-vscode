'use strict';
// The page's main-thread tasks with the CPU time each one used, from a Chrome trace. The `longtask` entries of the page (browser.js PRELUDE)
// give the wall time of a task, which also counts the time the renderer waited for a CPU: on a loaded machine (a shared CI runner, other builds)
// a task of 20 ms of work read as 51 to 61 ms and failed the 50 ms budget with no change in the page. The trace gives each task's thread time
// (`tdur`), the work itself: on an idle machine the two are the same, so a budget keeps its number and loses only the noise.
// Checked on Chrome (2026-12-25): a busy loop of 80 ms wall time on a loaded machine read 81 ms `dur` and 58 ms `tdur`.

/** A task of the renderer's main thread as the trace names it (the scheduler wraps each task in both). */
const TASK_NAMES = new Set(['RunTask', 'ThreadControllerImpl::RunTask']);
const MAIN_THREAD = 'CrRendererMain';
/** `toplevel` holds the scheduler's task events with their thread time; nothing else is recorded, so the trace stays small. */
const CATEGORIES = ['toplevel', '__metadata'];

/**
 * Start tracing `page` (a browser.js PageSession of `chrome`). Resolves `{ stop }`; `stop()` ends the trace and resolves the CPU time in ms of
 * every main-thread task, one value per task, in trace order. O(trace events) memory. The listeners stay on `chrome.cdp` (it has no `off`);
 * they ignore every other page, so call it once per page.
 */
async function traceTasks(chrome, page) {
  const events = [];
  let complete;
  const completed = new Promise((resolve) => { complete = resolve; });
  chrome.cdp.on('Tracing.dataCollected', (params, sessionId) => {
    if (sessionId === page.sessionId) events.push(...params.value);
  });
  chrome.cdp.on('Tracing.tracingComplete', (params, sessionId) => {
    if (sessionId === page.sessionId) complete();
  });
  await page.send('Tracing.start', { traceConfig: { includedCategories: CATEGORIES }, transferMode: 'ReportEvents' });
  return {
    async stop() {
      await page.send('Tracing.end');
      await completed;
      return mainThreadTaskMs(events);
    },
  };
}

/** The CPU ms of each main-thread task in `events` (trace events). The scheduler's wrapper and the task inside it nest: only the outer one counts. O(n log n). */
function mainThreadTaskMs(events) {
  const main = new Set(events.filter((e) => e.ph === 'M' && e.name === 'thread_name' && e.args && e.args.name === MAIN_THREAD).map((e) => `${e.pid}:${e.tid}`));
  const tasks = events.filter((e) => e.ph === 'X' && TASK_NAMES.has(e.name) && typeof e.tdur === 'number' && main.has(`${e.pid}:${e.tid}`))
    .sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const endOf = new Map();
  const out = [];
  for (const e of tasks) {
    const thread = `${e.pid}:${e.tid}`;
    if (e.ts < (endOf.get(thread) || 0)) continue;
    endOf.set(thread, e.ts + e.dur);
    out.push(e.tdur / 1000);
  }
  return out;
}

module.exports = { traceTasks, mainThreadTaskMs };
