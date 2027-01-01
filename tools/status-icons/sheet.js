'use strict';
// Draws docs/assets/status-icons.png, the picture of docs/status-icons.md: every shape in every state from generate.js, on the dark and the light
// side bar, large and at the side bar's own size. Run `node tools/status-icons/sheet.js` after a change in generate.js; needs Chrome or Chromium.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { images, SHAPES } = require('./generate');
const { findBrowser } = require('../../test/page/browser');

const REPO = path.join(__dirname, '..', '..');
const OUT = path.join(REPO, 'docs', 'assets', 'status-icons.png');
const SCRATCH = path.join(REPO, '.cache', 'status-icons');
const STATES = { idle: 'Idle', running: 'Running', input: 'Needs input', done: 'Done', killed: 'Killed', archived: 'Archived' };
const LOCATIONS = { root: 'Root', 'root-fork': 'Root fork', inside: 'Inside', 'inside-fork': 'Inside fork', outside: 'Outside', 'outside-fork': 'Outside fork' };
const THEMES = { dark: { back: '#181818', text: '#CCCCCC' }, light: { back: '#F8F8F8', text: '#3B3B3B' } };
const SIZES = [38, 16];
const WIDTH = 760;
const ROW_HEIGHT = 44;
const SCALE = 2;
const BROWSER_TIMEOUT_MS = 30000;

/** One table: the locations as rows, the states as columns. O(shapes × states). */
function table(theme, size, files) {
  const cell = (shape, state) => files[`${state === 'running' ? state : `${shape}-${state}`}-${theme}.svg`].replace('width="16" height="16"', `width="${size}" height="${size}"`)
    .replaceAll('"m"', `"${theme}-${size}-${shape}-${state}"`).replaceAll('#m)', `#${theme}-${size}-${shape}-${state})`);
  const head = `<tr><th>${size} px, ${theme}</th>${Object.values(STATES).map((s) => `<th>${s}</th>`).join('')}</tr>`;
  const rows = Object.keys(SHAPES).map((shape) => `<tr><td>${LOCATIONS[shape]}</td>${Object.keys(STATES).map((s) => `<td>${cell(shape, s)}</td>`).join('')}</tr>`);
  return `<table style="background:${THEMES[theme].back};color:${THEMES[theme].text}">${head}${rows.join('')}</table>`;
}

const files = images();
const tables = SIZES.flatMap((size) => Object.keys(THEMES).map((theme) => table(theme, size, files)));
const rows = tables.length * (Object.keys(SHAPES).length + 1);
fs.mkdirSync(SCRATCH, { recursive: true });
const page = path.join(SCRATCH, 'sheet.html');
fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:14px sans-serif}table{width:${WIDTH}px;border-collapse:collapse;table-layout:fixed}
tr{height:${ROW_HEIGHT}px}th,td{padding:0 12px;text-align:left;font-weight:400}svg{display:block}</style>${tables.join('')}`);
execFileSync(findBrowser(), ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${path.join(SCRATCH, 'profile')}`, `--force-device-scale-factor=${SCALE}`,
  `--window-size=${WIDTH},${rows * ROW_HEIGHT}`, `--screenshot=${OUT}`, pathToFileURL(page).href], { stdio: 'ignore', timeout: BROWSER_TIMEOUT_MS });
