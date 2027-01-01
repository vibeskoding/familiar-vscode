'use strict';
// Runs inside the VS Code window that capture.js opens (the extension host entry, like test/e2e/suite/index.js): puts the synthetic
// sessions of the end-to-end fixture into a few states, shows one scene at a time and saves it as a PNG in FAMILIAR_SCREENSHOTS_OUT.
// Pictures: the side bar with every state, the chat panel (dark and light), an approval card, a plan card, the plugin panel and the viewer. Only the Familiar side bar (with the
// activity bar) or the panel's editor area is cropped, and a picture is refused when it would show a path of this machine.
// Complexity: a fixed number of scenes, each O(rows or transcript items drawn).
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const session = require('../../test/e2e/lib/session');
const records = require('../../test/e2e/lib/records');
const { PanelPage, panelTabs, cwdOf } = require('../../test/e2e/lib/panel');
const { LOGIN, makeIdle, seed } = require('../../test/e2e/lib/panel-fixture');
const { waitFor, waitPast } = require('../../test/e2e/lib/wait');
const { MINUTE_MS, HOUR_MS } = require('../../test/e2e/fixtures/data');

const OUT = process.env.FAMILIAR_SCREENSHOTS_OUT;
const SCALE = 2;
const VIEWPORT_WIDTH = 1000;
const SIDEBAR_WIDTH = 480;
const ACTIVITY_BAR_WIDTH = 48;
const STATUS_BAR_HEIGHT = 22;
const SCENE_HEIGHT = 400;
const PANEL_WIDTH = 760;
const CHAT_HEIGHT = 800;
const APPROVAL_HEIGHT = 900;
const PLAN_HEIGHT = 920;
const PLUGIN_HEIGHT = 470;
const VIEWER_HEIGHT = 560;
const VIEWER_DRAWN_MS = 2500;
const MODEL = 'claude-opus-5-6';
const CARD_FOLDER = '~/work/alpha/src/billing';
const PICK_FOLDER = 'Choose the folder for the new session';
const NEW_SESSION_NAME = 'Round invoice totals';
const PLAN_SESSION_NAME = 'Cache the product list';
const PLAN = [
  '# Cache the product list',
  'The list is read from the database on every request. It changes a few times a day.',
  '## Steps',
  '1. Keep the list in memory for 60 seconds, in `src/products/cache.js`.\n2. Drop it when a product is saved.\n3. Test both, and a save during a read.',
  '## Not in this plan',
  'A shared cache for several servers.',
].join('\n\n');
const PLUGIN_SESSION = { id: 'c9d0e1f2', sessionId: 'ffffffff-ffff-4fff-8fff-ffffffffffff', name: 'Add a CSV export', state: 'done', status: 'idle', alive: true, ageMs: MINUTE_MS, detail: 'Waiting for you', reply: 'The writer streams now.' };
const VIEWER_SESSION = { id: 'd0e1f2a3', sessionId: 'abababab-abab-4bab-8bab-abababababab', name: 'Weekly sales page', state: 'done', status: 'idle', alive: true, ageMs: MINUTE_MS, detail: 'Waiting for you', reply: 'Here is the page.' };
const SALES_PAGE = [
  '<!doctype html>', '<title>Weekly sales</title>',
  '<style>', 'body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #1c2733; background: #f4f6f8; }',
  'header { padding: 24px; color: #fff; background: #1f4e5f; }', 'h1 { margin: 0; font-size: 28px; }',
  'main { display: grid; gap: 16px; padding: 16px; }', '@media (min-width: 800px) { main { grid-template-columns: repeat(3, 1fr); padding: 24px; } }',
  'section { padding: 16px; border-radius: 8px; background: #fff; }', 'h2 { margin: 0; font-size: 15px; font-weight: 500; color: #54636f; }', 'b { font-size: 26px; }',
  '</style>', '<header><h1>Weekly sales</h1>Week 52</header>',
  '<main><section><h2>Orders</h2><b>1,284</b></section><section><h2>Revenue</h2><b>48,210 EUR</b></section><section><h2>Returns</h2><b>1.9%</b></section></main>',
].join('\n');
// What a made-up progress plugin draws above the terminal's input box.
const PLUGIN_BAND = [
  '┌───┬─────────────────────────┬───────┬──────┬────────┐',
  '│ # │          Step           │ Left  │ End  │ Status │',
  '├───┼─────────────────────────┼───────┼──────┼────────┤',
  '│ 1 │ Read the order model    │ 0m    │ 9:41 │ ✅     │',
  '│ 2 │ Write rows as a stream  │ 0m    │ 9:52 │ ✅     │',
  '│ 3 │ Export button and route │ ~4m   │ 9:58 │ 🔄     │',
  '│ 4 │ Tests with 100,000 rows │ ~6m   │ 10:04 │ ⏳    │',
  '│   │ ✅ 2 · 🔄 1 · ⏳ 1 · 50%  │ ~10m  │ 10:04 │ 🔄    │',
  '└───┴─────────────────────────┴───────┴──────┴────────┘',
];
const HOOK_PID = 4242;
const NS_PER_MS = 1000000n;
const DARK_THEME = 'Default Dark Modern';
const LIGHT_THEME = 'Default Light Modern';

