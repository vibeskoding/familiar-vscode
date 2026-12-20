'use strict';
// Runs inside the VS Code window that capture.js opens (the extension host entry, like test/e2e/suite/index.js): puts the synthetic
// sessions of the end-to-end fixture into a few states, shows one scene at a time and saves it as a PNG in FAMILIAR_SCREENSHOTS_OUT.
// Only the Familiar side bar (with the activity bar) or the notification is cropped, so the stand-in of the chat panel extension and
// any path of this machine stay out of the pictures; the fixture folders are named `alpha` and `beta`.
// Complexity: a fixed number of scenes, each O(rows drawn).
const fs = require('fs');
const path = require('path');
const session = require('../../test/e2e/lib/session');
const { waitFor } = require('../../test/e2e/lib/wait');
const { MINUTE_MS, HOUR_MS } = require('../../test/e2e/fixtures/data');

const OUT = process.env.FAMILIAR_SCREENSHOTS_OUT;
const SCALE = 2;
const VIEWPORT_WIDTH = 1000;
const SIDEBAR_WIDTH = 480;
const ACTIVITY_BAR_WIDTH = 48;
const STATUS_BAR_HEIGHT = 22;
const SCENE_HEIGHT = 400;
const PROJECTS_HEIGHT = 520;
const QUESTION = 'which is not open in this window';
const TOAST_PADDING = 12;

// Sessions added to the fixture so that Background shows every state: one that needs an answer, one that is done, one that stopped.
const WAITING = { id: 'f6a7b8c9', sessionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'Migrate the orders schema', state: 'blocked', alive: true, ageMs: 12 * MINUTE_MS, detail: 'Waiting for an answer', reply: 'The migration is ready to run.' };
const NEEDS = 'Drop the legacy orders_v1 table, or keep it for a week?';
const DONE = { id: 'a7b8c9d0', sessionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Add rate limiting to the API', state: 'done', alive: false, ageMs: 40 * MINUTE_MS, detail: 'Added a token bucket per client', reply: 'Requests above 100 a minute now get a 429.' };
const STOPPED = { id: 'b8c9d0e1', sessionId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: 'Update the API reference', state: 'stopped', alive: false, ageMs: 3 * HOUR_MS, detail: 'Stopped by the user', reply: 'The reference lists every endpoint.' };

const cdp = () => session.cdp();

/** Sets the size of the page and its pixel ratio, and waits until the workbench has laid out at it. */
async function resize(width, height) {
  await cdp().send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: SCALE, mobile: false });
  await waitFor('the workbench to fit the window', () => cdp().evaluate((w, h) => window.innerWidth === w && window.innerHeight === h, width, height));
}

/** Drags the sash between the side bar and the editor so that the side bar (without the activity bar) is `width` CSS pixels wide. */
async function widenSidebar(width) {
  const edge = await cdp().evaluate(() => {
    const bar = document.querySelector('.part.sidebar').getBoundingClientRect();
    const sash = [...document.querySelectorAll('.monaco-sash.vertical')].find((s) => Math.abs(s.getBoundingClientRect().left + s.getBoundingClientRect().width / 2 - bar.right) < 6);
    return sash ? { x: Math.round(bar.right), y: Math.round(bar.top + bar.height / 2), left: Math.round(bar.left) } : null;
  });
  if (!edge) throw new Error('no sash at the right edge of the side bar');
  const target = edge.left + width;
  const at = { button: 'left', clickCount: 1 };
  await cdp().send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: edge.x, y: edge.y });
  await cdp().send('Input.dispatchMouseEvent', { type: 'mousePressed', x: edge.x, y: edge.y, ...at });
  await cdp().send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target, y: edge.y, button: 'left' });
  await cdp().send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target, y: edge.y, ...at });
  await waitFor(`the side bar to be ${width} px wide`, () => cdp().evaluate((w) => Math.abs(document.querySelector('.part.sidebar').getBoundingClientRect().width - w) < 2, width));
}

