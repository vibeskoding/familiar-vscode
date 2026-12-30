'use strict';
// Accessibility of the four views as the rendered workbench draws them (reviews/2026-12-21-accessibility.md): the view titles keep
// at most five inline icons and the rest in the "..." overflow, every row has a role and an accessible name that says its state in
// words, the row menu opens from the keyboard and holds every inline action, state bullets keep 3:1 contrast in the four standard
// themes (and no state is left to a colour: a stopped or failed row says so in text), and a row that truncates at 200% zoom keeps
// its whole name. This is DOM and ARIA evidence; no screen reader runs here. Expected values come from the manifest, the review's
// findings and WCAG 2.2, not from what the views print.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const session = require('../lib/session');
const workbench = require('../lib/workbench');
const { PALETTE } = require('../../../tools/status-icons/generate');
const { waitFor } = require('../lib/wait');

const MAX_INLINE_ICONS = 5;
const MORE_ACTIONS = 'More Actions...';
const THEMES = { 'Default Dark Modern': 'vs-dark', 'Default Light Modern': 'vs', 'Default High Contrast': 'hc-black', 'Default High Contrast Light': 'hc-light' };
const MIN_NON_TEXT_CONTRAST = 3;
// VS Code's zoom level for 200%: 1.2 ^ zoomLevel = 2 (1.2 ^ 3.8 = 2.0).
const ZOOM_200 = 3.8;
const ZOOMED_RATIO = 1.9;
const SHIFT = 8;
const F10 = 121;
const HOME = 36;
// A job that waits for the user: its bullet is the yellow one, the weakest colour of the set on a light background.
const WAITING = { id: 'f6a7b8c9', sessionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', folder: 'alpha', name: 'Waiting for an answer', state: 'working', status: 'waiting', alive: true, ageMs: 60000, detail: 'Needs you', reply: 'Which option?' };
const cssRgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const titleOf = (command) => session.MANIFEST.contributes.commands.find((c) => c.command === command).title;

/** True when the window draws context menus natively (macOS always; Linux and Windows with a native title bar): they are not in the page. */
const nativeMenus = () => process.platform === 'darwin' || configuration('window').get('titleBarStyle') === 'native';

const configuration = (section) => vscode.workspace.getConfiguration(section);
const setUser = (section, key, value) => configuration(section).update(key, value, vscode.ConfigurationTarget.Global);

/** Moves the mouse over the title of the section `title` and resolves the labels of the toolbar buttons drawn, `More Actions...` apart. */
async function hoverTitle(cdp, title) {
  const point = await cdp.evaluate((wanted) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
      .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
    if (!header) return null;
    const box = header.getBoundingClientRect();
    return { x: Math.round(box.left + 4), y: Math.round(box.top + box.height / 2) };
  }, title);
  assert.ok(point, `a section titled ${title}`);
  return waitFor(`the toolbar of ${title} to be drawn`, async () => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
    const labels = await cdp.evaluate((wanted) => {
      const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
        .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
      return [...header.querySelectorAll('.actions .action-item')]
        .filter((i) => i.getBoundingClientRect().width > 0)
        .map((i) => (i.querySelector('.action-label') || i).getAttribute('aria-label'));
    }, title);
    return labels.length ? labels : undefined;
  });
}

/** The entries of the open context or dropdown menu, as drawn; [] when none is open. */
const menuEntries = (cdp) => cdp.evaluate(() => [...document.querySelectorAll('.context-view .monaco-menu .action-item .action-label')]
  .filter((a) => a.getClientRects().length > 0)
  .map((a) => a.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean));

async function closeMenu(cdp) {
  await cdp.press('Escape', 27);
  await waitFor('the menu to close', async () => (await menuEntries(cdp)).length === 0);
}

/** `{ role, aria, label, text }` of the rows of section `title`: the row's role and accessible name, its visible name and its visible text. */
const rowsOf = (cdp, title) => cdp.evaluate((wanted) => {
  const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
    .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
  if (!header) return null;
  return [...header.closest('.pane').querySelectorAll('.monaco-list-row')].map((r) => {
    const name = r.querySelector('.label-name');
    return { role: r.getAttribute('role'), aria: r.getAttribute('aria-label') || '', label: name ? name.textContent.trim() : '', text: r.innerText.replace(/\s+/g, ' ').trim() };
  });
}, title);