const QUESTION_ASKED = 'The login works locally but fails after the redirect. Why?';
const ANSWER = [
  'The session cookie had no `SameSite` attribute, so the browser dropped it on the redirect. The fix sets it when the cookie is created.',
  '```mermaid\nflowchart LR\n  A[Sign in] --> B[Check password]\n  B --> C[Set cookie]\n  C --> D[Redirect]\n```',
  "```js\nres.cookie('session', token, {\n  httpOnly: true,\n  secure: true,\n  sameSite: 'lax',\n});\n```",
  '| Flag | Before | After |\n|---|---|---|\n| `HttpOnly` | yes | yes |\n| `Secure` | no | yes |\n| `SameSite` | not set | `lax` |',
  'The **14 auth tests** pass.',
].join('\n\n');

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

/** Refuses to save a picture that would show a path of this machine: the pictures go into a public repository. O(text drawn). */
async function assertNoRealPath(page) {
  const workbenchText = await cdp().evaluate(() => document.body.innerText);
  const text = page ? `${workbenchText}\n${await page.pageText()}` : workbenchText;
  const real = [session.fixture.work, session.fixture.root, '/home/', '/Users/', ':\\Users\\'];
  const leak = real.find((p) => text.includes(p));
  if (leak !== undefined) throw new Error(`a real path (entry ${real.indexOf(leak)}) is drawn: not saved`);
}

const parkMouse = () => cdp().send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
const blur = () => cdp().evaluate(() => document.activeElement && document.activeElement.blur());

async function clearNotices() {
  await vscode.commands.executeCommand('notifications.clearAll');
  await waitFor('no notice on screen', async () => (await session.toasts()).length === 0);
}

/**
 * The approval card names the file and its folder (cut when long) by absolute path, which here lies in this checkout: shows the demo
 * folder under `~` instead, as the panel's header does. Only text in the page is changed. O(cards drawn).
 */
function hidePaths(page) {
  return page.inner((d, w, folder, root) => {
    for (const span of d.querySelectorAll('#crd .crd-meta span:first-child')) span.textContent = folder;
    for (const input of d.querySelectorAll('#crd .crd-input')) input.textContent = input.textContent.split(root).join('~');
  }, CARD_FOLDER, session.fixture.root);
}

/** Saves the editor area (the panel's tab and page) as `<name>.png`. */
async function savePanel(name, page) {
  await clearNotices();
  await parkMouse();
  await layoutStable();
  await hidePaths(page);
  await assertNoRealPath(page);
  const clip = await cdp().evaluate(() => {
    const r = document.querySelector('.part.editor').getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
  });
  await save(name, clip);
}

/** Gives the window the shape of a panel picture: the side bar closed and the editor area `height` tall. */
async function framePanel(height) {
  await vscode.commands.executeCommand('workbench.action.closeSidebar');
  await resize(ACTIVITY_BAR_WIDTH + PANEL_WIDTH, (await activityBarTop()) + height + STATUS_BAR_HEIGHT);
}

const diagramSource = (page) => page.inner((d) => {
  const img = d.querySelector('#tx-rows img[src^="data:image/svg+xml"]');
  return img && img.complete && img.naturalWidth ? img.src : '';
});

/** Switches the colour theme and waits until the panel page has drawn its diagram again in it. */
async function setTheme(theme, kind, page) {
  const before = await diagramSource(page);
  await vscode.workspace.getConfiguration('workbench').update('colorTheme', theme, vscode.ConfigurationTarget.Global);
  await page.wait(`the panel to be ${kind}`, (d, w, wanted) => d.body.classList.contains(wanted), `vscode-${kind}`);
  await waitFor('the diagram drawn in the new theme', async () => {
    const now = await diagramSource(page);
    return now && now !== before;
  });
}

