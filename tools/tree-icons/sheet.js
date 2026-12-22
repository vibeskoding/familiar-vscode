'use strict';
// Lays the status icons of the Projects tree in 22 px rows (a 16 px icon box, like the tree), renders them in headless Chrome at 1x and 2x
// device pixels, and measures each icon's painted bounding box and centre from the pixels. No dependency: Chrome from the machine, a PNG
// decoder from zlib. Usage: node sheet.js --chrome <path> --font <codicon.ttf> --out <dir>   (O(pixels))
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { guardInstance } = require('../../test/support/instance-guard');

const ROW_HEIGHT = 22;
const BOX = 16;
const ICON_X = 8;
const LABEL_X = 34;
const THRESHOLD = 96;
const CHROME_TIMEOUT_MS = 30000;
const WIDTH = 150;
const CACHE = path.join(__dirname, '..', '..', '.cache');

// codicon code points (codicon.css of @vscode/codicons)
const GLYPHS = {
  'circle-filled': '\uea71', 'circle-outline': '\ueabc', loading: '\ueb19', sync: '\uea77',
  'circle-large-outline': '\uebb5', pass: '\ueba4',
};

const THEMES = [
  { name: 'dark', bg: '#252526', selected: '#04395e', fg: '#cccccc', kind: 'dark' },
  { name: 'light', bg: '#f3f3f3', selected: '#0060c0', fg: '#3b3b3b', kind: 'light' },
];

/** Rows of the sheet: `{ id, glyph?, colour?, file? }` (a codicon with a colour, or an SVG file under media/). */
function defaultRows(media) {
  const rows = [];
  for (const id of ['circle-filled', 'circle-outline', 'loading', 'sync', 'circle-large-outline', 'pass']) rows.push({ id, glyph: GLYPHS[id], colour: '#3794ff' });
  for (const kind of ['dark', 'light']) {
    const file = path.join(media, `working-${kind}.svg`);
    if (fs.existsSync(file)) rows.push({ id: `working-${kind}.svg`, file, only: kind });
  }
  return rows;
}

function pageOf(rows, theme, font, selected) {
  const bg = selected ? theme.selected : theme.bg;
  const items = rows.filter((r) => !r.only || r.only === theme.kind).map((r) => {
    const icon = r.file
      ? `<div class="img" style="background-image:url(file://${r.file})"></div>`
      : `<span class="codicon" style="color:${selected ? '#fff' : r.colour}">${r.glyph}</span>`;
    return `<div class="row" data-id="${r.id}"><div class="box">${icon}</div><span class="label">${r.id}</span></div>`;
  });
  return `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:codicon;src:url("file://${font}")}
body{margin:0;background:${bg};color:${theme.fg};font:12px sans-serif}
.row{height:${ROW_HEIGHT}px;display:flex;align-items:center;position:relative}
.box{position:absolute;left:${ICON_X}px;width:${BOX}px;height:${BOX}px;display:flex;align-items:center;justify-content:center}
.img{width:${BOX}px;height:${BOX}px;background:no-repeat center/contain}
.label{position:absolute;left:${LABEL_X}px}
.codicon{font:normal ${BOX}px/1 codicon;animation:none!important}
</style>${items.join('')}`;
}

function decodePng(buf) {
  let pos = 8; let width; let height; let bpp; const parts = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos); const type = buf.toString('latin1', pos + 4, pos + 8);
    if (type === 'IHDR') { width = buf.readUInt32BE(pos + 8); height = buf.readUInt32BE(pos + 12); bpp = { 2: 3, 6: 4 }[buf[pos + 17]]; if (buf[pos + 16] !== 8 || !bpp) throw new Error('need 8-bit RGB or RGBA'); }
    if (type === 'IDAT') parts.push(buf.subarray(pos + 8, pos + 8 + len));
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts)); const stride = width * bpp; const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]; const src = y * (stride + 1) + 1;
    for (let i = 0; i < stride; i += 1) {
      const a = i >= bpp ? out[y * stride + i - bpp] : 0; const b = y ? out[(y - 1) * stride + i] : 0; const c = y && i >= bpp ? out[(y - 1) * stride + i - bpp] : 0;
      let p = 0;
      if (filter === 1) p = a; else if (filter === 2) p = b; else if (filter === 3) p = (a + b) >> 1;
      else if (filter === 4) { const pa = Math.abs(b - c); const pb = Math.abs(a - c); const pc = Math.abs(a + b - 2 * c); p = pa <= pb && pa <= pc ? a : (pb <= pc ? b : c); }
      out[y * stride + i] = (raw[src + i] + p) & 255;
    }
  }
  return { width, height, bpp, data: out };
}