/** Clicks the header of the section titled `title`, which opens or closes it. */
async function toggle(title) {
  const point = await cdp().evaluate((wanted) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')].find((h) => (h.querySelector('.title') || h).textContent.trim() === wanted);
    if (!header) return null;
    const box = (header.querySelector('.title') || header).getBoundingClientRect();
    return { x: Math.round(box.left + 4), y: Math.round(box.top + box.height / 2), open: header.getAttribute('aria-expanded') === 'true' };
  }, title);
  if (!point) throw new Error(`no section ${title}`);
  await cdp().click(point.x, point.y);
  return point.open;
}

/** Waits until the sections of the side bar have stopped moving (opening and closing a section animates the others). */
async function layoutStable() {
  let last = '';
  await waitFor('the sections of the side bar to stop moving', async () => {
    const now = JSON.stringify(await cdp().evaluate(() => [...document.querySelectorAll('.part.sidebar .pane-header, .part.sidebar .monaco-list-row')]
      .map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; })));
    const same = now === last;
    last = now;
    return same;
  });
}

/** Opens or closes the section so that it is `open`, and waits for its rows when it opens. */
async function setOpen(title, open) {
  const state = (await cdp().evaluate((wanted) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')].find((h) => (h.querySelector('.title') || h).textContent.trim() === wanted);
    return header ? header.getAttribute('aria-expanded') === 'true' : null;
  }, title));
  if (state === null) throw new Error(`no section ${title}`);
  if (state !== open) await toggle(title);
  if (open) await waitFor(`rows in ${title}`, async () => ((await session.rows(title)) || []).length > 0);
  await layoutStable();
}

/** Saves the picture of `clip` (CSS pixels of the page) as `<name>.png`. */
async function save(name, clip) {
  const { data } = await cdp().send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
}

/** Where the activity bar starts: below the title bar of the window. */
const activityBarTop = () => cdp().evaluate(() => Math.round(document.querySelector('.part.activitybar').getBoundingClientRect().top));

/** The activity bar and the side bar next to it, from below the title bar to the bottom edge of the side bar. */
async function sidebarClip() {
  const [top, bottom] = await cdp().evaluate(() => {
    const bar = document.querySelector('.part.sidebar').getBoundingClientRect();
    return [Math.round(document.querySelector('.part.activitybar').getBoundingClientRect().top), Math.ceil(bar.bottom)];
  });
  return { x: 0, y: top, width: SIDEBAR_WIDTH + ACTIVITY_BAR_WIDTH, height: bottom - top };
}

/** Gives the page the shape of a scene: a window `height` tall, the side bar widened, and no notice or tooltip on screen. */
async function frame(height) {
  await resize(VIEWPORT_WIDTH, (await activityBarTop()) + height + STATUS_BAR_HEIGHT);
  await widenSidebar(SIDEBAR_WIDTH);
  await cdp().send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: VIEWPORT_WIDTH - 20, y: 20 });
}

/** The extra sessions: one that waits for an answer, one that is done, one that stopped. */
async function addSessions() {
  session.addBackground(WAITING);
  session.addBackground(DONE);
  session.addBackground(STOPPED);
  const job = path.join(session.fixture.configDir, 'jobs', WAITING.id, 'state.json');
  fs.writeFileSync(job, JSON.stringify({ state: 'blocked', needs: NEEDS, updatedAt: new Date(Date.now() - WAITING.ageMs).toISOString() }));
  await session.settle();
  await waitFor('the new sessions in Background', async () => {
    const texts = await session.backgroundTexts();
    return [WAITING, DONE, STOPPED].every((s) => texts.some((t) => t.includes(s.name)));
  });
}