/** An assistant text record. */
const reply = (t, text) => t.add('assistant', { message: { role: 'assistant', model: MODEL, content: [{ type: 'text', text }], usage: { input_tokens: 18400, output_tokens: 320 } } });

/** A tool call, and its result when one is given. */
function toolCall(t, id, name, input, result) {
  t.add('assistant', { message: { role: 'assistant', model: MODEL, content: [{ type: 'tool_use', id, name, input }] } });
  if (result !== undefined) t.add('user', { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: result }] } });
}

/**
 * Starts a session from the panel (New session), which gives it the approval hook of the shipped defaults, names it `name`, writes its
 * transcript with `build` and leaves only its tab open. Resolves `{ started, spool }`: its row and the hook's spool folder. O(records).
 */
async function startPanelSession(name, build) {
  const before = newestSession()?.id;
  const opened = await PanelPage.open(LOGIN);
  // A click before the page takes input is lost.
  await opened.composerReady('the composer of the first tab');
  await opened.click('#new-chat');
  await session.choose('alpha', 'alpha', { prompt: PICK_FOLDER });
  opened.close();
  await waitFor('the new session and its tab', () => newestSession()?.id !== before && panelTabs().length === 2);
  await vscode.window.tabGroups.close(panelTabs().find((t) => t.label === LOGIN.name).tab);
  const spool = await waitFor('the approval spool folder of the new session', spoolOfLastStart);
  const started = newestSession();
  session.setAgent(started.id, { name });
  records.writeSession(session.fixture, started, cwdOf(LOGIN), build);
  return { started, spool };
}

/** The chat panel with a diagram, a code block and a table, in the dark and in the light theme. */
async function chatScenes() {
  await framePanel(CHAT_HEIGHT);
  const { started } = await startPanelSession(LOGIN.name, (t) => {
    t.permissionMode('default');
    t.user(QUESTION_ASKED);
    toolCall(t, 'toolu_read', 'Read', { file_path: path.join(cwdOf(LOGIN), 'src', 'auth', 'login.js') }, 'export function login() {}');
    toolCall(t, 'toolu_test', 'Bash', { command: 'npm test -- auth', description: 'Run the auth tests' }, '14 tests passed');
    reply(t, ANSWER);
  });
  makeIdle(started);
  await session.settle();
  const page = await PanelPage.connect('');
  await waitFor('the diagram', () => diagramSource(page));
  await savePanel('chat-panel', page);
  await setTheme(LIGHT_THEME, 'light', page);
  await savePanel('chat-panel-light', page);
  await setTheme(DARK_THEME, 'dark', page);
  page.close();
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

/** The spool folder of the approval hook of the session the panel just started (see test/e2e/suite/panel-cards.e2e.js). */
function spoolOfLastStart() {
  const start = session.actionCallsSinceReset().filter((c) => c.args[0] === '--bg').pop();
  const at = start ? start.args.indexOf('--settings') : -1;
  if (at < 0 || !fs.existsSync(start.args[at + 1])) return undefined;
  const { args } = JSON.parse(fs.readFileSync(start.args[at + 1], 'utf8')).hooks.PermissionRequest[0].hooks[0];
  const dir = args[args.indexOf('PermissionRequest') + 1];
  return fs.existsSync(path.join(dir, 'req')) ? dir : undefined;
}

const newestSession = () => JSON.parse(fs.readFileSync(session.fixture.stateFile, 'utf8')).sessions.filter((r) => r.state === 'blocked').pop();

/** Puts a permission request of `started` into the hook's spool folder, the way the hook does: a whole file under its final name. */
function ask(spool, started, request) {
  const file = path.join(spool, 'req', `${BigInt(Date.now()) * NS_PER_MS}-${HOOK_PID}.json`);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ session_id: started.sessionId, cwd: cwdOf(LOGIN), ...request }), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}

/** The approval card of an edit, in a session the panel started itself. */
async function approvalScene() {
  const file = path.join(cwdOf(LOGIN), 'src', 'billing', 'totals.js');
  const oldText = 'return items.reduce((sum, i) => sum + i.price * i.qty, 0);';
  const newText = 'return items.reduce((cents, i) => cents + Math.round(i.price * 100) * i.qty, 0) / 100;';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `export function total(items) {\n  ${oldText}\n}\n`);
  await framePanel(APPROVAL_HEIGHT);
  const { started, spool } = await startPanelSession(NEW_SESSION_NAME, (t) => {
    t.permissionMode('default');
    t.user('Invoice totals are off by a cent. Sum them in integer cents.');
    reply(t, 'Floating point adds up to the wrong cent. I will sum integer cents and convert once at the end.');
  });
  ask(spool, started, { permission_mode: 'default', tool_name: 'Edit', tool_input: { file_path: file, old_string: oldText, new_string: newText } });
  await session.settle();
  const page = await PanelPage.connect('');
  await page.wait('the card', (d) => d.getElementById('crd').innerText.includes('Allow once'));
  await savePanel('approval-card', page);
  page.close();
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