/** Collapses the section `title` again (the sections start collapsed in Archived; a later file expects its default). */
async function closePane(cdp, title) {
  const point = await cdp.evaluate((wanted) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
      .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
    if (!header || header.getAttribute('aria-expanded') !== 'true') return null;
    const box = (header.querySelector('.title') || header).getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  }, title);
  if (point) await cdp.click(point.x, point.y);
}

/** The text of the rows of section `title` that hold the list's focus marker (a list keeps its own marker while another list has the keyboard focus). */
const focusedRows = (cdp, title) => cdp.evaluate((wanted) => {
  const header = [...document.querySelectorAll('.part.sidebar .pane-header')]
    .find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === wanted);
  return [...header.closest('.pane').querySelectorAll('.monaco-list-row.focused')].map((r) => r.textContent);
}, title);

const rgba = (css) => (css.match(/[\d.]+/g) || []).map(Number);
const luminance = ([r, g, b]) => {
  const channel = (c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
/** WCAG contrast ratio of `fg` (CSS rgb or rgba, blended over `bg`) on the opaque colour `bg`. */
function contrast(fg, bg) {
  const [f, b] = [rgba(fg), rgba(bg)];
  const alpha = f.length > 3 ? f[3] : 1;
  const blended = [0, 1, 2].map((i) => f[i] * alpha + b[i] * (1 - alpha));
  const [hi, lo] = [luminance(blended), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// One top-level suite (suite/index.js counts them); the groups below are nested in it.
describe('Accessibility of the views', () => {
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    await setUser('window', 'zoomLevel', undefined);
    await setUser('workbench', 'colorTheme', undefined);
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  describe('View titles', () => {
    it('draw at most five inline icons in every view and mode, and keep Refresh, Open Agent View and Settings out of the icons (they are in the "..." menu, which the manifest test lists)', async () => {
      const cdp = session.cdp();
      await waitFor('Background rows', async () => ((await session.rows('Background')) || []).length > 0);
      const drawn = {};
      drawn.projects = await hoverTitle(cdp, 'Projects');
      drawn.background = await hoverTitle(cdp, 'Background');
      await setUser('familiar', 'background.groupBy', 'custom');
      await waitFor('custom groups (no group yet: no folder rows)', async () => !((await session.rows('Background')) || []).some((r) => r.text.startsWith('beta')));
      drawn.custom = await hoverTitle(cdp, 'Background');
      await setUser('familiar', 'background.groupBy', undefined);
      for (const [view, labels] of Object.entries(drawn)) {
        const icons = labels.filter((l) => l !== MORE_ACTIONS);
        assert.ok(icons.length <= MAX_INLINE_ICONS, `${view} draws ${icons.length} icons: ${icons.join(' | ')}`);
        assert.ok(labels.includes(MORE_ACTIONS), `${view} has the "..." menu`);
        for (const moved of ['familiar.refresh', 'familiar.openSettings', 'familiar.openAgentView']) assert.ok(!icons.includes(titleOf(moved)), `${view} has no ${titleOf(moved)} icon`);
      }
      assert.deepEqual(drawn.background.filter((l) => l !== MORE_ACTIONS), ['familiar.search', 'familiar.groupByCustom.background', 'familiar.sort', 'familiar.expandAll.background'].map(titleOf));
    });
  });

  describe('Rows', () => {
    it('Projects, Background and Archived rows have the treeitem role and a name that starts with the visible label and says a stopped or failed state in text too', async () => {
      const cdp = session.cdp();
      await workbench.openPane(cdp, 'Archived');
      await waitFor('rows in the three views', async () => {
        const found = await Promise.all(['Projects', 'Background', 'Archived'].map((t) => rowsOf(cdp, t)));
        return found.every((rows) => rows && rows.length > 0) ? found : undefined;
      });
      for (const title of ['Projects', 'Background', 'Archived']) {
        const rows = await rowsOf(cdp, title);
        for (const row of rows) {
          assert.equal(row.role, 'treeitem', `${title}: ${row.text}`);
          assert.ok(row.aria.includes(row.label), `${title}: the name "${row.aria}" holds the visible label "${row.label}"`);
          if (/stopped or failed/.test(row.aria)) assert.match(row.text, /stopped|failed/, `${title}: "${row.text}" says its state in text, not only in the bullet colour`);
          if (/interrupted by you/.test(row.aria)) assert.match(row.text, /interrupted/, `${title}: ${row.text}`);
          if (/rewound or forked/.test(row.aria)) assert.match(row.text, /rewound/, `${title}: ${row.text}`);
          if (/needs input/.test(row.aria)) assert.match(row.text, /needs input/, `${title}: ${row.text}`);
        }
      }
      const archived = await rowsOf(cdp, 'Archived');
      assert.ok(archived.some((r) => /stopped/.test(r.text)), 'an archived stopped job says "stopped"');
      await closePane(cdp, 'Archived');
    });

    it('a sub-folder of this window\'s folder is not announced as another folder', async () => {
      const cdp = session.cdp();
      const docs = await waitFor('the docs folder in Projects', async () => ((await rowsOf(cdp, 'Projects')) || []).find((r) => r.label === 'docs'));
      assert.match(docs.aria, /^docs, inside this window's folder, 1 session/, docs.aria);
    });

    it('a search result says its match count in its name, and each hit says who spoke', async () => {
      const cdp = session.cdp();
      await vscode.commands.executeCommand('familiar.search');
      await session.type('idempotency');
      await waitFor('the search results', async () => (await session.titles()).includes('Search'));
      const rows = await waitFor('the result and its hit', async () => {
        const found = (await rowsOf(cdp, 'Search')) || [];
        return found.length >= 2 ? found : undefined;
      });
      await session.press('Enter');
      assert.match(rows[0].aria, /, 1 match$/, rows[0].aria);
      assert.match(rows[1].aria, /^(You|Assistant): /, rows[1].aria);
      assert.ok(rows.every((r) => r.role === 'treeitem'));
    });
  });

  describe('Keyboard', () => {
    it('Shift+F10 on a focused row opens its menu with Stop, Kill and Delete (the inline buttons), Escape closes it and leaves the focus in the list', async () => {
      const cdp = session.cdp();
      await waitFor('Background rows', async () => ((await session.rows('Background')) || []).some((r) => /Fix the login bug/.test(r.text)));
      await vscode.commands.executeCommand('familiar.background.focus');
      await waitFor('the Background list to hold the focus', () => cdp.evaluate(() => Boolean(document.activeElement && document.activeElement.closest('.part.sidebar .monaco-list'))));
      // Home moves the focus to the first row and does the same when repeated, so a key the window dropped while the list was taking the focus is sent again.
      await waitFor('the first row to take the focus', async () => {
        await cdp.press('Home', HOME);
        return /Fix the login bug/.test((await focusedRows(cdp, 'Background')).join('|'));
      });
      // A focused row draws its inline buttons too, so a keyboard user sees what the row offers without the mouse.
      const drawn = await waitFor('the focused row to draw its buttons', async () => {
        const found = (await session.drawnActions('Background', 'Fix the login bug')).map((a) => a.label);
        return found.length ? found : undefined;
      });
      assert.deepEqual(drawn, ['familiar.stop', 'familiar.kill', 'familiar.deletePermanently'].map(titleOf));
      if (nativeMenus()) {
        // macOS, or a native title bar, draws the menu outside the page: it cannot be read, and a native menu left open could not be closed from here, so the key is not sent.
        // The entries of the menu are the manifest's (unit test "a running Background row's menu").
        return;
      }
      for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'F10', code: 'F10', windowsVirtualKeyCode: F10, modifiers: SHIFT });
      const entries = await waitFor('the row menu', () => menuEntries(cdp).then((e) => (e.length ? e : undefined)));
      for (const command of ['familiar.stop', 'familiar.kill', 'familiar.deletePermanently', 'familiar.open', 'familiar.rename', 'familiar.fork']) assert.ok(entries.includes(titleOf(command)), `${titleOf(command)} in ${entries.join(' | ')}`);
      await closeMenu(cdp);
      assert.equal(await cdp.evaluate(() => Boolean(document.activeElement && document.activeElement.closest('.part.sidebar .monaco-list'))), true, 'the focus is back in the list');
    });

    it('the title buttons are one tab stop with arrow-key movement (roving tabindex), each with a name', async () => {
      const cdp = session.cdp();
      await hoverTitle(cdp, 'Background');
      const buttons = await cdp.evaluate(() => {
        const header = [...document.querySelectorAll('.part.sidebar .pane-header')].find((h) => (h.querySelector('.title') || h).textContent.trim().startsWith('Background'));
        return [...header.querySelectorAll('.actions .action-label')].map((a) => ({ name: a.getAttribute('aria-label') || '', role: a.getAttribute('role'), tabindex: a.getAttribute('tabindex') }));
      });
      assert.ok(buttons.length > 0);
      assert.ok(buttons.every((b) => b.name && b.role === 'button'), JSON.stringify(buttons));
      assert.equal(buttons.filter((b) => b.tabindex === '0').length, 1, 'one tab stop for the toolbar');
    });
  });

  describe('Colour and zoom', () => {
    it('the state bullets keep 3:1 contrast against the sidebar in the dark, light and both high-contrast themes', async () => {
      const cdp = session.cdp();
      session.addBackground(WAITING);
      await vscode.commands.executeCommand('familiar.refresh');
      await waitFor('the job that needs input in Background', async () => ((await rowsOf(cdp, 'Background')) || []).some((r) => /needs input/.test(r.text)));
      await waitFor('Projects rows', async () => ((await rowsOf(cdp, 'Projects')) || []).length > 3);
      for (const [theme, bodyClass] of Object.entries(THEMES)) {
        await setUser('workbench', 'colorTheme', theme);
        const measure = () => cdp.evaluate((cls) => {
          const classes = ['vs', 'vs-dark', 'hc-black', 'hc-light'].filter((c) => document.querySelector('.monaco-workbench').classList.contains(c));
          if (classes.length !== 1 || classes[0] !== cls) return undefined;
          const sidebar = getComputedStyle(document.querySelector('.part.sidebar')).backgroundColor;
          const bullets = [...document.querySelectorAll('.part.sidebar .monaco-list-row')].map((r) => {
            const icon = r.querySelector('.custom-view-tree-node-item-icon');
            const image = icon && /status\/([a-z-]+)-(light|dark)\.svg/.exec(getComputedStyle(icon).backgroundImage);
            return image ? { text: r.innerText.replace(/\s+/g, ' ').trim(), name: image[1], variant: image[2] } : null;
          }).filter(Boolean);
          return bullets.length ? { sidebar, bullets } : undefined;
        }, bodyClass);
        await waitFor(`the ${theme} theme`, measure);
        // A theme can change which image a bullet shows, and the views redraw a moment after the window takes the theme.
        await waitFor(`the bullets of the ${theme} theme`, async () => {
          const now = await measure();
          return Boolean(now) && now.bullets.every(({ name, variant }) => contrast(cssRgb(PALETTE[variant][name.split('-').pop()]), now.sidebar) >= MIN_NON_TEXT_CONTRAST);
        }).catch(() => undefined);
        const measured = await measure();
        for (const { text, name, variant } of measured.bullets) {
          // A bullet is an image: its colour is the one of the status that ends its file name.
          const color = cssRgb(PALETTE[variant][name.split('-').pop()]);
          const ratio = contrast(color, measured.sidebar);
          assert.ok(ratio >= MIN_NON_TEXT_CONTRAST, `${theme}: the bullet of "${text}" is ${color} on ${measured.sidebar}: ${ratio.toFixed(2)}:1`);
        }
        for (const state of [/needs input/, /failed/]) assert.ok(measured.bullets.some(({ text }) => state.test(text)), `${theme}: a row that says ${state} is measured`);
      }
    });

    it('at 200% zoom a long row truncates with an ellipsis, keeps its whole name for a screen reader, and the title still has at most five icons', async () => {
      const cdp = session.cdp();
      await waitFor('Background rows', async () => ((await session.rows('Background')) || []).length > 0);
      await setUser('window', 'zoomLevel', ZOOM_200);
      await waitFor('the page to be zoomed', () => cdp.evaluate((ratio) => window.devicePixelRatio >= ratio, ZOOMED_RATIO));
      const truncated = await cdp.evaluate(() => [...document.querySelectorAll('.part.sidebar .monaco-list-row')].map((r) => {
        const name = r.querySelector('.monaco-icon-label-container');
        return name ? { over: name.scrollWidth > name.clientWidth, style: getComputedStyle(name).textOverflow, aria: r.getAttribute('aria-label') || '', label: (r.querySelector('.label-name') || name).textContent.trim() } : null;
      }).filter((r) => r && r.over));
      assert.ok(truncated.length > 0, 'at 200% zoom a long row truncates in the narrow sidebar');
      for (const row of truncated) {
        assert.equal(row.style, 'ellipsis', `"${row.label}" shows an ellipsis`);
        assert.ok(row.aria.includes(row.label), `the accessible name keeps the whole label "${row.label}"`);
      }
      const icons = (await hoverTitle(cdp, 'Background')).filter((l) => l !== MORE_ACTIONS);
      assert.ok(icons.length <= MAX_INLINE_ICONS, icons.join(' | '));
    });
  });
});