/** The painted bounding box of one row's icon area, in CSS px (a pixel is painted when it differs from the row's top-left pixel). */
function measure(img, row, dpr) {
  const y0 = row * ROW_HEIGHT * dpr; const y1 = (row + 1) * ROW_HEIGHT * dpr; const x1 = (LABEL_X - 2) * dpr;
  const at = (x, y) => (y * img.width + x) * img.bpp;
  const base = [0, 1, 2].map((k) => img.data[at(0, y0) + k]);
  let minX = Infinity; let maxX = -1; let minY = Infinity; let maxY = -1; let mass = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = 0; x < x1; x += 1) {
      const d = Math.max(...[0, 1, 2].map((k) => Math.abs(img.data[at(x, y) + k] - base[k])));
      if (d > THRESHOLD) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y - y0); maxY = Math.max(maxY, y - y0); }
      mass += d;
    }
  }
  if (maxX < 0) return null;
  return { x: minX / dpr, y: minY / dpr, w: (maxX - minX + 1) / dpr, h: (maxY - minY + 1) / dpr, cx: (minX + maxX + 1) / 2 / dpr, cy: (minY + maxY + 1) / 2 / dpr, ink: mass / 255 / dpr / dpr };
}

function shoot(chrome, profile, html, png, dpr, height) {
  const result = spawnSync(chrome, ['--headless=new', `--user-data-dir=${profile}`, '--no-sandbox', '--disable-gpu', '--allow-file-access-from-files', '--hide-scrollbars', `--force-device-scale-factor=${dpr}`,
    `--window-size=${WIDTH},${height}`, '--virtual-time-budget=1000', `--screenshot=${png}`, `file://${html}`], { timeout: CHROME_TIMEOUT_MS, encoding: 'utf8' });
  if (result.status !== 0 || !fs.existsSync(png)) throw new Error(`chrome failed: ${result.stderr}`);
}

function renderSheets(profile, { chrome, font, out, media }) {
  fs.mkdirSync(out, { recursive: true });
  const rows = defaultRows(media); const results = [];
  for (const theme of THEMES) {
    for (const selected of [false, true]) {
      const visible = rows.filter((r) => !r.only || r.only === theme.kind);
      const html = path.join(out, `sheet-${theme.name}${selected ? '-selected' : ''}.html`);
      fs.writeFileSync(html, pageOf(rows, theme, font, selected));
      for (const dpr of [1, 2]) {
        const png = path.join(out, `sheet-${theme.name}${selected ? '-selected' : ''}-${dpr}x.png`);
        shoot(chrome, profile, html, png, dpr, visible.length * ROW_HEIGHT);
        const img = decodePng(fs.readFileSync(png));
        results.push({ theme: theme.name, selected, dpr, png, icons: Object.fromEntries(visible.map((r, i) => [r.id, measure(img, i, dpr)])) });
      }
    }
  }
  return results;
}

/** Renders every theme, selection state and DPR; returns `[{ theme, selected, dpr, png, icons: { id: box } }]`. */
function run(options) {
  fs.mkdirSync(CACHE, { recursive: true });
  const profile = fs.mkdtempSync(path.join(CACHE, 'sheet-profile-'));
  const guard = guardInstance(profile);
  try {
    return renderSheets(profile, options);
  } finally {
    guard.release();
  }
}

module.exports = { run, decodePng, measure, ROW_HEIGHT };

if (require.main === module) {
  const arg = (name) => process.argv[process.argv.indexOf(`--${name}`) + 1];
  const media = path.join(__dirname, '..', '..', 'media');
  const results = run({ chrome: arg('chrome'), font: arg('font'), out: arg('out'), media });
  for (const r of results) {
    console.log(`${r.theme}${r.selected ? ' selected' : ''} ${r.dpr}x`);
    for (const [id, b] of Object.entries(r.icons)) console.log(`  ${id.padEnd(22)} ${b ? `box ${b.w}x${b.h} at ${b.x},${b.y} centre ${b.cx},${b.cy} ink ${b.ink.toFixed(1)}` : 'nothing painted'}`);
  }
}