/** The plan card: the whole plan drawn, with its answers. */
async function planScene() {
  const plans = path.join(session.fixture.configDir, 'plans');
  const planFile = path.join(plans, 'cache-the-product-list.md');
  fs.mkdirSync(plans, { recursive: true });
  fs.writeFileSync(planFile, PLAN);
  await framePanel(PLAN_HEIGHT);
  const { started, spool } = await startPanelSession(PLAN_SESSION_NAME, (t) => {
    t.permissionMode('plan');
    t.user('The product page is slow. Plan a cache for the list first.');
    reply(t, 'The list is the slow part: one query per request. Here is the plan.');
  });
  ask(spool, started, { permission_mode: 'plan', tool_name: 'ExitPlanMode', tool_input: { plan: PLAN, planFilePath: planFile } });
  await session.settle();
  const page = await PanelPage.connect('');
  await page.wait('the plan card', (d) => d.getElementById('crd').innerText.includes('Edit plan'));
  await savePanel('plan-card', page);
  page.close();
}

/** The plugin panel: what a plugin of the CLI draws above its input box, in the tray behind the message box. */
async function pluginScene() {
  await framePanel(PLUGIN_HEIGHT);
  session.addBackground(PLUGIN_SESSION);
  session.setAgent(PLUGIN_SESSION.id, { mode: 'default', band: PLUGIN_BAND });
  seed(PLUGIN_SESSION, (t) => {
    t.permissionMode('default');
    t.user('The CSV export runs out of memory on large shops.');
    reply(t, 'It built the whole file in memory. Rows are now written as they are read, so **100,000 orders** need about as much memory as 100.');
  });
  await session.settle();
  const page = await PanelPage.open(PLUGIN_SESSION);
  await page.wait('the plugin panel', (d) => !d.getElementById('plugin-panel').hidden);
  await savePanel('plugin-panel', page);
  page.close();
}

/** The viewer tab: an HTML page of a reply in its phone layout, with the steps through everything of the chat that can be drawn. */
async function viewerScene() {
  await framePanel(VIEWER_HEIGHT);
  session.addBackground(VIEWER_SESSION);
  makeIdle(VIEWER_SESSION);
  seed(VIEWER_SESSION, (t) => {
    t.permissionMode('default');
    t.user('Draw how the numbers get into the weekly report, then make the page.');
    reply(t, '```mermaid\nflowchart LR\n  A[Shop] --> B[Nightly export]\n  B --> C[Report]\n```');
    reply(t, `Here is the page:\n\n\`\`\`html\n${SALES_PAGE}\n\`\`\``);
  });
  await session.settle();
  const page = await PanelPage.open(VIEWER_SESSION);
  const html = '#tx-rows figure[data-lang="html"]';
  await page.wait('the HTML block', (d, w, block) => d.querySelector(`${block} .link-button:not([hidden])`), html);
  await page.click(`${html} .link-button`);
  await page.wait('its preview', (d, w, block) => d.querySelector(`${block} [title="Open full view"]:not([hidden])`), html);
  await page.click(`${html} [title="Open full view"]`);
  await waitFor('the viewer tab', () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((tab) => tab.input && /familiar\.preview/.test(tab.input.viewType || '')));
  await waitPast(VIEWER_DRAWN_MS, 'the viewer draws the page in a frame of its own, which DevTools does not list here');
  await savePanel('viewer', page);
  page.close();
}

async function run() {
  await session.open();
  await session.reset();
  await addSessions();

  // The side bar: every state at once (working, needs input, done, stopped), with the buttons of a row under the mouse.
  await setOpen('Projects', false);
  await setOpen('Archived', false);
  await setOpen('Background', true);
  await session.expand('Background', 'beta');
  await frame(SCENE_HEIGHT);
  await clearNotices();
  await blur();
  await session.hoverActions('Background', LOGIN.name);
  await assertNoRealPath();
  await save('sidebar', await sidebarClip());

  await chatScenes();
  await approvalScene();
  await planScene();
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await pluginScene();
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await viewerScene();
  session.close();
}

module.exports = { run };