async function run() {
  await session.open();
  await session.reset();
  await addSessions();

  // Background: every state at once (working, needs input, done, stopped), the other folder's sessions below.
  await setOpen('Projects', false);
  await setOpen('Archived', false);
  await setOpen('Background', true);
  await session.expand('Background', 'beta');
  await frame(SCENE_HEIGHT);
  await cdp().evaluate(() => document.activeElement && document.activeElement.blur());
  await save('background', await sidebarClip());

  // Projects: the saved conversations of the folder, with the state words of how each one ended.
  await setOpen('Background', false);
  await setOpen('Projects', true);
  await frame(PROJECTS_HEIGHT);
  await save('projects', await sidebarClip());

  // Inline actions: the buttons of a running session while the mouse is over its row.
  await setOpen('Projects', false);
  await setOpen('Background', true);
  await frame(SCENE_HEIGHT);
  await session.hoverActions('Background', 'Fix the login bug');
  await save('inline-actions', await sidebarClip());

  // The question Open asks for a session of a folder that is not open in this window.
  await cdp().send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: VIEWPORT_WIDTH - 20, y: 20 });
  await vscodeClearNotices();
  await session.openRow('Background', 'Write release notes');
  const question = await waitFor('the question', async () => (await session.notices(QUESTION))[0]);
  await hidePaths();
  let seen = '';
  const box = await waitFor('the question drawn and still', async () => {
    const found = await cdp().evaluate((needle) => {
      const toast = [...document.querySelectorAll('.notifications-toasts .notification-toast')].find((t) => t.innerText.includes(needle));
      if (!toast) return null;
      const rect = toast.getBoundingClientRect();
      return rect.width > 0 && rect.left >= 0 ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : null;
    }, QUESTION);
    const same = JSON.stringify(found) === seen;
    seen = JSON.stringify(found);
    return found && same ? found : undefined;
  });
  if (question.buttons.length !== 3) throw new Error(`the question has ${question.buttons.length} buttons`);
  await assertNoRealPath();
  await save('open-question', { x: box.x - TOAST_PADDING, y: box.y - TOAST_PADDING, width: box.width + 2 * TOAST_PADDING, height: box.height + 2 * TOAST_PADDING });
  session.close();
}

/**
 * The question names the folder of the session by its absolute path, which here is a folder of this checkout: shows it as
 * `~/projects/<folder>` instead, so no real path is in the picture. Only the text of the notice in the page is changed.
 */
function hidePaths() {
  const roots = [...new Set([session.fixture.work, fs.realpathSync(session.fixture.work)])];
  return cdp().evaluate((list, shown) => {
    for (const toast of document.querySelectorAll('.notifications-toasts .notification-toast')) {
      const message = toast.querySelector('.notification-list-item-message');
      const text = message.querySelector('span');
      const before = text.getBoundingClientRect().height;
      for (const root of list) text.textContent = text.textContent.split(root).join(shown);
      // VS Code sized the toast for the longer text and does not size it again: take the freed lines off every fixed height.
      const freed = before - text.getBoundingClientRect().height;
      const messageHeight = message.getBoundingClientRect().height;
      message.style.height = `${messageHeight - freed}px`;
      for (const el of [toast, ...toast.querySelectorAll('*')]) {
        if (el !== message && el.style.height.endsWith('px')) el.style.height = `${parseFloat(el.style.height) - freed}px`;
      }
    }
  }, roots, '~/projects');
}

/**
 * Refuses to save the picture while any notice still shows a real path: the screenshots go into a public repository, and
 * `hidePaths` only rewrites the paths it knows. O(text of the notices).
 */
async function assertNoRealPath() {
  const text = await cdp().evaluate(() => [...document.querySelectorAll('.notifications-toasts .notification-toast')]
    .map((t) => t.textContent).join('\n'));
  const real = [session.fixture.work, fs.realpathSync(session.fixture.work), session.fixture.root, require('os').homedir(),
    '/home/', '/Users/', ':\\Users\\'].filter(Boolean);
  const leak = real.find((p) => text.includes(p));
  if (leak !== undefined || !text.includes('~/projects/')) throw new Error('the notice still shows a real path, or not the stand-in ~/projects/: not saved');
}

/** Closes every notice, so the one of a scene is the only one drawn. */
async function vscodeClearNotices() {
  await require('vscode').commands.executeCommand('notifications.clearAll');
  await waitFor('no notice on screen', async () => (await session.toasts()).length === 0);
}

module.exports = { run };
