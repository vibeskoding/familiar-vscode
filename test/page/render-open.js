'use strict';
// Shared by the math, ansi, alerts and notebook page tests: one browser and server per file, and a session opened from a transcript
// fixture with every tool row expanded.
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { DARK } = require('./dark-theme');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';

/** The variables the formats read, on top of the defaults of each theme kind (Visual Studio Code's own public defaults). */
const THEMES = {
  dark: {
    ...DARK, '--vscode-textLink-foreground': '#4daafc', '--vscode-charts-green': '#89d185', '--vscode-editorWarning-foreground': '#cca700',
    '--vscode-textCodeBlock-background': '#2b2b2b', '--vscode-sideBar-background': '#181818',
    '--vscode-terminal-ansiBlack': '#000000', '--vscode-terminal-ansiRed': '#cd3131', '--vscode-terminal-ansiGreen': '#0dbc79', '--vscode-terminal-ansiYellow': '#e5e510',
    '--vscode-terminal-ansiBlue': '#2472c8', '--vscode-terminal-ansiMagenta': '#bc3fbc', '--vscode-terminal-ansiCyan': '#11a8cd', '--vscode-terminal-ansiWhite': '#e5e5e5',
  },
  'high-contrast': {
    '--vscode-font-family': 'system-ui, sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace', '--vscode-foreground': '#ffffff',
    '--vscode-editor-background': '#000000', '--vscode-textLink-foreground': '#21a6ff', '--vscode-charts-green': '#89d185', '--vscode-editorWarning-foreground': '#ffcc00',
    '--vscode-errorForeground': '#f48771', '--vscode-focusBorder': '#f38518', '--vscode-editorWidget-border': '#6fc3df', '--vscode-contrastActiveBorder': '#f38518',
    '--vscode-terminal-ansiBlack': '#000000', '--vscode-terminal-ansiRed': '#cd0000', '--vscode-terminal-ansiGreen': '#00cd00', '--vscode-terminal-ansiYellow': '#cdcd00',
    '--vscode-terminal-ansiBlue': '#0000ee', '--vscode-terminal-ansiMagenta': '#cd00cd', '--vscode-terminal-ansiCyan': '#00cdcd', '--vscode-terminal-ansiWhite': '#e5e5e5',
  },
  light: {
    '--vscode-font-family': 'system-ui, sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace', '--vscode-foreground': '#3b3b3b',
    '--vscode-descriptionForeground': '#3b3b3b', '--vscode-editor-background': '#ffffff', '--vscode-textLink-foreground': '#005fb8', '--vscode-charts-green': '#388a34',
    '--vscode-editorWarning-foreground': '#bf8803', '--vscode-errorForeground': '#f85149', '--vscode-textCodeBlock-background': '#f2f2f2', '--vscode-sideBar-background': '#f8f8f8',
    '--vscode-editorWidget-background': '#f8f8f8', '--vscode-editorWidget-border': '#c8c8c8', '--vscode-focusBorder': '#005fb8',
    '--vscode-terminal-ansiBlack': '#000000', '--vscode-terminal-ansiRed': '#cd3131', '--vscode-terminal-ansiGreen': '#107c10', '--vscode-terminal-ansiYellow': '#949800',
    '--vscode-terminal-ansiBlue': '#0451a5', '--vscode-terminal-ansiMagenta': '#bc05bc', '--vscode-terminal-ansiCyan': '#0598bc', '--vscode-terminal-ansiWhite': '#555555',
  },
};

/** `{ start, stop, open }` for one test file. */
function harness(test) {
  let chrome;
  let server;
  browser.requireBrowser(test, executable);
  test.before(async () => {
    if (skip) return;
    browser.ensureBuilt();
    server = await browser.startServer();
    chrome = await browser.launchBrowser(executable);
  });
  test.after(async () => {
    if (chrome) await chrome.close();
    if (server) await server.close();
    cleanup();
  });

  return async function open(transcript, { width = 320, height = 900, theme = 'dark' } = {}) {
    const file = path.join(tempDir('test-render-'), 's.jsonl');
    fs.writeFileSync(file, transcript.text_());
    const stand = new StandIn({ file });
    const page = await browser.openPage(chrome, server, { width, height, theme: `vscode-${theme}` });
    const requests = [];
    chrome.cdp.on('Network.requestWillBeSent', (params, session) => {
      if (session === page.sessionId) requests.push(params.request.url);
    });
    await page.send('Network.enable');
    page.onMessage = stand.attach(page);
    await browser.load(page);
    await page.evaluate(`(() => { for (const [k, v] of Object.entries(${JSON.stringify(THEMES[theme])})) document.documentElement.style.setProperty(k, v); return true; })()`);
    await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
    await page.evaluate(`(() => {
      for (const g of document.querySelectorAll('.group-head[aria-expanded="false"]')) g.click();
      return true;
    })()`);
    await page.frames();
    await page.evaluate(`(() => {
      for (const r of document.querySelectorAll('.row-line[data-act]')) { const c = r.querySelector('.chev'); if (c && c.getAttribute('aria-expanded') === 'false') c.click(); }
      return true;
    })()`);
    await page.frames();
    const shot = async (name) => {
      const out = process.env.FAMILIAR_SHOTS;
      if (!out) return;
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(out, `${name}-${theme}-${width}.png`), Buffer.from(data, 'base64'));
    };
    const clean = async () => ({
      csp: await page.evaluate('window.__csp'),
      errors: await page.evaluate('window.__errors'),
      remote: requests.filter((url) => !url.startsWith(server.origin) && !url.startsWith('data:')),
      overflow: await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); return s.scrollWidth - s.clientWidth; })()"),
    });
    return { page, stand, shot, clean, done: () => page.close() };
  };
}

const CLEAN = { csp: [], errors: [], remote: [], overflow: 0 };

module.exports = { harness, skip, CLEAN };
