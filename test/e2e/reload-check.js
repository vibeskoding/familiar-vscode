'use strict';
// After Reload Window every expandable node of Projects, Background and Archived is collapsed (the background-ux change).
// Reload Window ends the extension host that runs the suite, and the window quits with it, so this check is not part of the
// suite: the launcher starts a second VS Code window with Familiar loaded and no test runner, and drives it from outside
// over DevTools the way a user would: Show Familiar, open a node in each section, then Developer: Reload Window from the
// command palette, and read the three sections of the reloaded window.
const cp = require('child_process');
const { Cdp } = require('./lib/cdp');
const workbench = require('./lib/workbench');
const { waitFor } = require('./lib/wait');

const SECTIONS = [['Projects', 'docs'], ['Background', 'beta'], ['Archived', 'beta']];
const SECTION_TITLES = SECTIONS.map(([title]) => title);
const RELOAD_TIMEOUT_MS = 40000;
const EXIT_TIMEOUT_MS = 10000;

/** Runs a command from the palette: F1, the title typed, the first entry taken with Enter. */
async function palette(cdp, title) {
  await cdp.press('F1', 112);
  await waitFor('the command palette to take the focus', () => workbench.quickInputFocused(cdp));
  await cdp.insertText(title);
  await waitFor(`the palette to list "${title}" first`, async () => {
    const [first] = await workbench.quickRows(cdp);
    return first && first.includes(title);
  });
  await cdp.press('Enter', 13);
}

/** Connects to the (new) window on `port` and shows the three Familiar sections with rows. */
async function sectionsShown(cdp) {
  await workbench.prepare(cdp);
  await waitFor('the Familiar sidebar', async () => {
    if (JSON.stringify(await workbench.paneTitles(cdp)) === JSON.stringify(SECTION_TITLES)) return true;
    await palette(cdp, 'View: Show Familiar');
    return false;
  }, { timeoutMs: 40000 });
  for (const title of SECTION_TITLES) {
    await workbench.openPane(cdp, title);
    await waitFor(`rows in ${title}`, async () => ((await workbench.paneRows(cdp, title)) || []).length > 0);
  }
}

const expandable = async (cdp, title) => ((await workbench.paneRows(cdp, title)) || []).filter((r) => r.expanded !== null);

/** Ends the window process: asks, then forces after a bound. */
function stop(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const force = setTimeout(() => child.kill('SIGKILL'), EXIT_TIMEOUT_MS);
    child.once('exit', () => {
      clearTimeout(force);
      resolve();
    });
    return child.kill('SIGTERM');
  });
}

/**
 * Starts the window (`executable` with `args`, which must not name a test runner), checks the behaviour and ends the window.
 * Resolves the lines it reports; rejects with the first thing that did not hold.
 */
async function reloadCheck({ executable, args, env, port, note = () => undefined }) {
  const child = cp.spawn(executable, args, { env: { ...process.env, ...env }, stdio: 'ignore' });
  let cdp;
  try {
    note('reload: connecting');
    cdp = await Cdp.connect(port);
    await sectionsShown(cdp);
    note('reload: sidebar shown, opening nodes');
    for (const [title, folder] of SECTIONS) await workbench.expandRow(cdp, title, folder);
    for (const title of SECTION_TITLES) {
      if (!(await expandable(cdp, title)).some((r) => r.expanded === 'true')) throw new Error(`${title} has no open node before the reload`);
    }

    // A reload keeps the DevTools connection (same page, new document), so the old document is told apart by a marker it carries.
    await cdp.evaluate(() => { window.familiarE2eBeforeReload = true; });
    note('reload: nodes open, reloading');
    await palette(cdp, 'Developer: Reload Window');
    await waitFor('the window to reload', async () => (await cdp.evaluate(() => window.familiarE2eBeforeReload !== true)), { timeoutMs: RELOAD_TIMEOUT_MS });
    note('reload: reloaded, reading the sections');
    await sectionsShown(cdp);
    for (const title of SECTION_TITLES) {
      await waitFor(`${title} with an expandable node`, async () => (await expandable(cdp, title)).length > 0);
      const open = (await expandable(cdp, title)).filter((r) => r.expanded !== 'false').map((r) => r.text);
      if (open.length) throw new Error(`${title}: nodes still open after Reload Window: ${JSON.stringify(open)}`);
    }
    return SECTION_TITLES.map((title) => `ok ${title}: every expandable node is collapsed after Reload Window`);
  } finally {
    if (cdp) cdp.close();
    await stop(child);
  }
}

module.exports = { reloadCheck };
